#!/bin/bash
# Ladenglocke einrichten (NUC oder Reserve-PC): Ordner für den Auslöser von Home Assistant und die systemd-Units.
# Den Ton spielt der Monitor-Pi (homi-klingel, eingerichtet von energie/www/pi/monitor-einrichten.sh).
# Aufruf: sudo klingel/einrichten.sh   (mehrfach ausführen schadet nicht)
set -euo pipefail
cd "$(dirname "$0")"
install -d -m 777 ../homeassistant/config/klingel
install -m 644 nuc-klingel.path nuc-klingel.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now nuc-klingel.path
echo "Ladenglocke bereit. Test: touch $(realpath ../homeassistant/config/klingel)/jetzt"
