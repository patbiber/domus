"""Gang-Monitor: Anzeige umschalten (homi-Haus oder Logstalgia) und Live-Strom der Webserver-Zugriffe für Logstalgia.

nginx (proxy/conf.d/01-logstrom.conf) schickt jede Anfrage an alle Seiten zusätzlich als kurze Zeile per Syslog (UDP)
an 172.18.0.1:5140 (Brücke proxy_default, nur von den Containern erreichbar). homi wandelt sie ins eigene Format von
Logstalgia um (Zeit|Adresse|/Seite/Pfad|Code|Grösse|Erfolg|Farbe|||Seite) und reicht sie an den Monitor-Pi weiter
(GET /api/logstrom, nur 192.168.1.30/.31). Nichts wird gespeichert; die IP-Adressen werden gekürzt (letzter Teil 0),
Pfade ohne Abfrageteil (kein ?token=…).

Die gewünschte Anzeige steht in /data/monitor.json; der Pi fragt sie alle 5 s ab (GET /api/monitor?ist=…) und meldet
dabei, was er gerade zeigt."""
import ipaddress
import json
import os
import queue
import socket
import threading
import time

from .konfig import MONITOR_FILE

ANZEIGEN = ("haus", "logstalgia")
SYSLOG = ("172.18.0.1", 5140)
EIGENE = ("biber.solar", "homi.solar")

_abos = set()            # je verbundenem Logstalgia eine Warteschlange
_abos_lock = threading.Lock()
_pi = {"ist": None, "zeit": 0.0}


def _lesen():
    try:
        with open(MONITOR_FILE) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def bericht(ist=None):
    """Gewünschte Anzeige; ist = was der Pi gerade zeigt (haus|logstalgia|nacht), wenn er fragt."""
    if ist in ANZEIGEN + ("nacht",):
        _pi.update(ist=ist, zeit=time.time())
    d = _lesen()
    frisch = time.time() - _pi["zeit"] < 30
    return {"anzeige": d.get("anzeige") if d.get("anzeige") in ANZEIGEN else "haus",
            "pi": _pi["ist"] if frisch else None, "von": d.get("von"), "zeit": d.get("zeit")}


def setzen(anzeige, von):
    if anzeige not in ANZEIGEN:
        raise ValueError
    tmp = MONITOR_FILE + ".neu"
    with open(tmp, "w") as f:
        json.dump({"anzeige": anzeige, "von": von, "zeit": time.strftime("%Y-%m-%dT%H:%M:%S")}, f)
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
