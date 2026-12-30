"""3dach-wecker: weckt den Render-PC per Wake-on-LAN und schaltet ihn nach dem Rendern wieder aus (seit 30.12.2026).

Läuft im Hostnetz des NUC (Broadcast ins LAN). Liest nur Dateien, die die API schreibt:
  /data/auftraege/*/auftrag.json   Status der Aufträge (nur lesen)
  /data/wecker/puls                Zeit des letzten Pulses vom Worker (schreibt die API)
  /data/wecker/wecken              Zeit des letzten Klicks auf «Render-PC einschalten» (schreibt die API)
und schreibt /data/wecker/status.json (zeigt die Seite an).

Wecken: wartet oder läuft ein Auftrag (oder wurde der Knopf gedrückt) und kommt kein Puls → Magic Packet,
  alle 2½ Minuten erneut, nach 6 erfolglosen Versuchen nur noch alle 15 Minuten.
Ausschalten: Render-PC online, seit AUS_NACH_MIN Minuten kein Auftrag → per ssh «sudo -n systemctl poweroff»,
  aber nur wenn dort niemand angemeldet ist (ausser claude und dem Anmeldebildschirm gdm). Braucht auf dem
  Render-PC /etc/sudoers.d/3dach-ausschalten (siehe 3dach/README). Fehlt die Freigabe, bleibt er einfach an.
"""
import glob
import json
import os
import socket
import subprocess
import time

DATEN = "/data"
W = os.path.join(DATEN, "wecker")
MAC = os.environ["RENDER_MAC"].replace(":", "").replace("-", "")
HOST = os.environ.get("RENDER_HOST", "192.168.1.50")
AUS_NACH = int(os.environ.get("AUS_NACH_MIN", "20")) * 60
ONLINE = 45          # s: Puls jünger → online (Worker pulst alle 10 s)
KNOPF = 600          # s: so lange gilt ein Klick auf «einschalten» als Bedarf
SSH = ["ssh", "-i", "/ssh/key", "-o", "UserKnownHostsFile=/ssh/known_hosts", "-o", "StrictHostKeyChecking=yes",
       "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", f"claude@{HOST}"]
AUS_BEFEHL = ("u=$(loginctl list-users --no-legend | awk '{print $2}' | grep -vxE 'claude|gdm'); "
              "[ -n \"$u\" ] && exit 3; sudo -n /usr/bin/systemctl poweroff >/dev/null 2>&1 || exit 4")


def zeit_aus(datei):
    try:
        with open(os.path.join(W, datei)) as f:
            return float(f.read().strip() or 0)
    except (OSError, ValueError):
        return 0


def auftraege_aktiv():
    n = 0
    for p in glob.glob(os.path.join(DATEN, "auftraege", "*", "auftrag.json")):
        try:
            with open(p, encoding="utf-8") as f:
                n += json.load(f).get("status") in ("wartet", "laeuft")
        except (OSError, ValueError):
            pass
    return n


def magic_packet():
    p = b"\xff" * 6 + bytes.fromhex(MAC) * 16
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        for ziel in ("255.255.255.255", "192.168.1.255"):
            s.sendto(p, (ziel, 9))


def schreiben(st):
    tmp = os.path.join(W, "status.json.neu")
    with open(tmp, "w") as f:
        json.dump(st, f)
    os.replace(tmp, os.path.join(W, "status.json"))


def main():
    os.makedirs(W, exist_ok=True)
    st = {"zustand": "?", "meldung": "", "geweckt": None, "versuche": 0, "ausgeschaltet": None, "aus_in": None}
    letztes_packet = leer_seit = letzter_aus = 0
    print(f"3dach-wecker: Render-PC {HOST} ({MAC}), ausschalten nach {AUS_NACH // 60} min ohne Auftrag", flush=True)
    while True:
        t = time.time()
        online = t - zeit_aus("puls") < ONLINE
        aktiv = auftraege_aktiv()
        knopf = t - zeit_aus("wecken") < KNOPF
        bedarf = aktiv > 0 or (knopf and not online)
        st["aus_in"] = None
        if online:
            if st["zustand"] in ("wird geweckt", "aus", "?") and st["versuche"]:
                print(f"Render-PC ist wach (nach {st['versuche']} Magic Packet(s))", flush=True)
            st.update(zustand="online", versuche=0)
            if aktiv:
                leer_seit, st["meldung"] = 0, ""
            else:
                leer_seit = leer_seit or t
                rest = AUS_NACH - (t - leer_seit)
                if rest > 0:
                    st["aus_in"] = round(rest)
                elif t - letzter_aus > 600:
                    letzter_aus = t
                    try:
                        code = subprocess.run(SSH + [AUS_BEFEHL], capture_output=True, timeout=30).returncode
                    except subprocess.TimeoutExpired:
                        code = -1
                    # ssh endet beim Herunterfahren oft mit 255 (Verbindung weg) – das gilt auch als Erfolg
                    if code in (0, 255):
                        st.update(zustand="fährt herunter", ausgeschaltet=t, meldung="nach dem Rendern ausgeschaltet")
                        print("Render-PC ausgeschaltet (kein Auftrag)", flush=True)
                    elif code == 3:
                        st["meldung"] = "bleibt an: jemand ist am Render-PC angemeldet"
                    elif code == 4:
                        st["meldung"] = "bleibt an: Ausschalten ist auf dem Render-PC nicht freigegeben"
                    else:
                        st["meldung"] = f"Ausschalten fehlgeschlagen (Code {code})"
                    if code not in (0, 255):
                        print(st["meldung"], flush=True)
        else:
            leer_seit = 0
            if bedarf:
                warten = 150 if st["versuche"] < 6 else 900
                if t - letztes_packet >= warten:
                    magic_packet()
                    letztes_packet = t
                    st["versuche"] += 1
                    st["geweckt"] = t
                    print(f"Magic Packet an {MAC} ({'Auftrag wartet' if aktiv else 'Knopf'}, Versuch {st['versuche']})", flush=True)
                st.update(zustand="wird geweckt",
                          meldung="startet nicht – Netzkabel/Strom prüfen" if st["versuche"] > 6 else "")
            elif st["zustand"] != "fährt herunter" or t - (st["ausgeschaltet"] or 0) > 120:
                st.update(zustand="aus", versuche=0)
                if st["meldung"].startswith("bleibt an"):
                    st["meldung"] = ""
        st["zeit"] = t
        schreiben(st)
        time.sleep(10)


if __name__ == "__main__":
    main()
