#!/bin/bash
# Ladenglocke auf dem Monitor-Pi im Gang abspielen (Bluetooth-Lautsprecher, homi-klingel auf dem Pi).
# Der Pi ist per Kabel 192.168.1.30 oder per WLAN 192.168.1.31 erreichbar (SSH-Schlüssel: monitor/README.md);
# die zuletzt erfolgreiche Adresse kommt zuerst, damit die Glocke ohne Wartezeit klingelt.
MERK="$HOME/.cache/klingel-pi"
LETZTE=$(cat "$MERK" 2>/dev/null)
for ip in $LETZTE 192.168.1.30 192.168.1.31; do
  if ssh -o ConnectTimeout=2 -o BatchMode=yes -o HostKeyAlias=homi-monitor -o HostName=$ip homi-monitor homi-klingel; then
    mkdir -p "${MERK%/*}"; echo "$ip" >"$MERK"; exit 0
  fi
done
echo "Monitor-Pi nicht erreichbar – keine Ladenglocke" >&2
exit 1
