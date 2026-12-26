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
import csv
import glob
import os
from collections import defaultdict

from .konfig import TARIF_CFG, load_json
from .tarif import year_value
from .verguetung import rmp_bfe, verguetung

LEG_DIR = os.environ.get("LEG_DIR", "/data/leg")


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
    return {"aktiv": bool(zeilen), "ab": lc.get("ab"), "monate": zeilen,
            "summe": {k: round(v, 2) for k, v in summe.items()},
            "quelle": "UpGrid SDAT-Export (Viertelstunden), Preise upgrid.ch/de/leg-pricing, GWS-Rückliefertarif"}
