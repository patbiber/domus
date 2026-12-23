#!/usr/bin/env python3
"""swissBUILDINGS3D 3.0 (swisstopo) für den 3D-Entwurf des Solarchecks aufbereiten.

Läuft im GDAL-Container (siehe aufbereiten.sh). Holt über die STAC-API von swisstopo die neueste Kachel jedes
Kartenblatts im Umkreis RADIUS_KM um ZENTRUM (Standard: 60 km um Bubikon, seit 22.12.2026; vorher 30 km), lädt die File-Geodatabase, liest die
Dächer (Layer «Roof», TIN = Dreiecke) mit Geländehöhe (Layer «Building_solid», verknüpft über GEBAEUDEEINHEIT) und
schreibt sie in 1-km-Kacheln: daten/3d/<E_km>_<N_km>.json (E_km/N_km = LV95-Koordinate // 1000).

Format je Kachel: {"o": [E0, N0], "b": [[egid, boden_dm, [x,y,z, x,y,z, x,y,z, …]], …]}
  - Koordinaten in Dezimetern, x/y relativ zum Kachel-Ursprung (E0, N0 in m), z absolut (m ü. M. × 10)
  - je drei Punkte ein Dreieck des Dachs; Wände zeichnet die Seite selbst (Dachrand bis Boden)
  - egid 0 = ohne EGID (Nebengebäude); boden = Geländepunkt des Gebäudes
Rohdaten (ZIP) bleiben in sb3d/zip/ (nicht im Git), damit ein neuer Lauf nur Neues lädt."""
import json
import math
import os
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from collections import defaultdict

from osgeo import ogr

ogr.UseExceptions()
STAC = "https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissbuildings3d_3_0/items"
ZENTRUM = (8.8058, 47.2699)      # Bubikon (lon, lat)
RADIUS_KM = float(os.environ.get("RADIUS_KM", 60))
HIER = os.path.dirname(os.path.abspath(__file__))
ZIP = os.path.join(HIER, "zip")
ZIEL = os.path.join(HIER, "..", "daten", "3d")


def kacheln():
    lon0, lat0 = ZENTRUM
    dlat, dlon = RADIUS_KM / 111.0, RADIUS_KM / (111.32 * math.cos(math.radians(lat0)))
    url = f"{STAC}?bbox={lon0 - dlon},{lat0 - dlat},{lon0 + dlon},{lat0 + dlat}&limit=100"
    neu = {}
    while url:
        with urllib.request.urlopen(url, timeout=120) as r:
            d = json.load(r)
        for i in d["features"]:
            teile = i["id"].split("_")              # swissbuildings3d_3_0_<jahr>_<blatt>
            if len(teile) < 5:
                continue                            # ganze Schweiz in einer Datei – nicht gebraucht
            jahr, blatt = teile[3], teile[4]
            b = i["bbox"]
            cx, cy = min(max(lon0, b[0]), b[2]), min(max(lat0, b[1]), b[3])
            if math.hypot((cx - lon0) * 111.32 * math.cos(math.radians(lat0)), (cy - lat0) * 111.0) > RADIUS_KM:
                continue
            gdb = [a["href"] for a in i["assets"].values() if a["href"].endswith(".gdb.zip")]
            if gdb and (blatt not in neu or jahr > neu[blatt][0]):
                neu[blatt] = (jahr, gdb[0])
        url = next((l["href"] for l in d["links"] if l["rel"] == "next"), None)
    return neu


def laden(href):
    os.makedirs(ZIP, exist_ok=True)
    datei = os.path.join(ZIP, os.path.basename(href))
    if not os.path.exists(datei):
        tmp = datei + ".teil"
        with urllib.request.urlopen(href, timeout=600) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        os.replace(tmp, datei)
    return datei


def feld(f, name):
    """Feldwert oder None, wenn es das Feld in diesem Jahrgang nicht gibt (2022er Blätter: Roof ohne GEBAEUDEEINHEIT)."""
    return f.GetField(name) if f.GetFieldIndex(name) >= 0 else None


def lesen(datei, kach):
    """Dächer eines Kartenblatts in die 1-km-Kacheln einsortieren (nach Schwerpunkt)."""
    with tempfile.TemporaryDirectory() as tmp:
        zipfile.ZipFile(datei).extractall(tmp)
        gdb = next(os.path.join(tmp, n) for n in os.listdir(tmp) if n.endswith(".gdb"))
        ds = ogr.Open(gdb)
        boden = {}
        for f in ds.GetLayerByName("Building_solid"):
            if feld(f, "GELAENDEPUNKT") is not None and feld(f, "GEBAEUDEEINHEIT") is not None:
                boden[feld(f, "GEBAEUDEEINHEIT")] = feld(f, "GELAENDEPUNKT")
        n = 0
        for f in ds.GetLayerByName("Roof"):
            g = f.GetGeometryRef()
            if g is None:
                continue
            pts = []
            for i in range(g.GetGeometryCount()):
                ring = g.GetGeometryRef(i).GetGeometryRef(0)
                p = ring.GetPoints()
                if len(p) >= 3:
                    pts.extend(p[:3])
            if not pts:
                continue
            cx = sum(p[0] for p in pts) / len(pts)
            cy = sum(p[1] for p in pts) / len(pts)
            k = (int(cx // 1000), int(cy // 1000))
            e0, n0 = k[0] * 1000, k[1] * 1000
            zmin = min(p[2] for p in pts)
            b = boden.get(feld(f, "GEBAEUDEEINHEIT"))
            if b is None or b > zmin:
                b = zmin - 3                      # ohne Geländepunkt: eine Etage unter der Traufe
            flach = []
            for x, y, z in pts:
                flach += [round((x - e0) * 10), round((y - n0) * 10), round(z * 10)]
            kach[k][feld(f, "UUID")] = [feld(f, "EGID") or 0, round(b * 10), flach]
            n += 1
    return n


def main():
    liste = kacheln()
    print(f"{len(liste)} Kartenblätter im Umkreis von {RADIUS_KM:g} km", flush=True)
    nur = [b for b in os.environ.get("NUR", "").split(",") if b]
    if nur:                                        # nur diese Blätter nachtragen, in die bestehenden Kacheln einfügen
        return ergaenzen({b: liste[b] for b in nur if b in liste})
    kach = defaultdict(dict)
    for i, (blatt, (jahr, href)) in enumerate(sorted(liste.items()), 1):
        try:
            n = lesen(laden(href), kach)
            print(f"[{i}/{len(liste)}] {blatt} ({jahr}): {n} Dächer", flush=True)
        except Exception as e:
            print(f"[{i}/{len(liste)}] {blatt}: FEHLER {e}", file=sys.stderr, flush=True)
    neu = ZIEL + ".neu"
    shutil.rmtree(neu, ignore_errors=True)
    os.makedirs(neu)
    for (ek, nk), geb in kach.items():
        with open(os.path.join(neu, f"{ek}_{nk}.json"), "w") as f:
            json.dump({"o": [ek * 1000, nk * 1000], "b": list(geb.values())}, f, separators=(",", ":"))
    with open(os.path.join(neu, "info.json"), "w") as f:
        json.dump({"radius_km": RADIUS_KM, "zentrum": ZENTRUM, "kacheln": len(kach),
                   "blaetter": {b: j for b, (j, _) in liste.items()}}, f)
    alt = ZIEL + ".alt"
    shutil.rmtree(alt, ignore_errors=True)
    if os.path.exists(ZIEL):
        os.replace(ZIEL, alt)
    os.replace(neu, ZIEL)
    shutil.rmtree(alt, ignore_errors=True)
    print(f"fertig: {len(kach)} km-Kacheln → {os.path.normpath(ZIEL)}", flush=True)


def ergaenzen(liste):
    """Einzelne Blätter (z. B. nach einem Fehler) nachtragen, ohne alles neu zu schreiben: Dächer an die bestehenden
    Kacheln anhängen. Nur für Blätter, die im letzten Lauf fehlten (sonst gäbe es Dächer doppelt)."""
    kach = defaultdict(dict)
    for i, (blatt, (jahr, href)) in enumerate(sorted(liste.items()), 1):
        try:
            n = lesen(laden(href), kach)
            print(f"[{i}/{len(liste)}] {blatt} ({jahr}): {n} Dächer", flush=True)
        except Exception as e:
            print(f"[{i}/{len(liste)}] {blatt}: FEHLER {e}", file=sys.stderr, flush=True)
    neu_k = 0
    for (ek, nk), geb in kach.items():
        pfad = os.path.join(ZIEL, f"{ek}_{nk}.json")
        d = {"o": [ek * 1000, nk * 1000], "b": []}
        if os.path.exists(pfad):
            with open(pfad) as f:
                d = json.load(f)
        else:
            neu_k += 1
        d["b"] += list(geb.values())
        with open(pfad + ".tmp", "w") as f:
            json.dump(d, f, separators=(",", ":"))
        os.replace(pfad + ".tmp", pfad)
    print(f"ergänzt: {len(kach)} km-Kacheln, davon {neu_k} neu", flush=True)


if __name__ == "__main__":
    main()
