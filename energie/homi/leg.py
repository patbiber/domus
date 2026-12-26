"""Lokale Elektrizitätsgemeinschaft (LEG, UpGrid): wie viel Strom über die LEG läuft und was das bringt.

Quelle: SDAT-Export aus dem UpGrid-Portal (app.upgrid.ch → Standort → «Download SDAT data»), CSV mit Viertelstunden
pro Zähler: reading_type consumption|production, energy_series community_share (über die LEG) | grid_share (Netz) |
meter_total. Die Dateien liegen in /data/leg/*.csv (energie/data/leg, nicht im Repo); doppelte Zeitpunkte aus
überlappenden Exporten zählen nur einmal.

Rechnung pro kWh (Preise aus tarif.json → leg, Rückliefertarif GWS aus tarif.json → rueckliefer, Sommer = April–Sept.):
- Einspeisung an die LEG: Erlös LEG-Preis − UpGrid-Gebühr statt GWS-Rückliefertarif → Vorteil = Differenz
  (im Winter kann sie negativ sein: GWS zahlt 15 Rp., die LEG 13.62 Rp.).
  Zweiter Vergleich (gws_modell «referenzmarkt»): Netzbetreiber zahlt den Referenz-Marktpreis PV des Quartals (BFE,
  für das laufende Quartal Schätzung homi aus homi/verguetung.py), mindestens die Minimalvergütung (6 Rp. bis 30 kW).
- Bezug aus der LEG: LEG-Preis statt GWS-Energiepreis (laut Vertrag höchstens gleich hoch, hier als gleich angenommen)
  plus 20 % Rabatt auf das Netzentgelt → Vorteil = netzrabatt. Kommt der LEG-Strom von der eigenen Anlage (zweiter
  Zähler im Haus), fliesst der LEG-Preis an Patrick zurück; das steckt im Einspeiseteil.
"""
import base64
import csv
import glob
import json
import os
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta

from .konfig import TARIF_CFG, load_json
from .tarif import year_value
from .verguetung import rmp_bfe, verguetung

LEG_DIR = os.environ.get("LEG_DIR", "/data/leg")

# Täglicher Abruf (seit 26.12.2026): Anmeldung wie im Portal über Supabase (Passwort-Login an assets.upgrid.ch, der
# öffentliche «anon»-Schlüssel steht im Code der Portal-Seite), danach Cookie sb-assets-auth-token = "base64-" +
# Sitzung als JSON und GET app.upgrid.ch/api/sites/<site>/sdat-export?from=&to= (CSV). Zugang in
# energie/secrets/upgrid-benutzer.txt und upgrid-passwort.txt (nicht im Repo, im Container /secrets).
UPGRID_AUTH = "https://assets.upgrid.ch/auth/v1/token?grant_type=password"
UPGRID_EXPORT = "https://app.upgrid.ch/api/sites/{site}/sdat-export?from={von}&to={bis}"
UPGRID_ANON = ("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd1cmZjeXd4bnpreWZueHdnYXhtIiwicm9s"
               "ZSI6ImFub24iLCJpYXQiOjE3Mzg5NjUzODgsImV4cCI6MjA1NDU0MTM4OH0.4rTegKCnNr5MiZuGuTkqixWc9POk7_AMJON470E-XO0")
SECRETS = os.environ.get("SECRETS_DIR", "/secrets")
ABRUF_STUNDE = 7                  # UpGrid hat die Werte des Vortags am Morgen (Verzug ca. 1 Tag)
abruf_status = {"zuletzt": None, "ok": None, "fehler": None, "dateien": []}


def _geheim(name):
    with open(os.path.join(SECRETS, name), encoding="utf-8") as f:
        return f.read().strip()


def anmelden():
    req = urllib.request.Request(UPGRID_AUTH, method="POST", data=json.dumps(
        {"email": _geheim("upgrid-benutzer.txt"), "password": _geheim("upgrid-passwort.txt")}).encode(),
        headers={"apikey": UPGRID_ANON, "Authorization": "Bearer " + UPGRID_ANON,
                 "Content-Type": "application/json", "User-Agent": "homi"})
    with urllib.request.urlopen(req, timeout=20) as r:
        sitzung = json.load(r)
    return "base64-" + base64.urlsafe_b64encode(json.dumps(sitzung, separators=(",", ":")).encode()).decode().rstrip("=")


def export(cookie, site, von, bis):
    req = urllib.request.Request(UPGRID_EXPORT.format(site=site, von=von.isoformat(), bis=bis.isoformat()),
                                 headers={"Cookie": "sb-assets-auth-token=" + cookie, "User-Agent": "homi"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode("utf-8-sig")


def abrufen(heute=None):
    """Holt jeden Monat seit leg.ab, für den noch keine Datei da ist, und immer den laufenden und den Vormonat neu
    (UpGrid korrigiert Werte nachträglich). Datei je Monat: /data/leg/sdat-JJJJ-MM.csv."""
    lc = load_json(TARIF_CFG).get("leg") or {}
    site = lc.get("site")
    if not site:
        raise ValueError("leg.site fehlt in tarif.json")
    heute = heute or date.today()
    os.makedirs(LEG_DIR, exist_ok=True)
    cookie, geholt = None, []
    m = date.fromisoformat(lc.get("ab", heute.replace(day=1).isoformat())).replace(day=1)
    vormonat = (heute.replace(day=1) - timedelta(days=1)).replace(day=1)
    while m <= heute:
        naechst = (m + timedelta(days=32)).replace(day=1)
        datei = os.path.join(LEG_DIR, f"sdat-{m:%Y-%m}.csv")
        if m >= vormonat or not os.path.exists(datei):
            cookie = cookie or anmelden()
            text = export(cookie, site, m, min(naechst - timedelta(days=1), heute))
            if text.count("\n") > 1:                     # nur Kopfzeile: noch keine Werte, nichts schreiben
                tmp = datei + ".neu"
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(text)
                os.replace(tmp, datei)
                geholt.append(os.path.basename(datei))
        m = naechst
    return geholt


def poll_leg():
    """Beim Start und danach täglich um ABRUF_STUNDE; bei Fehlern nach einer Stunde erneut."""
    while True:
        try:
            dateien = abrufen()
            abruf_status.update(zuletzt=datetime.now().isoformat(timespec="minutes"), ok=True, fehler=None, dateien=dateien)
            jetzt = datetime.now()
            morgen = (jetzt + timedelta(days=1)).replace(hour=ABRUF_STUNDE, minute=5, second=0, microsecond=0)
            warten = (morgen - jetzt).total_seconds()
        except (OSError, ValueError, urllib.error.URLError) as e:   # Passwort falsch, UpGrid weg, Datei fehlt …
            print("LEG-Abruf:", e, flush=True)
            abruf_status.update(zuletzt=datetime.now().isoformat(timespec="minutes"), ok=False, fehler=str(e)[:200])
            warten = 3600
        time.sleep(warten)


def lesen(ordner=LEG_DIR):
    """{(zähler, utc, art, reihe): kWh} aus allen Exporten; spätere Dateien überschreiben frühere."""
    werte = {}
    for datei in sorted(glob.glob(os.path.join(ordner, "*.csv")), key=os.path.getmtime):
        with open(datei, encoding="utf-8-sig", newline="") as f:
            for z in csv.DictReader(f):
                try:
                    werte[(z["meter"], z["timestamp_utc"], z["reading_type"], z["energy_series"])] = \
                        (z["timestamp_local"], float(z["value_kwh"] or 0))
                except (KeyError, ValueError):
                    continue
    return werte


def monate(werte):
    """{JJJJ-MM: {ein_leg, ein_netz, bezug_leg, bezug_netz, tage}} in kWh."""
    m = defaultdict(lambda: defaultdict(float))
    tage = defaultdict(set)
    feld = {("production", "community_share"): "ein_leg", ("production", "grid_share"): "ein_netz",
            ("consumption", "community_share"): "bezug_leg", ("consumption", "grid_share"): "bezug_netz"}
    for (_, _, art, reihe), (lokal, kwh) in werte.items():
        f = feld.get((art, reihe))
        if f:
            m[lokal[:7]][f] += kwh
            tage[lokal[:7]].add(lokal[:10])
    return {k: dict(v, tage=len(tage[k])) for k, v in sorted(m.items())}


def leg():
    cfg = load_json(TARIF_CFG)
    lc = cfg.get("leg")
    if not lc:
        return {"aktiv": False, "grund": "keine LEG in tarif.json"}
    zeilen, summe = [], defaultdict(float)
    try:
        v = verguetung() or {}
    except (AttributeError, OSError, ValueError, KeyError):   # Archiv noch nicht bereit: nur BFE-Werte
        v = {}
    rmp = dict(rmp_bfe().get("quartal", {}))
    rmp_quelle = {q: "offiziell (BFE)" for q in rmp}
    for q in v.get("quartale", []):
        if q.get("rmp_rp") is not None and q["quartal"] not in rmp:
            rmp[q["quartal"]], rmp_quelle[q["quartal"]] = q["rmp_rp"], q.get("rmp_quelle", "")
    minimal = (v.get("minimal_rp") or 6.0) / 100
    for monat, w in monate(lesen()).items():
        jahr, mon = int(monat[:4]), int(monat[5:])
        p = year_value(lc["jahre"], jahr)
        rueck = year_value(cfg["rueckliefer"], jahr)
        quartal = f"{jahr}-Q{(mon - 1) // 3 + 1}"
        r = rmp.get(quartal)
        gws_rmp = max(r / 100, minimal) if r is not None else None
        if rueck.get("modell") == "referenzmarkt":           # ab 2027 GWS: RMP, mind. Minimalvergütung (+ HKN)
            hkn = rueck.get("hkn", 0) if rueck.get("hkn_an_gws") else 0
            gws = (gws_rmp if gws_rmp is not None else rueck.get("minimal", 0)) + hkn
        else:
            gws = rueck["sommer"] if 4 <= mon <= 9 else rueck["winter"]
        netto = p["preis"] - p["gebuehr"]
        v_ein = w.get("ein_leg", 0) * (netto - gws)
        v_ein_rmp = w.get("ein_leg", 0) * (netto - gws_rmp) if gws_rmp is not None else None
        v_bez = w.get("bezug_leg", 0) * p["netzrabatt"]
        ein = w.get("ein_leg", 0) + w.get("ein_netz", 0)
        z = {"monat": monat, "tage": w["tage"],
             "einspeisung_kwh": round(ein, 1), "an_leg_kwh": round(w.get("ein_leg", 0), 1),
             "ins_netz_kwh": round(w.get("ein_netz", 0), 1),
             "leg_anteil_pct": round(100 * w.get("ein_leg", 0) / ein, 1) if ein else None,
             "bezug_leg_kwh": round(w.get("bezug_leg", 0), 1), "bezug_netz_kwh": round(w.get("bezug_netz", 0), 1),
             "leg_rp": round(netto * 100, 2), "gws_rp": round(gws * 100, 2),
             "vorteil_einspeisung_chf": round(v_ein, 2), "vorteil_bezug_chf": round(v_bez, 2),
             "vorteil_chf": round(v_ein + v_bez, 2),
             "rmp": {"quartal": quartal, "gws_rp": round(gws_rmp * 100, 2) if gws_rmp is not None else None,
                     "quelle": rmp_quelle.get(quartal, "keine Daten"),
                     "vorteil_chf": round(v_ein_rmp + v_bez, 2) if v_ein_rmp is not None else None}}
        zeilen.append(z)
        for k in ("einspeisung_kwh", "an_leg_kwh", "ins_netz_kwh", "bezug_leg_kwh", "vorteil_chf"):
            summe[k] += z[k]
        if z["rmp"]["vorteil_chf"] is not None:
            summe["vorteil_rmp_chf"] += z["rmp"]["vorteil_chf"]
    return {"aktiv": bool(zeilen), "ab": lc.get("ab"), "monate": zeilen, "abruf": abruf_status,
            "summe": {k: round(v, 2) for k, v in summe.items()},
            "quelle": "UpGrid SDAT-Export (Viertelstunden), Preise upgrid.ch/de/leg-pricing, GWS-Rückliefertarif"}
