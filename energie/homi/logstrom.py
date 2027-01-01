"""Gang-Monitor: Anzeige umschalten (homi-Haus oder Logstalgia) und Live-Strom der Webserver-Zugriffe für Logstalgia.

nginx (proxy/conf.d/01-logstrom.conf) schickt jede Anfrage an alle Seiten zusätzlich als kurze Zeile per Syslog (UDP)
an 172.18.0.1:5140 (Brücke proxy_default, nur von den Containern erreichbar). homi wandelt sie ins eigene Format von
Logstalgia um (Zeit|Adresse|/Seite/Pfad|Code|Grösse|Erfolg|Farbe|||Seite) und reicht sie an den Monitor-Pi weiter
(GET /api/logstrom, nur 192.168.1.30/.31). Nichts wird gespeichert; die IP-Adressen werden gekürzt (letzter Teil 0),
Pfade ohne Abfrageteil (kein ?token=…).

Die gewünschte Anzeige steht in /data/monitor.json; der Pi fragt sie alle 3 s ab (GET /api/monitor?ist=…&bs=…) und meldet
dabei, was er gerade zeigt und ob sein Bildschirm an ist. «Nur bei Bewegung» (Knopf in der Retro-Webseite): der Bildschirm
geht an, wenn der Hue-Sensor «Sensi» Bewegung meldet, und 10 Minuten nach der letzten Bewegung wieder aus."""
import ipaddress
import json
import os
import queue
import socket
import threading
import time

from . import hue
from .konfig import MONITOR_FILE

ANZEIGEN = ("haus", "logstalgia", "kalender")
WACH_S = 600             # «nur bei Bewegung»: Bildschirm bleibt nach der letzten Bewegung von Sensi so lange an
SYSLOG = ("172.18.0.1", 5140)
EIGENE = ("biber.solar", "homi.solar")

_abos = set()            # je verbundenem Logstalgia eine Warteschlange
_abos_lock = threading.Lock()
_pi = {"ist": None, "zeit": 0.0, "bildschirm": None}


def _lesen():
    try:
        with open(MONITOR_FILE) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def bericht(ist=None, bs=None):
    """Gewünschte Anzeige und ob der Bildschirm an sein soll; ist = was der Pi gerade zeigt (haus|logstalgia|kalender|nacht),
    bs = ob sein Bildschirm an ist (an|aus), wenn er fragt.
    «nur bei Bewegung»: an, solange die letzte Bewegung von Sensi weniger als WACH_S her ist. Liefert Sensi nichts
    (in der Hue-App ausgeschaltet, Bridge weg), bleibt der Bildschirm an – lieber an als dauernd dunkel."""
    if ist in ANZEIGEN + ("nacht",):
        _pi.update(ist=ist, zeit=time.time(), bildschirm=bs if bs in ("an", "aus") else None)
    d = _lesen()
    frisch = time.time() - _pi["zeit"] < 30
    nur_bew = d.get("nur_bewegung") is True
    aus = {"anzeige": d.get("anzeige") if d.get("anzeige") in ANZEIGEN else "haus", "nur_bewegung": nur_bew,
           "bildschirm": "an", "pi": _pi["ist"] if frisch else None, "pi_bildschirm": _pi["bildschirm"] if frisch else None,
           "von": d.get("von"), "zeit": d.get("zeit"), "wach_min": WACH_S // 60}
    if nur_bew:
        b = hue.bewegung()
        z = b.get("zuletzt")
        aus["bewegung_zuletzt"] = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(z)) if z else None
        if b.get("ok"):
            aus["bildschirm"] = "an" if z and time.time() - z < WACH_S else "aus"
            aus["aus_um"] = time.strftime("%H:%M", time.localtime(z + WACH_S)) if aus["bildschirm"] == "an" else None
        else:
            aus["sensi_fehlt"] = b.get("grund")
    return aus


def setzen(anzeige=None, von=None, nur_bewegung=None):
    """Anzeige (haus|logstalgia|kalender) und/oder «nur bei Bewegung» (True|False) ändern; das andere bleibt."""
    if anzeige is None and nur_bewegung is None or anzeige is not None and anzeige not in ANZEIGEN \
            or nur_bewegung is not None and not isinstance(nur_bewegung, bool):
        raise ValueError
    d = _lesen()
    neu = {"anzeige": anzeige or (d.get("anzeige") if d.get("anzeige") in ANZEIGEN else "haus"),
           "nur_bewegung": nur_bewegung if nur_bewegung is not None else d.get("nur_bewegung") is True,
           "von": von, "zeit": time.strftime("%Y-%m-%dT%H:%M:%S")}
    tmp = MONITOR_FILE + ".neu"
    with open(tmp, "w") as f:
        json.dump(neu, f)
    os.replace(tmp, MONITOR_FILE)
    return bericht()


def _kurz(ip):
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return "?"
    if a.version == 4:
        return str(ipaddress.ip_network(f"{a}/24", strict=False).network_address)
    return str(ipaddress.ip_network(f"{a}/48", strict=False).network_address)


def _seite(host):
    """Kurzname der Seite: academy, test.academy, biber.solar, homi.solar, home, biber.homi (Kunde) … oder fremd."""
    host = host.lower().rstrip(".")
    if not host.endswith(EIGENE):
        return "fremd"           # direkte IP-Zugriffe, unbekannte Namen (meist Scanner)
    if host.endswith(".biber.solar"):
        return host[:-len(".biber.solar")]
    if host.endswith(".homi.solar"):
        return host[:-len(".solar")]
    return host


def umwandeln(zeile):
    """nginx-Zeile «msec\\tip\\thost\\tmethode\\turi\\tstatus\\tbytes» → Logstalgia-Zeile (oder None)."""
    teile = zeile.split("logstrom: ", 1)[-1].strip().split("\t")
    if len(teile) != 7:
        return None
    msec, ip, host, _methode, uri, status, groesse = teile
    try:
        zeit, code = int(float(msec)), int(status)
        groesse = int(groesse)
    except ValueError:
        return None
    seite = _seite(host)
    pfad = f"/{seite}{uri.replace('|', '/')[:200]}"      # rechts nach Seite gruppiert (logstalgia -g … URI=^/academy)
    farbe = "ff5555" if code >= 500 else "ffdd33" if code >= 400 or code == 444 else ""
    return f"{zeit}|{_kurz(ip)}|{pfad}|{code}|{groesse}|{1 if code < 400 else 0}|{farbe}|||{seite}\n"


def _empfangen():
    while True:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(SYSLOG)
            print(f"Logstrom: empfange Syslog auf {SYSLOG[0]}:{SYSLOG[1]}", flush=True)
            while True:
                daten = s.recv(8192)
                with _abos_lock:
                    if not _abos:
                        continue
                    z = umwandeln(daten.decode("utf-8", "replace"))
                    if z:
                        for q in _abos:
                            try:
                                q.put_nowait(z)
                            except queue.Full:
                                pass
        except OSError as e:          # Brücke proxy_default noch nicht da (nginx startet später): später neu versuchen
            print("Logstrom:", e, flush=True)
            time.sleep(60)


def starten():
    threading.Thread(target=_empfangen, daemon=True).start()


def strom(schreiben):
    """Schickt Zeilen, solange der Empfänger liest. Alle 20 s ohne Anfragen eine Zeile mit alter Zeit (Logstalgia
    überspringt sie wegen --sync), damit eine tote Verbindung auffällt."""
    q = queue.Queue(maxsize=2000)
    with _abos_lock:
        _abos.add(q)
    try:
        while True:
            try:
                z = q.get(timeout=20)
            except queue.Empty:
                z = f"{int(time.time()) - 3600}|0.0.0.0|/|200|0|1||||homi\n"
            schreiben(z.encode())
    except OSError:
        pass
    finally:
        with _abos_lock:
            _abos.discard(q)
