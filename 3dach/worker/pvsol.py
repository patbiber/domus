#!/usr/bin/env python3
"""Paket für PV*SOL premium (und andere CAD-Programme) aus dem ODM-Ergebnis: pvsol.zip mit OBJ + MTL + JPG-Texturen.

Läuft im ODM-Container (Python mit Pillow): python3 /d/pvsol.py /d
PV*SOL ist ein 32-Bit-Programm – grosse Modelle scheitern. Darum: Texturen als JPG ≤ 4096 px statt PNG mit 8192 px,
Netz so wie ODM es mit --mesh-size erzeugt (schnell 150k, normal 200k, fein 400k Punkte).
Koordinaten: Meter, lokal um den Versatz aus odm_georeferencing/coords.txt (UTM), Z nach oben.
"""
import os
import re
import sys
import zipfile

from PIL import Image

Image.MAX_IMAGE_PIXELS = None
MAX = 4096

d = sys.argv[1]
tex = os.path.join(d, "odm_texturing")
obj = os.path.join(tex, "odm_textured_model_geo.obj")
mtl = os.path.join(tex, "odm_textured_model_geo.mtl")
ziel = os.path.join(d, "ergebnis", "pvsol.zip")

zeilen, texturen = [], []
for z in open(mtl, encoding="utf-8", errors="replace"):
    m = re.match(r"(\s*map_Kd\s+)(\S+)", z)
    if m:
        neu = os.path.splitext(m.group(2))[0] + ".jpg"
        texturen.append((m.group(2), neu))
        z = f"{m.group(1)}{neu}\n"
    zeilen.append(z)

versatz, epsg = "", ""
coords = os.path.join(d, "odm_georeferencing", "coords.txt")
if os.path.exists(coords):
    c = open(coords).read().split("\n")
    epsg = c[0].strip() if c else ""
    versatz = c[1].strip() if len(c) > 1 else ""
punkte = sum(1 for z in open(obj, "rb") if z.startswith(b"v "))
punkte_txt = format(punkte, ",").replace(",", "'")

liesmich = f"""3D-Modell aus Drohnenfotos – 3dach.biber.solar (Biber Energy Network)

Inhalt: modell.obj + modell.mtl + Texturen (JPG). Alle Dateien im selben Ordner entpacken.
Punkte im Netz: {punkte_txt}
Einheit: Meter. Achsen: X = Osten, Y = Norden, Z = oben (beim Import ggf. «Z nach oben» wählen).
Lage: lokale Koordinaten; Versatz zum Koordinatensystem {epsg or '(unbekannt)'}: {versatz or '(unbekannt)'}

PV*SOL premium: 3D-Planung → Datei → Import → 3D-Objekt / Gebäude (OBJ). Das Modell enthält das ganze
abgeflogene Gelände; für PV*SOL am besten die Umgebung grosszügig wegschneiden. PV*SOL ist ein 32-Bit-Programm:
bei Problemen den Auftrag mit Qualität «Schnell» rechnen (weniger Punkte).
"""

os.makedirs(os.path.dirname(ziel), exist_ok=True)
with zipfile.ZipFile(ziel + ".teil", "w", zipfile.ZIP_DEFLATED) as z:
    inhalt = open(obj, encoding="utf-8", errors="replace").read()
    inhalt = re.sub(r"^mtllib\s+\S+", "mtllib modell.mtl", inhalt, count=1, flags=re.M)
    z.writestr("modell.obj", inhalt)
    z.writestr("modell.mtl", "".join(zeilen))
    for alt, neu in texturen:
        p = os.path.join(tex, alt)
        if not os.path.exists(p):
            continue
        bild = Image.open(p).convert("RGB")
        if max(bild.size) > MAX:
            bild.thumbnail((MAX, MAX), Image.LANCZOS)
        tmp = os.path.join(d, "ergebnis", "_tex.jpg")
        bild.save(tmp, "JPEG", quality=85)
        z.write(tmp, neu, compress_type=zipfile.ZIP_STORED)
        os.unlink(tmp)
    z.writestr("LIESMICH.txt", liesmich)
os.replace(ziel + ".teil", ziel)
print(f"pvsol.zip: {os.path.getsize(ziel) / 1e6:.0f} MB, {punkte} Punkte, {len(texturen)} Texturen")
