#!/usr/bin/env python3
"""Strompreise je Gemeinde für den Solarcheck (mypv.biber.solar) aus der ElCom-Strompreis-API.

Die ElCom-API (GraphQL) lässt Browser nicht direkt zu (Vorabfrage OPTIONS → 400), darum holt der NUC die Preise
einmal pro Woche für alle Gemeinden und legt sie als statische Datei ab: www/daten/strompreise.json
(Laufzeit-Datei, nicht im Git). Kategorie H4 = Haushalt mit 4 500 kWh/Jahr (5-Zimmer-Wohnung mit Elektroherd und
Tumbler, ohne Elektroboiler) – die übliche Vergleichsgrösse der ElCom.

Format: {"stand": "JJJJ-MM-TT", "kategorie": "H4", "jahre": ["2027", "2026"],
         "g": {"<BFS-Nr>": {"2027": [[EW, gesamt, energie, netz, abgaben, netzzuschlag], …], …}}}
Preise in Rp./kWh wie bei der ElCom; liefert ein EW zwei Werte (zwei Produkte), bleibt der höhere (Standard).

Dazu die Referenz-Marktpreise Photovoltaik je Quartal (BFE, Open Data, Art. 15 EnFV) für die Einspeisevergütung:
www/daten/rmp.json = {"stand", "jahr": letztes vollständiges Jahr, "q": [Q1..Q4 in Rp./kWh]}. Das BFE veröffentlicht
ein Quartal bis zum 10. Arbeitstag danach – Q4 also Mitte Januar; der Wochenlauf übernimmt das neue Jahr von selbst."""
import csv
import datetime
import io
import json
import os
import sys
import urllib.request

API = "https://www.strompreis.elcom.admin.ch/api/graphql"
ZIEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "www", "daten", "strompreise.json")
FELDER = ("total", "energy", "gridusage", "charge", "aidfee")
RMP_CSV = "https://www.bfe-ogd.ch/ogd60_rmp_quartalspreise.csv"
RMP_ZIEL = os.path.join(os.path.dirname(ZIEL), "rmp.json")


def rmp():
    """Letztes Jahr mit allen vier Quartalen; Preis PV in CHF/MWh → Rp./kWh (÷ 10)."""
    req = urllib.request.Request(RMP_CSV, headers={"User-Agent": "mypv-solarcheck"})
    with urllib.request.urlopen(req, timeout=60) as r:
        zeilen = list(csv.DictReader(io.TextIOWrapper(r, encoding="utf-8-sig")))
    jahre = {}
    for z in zeilen:
        jahre.setdefault(z["Year"], {})[z["Period"]] = round(float(z["Price_pv_CHF_MWh"]) / 10, 3)
    voll = sorted(j for j, q in jahre.items() if all(f"Q{i}" in q for i in range(1, 5)))
    if not voll:
        raise RuntimeError("keine vollständigen Jahre in der RMP-Datei")
    j = voll[-1]
    os.makedirs(os.path.dirname(RMP_ZIEL), exist_ok=True)
    tmp = RMP_ZIEL + ".neu"
    with open(tmp, "w") as f:
        json.dump({"stand": datetime.date.today().isoformat(), "jahr": int(j),
                   "q": [jahre[j][f"Q{i}"] for i in range(1, 5)], "quelle": RMP_CSV}, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, RMP_ZIEL)
    print(f"Referenz-Marktpreise PV {j}: {[jahre[j][f'Q{i}'] for i in range(1, 5)]} Rp./kWh → {RMP_ZIEL}")


def holen(jahr):
    q = ('{ observations(locale:"de", filters:{period:["%s"], category:["H4"]}) { ... on OperatorObservation { '
         'period municipality operator operatorLabel category %s } } }'
         % (jahr, " ".join(f"{f}: value(priceComponent: {f})" for f in FELDER)))
    req = urllib.request.Request(API, data=json.dumps({"query": q}).encode(),
                                 headers={"Content-Type": "application/json", "User-Agent": "mypv-solarcheck"})
    with urllib.request.urlopen(req, timeout=60) as r:
        d = json.load(r)
    if "errors" in d:
        raise RuntimeError(d["errors"])
    return d["data"]["observations"]


def main():
    try:
        rmp()
    except Exception as e:                      # Einspeisepreise dürfen die Strompreise nicht blockieren
        print(f"Referenz-Marktpreise nicht aktualisiert: {e}", file=sys.stderr)
    heute = datetime.date.today()
    jahre, g = [], {}
    for jahr in (str(heute.year + 1), str(heute.year), str(heute.year - 1)):
        obs = holen(jahr)
        if not obs:
            continue
        jahre.append(jahr)
        je = {}
        for o in obs:
            zeile = [o["operatorLabel"]] + [round(o[f], 3) if o[f] is not None else None for f in FELDER]
            k = (o["municipality"], o["operator"])
            if k not in je or (zeile[1] or 0) > (je[k][1] or 0):
                je[k] = zeile
        for (gem, _), zeile in je.items():
            g.setdefault(gem, {}).setdefault(jahr, []).append(zeile)
        if len(jahre) == 2:
            break
    if not jahre or len(g) < 1500:
        sys.exit(f"zu wenig Daten von der ElCom ({len(g)} Gemeinden) – alte Datei bleibt")
    os.makedirs(os.path.dirname(ZIEL), exist_ok=True)
    tmp = ZIEL + ".neu"
    with open(tmp, "w") as f:
        json.dump({"stand": heute.isoformat(), "kategorie": "H4", "jahre": jahre, "g": g}, f,
                  ensure_ascii=False, separators=(",", ":"))
    os.chmod(tmp, 0o644)
    os.replace(tmp, ZIEL)
    print(f"Strompreise {', '.join(jahre)}: {len(g)} Gemeinden → {ZIEL}")


if __name__ == "__main__":
    main()
