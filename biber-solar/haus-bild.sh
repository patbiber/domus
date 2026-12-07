#!/usr/bin/env bash
# Tägliches Haus-Bild für biber.solar (#Domus, «Das Haus, live»): fotografiert die Szene aus Retro-homi und legt sie als
# domus-haus.webp direkt in die Live-Seite (biber-solar/site) und die Vorschau (biber-solar-test/site).
# Patrick 06.12.2026: jeden Tag ein aktuelles Bild zu einem beliebigen Zeitpunkt, direkt live. Timer biber-haus-bild
# (täglich zufällig zwischen 09:00 und 15:00, damit es hell ist). Das Bild ist Laufzeit-Datei, nicht Inhalt: nicht im
# Git (.gitignore der Site), update.sh lässt es stehen (reset --hard löscht keine ungetrackten Dateien). Die Seite hängt
# ?d=<Datum> an (Browser-Cache) und fällt auf domus-retro-nacht.webp zurück, solange es fehlt.
set -euo pipefail
HIER="$(cd "$(dirname "$0")" && pwd)"
DATEI="domus-haus.webp"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
chmod 777 "$TMP"
cp "$HIER/haus-bild.js" "$TMP/"
docker run --rm -e TZ=Europe/Zurich -v "$TMP:/w" ghcr.io/puppeteer/puppeteer \
  sh -c "cp /w/haus-bild.js . && node haus-bild.js /w/$DATEI"
[ "$(stat -c %s "$TMP/$DATEI" 2>/dev/null || echo 0)" -gt 10000 ] || { echo "kein brauchbares Bild entstanden" >&2; exit 1; }
for ziel in "$HIER/site" "$HIER/../biber-solar-test/site"; do
  [ -d "$ziel" ] || continue
  install -m 644 "$TMP/$DATEI" "$ziel/.$DATEI.neu"
  mv -f "$ziel/.$DATEI.neu" "$ziel/$DATEI"
done
echo "Haus-Bild aktualisiert: $(date '+%d.%m.%Y %H:%M')"
