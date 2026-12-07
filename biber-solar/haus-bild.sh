#!/usr/bin/env bash
# Haus-Bilder für biber.solar (#Domus): fotografiert die Szene aus Retro-homi und legt sie direkt in die Live-Seite
# (biber-solar/site) und die Vorschau (biber-solar-test/site). Patrick 06.12.2026: immer vier Bilder auf der Seite,
# jeden Tag ein neues (Timer biber-haus-bild, zufällig 09:00–15:00). Neues Bild vorne, das fünfte fällt weg.
#   domus-haus-JJJJMMTT-HHMM.webp  (eindeutiger Name → kein Browser-Cache-Problem)
#   domus-haus.json                [{"bild": "…webp", "zeit": "2026-12-07T10:02"}, …] neueste zuerst, höchstens 4
# Laufzeit-Dateien, nicht im Git (.gitignore der Site); update.sh lässt sie stehen (reset --hard löscht keine
# ungetrackten Dateien). Die Seite liest domus-haus.json; ohne JavaScript bleibt domus-retro-nacht.webp.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
ZEIT="$(date +%Y%m%d-%H%M)"
DATEI="domus-haus-$ZEIT.webp"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
chmod 777 "$TMP"
cp "$HIER/haus-bild.js" "$TMP/"
docker run --rm -e TZ=Europe/Zurich -v "$TMP:/w" ghcr.io/puppeteer/puppeteer \
  sh -c "cp /w/haus-bild.js . && node haus-bild.js /w/$DATEI"
[ "$(stat -c %s "$TMP/$DATEI" 2>/dev/null || echo 0)" -gt 10000 ] || { echo "kein brauchbares Bild entstanden" >&2; exit 1; }
for ziel in "$HIER/site" "$HIER/../biber-solar-test/site"; do
  [ -d "$ziel" ] || continue
  install -m 644 "$TMP/$DATEI" "$ziel/$DATEI"
  python3 - "$ziel" "$DATEI" <<'PY'
import json, os, sys, time
ziel, datei = sys.argv[1], sys.argv[2]
pfad = os.path.join(ziel, "domus-haus.json")
try:
    liste = json.load(open(pfad))
except (OSError, ValueError):
    liste = []
liste = [{"bild": datei, "zeit": time.strftime("%Y-%m-%dT%H:%M")}] + [x for x in liste if x.get("bild") != datei]
behalten, weg = liste[:4], liste[4:]
tmp = pfad + ".neu"
with open(tmp, "w") as f:
    json.dump(behalten, f)
os.chmod(tmp, 0o644)
os.replace(tmp, pfad)
for x in weg:
    try:
        os.remove(os.path.join(ziel, os.path.basename(x["bild"])))
    except OSError:
        pass
PY
done
echo "Haus-Bild neu: $DATEI"
