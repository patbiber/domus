# Ladenglocke am NUC

Meldet der Hue-Bewegungssensor «Sensi» im Büro Bewegung, spielt der NUC eine alte Ladenglocke (zwei Messing-Glöckchen
an der Ladentür, etwa 3 s). Wunsch Patrick 02.12.2026; vorher sagte der Holodeck-Lautsprecher im Dachstock etwas an.
Nur 07–22 Uhr, höchstens alle 10 Minuten.

- **Auslöser:** Automation `holodeck_sensi_ruf` («Sensi klingelt am NUC») in `homeassistant/config/configuration.yaml`
  ruft `shell_command.klingel_laden` auf. Das legt nur die Datei `homeassistant/config/klingel/jetzt` an.
- **Abspielen:** `nuc-klingel.path` (systemd) sieht die Datei, `nuc-klingel.service` löscht sie und spielt
  `ladenglocke.wav` mit `aplay` über den Kopfhörer-/Lautsprecherausgang des NUC (ALSA-Karte `PCH`, Klinke 3,5 mm).
- **Lautsprecher:** Der NUC hat keinen eingebauten Lautsprecher. Aktivboxen oder einen kleinen Lautsprecher in die
  Kopfhörerbuchse vorne stecken. Lautstärke: `sudo amixer -c PCH sset Master 80%`, danach `sudo alsactl store`.
- **Ton ändern:** `python3 klingel/ladenglocke.py` erzeugt `ladenglocke.wav` neu (Glocken, Anschläge im Skript).
  Eine andere WAV-Datei geht auch: einfach `ladenglocke.wav` ersetzen.
- **Einrichten** (neu oder auf dem Reserve-PC): `sudo klingel/einrichten.sh`.
  Hat die Reserve übernommen, klingelt es dort nur, wenn sie eingerichtet ist und Boxen hat.
- **Test:** `touch homeassistant/config/klingel/jetzt` – klingelt innert einer Sekunde.
