#!/bin/bash
# Ladenglocke am NUC einrichten: ALSA-Werkzeuge, Lautstärke (Kopfhörer-/Lautsprecherausgang an, 80 %), systemd-Units.
# Aufruf: sudo klingel/einrichten.sh   (mehrfach ausführen schadet nicht)
set -euo pipefail
cd "$(dirname "$0")"
apt-get install -y -q --no-install-recommends alsa-utils >/dev/null
amixer -q -c PCH sset Master 80% unmute
amixer -q -c PCH sset Headphone 100% unmute 2>/dev/null || true
amixer -q -c PCH sset Speaker 100% unmute 2>/dev/null || true
alsactl store                                   # Lautstärke bleibt nach einem Neustart (alsa-restore.service)
install -d -m 777 ../homeassistant/config/klingel
install -m 644 nuc-klingel.path nuc-klingel.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now nuc-klingel.path
echo "Ladenglocke bereit. Test: touch $(realpath ../homeassistant/config/klingel)/jetzt"
