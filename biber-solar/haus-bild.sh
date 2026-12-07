#!/usr/bin/env bash
# Macht ein Bild des Pixel-Hauses (Retro-homi) und stellt es direkt live auf biber.solar (#Domus, «Das Haus, live»).
#   biber-solar/haus-bild.sh 1..4   → biber-solar-test/site/domus-haus-N.webp, Commit, Freigabe, update.sh
# Patrick 06.12.2026: vier Bilder über den Tag (Tageszeiten/Wetter), direkt live ohne Vorschau; die Seite zeigt jeden
# Tag ein anderes (kleines Skript im #Domus-Abschnitt, Rückfall auf domus-retro-nacht.webp, solange eines fehlt).
# Freigegeben wird nur, wenn auf main nichts anderes auf ein «ok» wartet (main == freigegeben vor dem Commit).
set -euo pipefail
N="${1:?Nummer 1–4}"
[[ "$N" =~ ^[1-4]$ ]] || { echo "Nummer 1–4" >&2; exit 2; }
HIER="$(cd "$(dirname "$0")" && pwd)"
SITE="$HIER/../biber-solar-test/site"
DATEI="domus-haus-$N.webp"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
chmod 777 "$TMP"
cp "$HIER/haus-bild.js" "$TMP/"
docker run --rm -e TZ=Europe/Zurich -v "$TMP:/w" ghcr.io/puppeteer/puppeteer \
  sh -c "cp /w/haus-bild.js . && node haus-bild.js /w/$DATEI"
[ -s "$TMP/$DATEI" ] || { echo "kein Bild entstanden" >&2; exit 1; }
install -m 644 "$TMP/$DATEI" "$SITE/$DATEI"

warten=$([ "$(git -C "$SITE" rev-parse main)" = "$(git -C "$SITE" rev-parse freigegeben)" ] && echo nein || echo ja)
git -C "$SITE" add -- "$DATEI"
git -C "$SITE" commit -q -m "Domus: Haus-Bild $N ($(date +%H:%M)) für den täglichen Wechsel" -- "$DATEI"
if [ "$warten" = nein ]; then
  git -C "$SITE" branch -f freigegeben main
  "$HIER/update.sh"
else
  echo "Nicht live gestellt: auf main warten andere Änderungen auf Freigabe – Bild liegt committet bereit." >&2
  exit 3
fi
