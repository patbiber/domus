# Ladenglocke im Gang

Meldet der Hue-Bewegungssensor «Sensi» im Büro Bewegung, klingelt eine alte Ladenglocke (zwei Messing-Glöckchen an
der Ladentür, etwa 3 s) über den Bluetooth-Lautsprecher am Monitor-Pi im Gang. Wunsch Patrick 02.12.2026; vorher
sagte der Holodeck-Lautsprecher im Dachstock etwas an. Nur 07–22 Uhr, höchstens alle 10 Minuten.

- **Ein/Aus:** Kachel «Ladenglocke · Sensi im Büro» in der Retro-Webseite (home.biber.solar, Reiter «Geräte»), Knöpfe
  AN/AUS, dazu «zuletzt geklingelt». homi legt den Wunsch in `energie/data/klingel.json` ab; `klingeln.sh` liest ihn
  vor jedem Klingeln und schreibt `energie/data/klingel-zuletzt.json`.
- **Auslöser:** Automation `holodeck_sensi_ruf` («Sensi klingelt im Gang») in `homeassistant/config/configuration.yaml`
  ruft `shell_command.klingel_laden` auf. Das legt nur die Datei `homeassistant/config/klingel/jetzt` an.
- **NUC:** `nuc-klingel.path` (systemd) sieht die Datei, `nuc-klingel.service` löscht sie und ruft `klingeln.sh` auf:
  per SSH (Schlüssel des Monitors, `monitor/README.md`) auf dem Pi `homi-klingel`. Kabel .30 oder WLAN .31, die
  zuletzt erfolgreiche Adresse zuerst (`~/.cache/klingel-pi`).
- **Pi:** `/usr/local/bin/homi-klingel` spielt `/usr/local/share/homi/ladenglocke.wav` mit `pw-play` über den
  Standard-Ausgang (Bluetooth «Blackwater Speaker»). Eingerichtet von `energie/www/pi/monitor-einrichten.sh`.
  Ist der Lautsprecher aus, bleibt es still.
- **Ton ändern:** `python3 klingel/ladenglocke.py` erzeugt `energie/www/pi/ladenglocke.wav` neu; danach auf den Pi:
  `ssh homi-monitor 'sudo curl -fsSL http://192.168.1.23:8099/pi/ladenglocke.wav -o /usr/local/share/homi/ladenglocke.wav'`.
- **Einrichten** (neu oder auf dem Reserve-PC): `sudo klingel/einrichten.sh` (der Reserve-PC braucht dazu auch den
  SSH-Schlüssel des Monitors).
- **Test:** `touch homeassistant/config/klingel/jetzt` – klingelt innert etwa einer Sekunde.
