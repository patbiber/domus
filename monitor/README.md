# homi-Monitor im Gang (Raspberry Pi)

Ein Raspberry Pi zeigt am 17-Zoll-Bildschirm im Gang die homi-Seite im C64-Look, ohne Bedienung.
Die Anzeige ist **http://192.168.1.23:8099/monitor.html** (`energie/www/monitor.html`). Die Adresse
192.168.1.23 ist die feste Adresse von homi und wechselt bei einem Ausfall mit auf den Reserve-PC.

- **Oben links:** das Retro-Haus von homi mit allen Verbrauchern (`index.html?monitor`, auf Full HD 4-fach aufgelöst,
  ohne Schilder). Die Figur läuft herum und erzählt. **Oben rechts:** Sonne, Haus, Netz (klein), alle 10 s neu.
- **Unten:** «Wer frisst den Strom?» – die Geräte aus dem Haus-Bild mit Watt und einem Spruch, keine Tipps.
- **Kalender** (seit 01.01.2027, dritte Anzeige neben Haus und Logstalgia, Knopf **KALENDER** in der Retro-Webseite): `energie/www/kalender.html` zeigt den Google-Kalender als Wochenansicht mit dem ganzen Tag (0–24 Uhr, Montag zuerst, deutsch) im Vollbild. Google zeichnet die Woche erst ab ~1380 px Höhe ohne Scrollen, darum rechnet die Seite das iframe in dieser Höhe und verkleinert es aufs Bild. Der Kalender muss öffentlich freigegeben sein (der Pi ist nicht bei Google angemeldet); neu laden alle 30 min. Kalender wechseln: `src=` in `kalender.html`.
- **Umschalten auf Logstalgia:** In der Retro-Webseite (home.biber.solar, Reiter «System») hat die Kachel
  «Gang-Monitor» die Knöpfe **HAUS** und **LOGSTALGIA**. Logstalgia zeigt alle Zugriffe auf die Webseiten des NUC live als
  Ping-Pong: links die Besucher (IP-Adresse, letzter Teil auf 0 gekürzt), rechts je Seite ein Feld (Academy,
  biber.solar + homi.solar, homi, Fremde/Scanner, Rest unter «Misc»), ein Schläger je Seite; 404 gelb, Fehler rot.
  Der Pi fragt alle 3 s nach (`homi-anzeige-wache.service`) und wechselt innert etwa 10 s. Nachts ist trotzdem Ruhe.
- **Nur bei Bewegung (Knopf «NUR BEI BEWEGUNG (SENSI)» in derselben Kachel, seit 04.12.2026):** Der Bildschirm ist nur an,
  wenn der Hue-Bewegungssensor «Sensi» im Büro Bewegung meldet, und geht 10 Minuten nach der letzten Bewegung aus
  (`wlr-randr --off`, der Monitor geht in den Standby; Browser bzw. Logstalgia laufen weiter). homi liest die letzte
  Bewegung direkt von der Hue-Bridge (`hue.bewegung()`, motion_report) und sagt dem Pi bei jeder Abfrage
  `bildschirm: an|aus`; die Wache schaltet mit `homi-bildschirm an|aus`. Liefert Sensi nichts (in der Hue-App
  ausgeschaltet, Bridge weg), bleibt der Bildschirm an. Die Nachtruhe 22–6 Uhr gilt weiter (Bewegung weckt nachts nicht).
  - Datenweg: nginx schickt jede Anfrage zusätzlich per Syslog (UDP) an homi (`proxy/conf.d/01-logstrom.conf`,
    172.18.0.1:5140, nur von den Containern erreichbar); homi kürzt die Adressen, lässt den Abfrageteil weg und gibt
    die Zeilen nur an den Pi weiter (`/api/logstrom`, `energie/homi/logstrom.py`). Gespeichert wird nichts.
  - Logstalgia läuft in cage über Xwayland (`/usr/local/bin/homi-logstalgia`); stats.biber.solar protokolliert nicht.
- **Fusszeile:** homi sagt, was gerade los ist. Ohne Daten seit 2 Minuten blinkt sie rot.
- **Minuspreis:** Bei negativem Börsenpreis blinkt oben ein Hinweis.
- **Dauerbetrieb:**
  - Gegen Einbrennen verschiebt sich alles alle 3 Minuten um ein paar Pixel.
  - Die Seite lädt sich jede Nacht um 4 Uhr neu.
  - **Nachtruhe von 22 bis 6 Uhr:** Der Browser wird beendet, der Bildschirm bekommt kein Signal und geht in den Standby;
    der Pi selbst läuft im Leerlauf weiter (SSH bleibt erreichbar). Um 6 Uhr startet die Anzeige von selbst.
  - Der Pi startet sonntags um 04:30 neu.

## Was es braucht

| Teil | Hinweis |
|---|---|
| Raspberry Pi **2, 3, 4 oder 5** | Pi 3 oder neuer läuft flüssig. Pi 2 geht, startet aber langsam. **Pi 1 und Zero (erste Version) sind zu schwach.** Den Pi 2 erkennt man an «Raspberry Pi 2 Model B» auf der Platine, den Pi 3 an «Raspberry Pi 3 Model B/B+». |
| microSD-Karte ab 8 GB | Besser eine Marke («A1»), keine No-Name-Karte. |
| Netzteil | Pi 2/3: 5 V / 2,5 A Micro-USB. Pi 4: USB-C 3 A. |
| Kabel zum Bildschirm | HDMI. Hat der Bildschirm nur DVI: Kabel HDMI→DVI. Nur VGA: Adapter HDMI→VGA mit eigener Stromversorgung. |
| Netz | Am besten LAN-Kabel. WLAN geht ab Pi 3 (Pi 2 hat kein WLAN). |

## 1. SD-Karte beschreiben (am PC oder Mac, ca. 15 Minuten)

1. **Raspberry Pi Imager** laden und installieren: https://www.raspberrypi.com/software/
2. Imager starten und auswählen:
   - **Gerät:** Ihr Pi-Modell (z. B. «Raspberry Pi 3»).
   - **Betriebssystem:** «Raspberry Pi OS (other)» → **«Raspberry Pi OS Lite (32-bit)»**. Beim Pi 4 oder 5 geht
     auch «Lite (64-bit)». Wichtig ist «Lite», also ohne Desktop.
   - **SD-Karte:** die eingesteckte Karte.
3. Bei **«Einstellungen anpassen»** (im neuen Imager die Seite «Anpassung») eintragen:
   - **Hostname:** `homi-monitor`
   - **Benutzername:** `homi`. Das Passwort wählen Sie frei; Sie brauchen es nur am Pi selbst. Schreiben Sie es nicht in den Chat.
   - **WLAN:** nur wenn kein Kabel geht. Netzname und Passwort Ihres WLAN, Land **CH**.
   - **Zeitzone:** Europe/Zurich, Tastatur: ch.
   - **SSH aktivieren** → **«Nur Authentifizierung über öffentlichen Schlüssel»** und diesen Schlüssel einfügen.
     Er gehört dem NUC und ist öffentlich, also kein Geheimnis:

     ```
     ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEHlMSX1P/qxfctjcTisoa6CJSDRRV8qJjtjlcq0mw4V domus→homi-monitor
     ```
4. **Schreiben**, warten, bis «Fertig» erscheint, Karte entnehmen.

## 2. Pi anschliessen

SD-Karte in den Pi stecken, Bildschirm, LAN-Kabel und zuletzt den Strom anschliessen. Der erste Start
dauert ein paar Minuten. Danach steht auf dem Bildschirm eine Anmeldezeile («homi-monitor login:»). Das ist richtig so.

## 3. Einrichten

**Weg A (einfach):** Sagen Sie Claude «Monitor-Pi läuft». Claude sucht den Pi im Netz, gibt ihm die feste
Adresse **192.168.1.30** und richtet alles per SSH vom NUC aus ein. Danach startet der Pi neu und zeigt homi.

**Weg B (selbst, nur wenn der Pi schon .30 hat):** Am Pi eine Tastatur anschliessen und mit `homi` und Ihrem Passwort anmelden. Dann eingeben:

```
curl -fsSL http://192.168.1.23:8099/pi/monitor-einrichten.sh | sudo bash
```

Das Skript arbeitet 10–20 Minuten, startet den Pi neu, und dann erscheint homi. Die Tastatur können Sie danach
abziehen.

Das Skript (`energie/www/pi/monitor-einrichten.sh`) richtet ein:
- Zeitzone;
- Chromium im Vollbild mit `cage`, ohne Desktop, startet von selbst und bei einem Absturz neu;
- Nachtruhe von 22 bis 6 Uhr: kein Browser, Bildschirm aus (`homi-nachtruhe`, `homi-nacht`, `/etc/cron.d/homi-monitor`);
- Watchdog: Der Pi startet neu, wenn er hängt;
- Protokoll nur im Arbeitsspeicher, damit die SD-Karte geschont wird;
- automatische Sicherheitsupdates.

Andere Zeiten lassen sich beim Aufruf mitgeben, z. B. `… | sudo HOMI_AUS=22 HOMI_AN=7 bash`.

## Im Betrieb

- **Bildschirm von Hand an/aus** (per SSH): `homi-bildschirm an` / `homi-bildschirm aus`. In der Nachtruhe startet
  `homi-bildschirm an` die Anzeige bis zur nächsten Nachtruhe um 22 Uhr.
- **Ganz ausschalten** kann sich ein Pi 4 nicht selbst: Er hat keine Uhr, die ihn am Morgen wieder einschaltet. Das ginge
  nur mit einer schaltbaren Steckdose. Im Leerlauf braucht er rund 3 W.
- **Neue Anzeige:** Änderungen an `monitor.html` kommen spätestens nachts um 4 Uhr auf den Bildschirm.
  Sofort geht es mit `ssh homi-monitor sudo reboot`.
- **Zugang vom NUC:** `ssh homi-monitor`. Eintrag in `~/.ssh/config`, Schlüssel `~/.ssh/domus_monitor`.
- **Feste Adressen:** Kabel 192.168.1.30, WLAN «homi» 192.168.1.31 (Reservierungen in `pihole/compose.yml`,
  `FTLCONF_dhcp_hosts`). Das WLAN ist immer mit dabei (Verbindung `homi` im NetworkManager); steckt das Kabel, geht der
  Verkehr übers Kabel. Ohne Kabel: `ssh homi@192.168.1.31`.
- **Bleibt der Bildschirm schwarz**, obwohl es Tag ist: Liefert der NUC keine Daten, zeigt die Seite «homi ist nicht erreichbar».
  Ist er ganz schwarz, den Strom des Pi kurz trennen.
- **Bluetooth-Lautsprecher** «Blackwater Speaker» (7E:0C:8C:AA:96:0A, gekoppelt 22.11.2026): Ton über PipeWire,
  Lautsprecher ist Standard-Ausgang. Ist er aus und wieder an, verbindet ihn `/etc/cron.d/homi-lautsprecher` innert
  2 Minuten neu. Test: `ssh homi-monitor 'XDG_RUNTIME_DIR=/run/user/1000 pw-play /usr/share/sounds/alsa/Front_Center.wav'`.
  Neuen koppeln: Lautsprecher in den Kopplungsmodus, dann am Pi `bluetoothctl` → `scan on`, `pair <MAC>`, `trust <MAC>`,
  `connect <MAC>`; beim Skript `HOMI_LAUTSPRECHER=<MAC>` mitgeben.
- **Ladenglocke:** Bewegung beim Hue-Sensor «Sensi» im Büro → der NUC lässt den Pi über den Bluetooth-Lautsprecher
  eine Ladenglocke spielen (`homi-klingel`, Ablauf in `klingel/README.md`).
- **Datenschutz:** Die Firewall des NUC (`system/firewall.nft`) gibt Port 8099 nur für den Pi (192.168.1.30 und .31) frei,
  andere Geräte im Heimnetz kommen nicht direkt an homi. Es werden keine neuen Daten gesammelt.
- **Eingerichtet am 22.11.2026:** Raspberry Pi 4 (4 GB), Raspberry Pi OS Lite Trixie 64-bit, MAC dc:a6:32:18:71:cf.
  SSH nur mit Schlüssel (Passwort-Anmeldung aus, `/etc/ssh/sshd_config.d/10-homi.conf`).
