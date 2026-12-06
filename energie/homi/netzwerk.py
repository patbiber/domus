"""Alle Geräte im Heimnetz (Retro-Webseite: Reiter «Netzwerk», Haus-Bild: Geräte und Handys der Bewohner).

Quelle ist Pi-hole (DNS und DHCP fürs Heimnetz, http://192.168.1.23:8053): GET /api/network/devices liefert je Gerät
MAC, Hersteller, Namen, Adressen und wann es zuletzt etwas gefragt hat. Passwort PIHOLE_PASSWORT aus .env (nur lesen).
Dazu pingt homi jede Minute alle Geräte der letzten 30 Tage an (Handys antworten nicht immer, darum zählt auch die
letzte DNS-Anfrage). «online» = Ping-Antwort in den letzten 3 Minuten oder DNS-Anfrage in den letzten 10 Minuten.
Ein Handy gilt als «zu Hause», wenn es in den letzten 20 Minuten online war (Handys schlafen zwischendurch).

Zuordnung Handy/Tablet → Bewohner (Papa, die drei Kinder) wählt Patrick in der Retro-Webseite; sie liegt in
/data/netzwerk.json. Neue Geräte (zum ersten Mal gesehen) meldet push.py netzwerk (Thema «netzwerk»).
WLAN-Verkehr je Gerät (Download/Upload heute, 24 h, letzte 5 Minuten, Signal) kommt vom UniFi-Controller: netz-verkehr.py
auf dem NUC legt ihn alle 5 Minuten in /data/netzverkehr.json (nur WLAN-Geräte; Kabel und Internet-Zähler fehlen).
Nichts verlässt das Haus: die Liste gibt es nur auf home.biber.solar und dem Monitor im Gang."""
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.request

from .konfig import NETZVERKEHR_FILE, NETZWERK_FILE

PIHOLE = os.environ.get("PIHOLE_URL", "http://192.168.1.23:8053")
NETZ = "192.168.1."
TAGE = 30                              # Geräte, die so lange nicht mehr da waren, fallen aus der Liste
ONLINE_DNS_S = 600
ONLINE_PING_S = 180
ZUHAUSE_S = 1200
BEWOHNER = {"papa": "Papa", "junge": "Junge", "girly": "Girly", "holzhacker": "Holzhacker",
            "reserve": "Reserve-Handy"}     # kein Bewohner: liegt im Haus-Bild an der Solarladestation, zählt nicht für «zu Hause»

# Bekannte Geräte: Name (DNS/DHCP, ohne .lan) als Muster → Anzeigename, Art, Platz im Haus-Bild (energie/www/index.html NETZ_PLATZ)
BEKANNT = [
    (r"^hue-bridge", "Hue-Bridge", "smarthome", "hue_bridge"),
    (r"^unifi-ap", "WLAN-Antenne (UniFi)", "netz", "ap_og"),
    (r"^ubiquiti", "WLAN-Antenne (Ubiquiti)", "netz", "ap_eg"),
    (r"^fronius", "Fronius-Wechselrichter", "energie", "fronius"),
    (r"^lg-kuehlschrank", "Kühlschrank (LG)", "haushalt", "kuehlschrank"),
    (r"^dachstock-heizung", "Infrarotheizung Dachstock", "energie", "heizung"),
    (r"^mystrom", "Solarladestation (myStrom)", "energie", "lader"),
    (r"^chromecast-holodeck", "Chromecast Holodeck", "medien", "chromecast_holodeck"),
    (r"^chromecast", "Chromecast Audio", "medien", "chromecast"),
    (r"^epson", "Drucker (Epson)", "drucker", "drucker"),
    (r"^belkin", "Steckdose (Belkin)", "smarthome", "belkin"),
    (r"^danfoss", "Danfoss-Gateway", "smarthome", "danfoss"),
    (r"^homi-monitor-wlan", "Monitor im Gang (Pi, WLAN)", "netz", "monitor"),
    (r"^homi-monitor", "Monitor im Gang (Pi, Kabel)", "netz", "monitor"),
    (r"^raspberrypi$", "Raspberry Pi", "netz", None),
    (r"^desktop-to7ejn3$", "Lenovo-Laptop (Windows)", "computer", None),
    (r"xps-13", "Laptop Dell XPS 13", "computer", None),
]
FESTE_IP = {"192.168.1.1": ("Router (Sunrise)", "netz", "router"), "192.168.1.23": ("homi-Server (NUC)", "netz", "nuc"),
            "192.168.1.24": ("Reserve-PC", "computer", None)}
HANDY = re.compile(r"iphone|^s2\d|fp-?\d|moto|pixel|galaxy|android|redmi|nokia|xperia|oneplus|handy|phone", re.I)
TABLET = re.compile(r"ipad|tab|verse|kindle|tolino|pocketbook", re.I)
COMPUTER = re.compile(r"desktop|laptop|xps|air|macbook|imac|ecc-|notebook|thinkpad|surface|pc\b", re.I)
HANDY_HERSTELLER = re.compile(r"fairphone|hmd global|samsung|motorola|xiaomi|oneplus|huawei|oppo|murata", re.I)
COMPUTER_HERSTELLER = re.compile(r"intel|rivet|liteon|elitegroup|dell|lenovo|hewlett|asustek|micro-star|apple", re.I)
SMART_HERSTELLER = re.compile(r"espressif|tuya|shelly|sonoff|philips|signify|belkin|tp-link", re.I)

GENERISCH = re.compile(r"^(iphone|ipad|android-|galaxy|macbook)", re.I)   # Namen, die viele Geräte tragen
_lock = threading.Lock()
_stand = {"geraete": [], "zeit": 0.0, "fehler": None}
_ping = {}                              # IP → Zeit der letzten Ping-Antwort
_sid = {"sid": None}


def _lesen():
    try:
        with open(NETZWERK_FILE) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _schreiben(d):
    tmp = NETZWERK_FILE + ".neu"
    with open(tmp, "w") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, NETZWERK_FILE)


def _pihole(pfad, methode="GET", daten=None):
    for versuch in (1, 2):
        if not _sid["sid"]:
            req = urllib.request.Request(PIHOLE + "/api/auth", method="POST", headers={"Content-Type": "application/json"},
                                         data=json.dumps({"password": os.environ.get("PIHOLE_PASSWORT", "")}).encode())
            with urllib.request.urlopen(req, timeout=10) as r:
                _sid["sid"] = (json.load(r).get("session") or {}).get("sid")
            if not _sid["sid"]:
                raise ValueError("Pi-hole: Anmeldung abgelehnt")
        try:
            req = urllib.request.Request(PIHOLE + pfad, method=methode, headers={"sid": _sid["sid"], "Content-Type": "application/json"},
                                         data=json.dumps(daten).encode() if daten is not None else None)
            with urllib.request.urlopen(req, timeout=15) as r:
                inhalt = r.read()
            return json.loads(inhalt) if inhalt else {}
        except urllib.error.HTTPError as e:
            if e.code == 401 and versuch == 1:
                _sid["sid"] = None
                continue
            raise


def _art(name, hersteller, mac):
    """Art eines Geräts ohne Eintrag in BEKANNT: handy, tablet, computer, smarthome oder unbekannt."""
    n, h = name or "", hersteller or ""
    if TABLET.search(n):
        return "tablet"
    if HANDY.search(n) or HANDY_HERSTELLER.search(h):
        return "handy"
    if COMPUTER.search(n) or COMPUTER_HERSTELLER.search(h):
        return "computer"
    if SMART_HERSTELLER.search(h):
        return "smarthome"
    if mac and int(mac[1], 16) & 2 and not h:       # zufällige (private) MAC ohne Hersteller: fast immer ein Handy
        return "handy"
    return "unbekannt"


def _aufbereiten(roh, zuordnung, jetzt):
    out = []
    for d in roh:
        mac = (d.get("hwaddr") or "").lower()
        if d.get("interface") != "eno1" or not re.match(r"^[0-9a-f]{2}(:[0-9a-f]{2}){5}$", mac) or mac == "00:00:00:00:00:00":
            continue
        ips = [a for a in d.get("ips") or [] if (a.get("ip") or "").startswith(NETZ)]
        if not ips:
            continue
        zuletzt = d.get("lastQuery") or 0
        ip_liste = [a["ip"] for a in ips]
        ping = max((_ping.get(ip, 0) for ip in ip_liste), default=0)
        letzte = max(zuletzt, ping)
        if letzte and jetzt - letzte > TAGE * 86400:
            continue
        roh_name = next((a.get("name") for a in ips if a.get("name")), None)
        name = re.sub(r"\.(lan|local|home)$", "", roh_name or "")
        hersteller = (d.get("macVendor") or "").strip()
        anzeige, art, platz = None, None, None
        for ip in ip_liste:
            if ip in FESTE_IP:
                anzeige, art, platz = FESTE_IP[ip]
        for muster, a, b, c in BEKANNT:
            if not anzeige and re.search(muster, name, re.I):
                anzeige, art, platz = a, b, c
        art = art or _art(name, hersteller, mac)
        online = platz == "nuc" or jetzt - ping < ONLINE_PING_S or jetzt - zuletzt < ONLINE_DNS_S
        eintrag = {"mac": mac, "name": anzeige or name or hersteller or "unbekanntes Gerät", "dns": name or None,
                   "ip": ip_liste[0], "ips": ip_liste, "hersteller": hersteller or None, "art": art, "platz": platz,
                   "online": online, "zuletzt": int(letzte) if letzte else None, "erstmals": d.get("firstSeen"),
                   "privat_mac": bool(int(mac[1], 16) & 2)}
        if art == "computer" and ip_liste[0] not in FESTE_IP:     # Computer → Gerät der Geräteliste (Verbrauch)
            # Patricks Desktop hängt hinter dem zweiten Router und ist hier unsichtbar (04.12.2026); «DESKTOP-…» im
            # Heimnetz ist ein Lenovo-Laptop. Ein sichtbarer Desktop müsste in netzwerk.json → geraete stehen.
            eintrag["geraet"] = zuordnung.get("geraet:" + mac) or "notebooks"
        if art in ("handy", "tablet", "computer") and ip_liste[0] not in FESTE_IP:     # Laptops gehören auch jemandem
            b = zuordnung.get(mac) or (zuordnung.get("name:" + name) if name and not GENERISCH.match(name) else None)
            eintrag["bewohner"] = b if b in BEWOHNER else None
        if art in ("handy", "tablet"):
            eintrag["zu_hause"] = bool(letzte) and jetzt - letzte < ZUHAUSE_S
        out.append(eintrag)
    # dasselbe Handy mit neuer privater MAC (gleicher eindeutiger Name): nur den jüngsten Eintrag zeigen
    juengster = {}
    for x in out:
        if x["dns"] and not GENERISCH.match(x["dns"]):
            k = x["dns"].lower()
            if k not in juengster or (x["zuletzt"] or 0) > (juengster[k]["zuletzt"] or 0):
                juengster[k] = x
    out = [x for x in out if not x["dns"] or GENERISCH.match(x["dns"]) or juengster[x["dns"].lower()] is x]
    rang = {"netz": 0, "energie": 1, "smarthome": 2, "haushalt": 3, "medien": 4, "drucker": 5, "computer": 6, "tablet": 7, "handy": 8, "unbekannt": 9}
    out.sort(key=lambda e: (not e["online"], rang.get(e["art"], 9), e["name"].lower()))
    return out


def _pingen(ips):
    """Alle Adressen gleichzeitig anpingen (ICMP ohne Sonderrechte, busybox ping); zwei Versuche, weil Geräte im WLAN
    oft erst beim ersten Paket aufwachen."""
    prozesse = {ip: subprocess.Popen(["ping", "-c", "2", "-W", "2", ip], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                for ip in ips}
    jetzt = time.time()
    for ip, p in prozesse.items():
        try:
            if p.wait(timeout=8) == 0:
                _ping[ip] = jetzt
        except subprocess.TimeoutExpired:
            p.kill()


def aktualisieren():
    jetzt = time.time()
    roh = _pihole("/api/network/devices?max_devices=300&max_addresses=4").get("devices", [])
    kandidaten = {a["ip"] for d in roh if d.get("interface") == "eno1" and (d.get("lastQuery") or 0) > jetzt - TAGE * 86400
                  for a in d.get("ips") or [] if (a.get("ip") or "").startswith(NETZ)}
    _pingen(sorted(kandidaten - {"192.168.1.23"}))
    geraete = _aufbereiten(roh, _lesen().get("bewohner", {}), time.time())
    with _lock:
        _stand.update(geraete=geraete, zeit=time.time(), fehler=None)


def poll():
    while True:
        try:
            aktualisieren()
        except (OSError, ValueError, KeyError) as e:
            print("Netzwerk:", e, flush=True)
            with _lock:
                _stand["fehler"] = "Pi-hole antwortet nicht"
        time.sleep(60)


def _verkehr():
    """WLAN-Verkehr aus netz-verkehr.py; 5-Minuten-Werte nur, wenn sie frisch sind (höchstens 20 min alt)."""
    try:
        with open(NETZVERKEHR_FILE) as f:
            v = json.load(f)
    except (OSError, ValueError):
        return None
    try:
        frisch = v.get("stand") and time.time() - time.mktime(time.strptime(v["stand"], "%Y-%m-%dT%H:%M:%S")) < 1200
    except ValueError:
        frisch = False
    return {**v, "frisch": bool(frisch)}


_verlauf = {"zeit": 0.0, "daten": None}


def aktiv_slots(geraet, von, bis):
    """10-Minuten-Abschnitte (Unix-Zeit des Beginns), in denen ein Gerät der Geräteliste (z. B. «desktop») im Netz aktiv
    war – aus der Langzeit-Statistik von Pi-hole (DNS-Anfragen je Adresse). None, wenn Pi-hole nichts liefert."""
    with _lock:
        ips = {ip for x in _stand["geraete"] if x.get("geraet") == geraet for ip in x["ips"]}
    if not ips:
        return None
    if not _verlauf["daten"] or time.time() - _verlauf["zeit"] > 1800:
        try:
            _verlauf["daten"] = _pihole(f"/api/history/database/clients?from={int(von)}&until={int(bis)}").get("history", [])
            _verlauf["zeit"] = time.time()
        except (OSError, ValueError) as e:
            print("Netzwerk-Verlauf:", e, flush=True)
            return None
    return {int(h["timestamp"]) for h in _verlauf["daten"] if any((h.get("data") or {}).get(ip, 0) > 0 for ip in ips)}


def online(geraet):
    """Ist ein Gerät der Geräteliste jetzt im Netz? True/False, None = unbekannt (nicht in der Liste)."""
    with _lock:
        g = [x for x in _stand["geraete"] if x.get("geraet") == geraet]
    return any(x["online"] for x in g) if g else None


def bericht():
    with _lock:
        g = [dict(x) for x in _stand["geraete"]]
        st = {"zeit": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(_stand["zeit"])) if _stand["zeit"] else None,
              "fehler": _stand["fehler"]}
    v = _verkehr()
    verkehr = None
    if v:
        vg = v.get("geraete") or {}
        for x in g:
            w = vg.get(x["mac"])
            if w:     # aus Sicht des Geräts: tx der Antenne = Download, rx = Upload
                x["verkehr"] = {"down_heute": w.get("tx_heute", 0), "up_heute": w.get("rx_heute", 0),
                                "down_24h": w.get("tx_24h", 0), "up_24h": w.get("rx_24h", 0), "signal": w.get("signal"),
                                "bps": round(((w.get("tx_5min") or 0) + (w.get("rx_5min") or 0)) * 8 / 300) if v["frisch"] else 0,
                                "down_bps": round((w.get("tx_5min") or 0) * 8 / 300) if v["frisch"] else 0}
        verkehr = {"stand": v.get("stand"), "frisch": v["frisch"],
                   "stunden": [{"ts": h["ts"], "down": h["tx"], "up": h["rx"]} for h in v.get("stunden") or []],
                   "down_heute": sum(w.get("tx_heute", 0) for w in vg.values()), "up_heute": sum(w.get("rx_heute", 0) for w in vg.values()),
                   "bps": round(sum((w.get("tx_5min") or 0) + (w.get("rx_5min") or 0) for w in vg.values()) * 8 / 300) if v["frisch"] else 0}
    return {**st, "geraete": g, "online": sum(1 for x in g if x["online"]), "gesamt": len(g), "bewohner": BEWOHNER,
            "tage": TAGE, "verkehr": verkehr}


def zuordnen(mac, bewohner):
    """Handy/Tablet/Laptop einem Bewohner geben (oder None = niemandem). Gilt für die MAC und – bei eindeutigem Namen – für den
    Namen, damit ein Handy mit neuer privater MAC (z. B. nach dem Zurücksetzen des WLANs) erkannt bleibt."""
    mac = (mac or "").lower()
    if not re.match(r"^[0-9a-f]{2}(:[0-9a-f]{2}){5}$", mac) or bewohner not in BEWOHNER and bewohner is not None:
        raise ValueError
    with _lock:
        e = next((x for x in _stand["geraete"] if x["mac"] == mac), None)
    if not e or e["art"] not in ("handy", "tablet", "computer") or e["ip"] in FESTE_IP:
        raise ValueError
    d = _lesen()
    z = d.setdefault("bewohner", {})
    for k in [mac] + (["name:" + e["dns"]] if e.get("dns") and not GENERISCH.match(e["dns"]) else []):
        if bewohner:
            z[k] = bewohner
        else:
            z.pop(k, None)
    _schreiben(d)
    with _lock:
        for x in _stand["geraete"]:
            if x["mac"] == mac:
                x["bewohner"] = bewohner
    return bericht()
