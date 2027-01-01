"""Energie-Dienst für domus: Fronius-Livewerte + GWS-Tarif als JSON, dazu die Retro-Webseite.

Endpunkte:
  /api/status   aktuelle Leistung (PV, Verbrauch, Netz), Tarif, Kosten/Erlös pro Stunde
  /api/history  Minutenwerte der letzten 24 h (nur im Speicher, nach Neustart leer)
  /api/boerse   Day-Ahead-Börsenpreise Schweiz (heute/morgen) von Energy-Charts, in Rp/kWh via EZB-Kurs
  /api/speicher Simulation virtueller Batteriespeicher mit den echten Netzwerten (Stand in /data/speicher.json)
  /api/archiv   10-Minuten-Archiv (5 Jahre), ?von=JJJJ-MM-TT&bis=JJJJ-MM-TT&aufloesung=10min|stunde|tag|monat|jahr
  /api/prognose Solarprognose heute/morgen (Open-Meteo, geeicht mit den eigenen Messwerten), bestes Zeitfenster
  /api/einspeisung  Einspeise-Fahrplan heute/morgen bei dynamischer Vergütung (Börsenpreis): Minuspreis-Stunden,
                Empfehlung pro Stunde, optimierter Batterie-Fahrplan (virtuelle Batterie) vs. einfaches Laden
  /api/abregelung  Abregel-Übersicht (Modell ab 2027): Stopp-Zeiten heute/morgen, betroffene kWh, Historie je Tag/Monat
  /api/amortisation  bisher erwirtschaftet, Break-even (Investition/Förderung in anlage.json)
  /api/berater  Energieberater: drei Tipps mit Begründung und Rechenweg, Batterie-Empfehlung
  /api/steuerung  Wechselrichter-Steuerung über Modbus: Verbindung, Begrenzung, Testmodus-Auswertung (Minuspreis →
                Nulleinspeisung: was homi getan hätte und was es gekostet/gebracht hätte)
  /api/geraete  smarte Steckdosen (myStrom): Zustand, Regel, Verbrauch heute/7 Tage; POST {"id", "modus": auto|ein|aus}
  /api/hue  Hue-Lampen und Sensor (nur lesen); nur home.biber.solar und direkt im Heimnetz (Monitor im Gang)
  /api/lautsprecher  Cast-Lautsprecher (Status); nur home.biber.solar und direkt im Heimnetz (Monitor im Gang)
  /api/sicherheit  Sicherungen: letzter Abgleich, Backups, GitHub-Upload; nur home.biber.solar
  /api/reserve  Reserve-PC: Knopf «Reserve Server On» (dauerhaft an statt nur über Mittag); nur home.biber.solar; POST {"dauerhaft": true|false}
  /api/fernsehen Schalter «Fernsehluege» (Netflix/YouTube über Pi-hole); POST {"an": true|false} nur Retro
  /api/netzwerk Geräte im Heimnetz (Pi-hole + Ping), Handys der Bewohner; POST {"mac", "bewohner"} nur Retro
  /api/webstatistik Top 10 der Seiten aus Umami (24 h / 7 / 30 Tage, webstatistik.py) – nur Retro
  /api/monitor  Gang-Monitor: Anzeige homi-Haus oder Logstalgia, Bildschirm nur bei Bewegung (Sensi);
                POST {"anzeige": "haus"|"logstalgia"|"kalender"} / {"nur_bewegung": true|false} nur Retro;
                der Pi fragt mit ?ist=… und meldet, was er zeigt
  /api/klingel  Ladenglocke im Gang (Sensor «Sensi» → Monitor-Pi): an/aus, zuletzt geklingelt; POST {"an": true|false} nur Retro
  /api/logstrom  Live-Zugriffe aller Seiten (nginx) im Format von Logstalgia, nur für den Monitor-Pi (homi/logstrom.py)
  /api/heizung  Infrarotheizung (Tuya): Ist/Soll, Zeitplan, Solarwärme, nächster Wechsel; POST {"kuscheln": true|false}
  /api/verguetung  Abnahmevergütung ab 2027: Vergütungsmodelle je Quartal, Referenz-Marktpreis, Ausgleich der
                Minimalvergütung, Abregelschwelle
  /api/zuordnung  Verbraucher-Zuordnung: welche Geräte wie viel brauchen (14 Tage, Schätzung aus dem Zähler) und was
                vermutlich gerade läuft
  /api/sonne    öffentliche Kachel «Live vom Dach» auf biber.solar: Solarleistung, Wetter, Day-Ahead-Preis, Ertrag
               wenn alles zum Börsenpreis eingespeist würde (ohne Verbrauchsdaten); auch über biber.solar/api/sonne
 /api/info     Anzeigename und Leistung der Anlage
  /api/wochenbericht  letzte ganze Woche (Mo–So) mit Vorwochen-Vergleich, ?woche=2026-W41
  /api/push     GET: öffentlicher VAPID-Schlüssel; POST: App-Push an-/abmelden, Testnachricht
  /             statische Webseite: www/ (Retro) bzw. www-kunde/ für <name>.homi.solar

Der Code liegt im Paket homi/ (ein Modul pro Thema); diese Datei enthält nur den HTTP-Server und den Start.
"""

import hashlib
import statistics
import json
import os
import re
import threading
import time
from datetime import date, datetime, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from homi import fernsehen, hue, klingel, lautsprecher, logstrom, netzwerk, reserve, zustand
from homi.amortisation import amort_cache, amortisation
from homi.archiv import Archiv, archiv_aggregat
from homi.berater import berater, berater_cache
from homi.boerse import boerse_now, poll_boerse
from homi.abregelung import abregelung
from homi.einspeisung import einspeise_plan
from homi.erfassung import poll
from homi.leg import leg, leg_stand, poll_leg
from homi.konfig import ANLAGE_CFG, ARCHIV_DIR, ARCHIV_TAGE, KUNDE_HOST, PORT, PUSH_DIR, PUSH_HOSTS, PUSH_THEMEN, SPEICHER_FILE, STEUERUNG_FILE, GERAETE_FILE, HEIZUNG_FILE, WEBSTATISTIK_FILE, WWW, WWW_KUNDE
from homi.prognose import poll_prognose
from homi.oeffentlich import sonne
from homi.push_abo import push_lesen, push_schluessel, push_schreiben
from homi.speicher import SpeicherSimulation
from homi.geraete import starten as geraete_starten
from homi.heizung import starten as heizung_starten
from homi.steuerung import Steuerung, regeln
from homi.verguetung import poll_verguetung, verguetung
from homi.zuordnung import zuordnung
from homi.wochenbericht import wochenbericht
from homi.zustand import history, lock, state


MONITOR_PI = ("192.168.1.30", "192.168.1.31")      # Monitor-Pi im Gang (Kabel, WLAN)


class Handler(SimpleHTTPRequestHandler):
    server_version = "domus"
    sys_version = ""
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json",
                      ".js": "text/javascript"}

    def end_headers(self):
        # Seite, Programm, Design, Manifest und Service Worker bei jedem Öffnen neu prüfen (sonst zeigen Browser und
        # installierte Apps tagelang eine alte Version); unverändert antwortet der Server knapp mit 304
        p = self.path.split("?")[0]
        if p == "/" or p.endswith((".html", ".js", ".css", ".webmanifest")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def oberflaeche(self):
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        self.directory = WWW_KUNDE if KUNDE_HOST.match(host) and os.path.isdir(WWW_KUNDE) else WWW

    def do_HEAD(self):
        self.oberflaeche()
        return super().do_HEAD()

    def do_GET(self):
        self.oberflaeche()
        path = self.path.split("?")[0]
        if path == "/api/info":
            try:
                with open(ANLAGE_CFG, encoding="utf-8") as f:
                    a = json.load(f)
            except (OSError, ValueError):
                a = {}
            return self.send_json({"titel": a.get("titel") or "Mein Zuhause", "kwp": a.get("max_kw")})
        if path == "/api/sonne":          # öffentlich auf biber.solar: nur Sonne, Wetter, Börsenpreis (kein Verbrauch)
            return self.send_json(sonne())
        if path == "/api/status":
            with lock:
                return self.send_json(state["status"] or {"fronius_ok": False, "startet": True})
        if path == "/api/boerse":
            with lock:
                b = state["boerse"]
                return self.send_json({**b, "aktuell": boerse_now(b, time.time())} if b else {"preise": []})
        if path == "/api/speicher":
            with lock:
                return self.send_json(zustand.speicher_sim.report())
        if path == "/api/wochenbericht":
            q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
            try:
                return self.send_json(wochenbericht(q.get("woche")))
            except ValueError as e:
                return self.send_json({"aktiv": False, "grund": str(e) or "ungültige Woche (Format 2026-W41)"})
            except (OSError, KeyError, ZeroDivisionError) as e:
                print("Wochenbericht:", e, flush=True)
                return self.send_json({"aktiv": False, "grund": "Bericht gerade nicht verfügbar"})
        if path == "/api/berater":
            try:
                return self.send_json(berater())
            except (OSError, ValueError, KeyError, ZeroDivisionError) as e:
                print("Berater:", e, flush=True)
                return self.send_json(berater_cache["daten"] or {"aktiv": False, "grund": "Berechnung gerade nicht möglich"})
        if path == "/api/amortisation":
            try:
                return self.send_json(amortisation())
            except (OSError, ValueError, KeyError) as e:      # Fronius nachts aus o. Ä.: letzte Berechnung zeigen
                print("Amortisation:", e, flush=True)
                return self.send_json(amort_cache["daten"] or {"aktiv": False, "fehler": "Zähler nicht erreichbar"})
        if path == "/api/zuordnung":
            try:
                return self.send_json(zuordnung())
            except (OSError, ValueError, KeyError, ZeroDivisionError, statistics.StatisticsError) as e:
                print("Zuordnung:", e, flush=True)
                return self.send_json({"aktiv": False, "grund": "Zuordnung gerade nicht möglich"})
        if path == "/api/leg":            # Lokale Elektrizitätsgemeinschaft (UpGrid): Mengen und Vorteil pro Monat
            try:
                return self.send_json(leg())
            except (OSError, ValueError, KeyError) as e:
                print("LEG:", e, flush=True)
                return self.send_json({"aktiv": False, "grund": "Auswertung gerade nicht möglich"})
        if path == "/api/verguetung":
            try:
                return self.send_json(verguetung())
            except (OSError, ValueError, KeyError, ZeroDivisionError) as e:
                print("Vergütung:", e, flush=True)
                return self.send_json({"aktiv": False, "grund": "Berechnung gerade nicht möglich"})
        if path == "/api/geraete":
            with lock:
                return self.send_json(zustand.geraete.report())
        if path == "/api/reserve":
            if self.host_name() != "home.biber.solar":      # nur in der Retro-Webseite (home.biber.solar)
                return self.send_error(404)
            return self.send_json(reserve.bericht())
        if path == "/api/hue":
            # Retro-Webseite und Monitor im Gang (direkt über 192.168.1.23:8099, Firewall lässt nur den Monitor-Pi zu)
            if self.host_name() not in ("home.biber.solar", "192.168.1.23"):
                return self.send_error(404)
            return self.send_json(hue.bericht())
        if path == "/api/lautsprecher":
            if self.host_name() not in ("home.biber.solar", "192.168.1.23"):   # Retro-Webseite und Monitor im Gang
                return self.send_error(404)
            return self.send_json(lautsprecher.bericht())
        if path == "/api/monitor":
            if self.host_name() not in ("home.biber.solar", "192.168.1.23"):   # Retro-Webseite und Monitor im Gang
                return self.send_error(404)
            q = parse_qs(urlsplit(self.path).query) if self.client_address[0] in MONITOR_PI else {}
            return self.send_json(logstrom.bericht(q.get("ist", [None])[0], q.get("bs", [None])[0]))
        if path == "/api/webstatistik":
            if self.host_name() != "home.biber.solar":      # nur in der Retro-Webseite
                return self.send_error(404)
            try:
                with open(WEBSTATISTIK_FILE, encoding="utf-8") as f:
                    return self.send_json(json.load(f))
            except (OSError, ValueError):
                return self.send_json({})
        if path == "/api/netzwerk":
            if self.host_name() != "home.biber.solar" and self.client_address[0] not in MONITOR_PI + ("127.0.0.1",):   # Retro, Monitor im Gang, push.py
                return self.send_error(404)
            return self.send_json(netzwerk.bericht())
        if path == "/api/klingel":
            if self.host_name() != "home.biber.solar":      # nur in der Retro-Webseite
                return self.send_error(404)
            return self.send_json(klingel.bericht())
        if path == "/api/fernsehen":
            if self.host_name() != "home.biber.solar":      # nur in der Retro-Webseite
                return self.send_error(404)
            return self.send_json(fernsehen.bericht())
        if path == "/api/logstrom":
            if self.client_address[0] not in MONITOR_PI + ("127.0.0.1",):
                return self.send_error(404)
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.flush()
            self.close_connection = True

            def schreiben(b):
                self.wfile.write(b)
                self.wfile.flush()
            return logstrom.strom(schreiben)
        if path == "/api/sicherheit":
            if self.host_name() != "home.biber.solar":      # nur in der Retro-Webseite
                return self.send_error(404)
            return self.send_json(reserve.sicherheit())
        if path == "/api/heizung":
            with lock:
                return self.send_json(zustand.heizung.report())
        if path == "/api/kuehlschrank":
            k = zustand.kuehlschrank
            return self.send_json({**k, "offen_s": round(time.time() - k["seit"]) if k["tuer"] == "offen" else 0})
        if path == "/api/steuerung":
            with lock:
                return self.send_json(zustand.steuerung.report(state["status"], state["modbus"]))
        if path == "/api/einspeisung":
            return self.send_json(einspeise_plan())
        if path == "/api/abregelung":
            return self.send_json(abregelung())
        if path == "/api/prognose":
            with lock:
                return self.send_json(state["prognose"] or {"startet": True})
        if path == "/api/archiv":
            return self.send_archiv()
        if path == "/api/history":
            with lock:
                h = list(history)
            # Lücke seit dem letzten Neustart mit 10-Minuten-Werten aus dem Archiv füllen
            jetzt = datetime.now()
            ab = (jetzt - timedelta(hours=24)).isoformat(timespec="minutes")
            bis = h[0]["zeit"][:16] if h else jetzt.isoformat(timespec="minutes")
            alt = [{"zeit": r["zeit"], "dauer_min": 10,
                    "pv_w": round(r["pv_kwh"] * 3.6e6 / r["sekunden"]),
                    "verbrauch_w": round(r["verbrauch_kwh"] * 3.6e6 / r["sekunden"]),
                    "netz_w": round((r["bezug_kwh"] - r["einspeisung_kwh"]) * 3.6e6 / r["sekunden"]),
                    "kosten_chf_h": round(r["kosten_chf"] * 3600 / r["sekunden"], 4),
                    "erloes_chf_h": round(r["erloes_chf"] * 3600 / r["sekunden"], 4)}
                   for r in zustand.archiv.lesen((jetzt - timedelta(hours=24)).date(), jetzt.date())
                   if ab <= r["zeit"] < bis and r["sekunden"] and r["sekunden"] >= 60]
            return self.send_json(alt + h)
        if path == "/api/push":
            return self.send_json({"schluessel": push_schluessel(), "themen": PUSH_THEMEN})
        return super().do_GET()

    def eigene_herkunft(self):
        """Schutz gegen gefälschte Anfragen fremder Webseiten (CSRF). Bei home.biber.solar schickt der Browser das
        gespeicherte Passwort auch bei Formularen mit, die eine fremde Seite heimlich absendet. Darum gilt für jeden
        Befehl: Format JSON (fremde Seiten können JSON nur nach einer Rückfrage senden, die homi nie erlaubt) und –
        wenn der Browser es mitschickt – Herkunft = diese Seite. Home Assistant (lokal) schickt JSON ohne Origin."""
        if not (self.headers.get("Content-Type") or "").lower().startswith("application/json"):
            return False
        host = (self.headers.get("Host") or "").lower()
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() != f"https://{host}":
            return False
        return (self.headers.get("Sec-Fetch-Site") or "same-origin").lower() in ("same-origin", "none")

    def do_POST(self):
        """App-Push: {"aktion": "anmelden"|"abmelden"|"lesen"|"test", "abo": PushSubscription, "themen": [...]}"""
        if self.path in ("/api/steuerung", "/api/geraete", "/api/heizung", "/api/kuehlschrank", "/api/reserve", "/api/monitor", "/api/klingel", "/api/netzwerk", "/api/fernsehen", "/api/push") and not self.eigene_herkunft():
            print(f"Abgewiesen (fremde Herkunft): {self.path} Origin={self.headers.get('Origin')} "
                  f"Sec-Fetch-Site={self.headers.get('Sec-Fetch-Site')} Content-Type={self.headers.get('Content-Type')}", flush=True)
            return self.send_error(403)
        if self.path == "/api/steuerung":
            return self.post_steuerung()
        if self.path == "/api/geraete":
            return self.post_geraete()
        if self.path == "/api/heizung":
            return self.post_heizung()
        if self.path == "/api/kuehlschrank":
            return self.post_kuehlschrank()
        if self.path == "/api/reserve":
            return self.post_reserve()
        if self.path == "/api/monitor":
            return self.post_monitor()
        if self.path == "/api/netzwerk":
            return self.post_netzwerk()
        if self.path == "/api/klingel":
            return self.post_klingel()
        if self.path == "/api/fernsehen":
            return self.post_fernsehen()
        if self.path != "/api/push":
            return self.send_error(405)
        try:
            laenge = int(self.headers.get("Content-Length", "0"))
            if not 0 < laenge <= 4096:
                raise ValueError
            d = json.loads(self.rfile.read(laenge))
            abo, aktion = d["abo"], d["aktion"]
            endpoint = abo["endpoint"]
            teile = urlsplit(endpoint)
            if teile.scheme != "https" or not PUSH_HOSTS.match(teile.hostname or "") or len(endpoint) > 1024:
                raise ValueError
            datei = os.path.join(PUSH_DIR, "abos", hashlib.sha256(endpoint.encode()).hexdigest()[:32] + ".json")
            if aktion == "anmelden":
                keys = {k: str(abo["keys"][k]) for k in ("p256dh", "auth")}
                if not all(re.fullmatch(r"[A-Za-z0-9_-]{16,200}={0,2}", v) for v in keys.values()):
                    raise ValueError
                themen = [t for t in d.get("themen", PUSH_THEMEN) if t in PUSH_THEMEN]
                alt = push_lesen(datei)
                neu = {"endpoint": endpoint, "keys": keys, "themen": themen,
                       "geraet": str(self.headers.get("User-Agent", ""))[:200],
                       "seit": alt.get("seit") or datetime.now().isoformat(timespec="seconds")}
                push_schreiben(datei, neu)
                return self.send_json({"ok": True, "themen": themen})
            if aktion == "abmelden":
                if os.path.exists(datei):
                    os.remove(datei)
                return self.send_json({"ok": True})
            if aktion == "lesen":
                return self.send_json({"angemeldet": os.path.exists(datei), "themen": push_lesen(datei).get("themen", [])})
            if aktion == "test" and os.path.exists(datei):
                # push.py (Pfad-Unit homi-push-test) schickt sofort eine Testnachricht an genau dieses Gerät
                push_schreiben(os.path.join(PUSH_DIR, "test", os.path.basename(datei)), {"abo": os.path.basename(datei)})
                return self.send_json({"ok": True})
            raise ValueError
        except (KeyError, TypeError, ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Push-Abo:", e, flush=True)
            return self.send_error(503)

    def send_archiv(self):
        q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
        aufl = q.get("aufloesung", "tag")
        grenzen = {"10min": 31, "stunde": 92, "tag": 800, "monat": ARCHIV_TAGE + 31, "jahr": ARCHIV_TAGE + 31}
        try:
            bis = date.fromisoformat(q.get("bis", date.today().isoformat()))
            von = date.fromisoformat(q.get("von", (bis - timedelta(days=6)).isoformat()))
            if aufl not in grenzen or von > bis or (bis - von).days > grenzen[aufl]:
                raise ValueError
        except ValueError:
            self.send_response(400)
            self.end_headers()
            return
        rows = zustand.archiv.lesen(von, bis)
        erste = rows[0]["zeit"] if rows else None
        return self.send_json({"von": von.isoformat(), "bis": bis.isoformat(), "aufloesung": aufl,
                               "erste_daten": erste, "leg_bis": leg_stand(), **archiv_aggregat(rows, aufl)})

    def schalt_von(self):
        """Wer darf schalten? Nur über nginx mit Anmeldung (home.biber.solar: Passwort, biber.homi.solar: Login) oder
        von Home Assistant auf dem NUC (127.0.0.1) – nicht direkt aus dem LAN (Port 8099 ist dort offen, z. B. für
        Gäste-Geräte). Gibt die Quelle zurück oder None."""
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        ip = self.client_address[0]
        von = {"home.biber.solar": "Retro", "biber.homi.solar": "App"}.get(host)
        if ip.startswith("127.") and host in ("127.0.0.1", "localhost"):
            return "Home Assistant"
        return von if ip.startswith("172.18.") else None

    def json_body(self):
        laenge = int(self.headers.get("Content-Length", "0"))
        if not 0 < laenge <= 256:
            raise ValueError
        return json.loads(self.rfile.read(laenge))

    def post_geraete(self):
        """Steckdose schalten: {"id": "laden-mobil", "modus": "auto"|"ein"|"aus"}."""
        von = self.schalt_von()
        if not von:
            return self.send_error(403)
        try:
            d = self.json_body()
            with lock:
                zustand.geraete.setzen(str(d["id"]), d["modus"], von)
                antwort = zustand.geraete.report()
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.send_error(400)
        print(f"Gerät: {d} von {von}", flush=True)
        return self.send_json(antwort)

    def post_heizung(self):
        """Kuschel-Knopf: {"kuscheln": true|false} (Berechtigung: schalt_von)."""
        von = self.schalt_von()
        if not von:
            return self.send_error(403)
        try:
            d = self.json_body()
            if d.get("kuscheln") not in (True, False):
                raise ValueError
            with lock:
                zustand.heizung.kuscheln(d["kuscheln"], von)
                antwort = zustand.heizung.report()
        except (ValueError, AttributeError):
            return self.send_error(400)
        print(f"Heizung: {d} von {von}", flush=True)
        return self.send_json(antwort)

    def host_name(self):
        return (self.headers.get("Host") or "").split(":")[0].lower()

    def post_reserve(self):
        """Knopf «Reserve Server On»: {"dauerhaft": true|false} – nur Retro (home.biber.solar, mit Passwort)."""
        if self.schalt_von() != "Retro":
            return self.send_error(403)
        try:
            d = self.json_body()
            if d.get("dauerhaft") not in (True, False):
                raise ValueError
            antwort = reserve.setzen(d["dauerhaft"], "Retro")
        except (ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Reserve:", e, flush=True)
            return self.send_error(503)
        print(f"Reserve: {d}", flush=True)
        return self.send_json(antwort)

    def post_monitor(self):
        """Gang-Monitor: {"anzeige": "haus"|"logstalgia"|"kalender"} und/oder {"nur_bewegung": true|false} – nur Retro (mit Passwort)."""
        if self.schalt_von() != "Retro":
            return self.send_error(403)
        try:
            body = self.json_body()
            antwort = logstrom.setzen(body.get("anzeige"), "Retro", body.get("nur_bewegung"))
        except (ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Monitor:", e, flush=True)
            return self.send_error(503)
        print(f"Monitor: {antwort['anzeige']}, nur bei Bewegung: {antwort['nur_bewegung']}", flush=True)
        return self.send_json(antwort)

    def post_netzwerk(self):
        """Handy/Tablet einem Bewohner zuordnen: {"mac": "…", "bewohner": "papa"|"junge"|"girly"|"holzhacker"|null} – nur Retro."""
        if self.schalt_von() != "Retro":
            return self.send_error(403)
        try:
            body = self.json_body()
            antwort = netzwerk.zuordnen(body.get("mac"), body.get("bewohner"))
        except (ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Netzwerk:", e, flush=True)
            return self.send_error(503)
        print(f"Netzwerk: {body.get('mac')} → {body.get('bewohner')}", flush=True)
        return self.send_json(antwort)

    def post_fernsehen(self):
        """Schalter «Fernsehluege»: {"an": true} = Netflix/YouTube erlaubt, {"an": false} = gesperrt – nur Retro."""
        if self.schalt_von() != "Retro":
            return self.send_error(403)
        try:
            d = self.json_body()
            if d.get("an") not in (True, False):
                raise ValueError
            antwort = fernsehen.setzen(d["an"])
        except (ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Fernsehluege:", e, flush=True)
            return self.send_error(503)
        print(f"Fernsehluege: {'an' if d['an'] else 'aus (Netflix/YouTube gesperrt)'}", flush=True)
        return self.send_json(antwort)

    def post_klingel(self):
        """Ladenglocke ein/aus: {"an": true|false} – nur Retro (home.biber.solar, mit Passwort)."""
        if self.schalt_von() != "Retro":
            return self.send_error(403)
        try:
            d = self.json_body()
            if d.get("an") not in (True, False):
                raise ValueError
            antwort = klingel.setzen(d["an"], "Retro")
        except (ValueError, AttributeError):
            return self.send_error(400)
        except OSError as e:
            print("Klingel:", e, flush=True)
            return self.send_error(503)
        print(f"Klingel: {'an' if d['an'] else 'aus'}", flush=True)
        return self.send_json(antwort)

    def post_kuehlschrank(self):
        """Tür des Kühlschranks: {"tuer": "offen"|"zu"} – nur von Home Assistant (LG ThinQ), nicht über die Webseiten.
        Die Push-Warnung (Tür länger als 2 min offen) schickt push.py kuehlschrank (Timer, jede Minute)."""
        if self.schalt_von() != "Home Assistant":
            return self.send_error(403)
        try:
            tuer = self.json_body().get("tuer")
            if tuer not in ("offen", "zu"):
                raise ValueError
        except (ValueError, AttributeError):
            return self.send_error(400)
        k = zustand.kuehlschrank
        if k["tuer"] != tuer:
            k.update(tuer=tuer, seit=time.time())
            print(f"Kühlschrank: Tür {tuer}", flush=True)
        return self.send_json(k)

    def post_steuerung(self):
        """Wechselrichter-Schalter: {"wr": "ein"|"aus"} und/oder {"regel": true|false} (Berechtigung: schalt_von)."""
        von = self.schalt_von()
        if not von:
            return self.send_error(403)
        try:
            d = self.json_body()
            wr, regel = d.get("wr"), d.get("regel")
            if wr not in (None, "ein", "aus") or regel not in (None, True, False) or (wr is None and regel is None):
                raise ValueError
        except (ValueError, AttributeError):
            return self.send_error(400)
        with lock:
            zustand.steuerung.schalten(wr=wr, regel=regel, von=von)
            antwort = zustand.steuerung.report(state["status"], state["modbus"])
        print(f"Steuerung: {d} von {von}", flush=True)
        return self.send_json(antwort)

    def list_directory(self, path):
        self.send_error(404)

    def log_message(self, *args):
        pass

if __name__ == "__main__":
    zustand.speicher_sim = SpeicherSimulation(SPEICHER_FILE)
    zustand.archiv = Archiv(ARCHIV_DIR)
    zustand.steuerung = Steuerung(STEUERUNG_FILE)
    threading.Thread(target=poll_verguetung, daemon=True).start()
    threading.Thread(target=regeln, daemon=True).start()
    zustand.geraete = geraete_starten(GERAETE_FILE)
    zustand.heizung = heizung_starten(HEIZUNG_FILE)
    threading.Thread(target=poll_boerse, daemon=True).start()
    threading.Thread(target=poll_leg, daemon=True).start()        # LEG: täglicher Abruf der UpGrid-Messdaten
    threading.Thread(target=poll_prognose, daemon=True).start()
    threading.Thread(target=poll, daemon=True).start()
    threading.Thread(target=netzwerk.poll, daemon=True).start()
    logstrom.starten()
    ThreadingHTTPServer(("0.0.0.0", PORT), partial(Handler, directory=WWW)).serve_forever()
