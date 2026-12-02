#!/bin/bash
# Ladenglocke auf dem Monitor-Pi im Gang abspielen (Bluetooth-Lautsprecher, homi-klingel auf dem Pi).
# Aus-Knopf in der Retro-Webseite (Kachel «Ladenglocke»): homi legt energie/data/klingel.json ab – {"an": false} = still.
# Der Pi ist per Kabel 192.168.1.30 oder per WLAN 192.168.1.31 erreichbar (SSH-Schlüssel: monitor/README.md);
# die zuletzt erfolgreiche Adresse kommt zuerst, damit die Glocke ohne Wartezeit klingelt.
DATEN="$(dirname "$(realpath "$0")")/../energie/data"
if grep -q '"an": false' "$DATEN/klingel.json" 2>/dev/null; then
  echo "Ladenglocke ist ausgeschaltet (Retro-Webseite)"; exit 0
fi
melden() { printf '{"zeit": "%s", "ok": %s}\n' "$(date +%Y-%m-%dT%H:%M:%S)" "$1" >"$DATEN/klingel-zuletzt.json"; }
MERK="$HOME/.cache/klingel-pi"
LETZTE=$(cat "$MERK" 2>/dev/null)
for ip in $LETZTE 192.168.1.30 192.168.1.31; do
  if ssh -o ConnectTimeout=2 -o BatchMode=yes -o HostKeyAlias=homi-monitor -o HostName=$ip homi-monitor homi-klingel; then
    mkdir -p "${MERK%/*}"; echo "$ip" >"$MERK"; melden true; exit 0
  fi
done
melden false
echo "Monitor-Pi nicht erreichbar – keine Ladenglocke" >&2
exit 1
