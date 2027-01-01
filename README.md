# Domus

Home-System auf einem Intel NUC mit Ubuntu Server und Docker.

Ausführliche Projektdokumentation: [docs/PROJEKT.md](docs/PROJEKT.md)



Jeder Dienst hat einen eigenen Ordner mit eigener `compose.yml`:

| Ordner | Dienst | Status |
|---|---|---|
| `homeassistant/` | Home Assistant (Container, `network_mode: host`) – https://domus.biber.solar | läuft |
| `mosquitto/` | MQTT-Broker | geplant |
| `zigbee2mqtt/` | Zigbee-Geräte (Zigbee-Stick folgt) | geplant |
| – | Hue über die Hue Bridge (Integration in Home Assistant) | geplant |
| `proxy/` | nginx (Reverse Proxy für Home Assistant) + certbot (Let's Encrypt) | läuft |
| `claude-remote/` | Claude-Hauptsitzung in tmux, Remote Control «domus», Autostart nach Neustart (systemd-User-Dienst, kein Docker) | läuft |
| `biber-solar/` | Hauptseite https://biber.solar aus github.com/patbiber/biber-solar, main (nginx-Container, Veröffentlichung alle 5 min) | läuft (seit 03.10.2026) |
| `energy/` | https://homi.solar (früher energy.biber.solar): homi-Verkaufsseite mit simulierter Live-Demo, KI-Demo und Anfrageformular | läuft (seit 05.10.2026) |
| `training/` | https://training.biber.solar: MkDocs-Material-Seite aus github.com/patbiber/solartech (Build bei neuem Commit, nginx-Container) | läuft (seit 03.10.2026) |
| `mypv/` | https://mypv.biber.solar (Vorschau https://test.mypv.biber.solar, Container `mypv-test`): Solarcheck – Seite seit 22.12.2026 im Repo biber-solar (Ordner `mypv/`, Freigabe wie biber.solar), hier Backend, nginx, Daten; Adresse eingeben, Dach- und Gebäudedaten (Sonnendach.ch, GWR) direkt im Browser über api3.geo.admin.ch (statisch, nginx-Container); seit 22.12.2026 Impulsberatung mit Ablage auf dem NUC (`mypv-api`, Anmeldung homi-login) | Test (seit 13.12.2026) |
| `3dach/` | https://3dach.biber.solar: Demo «Drohnenfotos → 3D-Dach» – Fotos oder ZIP hochladen, Auftrag, Status, Auslastung, 3D-Ansicht (three.js); Render-PC per Wake-on-LAN ein und nach dem Rendern aus; gerechnet mit OpenDroneMap auf dem Render-PC 192.168.1.50 (`3dach/worker`), Anmeldung homi-login (Instanz `3dach`) | Demo (seit 29.12.2026) |
| `shop/` | https://shop.biber.solar: T-Shirt-Shop von Biber Energy Network – eigene Designs, gedruckt auf Bestellung (geplant dropshirt.ch), Bezahlung TWINT/Karte über Payrexx (ohne Schlüssel Demo-Modus), Verwaltung /admin (homi-login, Instanz `shop`) | Test (seit 31.12.2026) |
| `shine/` | https://shine.biber.solar: Konzeptseite «Shine» (Mineral-Sonnenfluid SPF 50, als Konzept markiert, kein Verkauf, noindex), DE + `/en/`, statisch in `shine/www/` (nginx-Container `shine`, nur über den Proxy) | läuft (seit 16.12.2026) |
| `biber-solar-test/` | Vorschau https://test.biber.solar = Arbeitskopie von biber-solar (Änderungen ansehen, dann pushen) | läuft |
| `system/` | Neustart-Bericht, wöchentliches Docker-Image-Update mit Prüfung und Zurückrollen, Überwachung der öffentlichen IP (systemd-User-Dienste) | läuft |
| `energie/` | Energie-API (Fronius live + GWS-Tarif) und Retro-Webseite https://home.biber.solar | läuft |
| `strompreise/` | Monatliches Archiv der GWS-Stromtarife (Skript + systemd-User-Timer, kein Docker) | läuft |
| `projekte/` | Projektverwaltung mit Kanban (Vikunja) https://projects.biber.solar | läuft (seit 14.11.2026) |
| `monitor/` | Anleitung homi-Monitor im Gang: Raspberry Pi zeigt http://192.168.1.23:8099/monitor.html im Vollbild (Skript `energie/www/pi/monitor-einrichten.sh`); umschaltbar Haus / Logstalgia / Kalender (`kalender.html`, Google-Kalender der Woche, seit 01.01.2027) | läuft (Pi 4 seit 22.11.2026) |
| `film/` | Kurzfilm «Ein Tag mit homi» (72 s, 1080×1350 für LinkedIn) im Retro-Stil, gerendert mit Puppeteer + ffmpeg | fertig (28.10.2026) |

## Einrichtung

```bash
cp .env.example .env   # Werte anpassen
cd homeassistant && docker compose up -d
```

Home Assistant: https://domus.biber.solar (Internet) bzw. http://192.168.1.23:8123 (LAN)

### Webseite / Zertifikat (`proxy/`)

Voraussetzung: Router (Sunrise Sagemcom F3896LG, `192.168.1.1`) leitet TCP 80 und 443 an die feste NUC-Adresse `192.168.1.23` weiter (geprüft 25.10.2026), `domus.biber.solar` zeigt (A-Record bei OVH) auf die öffentliche IP.

```bash
cd proxy
./init-cert.sh --staging   # Testlauf gegen Let's-Encrypt-Staging
./init-cert.sh             # echtes Zertifikat
```

Erneuerung läuft automatisch (certbot prüft alle 12h mit `certbot renew` ohne `--webroot`: jedes Zertifikat nutzt seine
gespeicherte Methode, webroot bzw. DNS-Hook für `*.homi.solar`; nginx lädt alle 6h neu). Port 80 leitet auf 443 weiter.
Neue Seiten: weitere Datei in `proxy/conf.d/` anlegen.

`domus.biber.solar` leitet auf Home Assistant weiter (`host.docker.internal:8123`, WebSockets aktiv).
Die Proxy-Einstellungen von Home Assistant stehen seit 2026.x **nicht** mehr in `configuration.yaml` (`http:` wird ignoriert),
sondern in `homeassistant/config/.storage/http` (nur bei gestopptem HA bearbeiten):

- `use_x_forwarded_for: true`, `trusted_proxies: [172.16.0.0/12]` (Docker-Netze)
- `ip_ban_enabled: true`, `login_attempts_threshold: 5` – Sperren landen in `config/ip_bans.yaml`

Für jeden Benutzer 2-Faktor-Login (TOTP) im HA-Profil aktivieren.

### Claude-Hauptsitzung (`claude-remote/`)

Eine dauerhafte Claude-Code-Sitzung in tmux (`claude`), über Remote Control als «domus» in https://claude.ai/code
und der Claude-App erreichbar. `claude-sitzung.service` öffnet sie nach einem Neustart mit derselben Unterhaltung
wieder (`--resume <ID>`, Linger aktiv); läuft sie schon, tut der Dienst nichts. Nach einem Absturz oder Beenden
startet sie erst beim nächsten Boot oder mit `systemctl --user restart claude-sitzung` (nur wenn tmux `claude` nicht läuft).
Andere Unterhaltung als Hauptsitzung: `SITZUNG=` in der Unit anpassen, dann `systemctl --user daemon-reload`.

```bash
mkdir -p ~/.config/systemd/user
ln -sf ~/domus/claude-remote/claude-sitzung.service ~/.config/systemd/user/
sudo loginctl enable-linger $USER
systemctl --user daemon-reload && systemctl --user enable claude-sitzung
tmux attach -t claude                   # Hauptsitzung (verlassen: Ctrl-b d)
```

Rechte: läuft mit `--dangerously-skip-permissions` (keine Rückfragen) – wer die Sitzung über Remote Control
erreicht, kann auf dem NUC alles ausführen.

### Photovoltaik (Fronius)

| Gerät | IP | Details |
|---|---|---|
| Fronius-Wechselrichter (Datamanager, Solar API v1) | `192.168.1.221` | Seriennr. 33185466 |
| Fronius Smart Meter TS 65A-3 | über den Wechselrichter | Seriennr. 96535978, Einbauort **Verbrauchszweig** (`Meter_Location: load`) |

Der Smart Meter ist kein eigenes Netzwerkgerät, sondern hängt am Wechselrichter und wird über dessen Solar API ausgelesen.
Home Assistant: Integration **Fronius** mit Host `192.168.1.221` (liefert Wechselrichter, Smart Meter und Powerflow).
Der Datamanager ist dank Nachtmodus rund um die Uhr erreichbar (nachts 0 W).

Test: `curl -s http://192.168.1.221/solar_api/v1/GetPowerFlowRealtimeData.fcgi`

### Stromtarife GWS (`strompreise/`)

`fetch-tarife.sh` lädt monatlich (1. des Monats, 06:17) von https://gws.ch/strom-tarife-produkte/:
- die maschinenlesbaren Tarife (`tarife.json`, verlinkt auf strompreisvergleich.ch) – enthält aktuelles und kommendes Tarifjahr,
- alle Tarif-PDFs der Seite (Privat/Gewerbe, Grosskunden, Messtarife, Haushalttarife, Stromprodukte).

Ablage in `strompreise/data/<JJJJ-MM-TT>/` (nicht im Repo), `data/latest` zeigt auf den neuesten Stand, dazu `SHA256SUMS` und `quellen.txt`.
Bei geänderten Dateien oder einem Fehler kommt eine Mail an `root` (→ patrick@biber.solar).

```bash
ln -sf ~/domus/strompreise/strompreise.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now strompreise.timer

systemctl --user list-timers strompreise.timer   # nächster Lauf
systemctl --user start strompreise.service       # sofort abrufen
journalctl --user -u strompreise                 # Log
```

### Energie-Dienst und home.biber.solar (`energie/`)

Kleiner Python-Container (`network_mode: host`, Port 8099, nur im LAN offen). Code: `energie/server.py` (HTTP-Server,
Start) und das Paket `energie/homi/` mit einem Modul pro Thema: `konfig` (Konstanten, Pfade), `zustand` (gemeinsamer
Laufzeit-Zustand), `erfassung` (5-s-Schleife), `fronius`, `tarif`, `boerse`, `archiv`, `speicher`, `prognose`,
`einspeisung`, `amortisation`, `berater`, `push_abo`, `servermessung`. Nur Python-Standardbibliothek.
- fragt alle 5 s den Fronius ab (`GetPowerFlowRealtimeData`) – der Datamanager ist rund um die Uhr erreichbar (nachts 0 W); nur bei Ausfall `fronius_ok: false`,
- berechnet den aktuellen Strompreis aus `strompreise/data/latest/tarife.json` + `energie/tarif.json`
  (Produkt ÖkoStrom, Netztarif, Gemeindeabgabe, MWST, Rückliefervergütung Sommer/Winter, Korrekturen gemäss PDF),
- `/api/status` (live) und `/api/history` (Minutenwerte der letzten 24 h, nur im Speicher),
- `/api/boerse`: Day-Ahead-Börsenpreise Schweiz (EPEX Spot, stündlich, heute/morgen) von
  https://api.energy-charts.info (Fraunhofer ISE, CC BY 4.0, ohne Token), umgerechnet in Rp/kWh zum SNB-Tageskurs
  (Rückfall EZB); wird alle 30 min aktualisiert. Fällt Energy-Charts aus (so 23.–26.12.2026, HTTP 503), nimmt homi
  automatisch **SMARD** der Bundesnetzagentur (`SMARD_INDEX`/`SMARD_DATEI` in `homi/konfig.py`, Filter 259 = Day-Ahead
  CH, Viertelstunden, ohne Schlüssel, CC BY 4.0; die zwei neuesten Wochendateien); `quelle` in `/api/boerse` zeigt, welche,
- `/api/leg`: **Lokale Elektrizitätsgemeinschaft** (seit 26.12.2026; Patrick ist seit 1.8.2026 Prosumer in der LEG «Stäfa»
  von UpGrid AG): `homi/leg.py` liest die SDAT-Exporte des UpGrid-Portals (app.upgrid.ch → Standort → «Download SDAT
  data», CSV mit Viertelstunden je Zähler, `community_share`/`grid_share`) aus `energie/data/leg/*.csv` (nicht im Repo)
  und rechnet pro Monat: Einspeisung an die LEG bzw. ins Netz, Bezug aus der LEG, Vorteil gegenüber dem GWS-Tarif
  (Einspeisung: LEG-Preis − Gebühr minus Rückliefertarif Sommer/Winter; Bezug: 20 % Netzrabatt). Preise in
  `tarif.json` → `leg` (upgrid.ch/de/leg-pricing, Gemeindewerke Stäfa: 2026 13.62 Rp., Gebühr erlassen; 2027
  11.78 Rp., Gebühr 2.16 Rp. laut Tabelle, laut Fussnote bis Ende 2027 erlassen – offen). Zweiter Vergleich `rmp`:
  Netzbetreiber zahlt den Referenz-Marktpreis PV des Quartals (BFE; laufendes Quartal Schätzung aus `verguetung.py`),
  mindestens 6 Rp. Daten 1.8.–25.12.2026 einmalig von Hand geholt (Portal-Export
  `/api/sites/<id>/sdat-export?from=&to=` nach Anmeldung; Passwort in `energie/secrets/upgrid-passwort.txt`, nicht im
  Repo). **Täglicher Abruf** (`poll_leg`, beim Start und täglich 07:05, bei Fehler stündlich): Anmeldung über Supabase
  (`assets.upgrid.ch/auth/v1/token`, öffentlicher anon-Schlüssel aus dem Portal-Code), Cookie `sb-assets-auth-token`,
  Export je Monat nach `data/leg/sdat-JJJJ-MM.csv` (fehlende Monate seit `leg.ab`, laufender und Vormonat immer neu).
  Zugang: `energie/secrets/upgrid-benutzer.txt` und `upgrid-passwort.txt` (nicht im Repo, im Container `/secrets`).
  Status in `abruf` von `/api/leg`.
  **LEG in allen Franken-Werten** (seit 27.12.2026): Live rechnet homi mit dem GWS-Rückliefertarif. `Archiv.lesen()`
  rechnet Erlös und Kosten jeder 10-Minuten-Zeile mit den LEG-Anteilen ihrer Stunde nach (`leg.korrigieren`, nur
  Hauptzähler mit Produktion – der zweite Zähler …10898 ist der Allgemeinstrom, siehe `leg.zaehler` in `tarif.json`; Archivdateien bleiben unverändert), sobald UpGrid-Werte da sind (`leg_bis` in
  `/api/archiv`) – damit stimmen Logbuch, Verlauf, Kassenbuch und Wochenbericht. `lesen(..., leg=False)` liefert die
  GWS-Werte wie gemessen (nur `verguetung.py`, Vergleich der Modelle). `current_tariff()` liefert zusätzlich
  `rueckliefer_mit_leg_chf_kwh` (Mischsatz: LEG-Anteil gleicher Monat Vorjahr bzw. letzte 30 Tage × (LEG-Preis − Gebühr)
  + Rest × GWS-Satz) für Amortisation, Wochenbericht, Berater, Speicher-Simulation und Verbraucher-Zuordnung. Die
  Steuerung (Drosseln) bleibt beim GWS-Satz. Der Berater meldet die LEG-Mitgliedschaft unter «geprüft». Anzeige: Retro-Kachel «LEG · Gemeinschaft» im Reiter Bericht (Summe seit Beginn, Aufteilungsbalken LEG/Netz,
  Pixel-Diagramm `chartL` mit kWh an LEG/ins Netz und Vorteil in CHF pro Monat, letzte 12 Monate, Balken antippen = Details), Kunden-Karte «Elektrizitätsgemeinschaft
  (LEG)» im Reiter Strompreis (Kennzahlen seit Beginn, Aufteilungsbalken LEG/Netz, Balkendiagramme Einspeisung
  und Vorteil pro Monat, Tabelle der letzten 6 Monate aufklappbar), Home Assistant `sensor.leg_vorteil_monat`, `sensor.leg_anteil_einspeisung_monat`,
  `sensor.leg_vorteil_gesamt`.
- `/api/speicher`: **Speicher-Simulation** – drei virtuelle Speicher (Stecker 2 kWh/600 W, 5 kWh/3 kW, 10 kWh/5 kW,
  je 95 % Wirkungsgrad pro Richtung) werden alle 5 s mit dem echten Netzsaldo geladen/entladen; Ersparnis =
  vermiedener Bezug × Bezugspreis − beim Entladen anteilig verrechnete entgangene Rückliefervergütung.
  Stand in `energie/data/speicher.json` (nicht im Repo, übersteht Neustarts). Zurücksetzen: Dienst stoppen, Datei löschen.
- `/api/archiv`: **10-Minuten-Archiv**, 5 Jahre: pro Tag eine CSV unter `energie/data/archiv/<Jahr>/<Datum>.csv`
  (vergangene Tage gzip, ~3 KB/Tag, ~5 MB für 5 Jahre; ältere Tage löscht homi selbst). Spalten: Zeit, gemessene
  Sekunden, PV/Verbrauch/Bezug/Einspeisung in kWh, Kosten/Erlös in CHF, Börsenpreis, Quelle (`live` | `ha`).
  Abfrage `?von=&bis=&aufloesung=10min|stunde|tag|monat|jahr`. Die 24-h-Diagramme füllen Lücken nach Neustarts daraus.
  Werte 27.09.–01.10.2026 einmalig aus den 5-min-Statistiken von Home Assistant übernommen (`energie/import_ha.py`).
- **homi-Server** (der NUC selbst) in `/api/status` → `server`: Leistung = CPU+RAM gemessen über Intel RAPL
  (`/sys/devices/virtual/powercap/intel-rapl`, read-only gemountet) + 4 W geschätzt für Platine/SSD/Lüfter
  (`NUC_REST_W`), geteilt durch den Netzteil-Wirkungsgrad (`NUC_NETZTEIL_WG`, geschätzt 0.8 bei ~12 % Last des
  65-W-Netzteils; mit Steckdosen-Messung ersetzen) = Verbrauch an der Steckdose, CPU-Last, Temperatur, RAM, Uptime, Erreichbarkeit HA/nginx, kWh und CHF pro Jahr.
  Auf der Seite: Server im Schrank unter der Treppe (fest im Inventar, eigene Antworten auf alle Verben) und eigene Kachel.
  Dazu RAM- und Disk-Belegung (`ram_pct`, `disk_pct`), `cpu_hoch_min` (wie lange die CPU ohne Unterbruch über 95 % liegt)
  und `warnungen`. Alarm (seit 25.10.2026, `push.py ausfall`, Thema «Störungen»): RAM ≥ 85 % (nach 5 min),
  Disk ≥ 85 % (sofort), CPU 10 min über 95 %; Entwarnung, sobald es vorbei ist. Anzeige: Retro-Kachel (rot bei Warnung),
  App (Mehr → Deine Anlage), HA `sensor.homi_server_*` und `binary_sensor.homi_server_warnung`.
- **Einspeise-Fahrplan** `/api/einspeisung` (Vorbereitung auf dynamische Einspeisetarife ab 2027): pro Stunde heute/morgen
  Börsenpreis, PV-Prognose, typischer Verbrauch (Mittel 7 Tage), Empfehlung (einspeisen / Batterie laden /
  **Einspeisung stoppen** bei Minuspreisen); Wert der Einspeisung dynamisch vs. fix (GWS) und **optimierter
  Batterie-Fahrplan** (virtuelle 5 kWh: lädt in den billigsten bzw. negativen Stunden) vs. einfaches Laden.
  Auf homi: rot blinkendes Warnband bei Minuspreisen heute/morgen, Kachel „Einspeisung dynamisch heute“, Sprüche.
- **Abregel-Übersicht** `/api/abregelung` (`homi/abregelung.py`, seit 04.11.2026, Idee aus dem Solar-Manager-Webinar):
  immer mit dem Modell ab 2027 gerechnet – Stopp = Börsenpreis unter der Abregelschwelle des Quartals. Heute/morgen
  pro Stunde (Prognose-Einspeisung, Stopp ja/nein, Zeitfenster, betroffene kWh, was Einspeisen trotzdem kosten
  würde), Rückblick je Tag/Monat aus dem Archiv (Stunden und eingespeiste kWh unter der Schwelle). Retro: Kachel
  «Abregelung ab 2027» + Diagramm; Kunden-UI: Karte im Reiter Strompreis; HA: `sensor.abregelung_heute`,
  `sensor.abregelung_morgen`, `sensor.abregelung_stunden_diesen_monat`.
- **Solarprognose** `/api/prognose`: Open-Meteo-Einstrahlung auf die Modulebene (`energie/anlage.json`: Stäfa,
  25° Neigung, Azimut +30° = Süd-Südwest, aus den Messdaten bestimmt) × Eichfaktor, der stündlich aus den eigenen
  Messwerten der letzten 14 Tage nachgeführt wird. Heute/morgen/übermorgen in kWh, Spitze, Bewölkung und bestes
  2-Stunden-Fenster. Abendprognose und Messung werden in `energie/data/prognose_log.json` verglichen (Treffsicherheit).
  Rückblick 27.09.–03.10.2026: sonnige Tage ±6 %, trübe Tage bis +23 %.
  Mail jeden Abend um 19:00 (`energie/prognose-mail.py`, Timer `homi-prognose`). HA: `sensor.pv_prognose_heute`,
  `sensor.pv_prognose_morgen`, `sensor.pv_prognose_bestes_zeitfenster_morgen`. Auf homi: Kachel und Sprüche.
- **Messperioden** `energie/messungen.json` (z. B. „Grundlast Abwesenheit“ 04.–09.10.2026, niemand zu Hause):
  `energie/messung-bericht.py "<name>"` wertet das 10-Minuten-Archiv aus (Mittel, Nacht-Median, Minimum, Tage,
  Tagesprofil, Spitzen, Hochrechnung pro Jahr, Vergleich mit bewohnten Tagen) und mailt den Bericht;
  `--nur-anzeigen` gibt ihn nur aus. Einmal-Timer `homi-messung` am 09.10.2026 12:15.
- **App (PWA) mit Push-Nachrichten**: homi ist installierbar (Android: Menü → «App installieren», iPhone: Teilen →
  «Zum Home-Bildschirm», Push ab iOS 16.4). Seite, JS, CSS und Manifest kommen mit `Cache-Control: no-cache` (sonst
  zeigen installierte Apps tagelang alte Versionen); der Service Worker holt sie zusätzlich immer frisch (bei 401 geht
  die Original-Anfrage durch, damit der Login-Dialog erscheint). `www/manifest.webmanifest`, `www/sw.js` (Push anzeigen, Neuladen-Seite
  `www/neuladen.html` bei offline und Serverfehlern, keine Live-Daten im Cache), Icons `www/icons/` (erzeugt mit `energie/icons.py`, Pixel-Art).
  Abschnitt «homi als App» unten auf der Seite: Push ein/aus, Themen (Minuspreise, Prognose, Störungen), Testnachricht.
  - Anmelden: `POST /api/push` (`anmelden`/`abmelden`/`lesen`/`test`; nur Endpunkte der bekannten Push-Dienste
    Google, Mozilla, Apple, Microsoft) → `energie/data/push/abos/<hash>.json` (nicht im Repo).
  - Versand auf dem Host: `energie/push.py` (Web Push mit VAPID, RFC 8291/8292, `python3-cryptography`), Unit-Vorlage
    `homi-push@.service`; Push-Themen: minuspreis, prognose, ausfall, wochenbericht (Montag 08:00, siehe Wochenbericht), netzwerk (neues Gerät im WLAN);
  Timer `homi-push-minuspreis` (06:45), `homi-push-prognose` (19:00), `homi-push-ausfall`
    (alle 5 min: homi weg oder Dienst aus ≥ 15 min, Fronius tagsüber 9–16 Uhr ≥ 30 min; meldet auch die Erholung),
    Pfad-Unit `homi-push-test.path` (Testknopf). Abgelaufene Abos (HTTP 404/410) werden automatisch gelöscht.
  - VAPID-Schlüssel: `energie/data/push/vapid_private.pem` (Secret, nicht im Repo; einmalig `./push.py schluessel`).
    Geht er verloren, müssen alle Geräte Push neu einschalten. `./push.py liste` zeigt die angemeldeten Geräte,
    `./push.py minuspreis --test` schickt einen Test-Alarm.

  ```bash
  cd ~/.config/systemd/user && for u in 'homi-push@.service' homi-push-{minuspreis,prognose,ausfall}.timer homi-push-test.path; do ln -sf ~/domus/energie/$u $u; done
  systemctl --user daemon-reload && systemctl --user enable --now homi-push-{minuspreis,prognose,ausfall}.timer homi-push-test.path
  ```
- **Netzwerk** `/api/netzwerk` (`homi/netzwerk.py`, seit 04.12.2026, Reiter «NETZWERK» in der Retro-Webseite): alle Geräte
  im Heimnetz der letzten 30 Tage aus Pi-hole (`/api/network/devices`, Passwort `PIHOLE_PASSWORT` aus `.env`), jede
  Minute angepingt; online = Ping-Antwort < 3 min oder DNS-Anfrage < 10 min. Bekannte Geräte (Namensmuster in `BEKANNT`)
  stehen im Haus-Bild an ihrem Platz (`NETZ_PLATZ` in `www/index.html`, Lämpchen grün/rot). Handys/Tablets (seit 06.12.2026 auch
  Laptops, z. B. Dell XPS 13 = Girly) ordnet Patrick in der Liste einem Bewohner zu (`POST /api/netzwerk`, `data/netzwerk.json`): ist das Handy in den letzten 20 min im WLAN,
  ist die Figur zu Hause und trägt es, sonst ist sie unterwegs (Tablets und Laptops zählen nicht für die Anwesenheit); fremde Handys liegen auf dem Sofa. Nur home.biber.solar,
  der Monitor-Pi und localhost. Push-Thema «netzwerk»: `push.py netzwerk` alle 5 min (`homi-push-netzwerk.timer`) meldet
  ein neues Gerät einmal (bekannte MACs/Namen in `data/push/netzwerk-bekannt.json`).
  WLAN-Verkehr je Gerät (heute, 24 h, letzte 5 min, Signal) und je Stunde: `energie/netz-verkehr.py` liest alle 5 min
  die 5-Minuten-Statistik des UniFi-Controllers (MongoDB im Container `unifi`, nur lesen, `docker exec`) nach
  `energie/data/netzverkehr.json` (User-Timer `homi-netz-verkehr`). Nur WLAN; Kabel-Geräte und Internet-Zähler fehlen.
- **Webseiten · Top 10** (Retro, Reiter «System», seit 31.12.2026): die zehn meistaufgerufenen Seiten aller Websites
  aus Umami (Hostname + Pfad, Aufrufe, Besucher) für 24 h / 7 / 30 Tage, dazu die Summe je Website.
  `energie/webstatistik.py` fragt alle 10 min die Umami-Datenbank nur lesend ab (`docker exec umami-db psql`, User-Timer
  `homi-webstatistik`) → `energie/data/webstatistik.json`; homi liefert sie unter `/api/webstatistik` nur für
  home.biber.solar.
  Energie: Computer aus der Liste sind Geräte der Verbrauchs-Zuordnung (`geraet`, sonst «notebooks»: Notebooks nur im
  Inventar, wenn ein Laptop im Netz ist). Für den Desktop ist alles vorbereitet (im Netz = läuft, 14-Tage-Zuordnung aus dem
  Pi-hole-Verlauf `/api/history/database/clients`), aber er hängt hinter dem zweiten Router und ist im Heimnetz unsichtbar;
  «DESKTOP-TO7EJN3» ist ein Lenovo-Laptop. Sobald er sichtbar ist: `netzwerk.json` → `bewohner["geraet:<mac>"] = "desktop"`.
- **Logbuch** `logbuch.html` (Link im Kassenbuch): Tag (10 min), Woche, Monat, Jahr, Alles; Ansicht per `#tag`, `#monat` …
- liefert die Webseite `energie/www/index.html` aus (Retro-Adventure-Look, zufällige Geräte passend zum Smart-Meter-Verbrauch).
  Seit 13.11.2026 im C64-Look (Patricks Wahl nach Entwurf): Pixelschrift Press Start 2P, Fliesstext VT323 (beide SIL OFL,
  Lizenztexte in `energie/www/fonts/`), eigene Pixel-Symbole `fonts/homi-zeichen.ttf` (⚠ ● ■ ☀ ▲ ▼ ← → ✓, fehlen in beiden
  Schriften), beiges Monitor-Gehäuse «homi 64», Reiter (Jetzt/Prognose/Geräte/Bericht/Verlauf/System/Alles, letzter Reiter
  im Browser gemerkt, rot blinkend bei Warnungen), Inventar mit Pfeiltasten, C64-Einschaltbild einmal pro Sitzung
  (antippen überspringt, `?boot=halt` hält es zum Prüfen an). Die Reiter ordnen die Kacheln über die Gruppen-Überschriften
  (`h3.gruppe`) zu – neue Kacheln einfach in die passende Gruppe stellen.
  Tag/Nacht richtet sich nach der PV-Leistung: nachts Mond, Sterne, beleuchtete Räume, Nachtstrom-Sprüche;
  der Schlafmodus erscheint nur noch, wenn der Fronius keine Daten liefert.

https://home.biber.solar – nginx (`proxy/conf.d/home.biber.solar.conf`) leitet an `host.docker.internal:8099`,
nur GET/HEAD (Ausnahme: `POST /api/push`, max. 4 kB, eigenes Rate-Limit `home_push`), API mit Rate-Limit
(2 Anfragen/s, Spitzen bis 60 – die Kunden-App lädt beim Start ~20 Dinge auf einmal und wiederholt Fehlschläge).
Manifest, Service Worker, Icons und Neuladen-Seite sind ohne Passwort abrufbar (keine Daten, nötig für Installation/Push). Zertifikat einmalig geholt mit
`docker exec certbot certbot certonly --webroot -w /var/www/certbot -d home.biber.solar --email … --agree-tos -n`
(Erneuerung automatisch).

**Passwortschutz** (HTTP Basic Auth, Benutzer `home`): Hash in `proxy/conf.d/home.biber.solar.htpasswd` (nicht im Repo).
Home Assistant liest intern über `127.0.0.1:8099` und ist nicht betroffen. Passwort ändern:

```bash
cd ~/domus/proxy
printf 'home:%s\n' "$(openssl passwd -apr1 'NEUES-PASSWORT')" > conf.d/home.biber.solar.htpasswd
docker exec nginx nginx -s reload
```

Home Assistant liest per `rest` (in `configuration.yaml`): `sensor.strompreis_bezug`, `sensor.ruckliefervergutung`
(beide CHF/kWh, fürs Energie-Dashboard), `sensor.stromkosten_aktuell`, `sensor.einspeiseerlos_aktuell` (CHF/h).
Börse: `sensor.borsenpreis_day_ahead` (Rp/kWh, Attribute min/max/nächster negativer Preis),
`binary_sensor.borsenpreis_negativ`, `sensor.borsenpreise_prognose` (Attribut `preise` mit allen Stundenwerten).
Dazu `sensor.borsenpreis_day_ahead_chf` (CHF/kWh) für den direkten Vergleich mit den GWS-Tarifen.
Speicher-Simulation: `sensor.speicher_simulation_<grösse>_ersparnis` (CHF seit Start, Attribute heute/Zyklen/
Autarkie/Hochrechnung) und `sensor.speicher_simulation_<grösse>_ladestand` (%); Karten im Dashboard „Energie & Börse“.

**Dashboard „Energie & Börse“** (`/energie-boerse`, in `config/.storage/lovelace.energie_boerse`): Energie-Karten wie im
eingebauten Energie-Dashboard (das sich nicht erweitern lässt) plus aktuelle Preise, Verlauf Börse vs. GWS (7 Tage)
und Tabelle der kommenden Börsenpreise (🟩 unter GWS-Vergütung, 🟨 darüber, 🟥 negativ).

**Energie-Dashboard** (`homeassistant/config/.storage/energy`, nur bei gestopptem HA bearbeiten):
- Netz „GWS“: Bezug `sensor.netzbezug_energie`, Einspeisung `sensor.netzeinspeisung_energie` – kWh-Zähler per
  `integration`-Sensor (in `configuration.yaml`) aus den Fronius-Leistungen `sensor.solarnet_leistung_netzbezug/-einspeisung`,
  weil der Smart Meter im Verbrauchszweig sitzt und selbst keine Netzzähler liefert.
- Preise: `sensor.strompreis_bezug` / `sensor.ruckliefervergutung`, Grundgebühren (Netznutzung + Messtarif,
  CHF 11.35/Monat inkl. MWST) als `cost_adjustment_day: 0.373`.
- Solar: `sensor.symo_8_2_3_m_1_energie_gesamt` (Wechselrichter-Zähler).
- Nachtmodus am Wechselrichter ist aktiv (seit 30.09.2026): Der Fronius misst auch nachts, der Netzbezug wird durchgehend erfasst.

Neue Tarife: Wenn das JSON vom PDF abweicht, `bezug_exkl_override` in `energie/tarif.json` setzen;
neue Rückliefervergütung pro Jahr unter `rueckliefer` eintragen: fest `{"sommer": …, "winter": …}` (GWS 2026: 7/15 Rp.)
oder `{"modell": "referenzmarkt", "minimal": 0.06, "hkn": 0.02, "hkn_an_gws": false}` (GWS ab 2027 laut
Preisinformation Rückliefervergütung 2027 V2: Referenz-Marktpreis PV des Quartals, mind. 6 Rp., exkl. MWST; +2 Rp. HKN
nur bei Übertragung an die GWS – Patrick überträgt sie, also `true`; für kWh an die LEG gibt es keine HKN-Vergütung der GWS). `tarif.rueck_satz` rechnet im laufenden Quartal mit der RMP-Schätzung aus
`verguetung.py` (sonst Minimalvergütung). Danach `cd energie && docker compose restart`.

### E-Mail-Versand (Proton SMTP)

Zwei Absender über `smtp.protonmail.ch:587` (STARTTLS), je mit eigenem Proton-SMTP-Token (Proton erlaubt pro Token
nur die eigene Adresse), beide in `/etc/msmtprc` (root:msmtp 640, nicht im Repo; Sicherung `/etc/msmtprc.vor-homi`):
- Konto `proton` (Standard): **domus@biber.solar** – Systemmails des NUC (Updates, IP-Wechsel, Neustart, Tarifabruf,
  Home Assistant).
- Konto `homi` (seit 13.10.2026): **support@homi.solar** – alle homi-Mails über `energy/mailer.py` (`senden(…)`, Konto
  `homi`, Antwort an support@homi.solar), mit Namen je Mailart: «homi» (Prognose, Minuspreis-Warnung, Bestätigung der
  Gratis-Warnung, Messbericht), «homi Anmeldung» (Login-Codes), «homi Wochenbericht», «homi Anfragen» (Anfragen von
  homi.solar, Antwort an die anfragende Person). `set_from_header auto`, damit der Name erhalten bleibt.

- **Home Assistant:** Integration **SMTP** („domus_mail“, eingerichtet per einmaligem YAML-Import), Entität
  `notify.domus_mail_patrick_biber_solar`. Zugangsdaten zusätzlich als `smtp_username` / `smtp_password` in
  `homeassistant/config/secrets.yaml` (nicht im Repo). Token ändern: Geräte & Dienste → SMTP → Neu konfigurieren.
- **Systemmails:** `/etc/aliases` leitet `root` und alle anderen lokalen Empfänger an `patrick@biber.solar`.
- **Host (`mail`-Befehl):** `msmtp` + `msmtp-mta` (stellt `sendmail` bereit) + `bsd-mailx` (stellt `mail` bereit).
  Konfiguration in `/etc/msmtprc` (`root:msmtp`, `640`, enthält den Token), `msmtp` ist per
  `dpkg-statoverride` setgid `msmtp` – so kann jeder Benutzer senden, aber niemand das Passwort lesen.

```bash
echo "Testinhalt" | mail -s "Betreff" empfaenger@example.com
msmtp --serverinfo            # Verbindung zu Proton prüfen
```

## Betrieb

```bash
# Update eines Dienstes (vorher Backup!)
cd <dienst> && docker compose pull && docker compose up -d

# Logs
docker compose logs -f
```

### Gesamt-Backup und Reserve-PC (`system/backup-extern.sh`, `reserve/`)

**Gesamt-Backup** täglich 03:10 (Timer `domus-backup-extern`, verpasste Läufe beim Start): alles, was nur auf dem NUC
liegt – `.env`, `energie/data` (Archiv, Push-Schlüssel), `login/data`, `energy/abos` + `anfragen`, `proxy/conf.d` (inkl.
Kunden-Instanzen), `proxy/certbot/conf`, `strompreise/data`, `/etc/msmtprc`, `/etc/aliases`, neuestes HA-Backup, Liste
der aktiven Units – als `tar.gz`, **mit gpg (AES-256) verschlüsselt**, Probe-Entschlüsselung, lokal die letzten 3 in
`backups/extern/` (~54 MB) und die letzten 60 auf dem **USB-Stick «BackupDomus»** (ext4, 16 GB, am NUC; nur während
der Kopie unter `/mnt/backup-usb` eingehängt, Kopie per `cmp` geprüft; Stick fehlt → Mail). Fehler → Mail; Störungs-Push, wenn das letzte gelungene Backup älter als 2 Tage ist.
Schlüssel `~/.config/domus/backup-schluessel` (600, nicht im Repo, Kopie bei Patrick).
**Wiederherstellen:** `gpg --decrypt homi-backup-JJJJ-MM-TT.tar.gz.gpg | tar xzf -`
(Online-Backup auf Proton Drive am 14.10.2026 verworfen, Proton-CLI und Sitzung wieder entfernt.)

**Reserve-PC `domus-reserve`** (geplant, Ausfallsicherung im Haus): zweiter PC mit grosser Platte, übernimmt, wenn
der NUC ausfällt. Installation per Ubuntu-Autoinstall: `reserve/autoinstall-vorlage.yaml` (ohne Geheimnisse) →
`reserve/usb-erzeugen.py` erzeugt `user-data` + `meta-data` für einen USB-Stick «CIDATA» (in `backups/reserve-usb/`,
nicht im Repo) und mailt sie mit Anleitung an Patrick. Ergebnis: Ubuntu Server 26.04 LTS wie der NUC (Benutzer
`claude`, sudo, Linger, Docker CE aus derselben Quelle, msmtp, Python), Hostname `domus-reserve`, feste Adresse
192.168.1.24 + DHCP, SSH nur mit Schlüssel `~/.ssh/domus_reserve` des NUC, keepalived installiert (noch aus).
Den Datenträger fürs System wählt Patrick im Installer selbst; die grosse Daten-Platte wird danach nur mit Rückfrage
eingerichtet. **Nächste Schritte, sobald er läuft:** Daten-Abgleich NUC → Reserve (Gesamt-Backup und laufend die
Dienst-Daten), versionierte Backups auf der grossen Platte, automatische Übernahme (keepalived, gemeinsame Adresse,
auf die der Router weiterleitet) und Rückkehr zum NUC.

### Backup Home Assistant

```bash
~/domus/homeassistant/backup.sh   # sichert config/ nach backups/, behält die letzten 10 (KEEP=20 ./backup.sh für mehr)
```

### Webseite biber.solar (`biber-solar/`, `biber-solar-test/`)

Statische Webseite aus https://github.com/patbiber/biber-solar (kein Build-Schritt). Zwei nginx-Container im Netz
`proxy_default`, ohne eigene Ports; der Proxy leitet weiter und hält die Let's-Encrypt-Zertifikate.

| | Hauptseite `biber-solar/` | Vorschau `biber-solar-test/` |
|---|---|---|
| Adresse | https://biber.solar (www → 301 auf ohne www) | https://test.biber.solar (`noindex`) |
| Inhalt | Stand des lokalen Branchs `freigegeben` in `site/`, Timer `biber-solar` alle 5 min (`update.sh`: fetch + `reset --hard`) | **Arbeitskopie** `site/` (Branch `main`), Timer `biber-solar-test` alle 15 min holt neue Commits nur, wenn nichts in Arbeit ist |
| Zweck | was Patrick freigegeben hat | Änderungen sofort ansehen, bevor Patrick «ok» sagt |

Ändern von hier (seit 21.10.2026): in `biber-solar-test/site` bearbeiten → auf test.biber.solar prüfen → commit → nach
Patricks «ok» `git -C biber-solar-test/site branch -f freigegeben main` und `biber-solar/update.sh` (sofort live).
Kein `git push` von Hand: GitHub bekommt `freigegeben` abends gesammelt über den Timer `github-abend`
(`system/github-abend.py`, Deploy-Key `~/.ssh/github_biber_solar` mit **Allow write access** in GitHub unter
biber-solar → Settings → Deploy keys). Ungetrackte Laufzeit-Dateien in `site/` (Haus-Bilder, siehe unten) überleben
`update.sh`, weil `reset --hard` sie nicht anfasst. Bei Stil-Änderungen `?v=` von `biberstyle.css` auf allen Seiten hochzählen.

**Umzug von OVH:** seit 03.10.2026 live auf dem NUC (`proxy/conf.d/biber.solar.conf`, Zertifikat für biber.solar +
www.biber.solar, Erneuerung automatisch). Bei OVH zeigen nur die **A-Einträge** von `biber.solar` und `www` auf den NUC;
MX, SPF, DKIM, DMARC und die Proton-TXT-Einträge bleiben unverändert. `training.biber.solar` ist ebenfalls umgezogen (siehe unten).

```bash
ln -sf ~/domus/biber-solar/biber-{solar,haus-bild}.{service,timer} ~/domus/biber-solar-test/biber-solar-test.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now biber-solar.timer biber-solar-test.timer biber-haus-bild.timer
```

### Verkaufsseite homi.solar (`energy/`)

Hauptadresse seit 09.10.2026: **https://homi.solar**. `www.homi.solar` leitet mit 301, die frühere Adresse
`energy.biber.solar` dauerhaft mit **308** weiter (Pfad, Parameter und Methode bleiben – Bestätigungs-/Abmeldelinks in
alten Mails und Formular-POSTs alter Seiten funktionieren weiter). Mail-Links verwenden `URL` in `energy/mailer.py`.


homi als Angebot für Haus & Betrieb – Start des Geschäfts. Statische Seite `energy/www/` (index.html, style.css, app.js,
keine externen Ressourcen, kein Tracking) und kleiner Python-Server `energy/server.py` (Container `energy`, Port 8080
nur im Netz `proxy_default`).
- **Aufbau seit 15.10.2026** (kurz, ohne Preise, Ziel: viele Anmeldungen und Investoren): Hero mit simuliertem
  Energiefluss (app.js, echte Zürcher Zeit und Sonnenstand, «Ein Tag in 30 Sekunden»), **Funktionen** (`#funktionen`,
  sechs Gruppen ohne Rahmen – Sehen, Verstehen, Benachrichtigt, Steuern («Bald»), Immer dabei, Nach Mass – mit
  Symbol im Farbverlauf und Aufzählung mit runden Haken; Geplantes mit Uhr-Symbol),
  **Minuspreise** (`#einspeisung`, Beispieltag und Gratis-Warnung), **Einblick** (`#einblick`, 4 echte Handy-Ansichten),
  **Plattform** (`#technik`, betriebsbereite Technik ohne Gerätedetails, aufklappbarer technischer Aufbau),
  **Investoren** (`#investoren`), So geht's, **Anmelden** (`#anmelden`), FAQ. Gestrichen: Preise, Dashboard-Demo, KI-Chat.
  Fehlt ein Element, das app.js anspricht, läuft die Seite weiter (`$()` liefert dann ein leeres Objekt).
  Server schickt `Cache-Control: no-cache` für HTML/CSS/JS, dazu Versionsnummer `?v=` an style.css/app.js (bei
  Änderungen hochzählen) – sonst mischt der Browser alte und neue Fassung (verzerrte Bilder, fehlendes Layout).
  Alte Fassung als Vorlage: Git-Verlauf vor dem 15.10.2026.
- **Anmeldeformular** → `POST /api/anfrage` (Pflichtfelder, Honigtopf, Mindestzeit; nginx: max. 2/min pro IP):
  Rolle (Privat, Betrieb, Gemeinschaft, Installateur/Partner, Investor), Objekt, Kontakt und **Systeme** (Solaranlage/
  Wechselrichter, Batterie, Wärmepumpe/Heizung, E-Auto/Wallbox, Smart Meter, Warmwasser, Energieversorger,
  Hausautomation; je Freitext, `SYSTEME` in `energy/server.py`) → `energy/anfragen/neu/*.json` (nicht im Repo) →
  Pfad-Unit `energy-anfrage.path` → `energy/anfrage-mail.py`: Mail «homi-Anmeldung (Rolle): Name» von «homi Anfragen»
  (support@homi.solar) an Patrick, Antwort geht an die anfragende Person. Timer `energy-anfrage.timer` holt stündlich nach.
- Proxy `proxy/conf.d/homi.solar.conf`: Let's Encrypt, strenge CSP, nur GET bzw. POST fürs Formular
  (`energy.biber.solar.conf` enthält nur noch die Weiterleitung).

```bash
cd ~/domus/energy && docker compose up -d
ln -sf ~/domus/energy/energy-anfrage.{service,path,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now energy-anfrage.path energy-anfrage.timer
```

**Minuspreise (homi.solar `#einspeisung`, prominent nach dem Kopfbereich):** Erklärung dynamische Einspeisetarife,
Beispieltag mit Rechnung (−CHF 0.98 ohne Steuerung, +CHF 1.26 mit homi), zwei Angebote:
- **Gratis-Warnung:** Anmeldung `POST /api/warnung` → Double-Opt-in (`energy/abos/ausstehend/`, Versandauftrag
  `abos/versand/` → Pfad-Unit `energy-warnung.path` → `energy/warnung-versand.py` mailt den Bestätigungslink) →
  `abos/aktiv/<abmelde-token>.json`. Abmelden per Link in jeder Mail (`/api/warnung/abmelden?t=…`, List-Unsubscribe).
  Unbestätigte Anmeldungen werden nach 7 Tagen gelöscht. `energy/abos/` ist nicht im Repo.
- **Morgen-Mail** `energy/minuspreis-warnung.py` (Timer `energy-minuspreis`, 06:45): nur an Tagen mit negativen
  Day-Ahead-Preisen; an Patrick mit eigenem Fahrplan aus homi, an alle Abonnenten allgemein mit Handlungstipps
  (Verbrauch verschieben, Wechselrichter per App/Display drosseln). Test: `minuspreis-warnung.py --test` (nur Patrick).
- **Automatisch im Abo** (Paket «Steuerung», Gateway): Einspeisestopp und Batterie nach Börsenpreis.

```bash
ln -sf ~/domus/energy/energy-{warnung.service,warnung.path,minuspreis.service,minuspreis.timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now energy-warnung.path energy-minuspreis.timer
```

### Kunden-Domain homi.solar (`kunden/`)

`homi.solar` ist die Basis-Domain für alle Kunden-Instanzen: **`<name>.homi.solar`** (z. B. `sonnenhof.homi.solar`).
- DNS bei OVH: A-Einträge `homi.solar`, `www` und Wildcard `*` → NUC. Neue Kunden brauchen keinen DNS-Eintrag.
- Mail-DNS wie biber.solar (Proton, seit 13.10.2026): MX `mail.protonmail.ch` (10) / `mailsec.protonmail.ch` (20),
  TXT `v=spf1 include:_spf.protonmail.ch ~all`, `_dmarc` TXT `v=DMARC1; p=quarantine`, Proton-Bestätigung
  `protonmail-verification=ff0b…c039` und DKIM-CNAMEs `protonmail{,2,3}._domainkey` → `…dphnbwa7….domains.proton.ch`
  (alles 13.10.2026). Vorher (zum Zurückstellen): MX 1/5/100 `mx{1,2,3}.mail.ovh.net.`, SPF `v=spf1 include:mx.ovh.com -all`.
- `homi.solar` ist zugleich die Adresse der Verkaufsseite (siehe oben), `www.homi.solar` leitet dorthin weiter.
- Nicht eingerichtete Namen lehnt `proxy/conf.d/00-default.conf` ab (HTTP 444, HTTPS `ssl_reject_handshake`).
- **`kunden/kunde.py`** richtet eine Instanz in einem Schritt ein: DNS prüfen, Zertifikat, Zugang (Standard «login»:
  Anmeldung per Code/Passkey, siehe unten; «passwort»: Browser-Passwort, Benutzer `homi`; «offen»), nginx-Konfiguration aus `kunden/kunde.conf.vorlage`
  (wie home.biber.solar: Basic Auth, CSP, nur GET/HEAD + Push-Anmeldung, App-Hülle ohne Passwort), `nginx -t` mit
  Zurückrollen bei Fehler, Reload.
  Erzeugt `proxy/conf.d/kunde-<name>.conf` und `.htpasswd` – **nicht im Repo** (Kundennamen = Personendaten).

```bash
kunden/kunde.py neu sonnenhof --email kunde@beispiel.ch   # Platzhalterseite, Zugang login für diese Adresse
kunden/kunde.py benutzer sonnenhof +zweite@beispiel.ch    # weitere Adresse
kunden/kunde.py zugang sonnenhof login|passwort|offen
kunden/kunde.py ziel sonnenhof host:8099         # homi-Dienst auf dem NUC (Port)
kunden/kunde.py ziel sonnenhof http://homi-sonnenhof:8099   # Container im Netz proxy_default / WireGuard-Adresse
kunden/kunde.py passwort sonnenhof               # Browser-Passwort statt Login (neues Passwort)
kunden/kunde.py liste
kunden/kunde.py entfernen sonnenhof --ja         # Konfiguration, Passwort, Zertifikat löschen
```

- **Kunden-Oberfläche** `energie/www-kunde/` (modernes, marktfähiges Layout im Stil von homi.solar, hell/dunkel,
  Handy mit Tab-Leiste unten): `energie/server.py` liefert sie für jeden Aufruf über `<name>.homi.solar` aus (Host-Header),
  alle anderen Adressen (home.biber.solar, LAN) bekommen weiterhin die Retro-Seite `www/`. Gleiche API, gleiche Push-Abos.
  Bereiche: Übersicht (Energiefluss live, Kennzahlen heute, Sonne morgen, Strompreis, 24 h), Verlauf (Woche/Monat/Jahr
  aus dem Archiv), Strompreis (Börse heute/morgen, Tarif, Wert der Einspeisung, Fahrplan der Überschuss-Stunden),
  Mehr (App/Push, Batterie-Simulation, Anlage, Kontakt). Diagramme als eigenes SVG mit Werten beim Antippen, keine
  Fremdbibliothek. Anzeigename aus `energie/anlage.json` (`titel`) über `/api/info`.
- **Amortisation** (`/api/amortisation`, Karte oben in der Übersicht, Rechnung unter «Mehr»): Produktion seit
  Inbetriebnahme (Fronius `TOTAL_ENERGY`), Hausverbrauch (Smart Meter, Verbrauchszweig) × Autarkie aus dem homi-Archiv
  = Eigenverbrauch; Wert: Eigenverbrauch × Bezugstarif + Einspeisung × Rücklieferung (heutige Tarife, ohne Alterung).
  Jahresertrag aus dem laufenden Jahr hochgerechnet (typische Monatsanteile), Inbetriebnahme daraus geschätzt.
  Einstellungen in `anlage.json`: `investition_chf` (Patrick: 33'000), `foerderung_chf`, `inbetriebnahme`,
  `jahresertrag_kwh`. Patrick: Investition 32'849.60, Pronovo-Einmalvergütung 3'390 → selbst bezahlt 29'459.60.
  Stand 10.10.2026: 19.9 % zurückverdient, CHF ~1'490/Jahr, Break-even ca. Juli 2042 (nach ~19.7 Jahren).
  Überall vorhanden: Kunden-UI (Karte unten in der Übersicht, Rechnung unter «Mehr»), Retro-Seite (Kachel «Anlage
  abbezahlt») und Home Assistant (`sensor.pv_anlage_amortisiert` mit Attributen, `sensor.pv_anlage_break_even`).
- **Verbraucher-Zuordnung** (`energie/homi/zuordnung.py`, `/api/zuordnung`, Cache 30 min, seit 24.10.2026): schätzt
  aus 14 Tagen Zählerwerten, welche Geräte aus `anlage.json → haushalt.geraete` den Strom brauchen. Grundlast (Median
  01–05 Uhr) aufgeteilt auf gemessene/typische Dauerläufer, Infrarotheizung an langen gleichmässigen Blöcken (Leistung
  daraus geschätzt), Waschgänge aus `messungen.json` («sicher»), übrige Ereignisse > 250 W nach Uhrzeit/Leistung/Dauer
  (Kochen, Spülmaschine, Frühstück, Tumbler). Je Gerät kWh, Netzanteil, CHF, Sicherheit; dazu «läuft gerade vermutlich».
  Anzeige: App (Tab Verlauf «Wer braucht den Strom?»), Retro (Inventar mit echten Geräten), HA-Sensoren
  `sensor.grosster_verbraucher`, `sensor.infrarotheizung_pro_tag_geschatzt`, `sensor.grundlast_zuordnung`.
- **Energieberater** (`/api/berater`, stündlich neu): drei Tipps mit dem grössten Nutzen in CHF/Jahr aus den letzten
  14 Tagen, Kandidaten: Grundlast senken (Median 01–05 Uhr, Ziel −30 %), Nachtverbraucher ≥ 600 W in den Mittag legen,
  Sonnenüberschuss selbst nutzen (Boiler/E-Auto, max. 2'500 kWh) bzw. ohne eigenen Abnehmer Überschuss an Nachbarn
  verkaufen (LEG, seit 2026; Annahme 25 % zu +3 Rp.; entfällt mit Infrarotheizung als Abnehmer), Infrarotheizung
  (mit eingebautem Thermostat: 12 % tiefere Solltemperatur + 30 % Netzstrom ins Sonnenfenster; ohne: Thermostat
  25 %; 180 Heiztage), grosse Geräte in die Sonnenstunden (aus der Zuordnung: 80 % des Netzstroms
  von Spülmaschine/Wäsche, sonst 40 % des Bezugs über der Grundlast), akut: negative Preise heute/morgen (immer zuoberst). Batterie: ohne Batterie Kaufempfehlung aus der
  Speicher-Simulation und Richtpreisen (`BATTERIE_PREISE` in `homi/berater.py`, überschreibbar mit `batterie_preise` in
  anlage.json; Urteil ≤ 8 J. «lohnt sich», ≤ 12 J. «knapp», sonst «lohnt sich nicht»); mit `haushalt.batterie` in
  anlage.json stattdessen Betriebstipps. `haushalt` (warmwasser, boiler_elektrisch, e_auto, waermepumpe, batterie;
  null = unbekannt; Patrick: Warmwasser über Fernwärme, kein E-Auto)
  schärft die Tipps. Jeder Tipp erklärt sich: `warum` (was homi in den Daten sieht) und `rechnung` (Schritte mit den
  echten Zahlen); `auswahl`, `basis` und `geprueft` (auch nicht gezeigte Kandidaten mit Ergebnis), bei der Batterie
  ebenso `warum`/`rechnung`. Überall: Kunden-UI Bereich «Berater» (`/#berater`, aufklappbar «Warum dieser Tipp?» /
  «So hat homi gerechnet»), Retro-Kachel «Energieberater» (Tipp antippen → Figur erklärt das Warum, Tooltip mit Rechenweg)
  + Sprüche,
  HA `sensor.energieberater_tipp_1…3`, `sensor.energieberater_sparpotenzial`, `sensor.energieberater_batterie`
  (Attribute inkl. `warum`, `rechnung`, `geprueft`).
- **Wochenbericht** (`/api/wochenbericht`, `homi/wochenbericht.py`; `?woche=2026-W41`, sonst letzte ganze Woche
  Mo–So): erzeugt, verbraucht, eingespeist, bezogen, Autarkie, Bilanz, Vergleich zur Vorwoche, Tage mit bestem Tag,
  Minuspreis-Stunden, Wert des Solarstroms und Fortschritt der Amortisation, Ersparnis der simulierten Batterien,
  Tipp der Woche (Berater-Tipps reihum). Jeden Montag 08:00 (Timer `homi-wochenbericht`): Mail an Patrick
  (`energie/wochenbericht-mail.py`) und Push-Thema «wochenbericht» (`push.py wochenbericht`). Überall: Kunden-UI
  Karte oben unter «Verlauf» (Wochen blätterbar), Retro-Kachel «Letzte Woche» + Spruch, HA
  `sensor.wochenbericht_solarstrom` (Attribute mit allen Werten) und `sensor.wochenbericht_bilanz`.

  ```bash
  cd ~/.config/systemd/user && ln -sf ~/domus/energie/homi-wochenbericht.{service,timer} . && systemctl --user daemon-reload && systemctl --user enable --now homi-wochenbericht.timer
  ```
- **Fronius-Steuerung über Modbus** (`energie/homi/steuerung.py`, `/api/steuerung`): Modbus TCP am Fronius aktiv
  («Wechselrichter-Steuerung über Modbus» EIN, eingeschränkt auf 192.168.1.23). **Seit 16.10.2026 SCHARF** (Patricks
  Wunsch; `energie/anlage.json` → `steuerung.modus`: `aus` | `test` | `scharf`). Regler alle 10 s, SunSpec-Modelle
  113/120/123:
  - **Automatik:** Börsenpreis unter der Abregelschwelle (Vergütungsmodell, siehe «Vergütung ab 2027») → WMaxLimPct =
    Hausverbrauch + 50 W (Nulleinspeisung), sonst frei. Beim festen Tarif drosselt homi deshalb nie.
  - **Schalter Ein/Aus:** Standby über Conn = 0; Zustand in `data/steuerung.json`, übersteht Neustarts.
  - **Sicherheitsnetz:** jeder Befehl mit Ablaufzeit 5 min, homi erneuert ihn jede Minute. Fällt homi aus, gibt der
    Fronius selbst frei. Getestet: Drosseln wirkt sofort; nach dem Einschalten aus Standby speist er nach ~2 min ein.
  - **Container mit wenig Rechten (seit 22.10.2026):** `energie` und `energy` mit `no-new-privileges`, `cap_drop: ALL`,
    nur `CAP_DAC_OVERRIDE` (Schreiben in Datenordner von claude); Formular homi.solar: einzeilige Felder ohne
    Zeilenumbrüche (`zeile()`/`einzeilig()` in `energy/server.py`), Mail-Betreff immer einzeilig.
  - **Schutz gegen gefälschte Anfragen (CSRF, seit 21.10.2026):** POST auf `/api/steuerung`, `/api/geraete`, `/api/heizung`, `/api/push`
    nur mit `Content-Type: application/json` und – falls der Browser sie schickt – `Origin` = eigene Seite und
    `Sec-Fetch-Site` same-origin; sonst 403 und Eintrag «Abgewiesen (fremde Herkunft)» im Log. Grund: bei
    home.biber.solar schickt der Browser das Basic-Auth-Passwort auch bei heimlich abgesendeten fremden Formularen mit.
  - **Schalten nur mit Anmeldung:** POST `/api/steuerung` `{"wr":"ein|aus"}` / `{"regel":true|false}` nur über nginx
    (home.biber.solar mit Passwort, biber.homi.solar mit Login; Absender 172.18.x) oder von HA (127.0.0.1). Direkt aus
    dem LAN → 403.
  - **Oberflächen:** Retro grosser roter Knopf (zweimal drücken), App-Karte im Tab «Strompreis» (Ausschalten mit
    Bestätigung), HA `switch.wechselrichter`, `switch.automatik_minuspreis`, `sensor.fronius_steuerung` (+ `_modbus`,
    `_begrenzung`, `sensor.steuerungstest_*`). Protokoll der Aktionen (wer, wann) in allen drei.
  - **Abrechnung:** Minuspreis-Stunden, abgeregelte kWh (scharf: geschätzt aus der Solarprognose), Kosten zum fixen
    Tarif vs. Nutzen zum Börsenpreis. Mail am 30.10.2026 (`steuerung-bericht.py`, Timer `homi-steuerung-bericht`).
- **Vergütung ab 2027** (`energie/homi/verguetung.py`, `/api/verguetung`, seit 19.10.2026; Grundlage: EnV-Revision
  Mai 2026, Art. 12/12a, in Kraft 1.1.2027): ohne andere Abmachung Spotpreis Day-Ahead CH pro Stunde (später
  Viertelstunde) zum **SNB-Tageskurs** (RSS `snb.ch/public/de/rss/exchangeRates`, Wochenende = letzter Werktag,
  Rückfall EZB); Minimalvergütung < 150 kW (bis 30 kW 6 Rp., darüber 180/kW) als **Quartalsausgleich** auf jede kWh,
  wenn der Referenz-Marktpreis darunter lag. Referenz-Marktpreise PV **offiziell vom BFE**
  (`https://www.bfe-ogd.ch/ogd60_rmp_quartalspreise.csv` und `…_monatspreise.csv`, Datensatz BFE-DS-0020, alle 12 h,
  Kopie in `data/rmp_bfe.json`); im laufenden Quartal BFE-Monate + eigene Schätzung (Spotpreis × eigene PV) für den
  Rest; `verguetung.rmp_offiziell` übersteuert. Geprüft an Swissolars Beispielen 2025 (Q2: 2.76 Rp. → Prämie 3.24).
  **Abregelschwelle** = −(Ausgleich + Herkunftsnachweise `hkn_rp`) (Swissolar «Abnahmevergütung»); Ausgleich bei
  negativen Preisen gilt (Quartalsabrechnung), abschaltbar mit `ausgleich_bei_minuspreis: false`. HKN: Zahl oder
  `{"sommer": …, "winter": …}` (Winter Okt–März); in Minuspreis-Stunden entfallen sie meist (CKW 2027) und zählen
  deshalb nur mit `hkn_bei_minuspreis: true` zur Schwelle (Solar-Manager-Webinar 04.11.2026). 30–150 kW:
  Minimalvergütung 180/kW Rp. bzw. 6.2 Rp. ohne Eigenverbrauch (`eigenverbrauch: false`).
  `verguetung.modell`: `fix` (GWS 2026: 7/15 Rp.) und `referenzmarkt` (GWS ab 2027; `modell_ab: {"2027-01-01": "referenzmarkt"}` schaltet am Stichtag um) →
  Abregeln lohnt sich nie, die Fronius-Steuerung drosselt dann nicht; `boerse` → drosseln unter der Schwelle. Die
  Abrechnung der Steuerung rechnet immer mit dem Modell ab 2027 nach. Vergleich je Quartal (fix, Quartalsdurchschnitt,
  Börse + Ausgleich, mit/ohne Abregeln) auf derselben Basis (kWh mit gespeichertem Börsenpreis). Fahrplan mittelt
  Viertelstundenpreise pro Stunde. Überall: App-Karte «Vergütung ab 2027» (Tab Strompreis), Retro-Kachel, HA
  `sensor.vergutung_abregelschwelle_2027` und `sensor.vergutung_referenz_marktpreis_quartal`.
  Offen bei der GWS: intelligenter Zähler (Lastgang)? Rückliefertarif 2027?
- **Infrarotheizung** (`energie/homi/heizung.py` + `tuya.py`, `/api/heizung`, seit 05.11.2026): «Dachstock-Heizung»
  (Tuya «Smart XL», 650 W, im WLAN «homi» des UniFi-AP, 192.168.1.103, MAC 2c:f4:32:6c:eb:f0 – bei
  Adresswechsel sucht homi die MAC in der ARP-Tabelle). homi spricht sie **lokal** an (Tuya 3.3, Port 6668, AES in reinem
  Python, keine Cloud, keine Zusatzbibliothek); Local Key in `.env` (`TUYA_HEIZUNG_KEY`, ausgelesen einmalig mit tinytuya
  über das Tuya-IoT-Projekt). Nicht zusätzlich mit Tuya Local in HA einbinden – die Heizung erlaubt nur eine lokale
  Verbindung. Konfiguration `anlage.json` → `heizung`: Zeitplan (Patrick 05.11.2026: 05:15 18 °C, 06:10 aus, 17:00 18 °C,
  21:00 15 °C, jeden Tag), **Solarwärme** (Überschuss ≥ 800 W im 2-Minuten-Mittel, Heizung herausgerechnet, oder
  negativer Börsenpreis → 20 °C, wenn der Plan weniger vorsieht; aus unter 200 W; mind. 10 min zwischen Wechseln) und
  **Kuschel-Knopf** (22 °C für 2 h, nochmals drücken = beenden). Vorrang Kuscheln > Solarwärme > Plan. homi schreibt nur
  bei einem Wechsel der Vorgabe – von Hand oder in Smart Life Verstelltes bleibt bis zum nächsten Wechsel; fällt homi
  aus, bleibt die letzte Einstellung. Protokoll/Kuscheln in `data/heizung.json`. Überall: Retro-Kachel, App-Karte
  (Übersicht), HA `sensor.heizung`, `sensor.heizung_raumtemperatur`, `sensor.heizung_solltemperatur`,
  `switch.heizung_kuscheln`, `sensor.heizung_leistung`, `sensor.heizung_heute`; nginx erlaubt `POST /api/heizung` (nur angemeldet).
  **Verbrauch geschätzt:** Die Heizung meldet keine Leistung – liegt der Raum unter der Soll-Temperatur, rechnet homi
  mit 650 W (kWh, Solaranteil, Heizstunden pro Tag in `data/heizung.json`). Im Pixelhaus der Retro-Seite steht die
  Heizung dann mit diesem Wert fest im Dachstock (statt der Schätzung nach Tageszeit).
- **Smarte Steckdosen** (`energie/homi/geraete.py`, `/api/geraete`, seit 18.10.2026): myStrom WiFi Switch v2
  (MAC FCF5C419ED7C, zuletzt 192.168.1.211 per DHCP – homi sucht sie bei Adresswechsel über die MAC; WLAN-Aussetzer
  werden erst nach 30 s als «nicht erreichbar» gemeldet). Konfiguration in `energie/anlage.json` → `geraete`,
  Zustand/Verbrauch in `data/geraete.json`. Zurzeit die **Solarladestation** (Ladegeräte für Handy & Co.):
  Automatik nach **Solarüberschuss** (Einspeisung + eigener Verbrauch der Steckdose, 2-Minuten-Mittel): EIN ab 200 W,
  AUS unter 100 W, mind. 5 min zwischen Schaltungen der Automatik, zusätzlich EIN bei negativem Börsenpreis; ohne
  Messwerte (Neustart) bleibt alles, wie es ist. Modus auto/ein/aus von Hand (POST nur angemeldet oder von HA).
  **Sicherheitsnetz:** homi schaltet nur über den Timer der Steckdose ein (`/timer?mode=on&time=300`, jede Minute
  erneuert) → fällt homi aus, ist sie nach 5 min aus. Zählt Verbrauch, Solaranteil und Laufzeit. Überall: App-Karte in
  der Übersicht, Retro-Kachel mit AUTO/EIN/AUS, HA `sensor.ladestation_handy` (Name «Solarladestation», + `_leistung`,
  `_heute`) und `select.ladestation_handy_modus`. (Zuerst war «Heizung Dachstock ab 3 kW» geplant – verworfen.)
  **Messsteckdose Render-PC** (seit 30.12.2026): zweite myStrom WiFi Switch v2 CH (MAC FCF5C4189920, zuletzt
  192.168.1.68) vor nautilus, in `anlage.json` mit `"nur_messen": true`: homi schaltet sie nie aus, nutzt keinen Timer,
  schaltet das Relais wieder ein, wenn es aus ist (Eintrag im Protokoll), kein Modus (POST abgelehnt). Retro und
  Kunden-Oberfläche zeigen sie ohne Knöpfe («misst nur»), sie zählt nicht zur Ladeleistung im Pixelhaus. HA:
  `sensor.render_pc_leistung`, `sensor.render_pc_heute` (per `selectattr('id', 'eq', 'renderpc')`, die
  Solarladestation bleibt `geraete[0]`). Die HA-Integration «myStrom» (nur .211) startet nicht («Unsupported device type: WS2»), wird nicht gebraucht.
  Vorfall 30.12.2026 ~18:45: Der Eintrag stand in `anlage.json`, bevor der Code `nur_messen` kannte. Die alte Regel setzte
  beim Start den 5-min-Rückfall-Timer der Steckdose und stürzte dann ab (KeyError) → nach 5 min Relais AUS, nautilus
  verlor beim Rendern den Strom. Seitdem schaltet homi ein Gerät ohne vollständige Regel (`ein_ab_w` und `aus_unter_w`)
  nie und setzt keinen Timer. Neue Steckdosen erst nach dem Code-Update in `anlage.json` eintragen.
- **GitHub nur am Abend** (seit 21.10.2026, Wunsch Patrick): tagsüber nur lokale Commits. Timer `github-abend`
  (täglich 20:00 + Zufall bis 1 h 45 min, keine Nachholläufe) startet `system/github-abend.py`: holt Neues von GitHub
  (rebase), baut die noch nicht hochgeladenen Commits mit Zeitstempeln im Abendfenster nach (gleicher Inhalt, Autor,
  Nachricht; per `git commit-tree`, Arbeitsverzeichnis bleibt unberührt) und pusht. Repos: `~/domus` (main) und
  `biber-solar-test/site` (Branch `freigegeben` → main, danach wird die Vorschau darauf umgehängt). Fehler → Mail.
  Probelauf: `system/github-abend.py --jetzt --trocken`. biber.solar live: `biber-solar/update.sh` holt den lokalen
  Branch `freigegeben` (Fallback GitHub).
  Haus-Bilder im Domus-Beitrag (seit 06.12.2026): immer die vier neuesten, jeden Tag ein neues. User-Timer
  `biber-haus-bild` (täglich zufällig 09–15 Uhr) startet `biber-solar/haus-bild.sh`: Szene aus Retro-homi fotografieren
  (Puppeteer, `haus-bild.js`), als `domus-haus-JJJJMMTT-HHMM.webp` direkt in `biber-solar/site` und die Vorschau legen,
  `domus-haus.json` nachführen (neueste zuerst, höchstens 4, ältere Bilder gelöscht) – Laufzeit-Dateien, nicht im Git.
  Handy-Breite 390 px in dreifacher Auflösung, auf der Seite je über die ganze Textbreite untereinander
  (`#domus-haeuser` in `biberstyle.css`, seit 06.12.2026). Ohne `domus-haus.json` bleibt `domus-retro-nacht.webp`.
  Von Hand ein Bild nachlegen: `biber-solar/haus-bild.sh` (Bilder unter 10 KB werden verworfen).
- **Englische Fassungen** (seit 21.10.2026): homi.solar/en/ (Verkaufsseite, `en/privacy.html`) und biber.solar/en/ (alle
  Seiten, Repo biber-solar). Sprachwahl: «/» ohne Zusatz → 302 nach `/en/`, wenn die erste Browsersprache nicht de/gsw
  ist (homi: `energy/server.py` do_GET, biber.solar: `map $http_accept_language` in `biber-solar*/nginx.conf`, dort mit
  `absolute_redirect off`). Umschalter oben rechts (Wappen = Deutsch, Globus = English) verlinkt die Gegenseite;
  deutsche Links zeigen auf `/index.html`, damit niemand zurückgeleitet wird. Kein Cookie. `hreflang`-Links für
  Suchmaschinen. Formular auf Englisch: Auswahlwerte bleiben deutsch (Server-Prüfung), Feld `sprache` kommt in der Mail
  an Patrick mit («auf Englisch antworten»). Mails an Abonnenten bleiben vorerst Deutsch (steht so auf der Seite).
- **Webstatistik Umami** (`umami/`, https://stats.biber.solar, seit 20.10.2026): Container `umami` + `umami-db`
  (Postgres 16) im eigenen Netz `statistik` (nur Umami + nginx; seit 22.10.2026 bewusst NICHT in proxy_default, damit ein
  übernommenes Umami nicht an die homi-Schalt-Schnittstelle kommt – homi nimmt Befehle nur aus 172.18.x) und `intern`, Geheimnisse `UMAMI_DB_PASSWORT`/`UMAMI_APP_SECRET` in `.env` (`umami/.env`
  ist ein Verweis darauf, für die Variablen-Ersetzung von Compose). Login: Benutzer `patrick`, Passwort in
  `~/.config/domus/umami-login` (600; Standard-Login admin/umami ist ersetzt). Zählskript `/s.js`, keine Cookies, keine
  IP gespeichert, «Do Not Track» respektiert, `access_log off` für stats. Login-Bremse: `/api/auth/login` höchstens
  10 Versuche/Minute pro Adresse (Puffer 5, sonst 429). Websites: biber.solar, homi.solar, academy.biber.solar
  (Script im eigenen HTML) und seit 31.12.2026 auf Patricks Wunsch **alle übrigen Seiten, auch mit Anmeldung**:
  3dach, mypv, home.biber.solar, projects, domus (Home Assistant), shine, training und alle Kunden `<name>.homi.solar`
  (zusammen als Website «kunden.homi.solar»). nginx setzt das Script vor `</head>` ein (`proxy/conf.d/02-umami.conf`:
  `map $host $umami_id`; `umami.inc` mit `sub_filter`, `Accept-Encoding ""`, in den HTML-`location`s inkl. `/login/`),
  mit `data-exclude-search`/`-hash` (der Solarcheck schreibt die Adresse in den Hash) und einem `before-send`-Haken, der
  den Seitentitel leert (homi-Kundenname, Vikunja-Aufgaben). CSPs erlauben `https://stats.biber.solar` (shine zusätzlich
  den sha256-Hash des Inline-Hakens). Neue Kunden bekommen das über `kunden/kunde.py` + `kunde.conf.vorlage`.
  Test-Seiten zählen nicht. IDs in `~/.config/domus/umami-websites.json` (im HTML öffentlich). Ereignisse auf homi.solar: «Anmeldung abgeschickt»
  (mit Rolle), «Minuspreis-Warnung abonniert», Klicks auf «Jetzt anmelden» und «Investoren-Gespräch». CSP von
  homi.solar erlaubt stats.biber.solar. Löschen nach 25 Monaten: `umami/aufraeumen.sh` (Timer `umami-aufraeumen`,
  monatlich). Backup: Datenbank-Auszug im Gesamt-Backup. Wöchentliches Image-Update inkl. Prüfung `/api/heartbeat`.
- **UniFi-Controller** (`unifi/`, seit 05.11.2026): UniFi Network Application (`jacobalberty/unifi`, Netz host) für den
  Access Point UAP-AC-Pro – WLAN «homi» im Heimnetz 192.168.1.0/24 (gleiches Netz wie Fronius und homi), u. a. für die
  Infrarotheizung im Dachstock. Oberfläche https://192.168.1.23:8443, nur im Heimnetz (Firewall: 8080/8443/3478/10001
  nur aus 192.168.1.0/24). Daten in `unifi/data` (nicht im Repo). Der AP läuft auch ohne Controller weiter.
  Wöchentliches Image-Update inkl. Prüfung `/status`.
- **EnergyHub Academy** (`academy/`, https://academy.biber.solar, seit 06.11.2026): Lern- und Mitgliederplattform
  für die Solar-EnergyHubs in Ghana, Kamerun und Togo (Auftrag MPower Ventures / REPIC 2025.16). Code und Inhalte im
  **eigenen Repo** `academy/repo` (→ github.com/patbiber/energyhub-academy, privat; nicht Teil von domus). FastAPI +
  SQLite, Container `academy` (read-only, als uid 1000, nur im Netz proxy_default).
  **Test-Site und Freigabe (seit 01.12.2026):** Entwickelt wird in `academy/repo` (Branch `main`). Die Test-Site
  **https://test.academy.biber.solar** (`academy-test/`, Container `academy-test`) baut aus dieser Arbeitskopie
  (`academy-test/update.sh`), hat eigene Daten (`academy-test/data`, frische Datenbank, keine echten Mitglieder), ist nie
  indexiert, Umami zählt dort nicht, und Mails gehen nur an die Admins mit «[TEST]» im Betreff (`academy-test-mail.path` →
  `academy-mail.py test`, sonst nach `outbox/blocked`). Die echte Academy baut nur aus dem Branch `freigegeben`
  (Git-Worktree `academy/live`): nach Patricks «ok» `git -C academy/repo branch -f freigegeben main && academy/update.sh`. Login per Mail-Code oder freiwilligem Passwort (seit 01.12.2026, scrypt, Sperre nach 5 Fehlversuchen), Beitritt mit Profil und Fähigkeiten, Freigabe durch Admin
  (`ACADEMY_ADMINS` in `.env`), Lektionen EN/FR als Markdown (`repo/content`), Quiz, Bestätigung der Präsenzteile,
  Admin-Übersicht mit Filtern und CSV, News mit «Share on WhatsApp» (Kanal-Link `ACADEMY_WHATSAPP_CHANNEL`),
  Fragen pro Lektion (Trainer antwortet), Themen-Voting (`/topics`), Push-Meldungen ans Handy (Web Push, Schlüssel
  `academy/data/vapid_private.pem`, im Backup), Zertifikate pro Track (prüfbar unter `/verify`), Assessment-Report
  pro Markt (`/admin/report`). Alle drei Tracks EN/FR (Track 2 aus dem
  Verkaufsleitfaden, Track 3 aus solartech). Mails: die App legt sie in `academy/data/outbox`, `academy-mail.path` (systemd --user) startet `academy-mail.py`
  (msmtp, eigenes Konto academy mit Proton-SMTP-Token nur für academy@biber.solar, Absender und Antwort «EnergyHub Academy <academy@biber.solar>»; seit 19.12.2026 auch HTML-Teil und Zusatz-Header für den Newsletter, eine Mail pro Sekunde, `energy/mailer.py` mit `html=`). Datenbank-Kopie
  jede Nacht ins Gesamt-Backup. Eigene Datenschutzerklärung `/privacy` (EN/FR/DE). Bis zu Patricks «ok»: noindex.
- **LG-Kühlschrank** (seit 06.11.2026, 192.168.1.61, Modell 2RES1VE61NFWC): lokal alle Ports zu, darum über die
  offizielle HA-Integration **LG ThinQ** (Cloud, Land CH, persönlicher Schlüssel von connect-pat.lgthinq.com, nur in
  `homeassistant/config/.storage`). Liefert Tür offen/zu, Soll-Temperatur Kühl/Gefrier (änderbar), Express-Modus und
  Benachrichtigungen – keine Ist-Temperatur, keinen Verbrauch.
  **Tür-Warnung:** Automation `homi_kuehlschrank_tuer` (configuration.yaml, bei jeder Änderung und alle 5 min) meldet
  die Tür per `rest_command.homi_kuehlschrank` an homi (`POST /api/kuehlschrank`, nur von HA auf 127.0.0.1;
  `GET` zeigt Zustand und `offen_s`). Timer `homi-push-kuehlschrank` (jede Minute, `push.py kuehlschrank`) schickt nach
  2 min offen einen Push «🧊 Kühlschrank offen» (Thema `kuehlschrank`, in der App abwählbar) und beim Schliessen «✅ zu».
- **Lautsprecher und Minuspreis-Ansage** (seit 13.11.2026): Zwei Google-Cast-Geräte – «Stubä speaker» (Chromecast Audio, 192.168.1.26,
  Stereoanlage Wohnzimmer) und «Dachstock Holodeck» (Chromecast Ultra, .89, Aktivboxen) – sind in Home Assistant über die
  Integration «Google Cast» eingebunden (`media_player.stuba_speaker`, `media_player.dachstock_holodeck`). homi zeigt nur den
  Status in der Retro-Kachel «Lautsprecher» (`homi/lautsprecher.py`, `/api/lautsprecher`, fragt `:8008/setup/eureka_info`,
  Geräte in `anlage.json` → `lautsprecher`). Wird der Börsenpreis negativ (Sensor `binary_sensor.borsenpreis_negativ`, 1 Minute
  stabil), sagen beide Lautsprecher zwischen 07 und 21 Uhr den Preis an (Automation `homi_minuspreis_ansage` in
  `homeassistant/config/configuration.yaml`, `tts.speak` mit Google Translate auf Deutsch). Datenschutz: nur der Ansagesatz
  (Preis) geht dafür ans Internet (Google Translate), keine Personendaten. Die Ansage hängt an Home Assistant, nicht an homi.
- **Projektverwaltung** (`projekte/`, https://projects.biber.solar, seit 14.11.2026): Vikunja (Container `vikunja`, SQLite in
  `projekte/data`, nicht im Repo; im Gesamt-Backup, im Abgleich zur Reserve und im wöchentlichen Image-Update). Projekte:
  MPower-Mandat, Webseite, Shop, Splitboard, Surfen, Daten, Mediation, EMS, homi Screen – je Kanban mit den Spalten Ideen ·
  Zu tun · In Arbeit · Wartet · Erledigt. Konto `patrick`; keine Selbstregistrierung – Konten für Externe legt Claude an:
  `docker exec vikunja /app/vikunja/vikunja user create -u <name> -e <mail> -p <passwort>`, danach teilt Patrick einzelne
  Projekte (lesen / schreiben / Admin) oder per Link (Link-Freigabe ist an). Kein Mailversand. JWT-Schlüssel
  `PROJEKTE_JWT_SECRET` und API-Token für Claude `VIKUNJA_TOKEN` (gültig bis 14.11.2027) in `.env`; `projekte/.env` ist ein
  Link darauf. nginx `proxy/conf.d/projects.biber.solar.conf` (noindex, Login-Bremse). Datenschutz: Abschnitt 6a in
  homi.solar/datenschutz.html (DE/EN).
- **Pi-hole** (`pihole/`, seit 06.11.2026): DNS- und DHCP-Server fürs Heimnetz, blockiert Werbung und Tracker für alle
  Geräte. Die Sunrise-Box lässt den DNS-Server nicht ändern, darum ist **ihr DHCP aus** und Pi-hole verteilt die Adressen
  (Pool .50–.250, 24 h, Gateway .1, DNS 192.168.1.23). Feste Adressen (Fronius .221, myStrom .211, Heizung .103,
  UniFi-AP .94, Ubiquiti .196, Kühlschrank .61, Chromecast Stubä .26, Chromecast Holodeck .89, Belkin .141, Hue-Bridge .229) stehen in `pihole/compose.yml`
  (`FTLCONF_dhcp_hosts`). Oberfläche http://192.168.1.23:8053/admin (Passwort `PIHOLE_PASSWORT` in `.env`), nur aus
  192.168.1.0/24 (Firewall). Netz host (DHCP braucht Broadcasts), DNS nur auf eno1 gebunden, weil systemd-resolved
  127.0.0.53 hält. Blocklisten: Standard (Werbung/Tracker) + Erwachsenen-Seiten (StevenBlack porn-only, Wunsch
  Patrick 06.11.2026; liegen in `pihole/data`, Pflege über die Oberfläche → Lists). Nach oben Cloudflare mit DNSSEC. Der NUC hat seit 06.11.2026 **feste Adressen** .20/.23 (Netplan,
  Gateway .1) und fragt direkt Cloudflare – er hängt nicht an Pi-hole. **Fällt der NUC aus, in der Sunrise-Box DHCP
  wieder einschalten.** Daten in `pihole/data` (nicht im Repo). Wöchentliches Image-Update inkl. Prüfung per `dig`.
  **Dienste sperren** (seit 06.12.2026): `pihole/sperre.py an netflix youtube` legt Regex-Sperren (Kommentar
  «domus-sperre …») fürs ganze Haus an, `sperre.py aus` hebt alle auf, `status` zeigt sie. Nur für heute:
  `systemd-run --user --on-calendar='<Datum> 23:59:30' --unit=domus-sperre-aus /usr/bin/python3 …/pihole/sperre.py aus`.
  Umgehbar mit eigenem DNS (DoH, iCloud Privat-Relay) oder mobilen Daten; pihole-zweit bekommt die Sperre nicht.
  **Schalter «Fernsehluege»** in Retro-homi (Kachel neben der Ladenglocke, seit 06.12.2026): AN/AUS erlaubt bzw.
  sperrt Netflix + YouTube über dieselben Einträge (`energie/homi/fernsehen.py`, `GET/POST /api/fernsehen`, nur
  home.biber.solar mit Anmeldung; Muster in `fernsehen.py` und `pihole/sperre.py` gleich halten). AUS gilt, bis jemand
  wieder AN drückt.
- **Datenschutzerklärung homi** (`energy/www/datenschutz.html`, https://homi.solar/datenschutz.html): gilt für
  homi.solar, biber.solar und alle Seiten mit Anmeldung (Webstatistik seit 31.12.2026 auch dort, Abschnitt 3); verlinkt aus Formularen, Fuss von homi.solar, Login-Seite,
  App (Tab «Mehr») und Retro-Seite. biber.solar hat eine eigene, verweist für homi hierher.
- **Neuladen-Seite statt Fehlermeldung** (`energie/www-kunde/neuladen.html`, `www/neuladen.html` ist ein Verweis darauf,
  seit 19.10.2026): eine Seite ohne externe Dateien mit grossem Pfeil nach unten – nach unten ziehen oder antippen lädt
  neu, von selbst nach 4/8/15/30/60 s (Zähler im sessionStorage, die App setzt ihn beim Start zurück). nginx liefert sie
  bei 500/502/503/504 aus (`error_page` in `home.biber.solar.conf` und über `kunden/kunde.py` in jeder Kunden-Instanz,
  dort zusätzlich im Anmelde-Block, weil eine eigene `error_page` die des Servers ersetzt; Mount
  `../energie/www-kunde:/usr/share/nginx/homi:ro`). Die Service Worker zeigen sie offline und bei Serverfehlern.
  Ursache der Fehler damals: homi-login schrieb beim stündlichen Verlängern der Sitzung alle gleichzeitigen Anfragen
  in dieselbe Zwischendatei → Absturz (behoben: eigene Zwischendatei pro Thread, Sperre, Verlängern darf scheitern).
- **Grundsatz:** Jede Funktion in allen Oberflächen (Retro, Kunden-UI, Home Assistant), ausser gerätespezifische
  (z. B. Verbrauch des NUC). Stand 10.10.2026 zusätzlich angeglichen: Batterie-Simulation in der Retro-Seite,
  Verlauf «Tag» und «Gesamt» in der Kunden-UI, HA-Sensoren `sensor.einspeisung_dynamisch_heute`,
  `sensor.minuspreise_heute`, `sensor.minuspreise_morgen`.
- **Erste Instanz: https://biber.homi.solar** = Patricks eigenes homi (Ziel `host:8099`, seit 09.10.2026, Zugang login
  für patrick@biber.solar seit 12.10.2026; home.biber.solar
  läuft parallel weiter). Push-Abos und Daten teilen sich beide Adressen, die App muss pro Adresse installiert werden.
- Der Platzhalter (`kunden/platzhalter.html`, «Hier wohnt bald ein homi») ist immer öffentlich; das Passwort gilt,
  sobald ein Ziel gesetzt ist. `beispiel.homi.solar` ist die öffentliche Musterseite (ohne Passwort).
- **Wildcard-Zertifikat `*.homi.solar`** (seit 09.10.2026, Name `wildcard.homi.solar`): alle Kunden-Instanzen nutzen
  es, `kunde.py` holt dann kein Einzelzertifikat mehr → Kundennamen erscheinen nicht in den öffentlichen
  Certificate-Transparency-Logs, neue Instanzen sind in unter einer Sekunde eingerichtet.
  Geholt mit `proxy/wildcard-cert.sh` per DNS-01: `proxy/ovh-dns-hook.py` setzt den TXT-Eintrag `_acme-challenge`
  über die OVH-API, wartet 90 s und löscht ihn danach wieder (das offizielle Plugin certbot-dns-ovh bräuchte zusätzlich
  das Recht, alle Zonen aufzulisten). Hook und Zugangsdaten liegen in `proxy/certbot/conf/` (`ovh.ini`, 600, nicht im
  Repo); der certbot-Container erneuert es mit denselben Hooks. Nach einem OVH-Schlüsselwechsel `wildcard-cert.sh`
  erneut aufrufen (schreibt `ovh.ini` neu, holt nur bei Bedarf ein neues Zertifikat).
- DNS bleibt öffentlich: Wer den Namen kennt, kann ihn auflösen → trotzdem neutrale Namen empfehlen.
- IP-Nachführung: `system/ovh-dns.py` führt beide Zonen nach (biber.solar und homi.solar mit `""`, `www`, `*`;
  TTL 300 s). Fehlen für eine Zone Rechte, meldet es sie als «NICHT möglich» (Exit-Code 2), die anderen laufen weiter.

### Anmeldung der Kunden-Instanzen (`login/`)

Statt Browser-Passwortfenster: **Code per Mail** (6 Ziffern, 15 min gültig, max. 5 Versuche; dazu ein Link, der erst
nach Klick auf «Jetzt anmelden» gilt – Mail-Scanner öffnen Links) und danach optional **Passkey** (Face ID /
Fingerabdruck, WebAuthn ES256). Angemeldet bleibt man 180 Tage (Cookie `__Host-homi`, HttpOnly, Secure, SameSite=Lax,
gleitend verlängert); «Abmelden» unter «Mehr → Dein Konto» in der App, dort auch Passkeys einrichten und entfernen.
- Dienst `login/server.py` (System-Dienst `homi-login` unter eigenem Benutzer `homi-login` – kein sudo, kein Docker,
  gehärtet mit `NoNewPrivileges`, `ProtectSystem=strict` u. a., `systemd-analyze security`: 3.1; Zusatzgruppe `msmtp`
  für den Mailversand; Host-Python mit `python3-cryptography`; seit 22.10.2026), lauscht nur am
  Gateway des Docker-Netzes (`172.18.0.1:8098`). nginx fragt per `auth_request /_auth` → `/pruefen`, setzt pro Instanz
  `X-Homi-Instanz`; nicht angemeldet: Seiten → 302 `/login/`, `/api/` → 401 (die App leitet dann selbst um).
- Schutz: POST nur mit passendem `Origin`, max. 3 Code-Mails pro Adresse in 15 min, gleiche Antwort für unbekannte
  Adressen (keine Rückschlüsse), nginx-Zone `home_login` (20/min). Mails über `energy/mailer.py` (Absender domus@biber.solar).
- Daten in `login/data/` (nicht im Repo; per ACL nur `homi-login` und `claude`, neue Dateien 660 mit Default-ACL): `instanzen/<name>.json` (wer sich anmelden darf: `"benutzer"` einzelne Adressen, optional `"domaenen"` ganze Domänen, genau ohne Subdomänen – heute nur bei 3dach),
  `sitzungen/`, `passkeys/`. Test ohne echten Versand: `LOGIN_MAIL_DATEI=<datei>` (schreibt Mails in die Datei).
- Service Worker (beide Oberflächen, Cache v3): gibt Weiterleitungen (z. B. zur Anmeldung) als echte Weiterleitung
  zurück – sonst zeigt eine installierte App bei abgelaufener Sitzung eine Fehlerseite.

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin homi-login && sudo usermod -aG msmtp homi-login
sudo setfacl -m u:homi-login:x /home/claude   # Durchgang zum Code; login/data: siehe ACL oben (setfacl -R / -d)
sudo cp login/homi-login.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now homi-login
journalctl -u homi-login                           # Protokoll
kunden/kunde.py benutzer biber +neue@adresse.ch      # Anmelde-Adressen pflegen (-adresse entfernt)
```

### Trainingsseite training.biber.solar (`training/`)

Solar- & Haustechnik-Wissen, MkDocs Material, Quelle https://github.com/patbiber/solartech (`docs/`, `mkdocs.yml`).
- `update.sh` (Timer `training`, alle 15 min): holt neue Commits nach `training/src/`, baut mit dem Image
  `squidfunk/mkdocs-material:9` nach `training/ausgabe/build-<commit>/` und schaltet erst danach den Link
  `ausgabe/aktuell` um (nie eine halbfertige Seite). Erzwingen: `training/update.sh --neu`.
- Die Bilder in `docs/` sind im Repo als **absolute Symlinks auf den alten OVH-Pfad**
  `/var/www/html/training.biber.solar/solartech/…` angelegt; der Build hängt den Klon deshalb zusätzlich unter
  diesem Pfad ein. Wer die Links im Repo relativ macht (`../Bild.png`), braucht das nicht mehr.
- Container `training` (nginx, read-only) im Netz `proxy_default`; Proxy `proxy/conf.d/training.biber.solar.conf`,
  Let's Encrypt. Seit 03.10.2026 auf dem NUC (vorher OVH), Inhalt beim Umzug mit der OVH-Seite verglichen (identisch).

```bash
ln -sf ~/domus/training/training.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now training.timer
```

### Solarcheck mypv.biber.solar (`mypv/`)

Testseite für Leads (13.12.2026): Adresse mit Autocomplete eingeben, danach zeigt die Seite Dachflächen auf dem
Luftbild, Stromertrag, Anlagengrösse (ca.), Gebäudetyp, Baujahr, Heizung, Bauzone, Elektrizitätswerk mit Strompreis und passende Empfehlungen
(z. B. Öl/Gas → PV + Wärmepumpe, ZEV ab 3 Wohnungen). Button «Beratung anfragen» öffnet ein vorausgefülltes Mail.
- **Impulsberatung vor Ort** (seit 22.12.2026, Patrick: Solarcheck zur Impulsberatung wie der EKZ-Besuchsbericht
  erweitern): Link «Beratungsmodus (für Berater)» in der Fusszeile oder `?beratung` in der URL schaltet die Karte
  «Impulsberatung vor Ort» ein (bleibt im Gerät eingeschaltet, `localStorage mypv-beratungsmodus`). Formular `BFELD`:
  Besuch, Gebäude und Dach, Heizung und Warmwasser, Elektroanlage (Anschlusssicherung, Zählerplatz, Verteilung,
  Internet), Verbrauch und Pläne, Ausführung, Fazit – seit 22.12.2026 in der Reihenfolge des Wegs durchs Haus (Patrick):
  1 Dach (inkl. Montage, Gerüst, Drohnenflug), 2 HAK, 3 HV (Standort WR/Speicher, Leitungsweg, Internet), 4 Heizung
  (inkl. WP geplant), 5 Ladestation (E-Auto, km, Wallbox, Leistung), 6 besondere Wünsche (Speicher, Notstrom, Optik),
  Stromverbrauch, Fazit; Bericht-Kapitel und Fotokategorien in derselben Reihenfolge; Fotos (Kamera oder Datei, Kategorie und Legende, verkleinert auf
  1600 px JPEG). Gemessener Verbrauch, geplantes E-Auto (0.18 kWh/km) und geplante Wärmepumpe ersetzen in den Varianten
  die Typwerte (`verbrauchVorOrt`, gemessener Wert im Verhältnis Haushalt/Heizung des Modells aufgeteilt). «Vorschlag
  aus der Berechnung einsetzen» schreibt Fazit und nächste Schritte aus «Wirtschaftlich ideal» (bzw. der von Hand gewählten Belegung), Elektro-, Asbest- und
  Zugangsangaben, Kernzone/Schutz. «Bericht als PDF» baut `#bericht` (Kapitel Fazit, Gebäude, Heizung, Elektro,
  Verbrauch, Solaranlage mit 3D/Luftbild/Varianten, Ausführung/Planung, Bewilligung, Förderung/EW, Offert-Checkliste,
  Fotos, Links; eigene Gliederung und Texte, Biber-Design) und öffnet den Druckdialog (`body.drucke-bericht`, Druck-CSS
  A4) → «Als PDF sichern». **Daten nur im Gerät**: Formular in `localStorage` (`mypv-beratung:<Adresse>`, inkl. Dachwahl,
  Personen, Steuersatz, Heizöl-Angabe), Fotos als data-URL in IndexedDB `mypv-beratung` (CSP erlaubt `data:`, nicht
  `blob:`). Übertragen ohne Server mit «Als Datei sichern» / «Datei laden» (JSON inkl. Fotos, ohne Originale);
  weitere Beratungen (Gerät und Server) als Liste unten.
- **Ablage auf dem NUC** (seit 22.12.2026, Patrick: Fotos auch von der Drohne in voller Auflösung auf den Server,
  nichts verlieren, wenn das Handy weg ist): Container `mypv-api` (`mypv/api/server.py`, Python-Standardbibliothek,
  read-only, Benutzer 1000, nur im Netz `proxy_default`) speichert in `mypv/beratungen/` (nicht im Repo, 700):
  `b/<sha256(Adresse)[:24]>/beratung.json` (Formular, Foto-Liste mit Zeichnungen) und `fotos/<sha256(id)[:24]>-data|bild|orig`
  (verkleinert, mit Zeichnung, Original ≤ 80 MB; nur JPEG/PNG/HEIC/WebP). Löschen verschiebt nach `papierkorb/`
  (von Hand leeren). Zugang: Proxy lässt `/api/beratung/` nur mit homi-login-Sitzung der Instanz `mypv` durch
  (`auth_request`, `login/data/instanzen/mypv.json`, heute nur Patrick; Anmeldeseite `/login/` mit Code per Mail bzw.
  Passkey, Texte sagen noch «homi»); die API verlangt für PUT/DELETE zusätzlich `X-Mypv: 1`, `Origin` mypv.biber.solar
  und `Sec-Fetch-Site: same-origin`. Seite: zuerst lokal speichern, angemeldet 2.5 s nach jeder Änderung abgleichen
  (`bSync`: PUT Formular + Liste, dann fehlende Fotodateien; `f.hoch` merkt, was oben ist; Original danach im Gerät
  gelöscht), beim Öffnen einer Adresse neueren Serverstand übernehmen (`bServerLaden`, Vergleich `d.t`). Datenschutz:
  Abschnitt 6b in `energy/www/datenschutz.html` / `en/privacy.html` (Aufbewahrung bis 2 Jahre nach der Beratung);
  Fusszeile verlinkt sie. Backup: `mypv/beratungen` in `system/backup-extern.sh`, Reserve über die nächtliche rsync-Kopie. Die Seite selbst ist
  wie biber.solar gesichert (Repo biber-solar: GitHub abends, Reserve-Kopie von `biber-solar*/site`); `mypv/daten`
  lässt sich jederzeit neu erzeugen (`sb3d/aufbereiten.sh`, `strompreise.py`), `mypv/dsm-cache` ist reiner Zwischenspeicher.
- **Drohnenfotos vom Handy** (seit 22.12.2026, Android): FolderSync auf dem Handy lädt neue Bilder aus dem Ordner von
  DJI Fly per WebDAV nach `https://mypv.biber.solar/eingang/` (Container `mypv-eingang`, dufs 0.48, read-only,
  Konfiguration `mypv/eingang.yaml` nicht im Repo: Benutzer `drohne`, Passwort-Hash; Klartext für die Einrichtung in
  `mypv/secrets/eingang-passwort.txt`). Nur hochladen – Überschreiben und Löschen ergeben 403. Dateien landen in
  `mypv/beratungen/eingang/` und bleiben dort (sonst lädt FolderSync sie erneut). `mypv-api` prüft alle 30 s
  (`eingang_pruefen`): JPEG 45 s unverändert → GPS und Aufnahmezeit (Pillow in `mypv/api/pakete`, nicht im Repo,
  neu installieren siehe `compose.yml`), Vorschau 480 px, Zuordnung zur nächsten Beratung mit `d.ort` (setzt die
  Seite beim Speichern) im Umkreis von 250 m: Original als Hardlink, Vorschau 1600 px, Eintrag `quelle: drohne`,
  `bericht: false`. Stand je Datei in `eingang-index.json`. Rest (ohne GPS, zu weit weg) zeigt die Seite als «📥
  Eingang» mit Häkchen → «Hierher übernehmen» / «Ignorieren». DNG und Videos bleiben nur im Eingang-Ordner.
  PUT der Beratung führt die Fotolisten zusammen (Server-Fotos bleiben, ausser ihre id steht in `d.geloescht`).
  Pro Foto «im Bericht» an/aus (Drohnenfotos standardmässig aus).
- **Fotos beschriften** (seit 22.12.2026, Patrick: «nach 5 Monaten weiss ich nicht mehr, wo was hinkommt»): «✏️
  Einzeichnen» bzw. Tipp aufs Foto (nach «Foto aufnehmen» automatisch) öffnet einen Vollbild-Editor für das Handy
  (`#zeichnen`, Canvas, Pointer-Events): Leitungen mit dem Finger nachfahren (DC rot, AC blau, Daten/LAN grün gestrichelt,
  Pfeil am Ende), Symbole antippen und setzen (`ZSYM`: Wechselrichter, Batterie, Kombi WR + Batterie z. B. GoodWe ESA,
  Kernbohrung, Zähler, Verteilung, Wallbox, Wärmepumpe, Dose) mit eigener Beschriftung, Text; verschieben, grösser/
  kleiner, löschen, rückgängig. Gespeichert als Vektordaten `f.anno` (0–1 relativ zum Bild) neben dem Original `f.data`
  (bleibt bearbeitbar) plus `f.bild` (JPEG mit Zeichnung) für Vorschau und Bericht; die Legende (Gerät: Beschriftung)
  steht unter dem Foto und im PDF. Export/Import nimmt Zeichnungen mit.
- **Als App aufs Handy**: `www/manifest.webmanifest` (Start `/?beratung`, eigenständiges Fenster) und Icons
  `icon-180/192/512.png`; `nginx.conf` liefert das Manifest als `application/manifest+json`. Im Browser «Zum
  Home-Bildschirm». Achtung iPhone: Die Home-Bildschirm-App hat einen eigenen Speicher, getrennt von Safari – Beratungen
  bei Bedarf per Datei übertragen. Offline geht der Solarcheck nicht (Bundesdaten werden live geladen).
- **Dachflächen wählen** (seit 15.12.2026, `renderWahl`, `WAHL`): nach der Adresse zuerst nur die Karte «Dachflächen
  wählen» – zoombare Leaflet-Karte (seit 22.12.2026, `wahlMap`; Luftbild ZH bzw. swisstopo, darüber halbtransparent
  der Sonnendach-WMS `ch.bfe.solarenergie-eignung-daecher` mit allen Dächern in eigener Pane) mit den Flächen der
  Adresse (Nummern wie in der Tabelle) und Liste mit Kästchen; antippen schaltet um. **Anderes Dach wählen** (Patrick
  22.12.2026: falsches Dach, Nachbarhaus): Tipp auf ein Dach ohne geladene Fläche → Sonnendach-`identify` am Punkt →
  alle Flächen dieses Gebäudeteils (`building_id`) werden angehängt und angewählt (`dachHinzu`, in der Liste «anderes
  Dach»); das 3D-Modell nimmt Gebäudeteile unter gewählten Flächen bei jeder Berechnung neu dazu (abgewählte andere
  Dächer werden wieder grau); liegt eine gewählte Fläche mehr als 45 m vom 3D-Mittelpunkt, lädt «OK – berechnen» das
  3D-Modell um die Mitte der gewählten Flächen neu (`modellFuerWahl`, sonst fehlten Gebäude jenseits von 70 m). Flächen werden über `flKey`
  (`building_id` + `df_nummer`) unterschieden – `df_nummer` allein wiederholt sich bei Häusern aus mehreren Gebäudeteilen
  (vorher fielen z. B. an der Oberdorfstrasse 69 in Hittnau die beiden grossen Flächen weg). Vorschlag: gut geeignete Flächen, sonst die mittleren, sonst alle; Knöpfe «Vorschlag», «Alle». Erst «OK –
  berechnen» zeigt den Rest (`auswerten`, `#nach-wahl`); danach «OK – neu berechnen». Alles rechnet nur mit den
  gewählten Flächen: Kennzahlen, Monatsertrag, Förderung, Varianten («Ganzes Dach» = alle gewählten), 3D-Entwurf
  (echtes Modell: 3D-Fläche wird über die Lage den Sonnendach-Polygonen zugeordnet; überdeckt sie gewählte und
  nicht gewählte, liegen die Module nur in den gewählten), Karte (nicht gewählte blass), Mail (Flächennummern).
- **Flachdach immer Ost-West** (seit 15.12.2026, `owFeld`, `owAchse`): Modulpaare 10° nach Osten und Westen
  (Zelt, Hochkanten aneinander), 25 cm zwischen den Paaren, kein Reihenabstand. Achse immer parallel zur Dachkante:
  Richtung mit der grössten Kantenlänge im Umriss der Fläche (nicht der Dreiecke), davon die Achse näher an Ost.
  Wirtschaftlichkeit: 0.16 kWp/m² (`A.kwpProM2Flach`, statt 0.147), Ertrag pro kWp × 0.98 gegenüber Sonnendach
  (rechnet Flachdächer horizontal, `A.owErtrag`); Rangfolge der Flächen nach Ertrag pro kWp.
- **Repo, Vorschau und Freigabe wie biber.solar** (Patrick 22.12.2026): Die Seite liegt im Repo biber-solar
  (github.com/patbiber/biber-solar), Ordner `mypv/` – `mypv/index.html` (eine Datei, kein Build) + Leaflet 1.9.4 unter
  `mypv/vendor/leaflet/`, Manifest und Icons. Ändern in `biber-solar-test/site/mypv/` und dort committen → Vorschau
  **https://test.mypv.biber.solar** (Container `mypv-test`, Proxy `proxy/conf.d/test.mypv.biber.solar.conf`, noindex,
  nur lesend; ohne Beratungs-Ablage/Login/Drohnen-Eingang, `/api/dsm` geht). Nach Patricks «ok»
  `git -C biber-solar-test/site branch -f freigegeben main` + `biber-solar/update.sh` → live (Container `mypv` liest
  `biber-solar/site/mypv`), GitHub abends. Achtung: die Freigabe gilt fürs ganze Repo (biber.solar und mypv),
  vorher `git log freigegeben..main` prüfen. biber.solar leitet `/mypv` auf mypv.biber.solar um (beide nginx.conf).
  Laufzeitdaten bleiben in domus `mypv/daten/` (nicht im Git; beide Container: `/srv/daten`, nginx-Alias `/daten/`).
  Backend (mypv-api), nginx.conf und Proxy bleiben in domus.
- Daten holt der **Browser** direkt beim Bund (api3.geo.admin.ch, CORS offen, kein Key): `SearchServer` (Adresse →
  LV95, EGID aus `featureId`), Sonnendach-Layer `ch.bfe.solarenergie-eignung-daecher` (`find` über `gwr_egid`, sonst
  `identify` → `building_id` → `find`), GWR-Layer `ch.bfs.gebaeude_wohnungs_register` (Feature `<egid>_<edid>`).
- **Planung und Ablauf** (seit 15.12.2026, `renderPlanung`, Grundlage Patricks Solarteur-Skript
  github.com/patbiber/solartech `basics.md`): Hinweise zu Ausrichtung (Süd/Ost-West/Nord), Flachdach Ost-West
  (Ballast/Statik, Dachhaut; zum Vergleich der Süd-Reihenabstand A = (sin α / tan β + cos α)·L mit β = 90° − Breite −
  23.44°, 21.12. mittags),
  Unterdach bei < 20°, Traufhöhe → Absturzsicherung/Gerüst mit grober Gerüstkostenschätzung (Traufenlänge der belegten
  Flächen × (Traufe + 1 m) × 20 Fr./m², `dachKennzahlen`), Schneefang, Baujahr < 1992 → Asbest (Eternit), Solarpflicht
  für Neubauten > 300 m², Netzanschluss (TAG ab 3.7 kVA, 40 A ≈ 27.6 kVA), dazu die Checkliste Dachaufnahme → Baugesuch
  → TAG → IA → Apparatebestellung → Montage → MPP/SiNa → Abnahmekontrolle → Pronovo → Steuern.
  Haushaltsverbrauch nach BFE-Typwerten: EFH mit Auswahl 1–5+ Personen (`A.hhBFE`, Standard 3), MFH 2'750 kWh pro Wohnung.
  **Wärmepumpe – Richtwerte** (`wpAuslegung`, Konstanten `WP`): EBF aus GWR `gebf`, sonst Grundfläche × Geschosse × 0.85;
  Heizlast = EBF × Kontrollwert (< 1980: 65, bis 1999: 50, bis 2009: 40, danach 35 W/m²) + Warmwasser 250 W/Person
  (MFH 2.2 Pers./Wohnung); WP-Leistung × 24/22 (EW-Sperrzeit); Wärmebedarf = (Heizlast + WW) / 28 K × 16 h × HGT
  (Heizgradtage aus Sonnendach, sonst 3300) – Leistung und Energie aus derselben Quelle, Sonnendach-Wärmebedarf nur
  als Vergleich (Hinweis bei > 35 % Abweichung); ohne Fläche Rückrechnung aus dem Sonnendach-Wärmebedarf. Strom =
  Wärme / JAZ (Luft 3, Sole 4). Erdsonde: max(Q·(1 − 1/JAZ) / 70 kWh/m, Entzugsleistung / 35 W/m), > 250 m auf mehrere
  Sonden verteilt; Abstände ZH 6 m / 3 m Grenze / 2 m Gebäude. Ohne Fläche und mit unplausibel kleinem
  Sonnendach-Wert (Heizlast < 1.5 kW) nur das Eingabefeld. **Heutiger Verbrauch** (Feld «Heutige Heizung», seit
  15.12.2026, `HEIZVB`, gilt nur für die gewählte Adresse): Liter Öl / kg Öl (× 1.19) / m³ Gas (× 0.93 l Öl) und
  Warmwasser mit Kessel oder elektrisch → Verbrauchsmethode BFE hat Vorrang: Q_H = Liter / 300 (WW elektrisch 265),
  über 800 m ü. M. 330 bzw. 295 (Terrainhöhe aus swisstopo `rest/services/height`, `HOEHE`); Wärmebedarf = Liter ×
  10 kWh × 0.85 Nutzungsgrad (+ 800 kWh/Person, wenn das WW heute elektrisch ist); Vergleich W/m² mit dem
  Kontrollwert (Hinweis «saniert» bzw. «Verbrauch prüfen»). Die Wirtschaftlichkeit rechnet weiter mit dem
  Sonnendach-Wärmebedarf (nur bei bestehender WP/Elektroheizung).
- **Mein Standort** (seit 15.12.2026, Knopf im Suchfeld): Browser-Geolocation (nur nach Freigabe, HTTPS) → LV95 →
  Gebäude, auf dessen Dach der Punkt liegt (Sonnendach-`identify`, EGID), sonst nächster GWR-Eingang im Umkreis 50 m,
  dann 200 m (mit Hinweis «bitte prüfen»); danach normaler Ablauf wie bei einer eingetippten Adresse. Die Koordinate
  geht nur an api3.geo.admin.ch, gespeichert wird nichts. Bei Genauigkeit > 100 m Hinweis.
  Luftbild von wmts.geo.admin.ch. Der NUC speichert nichts, kein Umami.
- **Bauzone** (seit 13.12.2026): zuerst die kommunale Nutzungsplanung von geodienste.ch (WMS `npl_nutzungsplanung_v1_2_0`,
  GetFeatureInfo `grundnutzung` als GML → genauer Name wie «Untere Altstadt / Kernzone städtisch»); nicht alle Kantone
  liefern dorthin (ZH z. B. nicht), dann die harmonisierten Bauzonen `ch.are.bauzonen` (nur Hauptnutzung wie «Wohnzonen»,
  dazu die BFS-Nr.). Kern-/Dorf-/Altstadt- bzw. Zentrumszonen → Hinweis aufs **Baugesuch** und Empfehlung «Baugesuch
  einplanen», mit Link auf die kantonale Richtlinie (`KANTON_SOLAR` in `index.html`: ZH, BL «immer Baugesuch», SO, AG
  «in der Regel», BE, LU, SG, GR nur Link; Links am 13.12.2026 geprüft) und den Bundes-Leitfaden (EnergieSchweiz 2023).
  Kennt die Seite nur die harmonisierte Hauptnutzung, sagt sie nicht «Meldung genügt», sondern weist auf Kernzone/
  Ortsbildschutz hin: Die Zürcher Altstadt steht dort z. B. als «Mischzonen», ZH liefert den BZO-Plan nicht an geodienste.ch.
  Darum fragt die Seite im Kanton ZH zusätzlich den kantonalen WMS ab: `https://maps.zh.ch/wms/ARPOerebZH`, Layer
  `nutzungsplanung-gemeinden`, GetFeatureInfo `text/plain` (CORS offen) → `typ_gde_bezeichnung` (z. B. «Wohnzone 2/1.9»,
  «Kernzone») und `typ_zh_bezeichnung`. Gefunden über die Themenliste des GIS-Browsers (`https://maps.zh.ch/gb3/v4/topics`).
- **Orthofoto ZH** (seit 13.12.2026): im Kanton ZH zeigt die Karte das kantonale Orthofoto (`https://maps.zh.ch/wms/AREOrthoBackgroundZH`,
  Layer `ortho_zh_aktuell`, WMS in EPSG:3857), umschaltbar auf swisstopo; sonst swisstopo SWISSIMAGE.
- **Förderung vom Bund** (seit 13.12.2026): Einmalvergütung (Pronovo) aus der geschätzten Anlagengrösse, Ansätze für
  angebaute Anlagen aus EnFV Anhang 2.1 Ziff. 2.9 (Stand 1.7.2026: 360/300/250 Fr./kW, anteilsmässig über die Klassen)
  und der Änderung vom Nov. 2026 (ab 1.4.2027 < 30 kW: 400 Fr./kW) – Tabelle `EIV` in `index.html`, **bei jeder
  EnFV-Änderung nachführen**. Rücklieferung: Mindestvergütung 6 Rp./kWh für Anlagen < 30 kW (`RUECK_MIN`), Link auf
  pvtarif.ch. Den EW-genauen Rückliefertarif gäbe es über die pvtarif-API des VESE, die braucht aber einen Lizenzschlüssel.
  Kommunale/kantonale Förderung: Link auf energiefranken.ch mit der PLZ der Adresse. Die Daten dort sind strukturiert
  (JSON im Seitenquelltext, z. B. Uerikon: Gemeindewerke Stäfa 50 % der EIV, max. 10 000 Fr.), werden aber bewusst nicht
  übernommen: private Datenbank ohne offene Lizenz – vorher Erlaubnis bzw. Datenzugang bei energiefranken anfragen.
- **Umfeld** (seit 22.12.2026, `loadUmfeld`/`renderUmfeld`, Karte unter Förderung/Denkmal): bestehende PV-Anlagen aus dem
  Register `ch.bfe.elektrizitaetsproduktionsanlagen` (BFE/Pronovo) im Umkreis von 150 m, eigenes Gebäude über die EGID
  (dann Empfehlung «Bestehende Anlage erweitern»); Drohnen-Einschränkungen `ch.bazl.einschraenkungen-drohnen` am
  Gebäude (nur im Beratungsmodus sichtbar): rot bei Einschränkung unter 120 m (mit Stelle, Telefon, Vorlauf), grün sonst;
  Zonen ab 120 m (CTR) nur als Hinweis. Beide Abfragen direkt aus dem Browser an api3.geo.admin.ch (CSP schon erlaubt).
- **Denkmal und Ortsbild** (seit 13.12.2026): KGS-Inventar des Bundes (`ch.babs.kulturgueter`, Punkt ≤ 12 m oder gleiche
  Adresse, ohne Sammlungen); im Kanton ZH zusätzlich der kantonale/regionale Ortsbildschutz (`maps.zh.ch/wms/OrtsbildschutzZH`,
  Layer `ortsbildperimeter-flaeche`). Das Denkmalinventar ZH (`ArchDenkmalZH`) liefert per GetFeatureInfo öffentlich keine Daten (GetMap zeigt die Objekte als Punkte), der
  ISOS-Perimeter ZH deckt ganze Städte ab (zu grob) – beide nicht verwendet. Treffer → Hinweis Baubewilligung + Empfehlung.
- **Varianten und Speicher** (seit 13.12.2026): Schätzmodell im Browser (`renderVarianten`, Annahmen gesammelt in `A`).
  Verbrauch: Haushalt nach BFE (EFH je nach gewählter Personenzahl, Standard 3 Pers. = 4 375 kWh) bzw. 2 750 kWh pro
  Wohnung, dazu Wärmepumpe (Wärmebedarf aus Sonnendach
  `bedarf_heizung` + `bedarf_warmwasser`, Werte in MJ → /3.6; JAZ Luft 3.0, Erdsonde 4.0) oder Elektroheizung, nach
  Heizgradtagen auf die Monate verteilt. PV: Leistung = Fläche × 0.147 kWp/m², spezifischer Ertrag aus Sonnendach
  (Ertrag = Strahlung × Fläche × 0.16 → 0.20 kWp/m² bei Sonnendach). Stundensimulation mit fünf Tagestypen je Monat,
  Speicher 90 % Wirkungsgrad. Varianten: ganzes Dach (Klasse ≥ 3), ganzes Dach + bester Speicher, nur Südseite (±45°,
  Neigung ≥ 10°), «wirtschaftlich ideal» (Grösse in Schritten, beste Flächen zuerst, Speicher 0–40 kWh; Maximum von
  Ersparnis minus Annuität und Unterhalt). Kosten 6 000 + 1 600 Fr./kWp, Speicher 2 500 + 650 Fr./kWh, 2 % Zins.
  Einspeisung mit der Mindestvergütung (vorsichtig). Sonnendach-Monatswerte kommen in der Reihenfolge `monate`
  (11, 10, …, 1, 12) – `monthly()` sortiert sie (das Monatsdiagramm war vorher falsch herum).
  Steuerabzug (seit 14.12.2026): (Investition − Einmalvergütung) × Grenzsteuersatz (Auswahl 0–35 %, Standard 25 %),
  reduziert Kosten, Annuität und Amortisation. Regeln nach Swissolar-Merkblatt Nr. 9 (`steuerRegel`): alle Kantone,
  nur bestehende Gebäude (GWR-Baujahr ≥ 5 Jahre, ZH ≥ 1 Jahr; VS und BE auch Neubau); Speicher nur in AG, BE, ZH, SG,
  SO, OW, SZ eingerechnet. Hinweis: Eigenmietwert-Abschaffung ab 1.1.2029 (Bundesrat 1.4.2026) – Abzug beim Bund weg,
  Kantone dürfen Energiespar-Abzüge bis 2050 weiterführen; dann `steuerRegel` nachführen.
  Einspeisung (seit 14.12.2026): Abnahmevergütung nach Stromgesetz = Referenz-Marktpreis (RMP) des Quartals, mindestens
  die Minimalvergütung (6 Rp. bis 30 kW, darüber 180/kW Rp. bis 150 kW, Art. 12 Abs. 1bis EnV); die Differenz zahlt
  das Werk als Minimalvergütungsprämie. Gerechnet mit den RMP des letzten vollständigen Jahres je Monat der simulierten
  Einspeisung. Automatisch: `strompreise.py` holt bei jedem Wochenlauf die BFE-Open-Data-Datei
  https://www.bfe-ogd.ch/ogd60_rmp_quartalspreise.csv (Spalte `Price_pv_CHF_MWh`) und schreibt `mypv/daten/rmp.json`;
  sobald Mitte Januar Q4 erscheint, rechnet die Seite mit dem neuen Jahr. Die Werte 2025 in `RMP` sind nur Rückfall. Link auf das Swissolar-
  Faktenblatt «Dynamische Abnahmevergütung» (ab 2027 Börsenpreis je Viertelstunde, Minimalvergütung bleibt).
  Ersetzt die pauschalen 6 Rp.; VESE-pvtarif bräuchte einen Lizenzschlüssel.
  Über 30 kVA (seit 22.12.2026, Patrick; verifiziert mit EKZ «Gesetzliche Grundlagen für Stromproduzenten» 19.12.2025,
  EKZ-Rückliefertarife 2026, EKZ-Tarifsammlung 2027 und dem Verordnungstext Art. 12 Abs. 1bis EnV – Bundesrecht, nicht
  nur Kanton Zürich): Wechselrichter ≈ 0.9 × kWp (`kvaWR`); über 30 kVA Pflicht: Registrierung im HKN-System von Pronovo,
  Beglaubigung durch akkreditierten Auditor, Messung der Nettoproduktion → eigener Produktionszähler. `messKosten`
  rechnet ihn als laufende Kosten (EKZ-Messtarif 2027 inkl. MWST: direkt bis ≈ 55 kVA 80 Fr./Jahr, Wandler 324 Fr./Jahr)
  in Ertrag und Break-even; Hinweis «Über 30 kVA: eigener Produktionszähler» in der Planung, Anzeige beim Regler
  (`minText`: Minimalvergütung, Produktionszähler). Einmalige Auditor-Kosten nicht eingerechnet (kein belegter Wert).
  Break-even (`breakEven`): kumulierter Geldfluss über 25 Jahre (Investition nach Förderung und Steuern, Einsparung
  mit 0.5 %/Jahr Degradation, Unterhalt, Speicherersatz nach 15 Jahren zu 60 %, ohne Zins und Preisänderung);
  Spalte «Break-even» je Variante, Balkendiagramm für «Wirtschaftlich ideal».
- **3D-Entwurf als Titelbild** (seit 14.12.2026, `render3D`): eigene SVG-Axonometrie ohne Bibliothek. Sonnendach liefert
  nur 2D-Polygone; Höhen geschätzt (Traufe = GWR-Geschosse × 2.9 m, jede Fläche steigt von ihrer unteren Kante mit
  tan(Neigung)). Gefälle und Module immer parallel zum Dachrand (längste Kante quer zur Sonnendach-Ausrichtung; die
  Ausrichtung selbst weicht oft 10–20° ab). Module 1.13 × 1.72 m, 0.5 m Randabstand, hochkant oder quer (was mehr
  passt), Anzahl aus der Variante «Wirtschaftlich ideal» (0.43 kWp/Modul); Flachdach Ost-West (siehe oben).
  Dachaufbauten aus swissSURFACE3D (seit 22.12.2026, `ladeDSM`/`hindernisse`, global `DSMD`/`HIND`/`SURF`; nur auf Wunsch:
  Knopf «⛰ Dachaufbauten» beim Entwurf, standardmässig aus, bei jeder neuen Adresse wieder aus – Patrick): erst dann holt die Seite
  über `GET /api/dsm?e=&n=` (mypv-api, öffentlich, Proxy-Location ohne Anmeldung und ohne Access-Log, Rate-Limit) das
  Oberflächenmodell swisstopo 0.5 m im Umkreis von 75 m. mypv-api lädt die 1-km²-Kacheln über STAC
  (data.geo.admin.ch, neuester Jahrgang) in `mypv/dsm-cache/` (max. 150 Kacheln à ca. 12 MB, nicht im Repo, nicht in
  Backup/Reserve) und schneidet mit Pillow aus. Je gewählter Dachfläche wird eine Ebene robust angepasst (Ausreisser
  schrittweise weg); Zellen > 0.35 m darüber (Kamin, Lukarne, Lüftung, Baum) oder > 0.6 m darunter sind Hindernisse,
  Module halten 0.2 m Abstand (`modulRaster` prüft `HIND.trifft`), grau im Entwurf, Anzahl Gruppen im Text. Passt
  eine Fläche nicht zum Höhenmodell (Streuung > 0.15 m), wird sie nicht geprüft. «Wirtschaftlich ideal» ist auf den
  Platz im 3D-Entwurf begrenzt (zweiter Durchlauf von `renderVarianten`). Datenschutz 6b nennt die Abfrage.
  Regler «Belegung» unter dem Entwurf (seit 22.12.2026, `belegRegler`, Zustand `BELEG`): Module mit Regler bzw. − / +
  von 1 bis «Platz für max.» (so viele Module passen mit Randabstand auf die gewählten Flächen, aus dem 3D-Entwurf)
  mehr oder weniger; rechnet live (ca. 0.5 s) eine Zeile «Ihre Belegung» (beste Flächen zuerst, bester Speicher),
  3D, Break-even-Diagramm, Planung, Fazit-Vorschlag und Bericht nach (`LETZT_VAR.ideal` = gewählte, `.opt` = ideale
  Variante); «Ideal» setzt zurück, neue Dachwahl ebenfalls; im Beratungsmodus als `belegKwp` gespeichert.
  Belegung (seit 15.12.2026): die Seite mit dem höchsten spezifischen Ertrag zuerst ganz, der Rest auf die
  nächstbeste (nur gewählte Flächen). Modulraster `modulRaster`: Reihen in
  mehreren Versätzen, jede Reihe von links lückenlos aufgefüllt (schiefe Giebel, Kehlen). Knopf «📐 Masse» blendet
  je Dachfläche Umriss, Kantenlängen (wahre Länge, nur sichtbare Flächen) und Nummer ein. Beschriftungen
  überlappen nie (seit 15.12.2026, `setzen`: echte Rechtecke, Kandidaten entlang der Masslinie, Vorrang Nummern →
  Traufe → blau → grün → schwarz; ohne freien Platz entfällt die Beschriftung, der Wert steht in der Tabelle); darunter
  eine Tabelle mit Richtung, Neigung, Traufhöhe, Grundfläche (waagrecht) und Dachfläche (schräg), Total und Firsthöhe.
  Grün eingezeichnet: Grundriss des Dachs am Boden (`grundriss`: Aussenkanten der waagrechten Projektion, mit
  Vordach) mit Masslinien 1.2 m ausserhalb an den sichtbaren Seiten, dazu die Grundfläche in m² je sichtbarer Fläche.
  Braun: Traufhöhe (tiefster Punkt der Fläche über Terrain bzw. beim geschätzten Modell über Boden aus Geschosszahl)
  als senkrechte Masslinie an der grössten zur Kamera abfallenden Fläche.
  Blau: waagrechtes Mass von unter der Traufe bis unter den First je Schrägfläche (Spalte «Traufe–First waagrecht»),
  als zweite Masskette 3.4 m vor einer freien Giebelseite (nicht an einen anderen Gebäudeteil angebaut); beim
  Satteldach ergeben beide Flächen zusammen die Gebäudetiefe. Beschriftungen weichen entlang der Linie aus. Wände nur an Aussenkanten. Ansicht von der besten Fläche aus, 30° seitlich, 35° von oben, drehbar.
- **Echte 3D-Gebäude** (seit 14.12.2026; Region seit 22.12.2026 60 km um Bubikon, vorher 30 km): `mypv/sb3d/aufbereiten.sh` holt über die
  STAC-API von swisstopo die neueste swissBUILDINGS3D-3.0-Kachel jedes Kartenblatts im Umkreis (860 Blätter bei 60 km,
  ZIP in `sb3d/zip/`, nicht im Git; nur Fehlendes wird nachgeladen; 9 886 km-Kacheln, ca. 1 GB; einzelne Blätter
  nachtragen mit `NUR=<blatt>,<blatt> sb3d/aufbereiten.sh` – hängt an bestehende Kacheln an, nur für Blätter, die im
  letzten Lauf fehlten; 2022er Blätter haben teils kein Feld GEBAEUDEEINHEIT → Boden = Traufe − 3 m), liest im GDAL-Container die Dächer (Layer
  `Roof`, Dreiecke) mit Geländehöhe (`Building_solid`, über `GEBAEUDEEINHEIT`) und schreibt 1-km-Kacheln
  `mypv/daten/3d/<E_km>_<N_km>.json` (dm-Koordinaten, nginx liefert gzip; `REGION3D` in der Seite muss zu `RADIUS_KM` passen). Die Seite (`lade3D`,
  `render3DEcht`) lädt die Kacheln um die Adresse, nimmt das Gebäude über die EGID, fasst die Dreiecke nach Ebene
  zu Dachflächen zusammen (Normale < 12°, flächengewichtet), gibt jeder den spezifischen Ertrag der passenden
  Sonnendach-Fläche (Ausrichtung, Neigung, nächste Lage) und legt die Module parallel zur Traufe (= senkrecht zur Ebenen-Normale); Wände = Dachrand bis Gelände, Nachbarn grau.
  Zielgebäude = gleiche EGID plus alle 3D-Teile unter den Sonnendach-Flächen der Adresse (swissBUILDINGS3D teilt
  Gebäude oft in Teile mit eigener EGID). Gesamtzahl Module der idealen Variante, beste 3D-Fläche zuerst voll.
  Masse: Umriss = Dreieckskanten ohne Partner, gerade Fortsetzungen zusammengefasst (`umrissKanten`).
  Module werden zuletzt gezeichnet, abgewandte weggelassen. Ausserhalb der Region (`REGION3D`, muss zu
  `aufbereiten.py` passen) bleibt der geschätzte Entwurf mit dem Hinweis, dass 3D-Modelle im Moment nur 30 km um
  Bubikon verfügbar sind. Erweitern: `RADIUS_KM=… sb3d/aufbereiten.sh` und `REGION3D` anpassen; neue
  swisstopo-Stände gelegentlich mit demselben Skript nachziehen (Daten sind jederzeit neu erzeugbar, darum kein Backup).
- **Luftbild vom Dach** (seit 14.12.2026, `renderOrtho`): statisches WMS-Bild 800 px (Druck 1600 px) in EPSG:3857,
  Ausschnitt = alle Dachflächen + 35 % Rand, mind. ca. 30 m; in ZH Orthofoto `AREOrthoBackgroundZH`, sonst
  SWISSIMAGE über `wms.geo.admin.ch` (darum in der CSP `img-src`). Dachflächen gestrichelt darüber, Hinweis
  «Entscheidend ist die Dachlandschaft», Links GIS-Browser ZH bzw. map.geo.admin.ch (mit Sonnendach-Layer) und
  «Luftbild drucken» (eigenes Fenster, A4, ruft `print()`).
- **Eigentümer:** bewusst keine automatische Abfrage (Grundbuch ZH: Captcha, 5 Abfragen pro Tag, Eigentümer können ihre
  Angaben sperren lassen). Die Anfrage-Mail enthält im Kanton ZH einen Link auf den GIS-Browser an der Adresse
  (`geo.zh.ch/maps?x=…&y=…&scale=500`); dort die Eigentumsauskunft von Hand.
- **Elektrizitätswerk und Strompreis** (seit 13.12.2026): die ElCom-API (GraphQL) lässt Browser nicht zu (OPTIONS → 400),
  darum holt `mypv/strompreise.py` jeden Montag 05:20 (User-Timer `mypv-strompreise`) die H4-Preise (Haushalt
  4 500 kWh/Jahr) aller Gemeinden für dieses und nächstes Jahr nach `mypv/daten/strompreise.json` (Laufzeit-Datei,
  nicht im Git). Zwei Werte je Werk (zwei Produkte) → der höhere. Die Seite sucht über die BFS-Nr. (GWR `ggdenr`,
  sonst Bauzone) und zeigt Werk, Preis mit Energie/Netz/Abgaben/Messtarif und Veränderung zum Vorjahr.
- Container `mypv` (nginx, read-only) im Netz `proxy_default`; Proxy `proxy/conf.d/mypv.biber.solar.conf` mit CSP
  (nur geo.admin.ch, geodienste.ch und maps.zh.ch erlaubt, auch für Bilder), nur GET/HEAD, `noindex` während der Testphase. DNS über den Wildcard `*.biber.solar`.
- Offen: Mailadresse des Buttons (`info@biber.solar`) prüfen, englische Fassung, `noindex` entfernen wenn live.

```bash
docker exec certbot certbot certonly --webroot -w /var/www/certbot -d mypv.biber.solar \
  --email "$(grep -E '^LETSENCRYPT_EMAIL=' ~/domus/.env | cut -d= -f2-)" --agree-tos --no-eff-email -n
cd ~/domus/mypv && docker compose up -d
docker exec nginx nginx -t && docker exec nginx nginx -s reload
ln -sf ~/domus/mypv/mypv-strompreise.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now mypv-strompreise.timer && python3 ~/domus/mypv/strompreise.py
```

### Demo 3Dach: Drohnenfotos → 3D-Modell (`3dach/`)

https://3dach.biber.solar (seit 29.12.2026): Fotos von Hand hochladen – einzeln oder als ZIP (seit 30.12.2026, wird im
Browser mit `DecompressionStream` entpackt, auch ZIP64 über 4 GB; jedes Foto geht einzeln hoch, gleiche Namen aus
verschiedenen Ordnern bekommen `_2`, `_3`) –, rendern lassen, Status, Protokoll und Auslastung (Render-PC und NUC, je
aufklappbar die Top 10 Prozesse nach CPU, dann RAM – nur Kurzname, PID, CPU-Anteil am ganzen Rechner, RAM; keine
Befehlszeilen, die Passwörter enthalten können; NUC über `/proc:/host/proc:ro` im Container 3dach-api) sehen,
alle Angemeldeten sehen alle Aufträge samt Absender (seit 30.12.2026: `von`, `gestartet_von`, `abgebrochen_von` in
`auftrag.json` – homi-login gibt bei `/pruefen` den Kopf `X-Homi-Email` zurück, nginx reicht ihn per `auth_request_set`
nur unter `/api/` an 3dach-api weiter und überschreibt dabei, was der Browser schickt; ein Puls nach der Schlussmeldung
ändert den Auftrag nicht mehr, `fertig` bleibt fertig, und der Worker räumt erst nach dem Freimelden auf – sonst wurde ein
grosser Auftrag nach dem Ende neu eingereiht und doppelt gerechnet, 30.12.2026), danach das texturierte 3D-Modell im Browser drehen (three.js r170 selbst gehostet unter
`3dach/www/vendor/three/`) und die Draufsicht (Orthofoto) ansehen. Seit 30.12.2026: im 3D-Modell **messen** (↔ Strecke mit waagrechtem
Abstand und Höhenunterschied; ◇ Dachfläche: Ecken anklicken → Fläche, Neigung, Ausrichtung 0° = Nord/180° = Süd,
Grundriss, Kantenlängen; Masse nur im Browser, Modell in Metern, Szene X = Ost, Y = oben, −Z = Nord) und die
**Draufsicht zuschneiden** (Rechteck ziehen → Ausschnitt in voller Auflösung als JPG, im Browser).
**3D-Modell auf die Grundfläche zuschneiden** (⬚ Zuschneiden: von oben Rechteck aufziehen, verschieben, Ecken anpassen,
«✓ Zuschneiden»; beim Bearbeiten ist das ganze Gelände sichtbar): `PUT /api/auftraege/<id>/zuschnitt` speichert das
Polygon in Modell-Koordinaten (Ost/Nord, Meter wie `modell.obj`) für alle, im Browser per Clipping-Ebenen; der Server
schneidet im Hintergrund `pvsol-zuschnitt.zip` zu (Dreiecke mit Schwerpunkt im Polygon, Indizes neu nummeriert,
Büchnerstrasse: 380 000 → 100 000 Punkte in ~6 s). Masse lassen sich einzeln am ✕ des Etiketts oder in der Liste löschen.
Rechteck mit Dreh-Griff (5°-Raster, Shift frei), nach dem Zuschneiden richtet sich die Ansicht auf den Zuschnitt aus.
**Dachflächen aus Sonnendach, Auswahl für die Belegung** (seit 31.12.2026, ersetzt den swissBUILDINGS3D-Versuch vom 30.12., der zerstückelte Flächen lieferte; Wunsch Patrick: nur die relevanten Flächen, z. B. bei Terrassenhäusern die obersten Kiesdächer, nicht die Balkone; «wie machen es die anderen?» → Vorschlag aus Daten + Höhe aus dem Modell + Mensch wählt per Klick, wie Aurora/OpenSolar/Scanifly): `GET /api/auftraege/<id>/sonnendach` fragt einmal je Zuschnitt den Layer `ch.bfe.solarenergie-eignung-daecher` bei `api3.geo.admin.ch` ab (Envelope um den Zuschnitt, 200er-Seiten; Cache `daten/auftraege/<id>/sonnendach.json`), rechnet die 2D-Umrisse LV95 → WGS84 → UTM 32N in Modellkoordinaten (Versatz aus `pvsol.zip/LIESMICH.txt`) und behält Flächen, die zur Hälfte im Zuschnitt liegen (mit Neigung, Ausrichtung, Eignungsklasse, Ertrag, EGID). Die Seite (`sonnendachEinpassen()` in `app.js`) sucht die Verschiebung (±6 m, 0.5 m, dann 0.1 m), bei der die Höhen des Drohnenmodells (Höhenkarte 33 cm) in jedem Umriss am dichtesten auf einer Ebene mit der Sonnendach-Neigung liegen (30-cm-Fenster); gilt ab 30 % Treffer, sonst eigene Erkennung (unten). Vorausgewählt: ab 2 m², nicht steiler als 60°, Eignung nicht «gering», keine Terrasse/kein Balkon (flach und 1 m neben ≥ 15 % des Randes ist das Modell ≥ 2 m höher). Klick aufs Dach oder in die Liste schaltet an/aus; `PUT /api/auftraege/<id>/dachwahl` speichert die Abweichungen (`an`/`aus`) und die gewählten Flächen mit Ecken im Auftrag (`dachwahl`, gilt nur für den gleichen Zuschnitt; die erste automatische Auswahl speichert die Seite selbst) und schreibt sie als `DACHFLAECHEN.txt` (Fläche, Masse, Neigung, Ausrichtung, Ecken in OBJ-Koordinaten) ins zugeschnittene PV*SOL-Paket. Über der Liste: gewählte m², davon Süd, flach, und grob die Modulzahl (1.95-m²-Module, 50 cm Randabstand, Flachdach Ost/West ~2.8 m², Schrägdach ~2.15 m² je Modul, ohne Hindernisse). Getestet: Haldenstrasse (Auftrag 30.12.) → genau die zwei obersten Kiesdächer (159 + 153 m²) gewählt, 15 Terrassen ab; Büchnerstrasse 72 % Treffer, Mansarddach sauber.

**Dachmasse automatisch** (Rückfall ohne passende Sonnendach-Daten; 📐, sobald zugeschnitten; seit 30.12.2026 standardmässig ausgeblendet, «📐 Dachmasse ein» zeigt sie; der Knopf ist bei jedem Modell sichtbar und startet ohne Zuschnitt das Zuschneiden; im Browser, `dachRechnen()` in `app.js`): Dreiecke im Zuschnitt,
Gelände = schräge Ebene, robust durch die tiefsten Punkte je 3-m-Zelle gelegt (Hanglage; seit 30.12.2026 abends, vorher
3%-Quantil, dadurch zählte Garten am Hang als Dach), Kandidaten ≥ 2.2 m über Gelände und < 65° Neigung; Raster 0.5 m von
oben mit mittlerer Normale je Zelle, unruhige Zellen (Bäume, Kanten) weg; Flächenwachstum von Zelle zu Zelle (Normale
< 10°, Abstand zur Flächenebene < 15 cm + 2 cm/m), Teile derselben Ebene mit Lücke ≤ 1 m zusammengelegt, unebene Flächen
(RMS > 12 cm) verworfen (ersetzt RANSAC, das zusammenhängende Flächen in Streifen zerlegte), ab 3 m² eine
Dachfläche (A, B, …: Fläche, Neigung, Ausrichtung, Höhe über Boden; farbig im Modell, Etiketten ab 8 m²); Gebäude =
kleinstes umschliessendes Rechteck der Dachpunkte, Firsthöhe, Traufhöhe (tiefste Unterkante der Flächen > 8 m² und
> 10°), Dachfläche total und Richtung Süd. Richtwerte – Büchnerstrasse: 27.7 × 13.6 m, First 17.7 m, Traufe 13.5 m, 9 Flächen (vorher 21).
**Anleitung** für die Benutzer: `3dach/www/anleitung.html` (+ `anleitung.css`, Bilder `anleitung/*.jpg`), verlinkt oben
rechts, im Fuss und bei «Tipps zum Fliegen»; bei neuen Funktionen dort nachführen. Die Seite erklärt auch, wie es später in die
Impulsberatung des Solarchecks einfliessen soll.

- **NUC:** Container `3dach-api` (`3dach/api/server.py`, nur Python-Standardbibliothek, read-only, Benutzer 1000, nur
  im Netz `proxy_default`) liefert die Seite aus `3dach/www/` und die API. Aufträge in `3dach/daten/auftraege/<id>/`
  (`auftrag.json`, `bilder/`, `ergebnis/` mit `modell.glb`, `ortho.jpg`, `stats.json`; nicht im Repo, von Hand löschen
  bzw. über die Seite). Proxy `proxy/conf.d/3dach.biber.solar.conf`: alles nur mit homi-login-Sitzung der Instanz
  `3dach` (`login/data/instanzen/3dach.json`, seit 30.12.2026 jede Adresse @biber.solar oder @econnect.ch über `"domaenen"` – genaue Domäne, keine Subdomänen; Anmeldung mit Code per Mail oder Passkey, **kein
  Passwort**); Fotos bis 100 MB je Datei. Ausnahme `/api/worker/` mit Token (`3dach/secrets/worker-token`, 600, nicht
  im Repo), Ergebnisse bis 1.5 GB.
- **Render-PC** 192.168.1.50 («nautilus», Patricks Desktop; Ubuntu 24.04, Ryzen 5 3600X, 32 GB, AMD Radeon PRO
  WX 2100 → kein CUDA, ODM rechnet auf der CPU). Zugang vom NUC `ssh renderpc` (Benutzer `claude`, Gruppe `docker`,
  kein sudo ausser `systemctl poweroff`, siehe unten; ufw lässt SSH nur von 192.168.1.20 zu). Container `3dach-worker` (`3dach/worker/`, Image aus `docker:27-cli`
  + Python, `restart: unless-stopped`) schickt alle 5 s einen Puls mit Auslastung (CPU je Thread, RAM, Platz,
  Temperaturen, GPU, Top 10 Prozesse aus `/proc` und `/sys` des Rechners) an `/api/worker/puls` und bekommt dort wartende Aufträge.
  Er holt die Fotos, startet `opendronemap/odm` als Geschwister-Container über den Docker-Socket (`--cpu-shares 512`,
  `--max-concurrency 10` – der PC bleibt bedienbar), meldet Schritt und Fortschritt aus dem ODM-Log, lädt GLB,
  Orthofoto (JPEG 3000 px) und `stats.json` hoch und löscht den Arbeitsordner (bei Fehlern bleibt er zur Fehlersuche).
  Arbeitsordner `/media/paede/SamsungSSD/odm/auftraege` (gleicher Pfad im Worker und für ODM; ACL `x` für `claude` auf
  `/media/paede` und `/media/paede/SamsungSSD`), Probelauf in `.../odm/projekte/beispiel`. Kein Port offen.
  Verteilen/Neustarten vom NUC aus: `3dach/worker/deploy.sh`.
- **Qualität:** schnell (5 cm/px, mesh 150k), normal (3 cm/px, 300k), fein (2 cm/px, 600k, pc-quality high); immer
  `--dsm --gltf --skip-report --optimize-disk-space`; danach verkleinert `gltf-transform optimize` (Image `3dach-gltf`, `worker/Dockerfile.gltf`) das Modell: Texturen WebP ≤ 4096 px, Netz meshopt (Decoder `vendor/three/addons/libs/meshopt_decoder.module.js`). Nicht `--texturing-single-material`: dabei löscht ODM das GLB, und die Einzeltextur wird über 20 000 px gross. Probelauf 77 Fotos (Datensatz
  odm_data_aukerman): rund 28 min.
- Fällt der Render-PC während eines Auftrags weg, reiht die API den Auftrag beim nächsten Puls neu ein.
- **Neustart eines Auftrags:** Der Worker löscht im Arbeitsordner alles ausser `images/` (Fotos bleiben, über die Grösse
  geprüft), sonst rechnet ODM mit halb geschriebenen Zwischenständen weiter (30.12.2026 nach Stromausfall: OpenSfM
  «EOFError: No data left in file», Code 134).
- **SSD-Prüfung** (seit 30.12.2026): Der Worker nimmt nur Aufträge an, wenn im Arbeitsordner die Marke
  `.3dach-arbeitsordner` liegt (also die Samsung-SSD eingehängt ist) und er schreiben darf; sonst Puls mit `bereit: false`,
  die API vergibt nichts (Seite: «⚠ Arbeitsordner (SSD) nicht verfügbar»), und nach 2 min beendet er sich, damit Docker
  ihn neu startet und eine inzwischen eingehängte SSD sieht. Hintergrund: Die SSD hing nur nach Patricks Anmeldung;
  nach Wake-on-LAN legte Docker den Ordner leer als root auf der Systemplatte an → «Permission denied». Seither steht sie
  in `/etc/fstab` von nautilus (`UUID=27c2b94f-… /media/paede/SamsungSSD ext4 defaults,nofail,…`, von Patrick).
- **Solarstrom je Auftrag** (seit 30.12.2026): Die API liest das homi-Energiearchiv (`energie/data/archiv`, read-only
  als `/archiv`) und rechnet für die Rechenzeit (`ende − dauer` bis `ende`) den Anteil des Hausverbrauchs, den die PV
  gedeckt hat: 1 − Netzbezug/Verbrauch, 10-min-Zeilen nach Überlappung gewichtet (der Render-PC hängt im selben Haus und
  bekommt denselben Mix). Ein Hintergrund-Thread trägt das alle 2 min als `"solar": {"anteil": %}` in fertige Aufträge ein,
  sobald das Archiv die Rechenzeit abdeckt (vorher `{"offen": true}`); Neustart des Auftrags löscht den Wert. Anzeige in
  der Liste und über dem 3D-Modell («☀️ Solarstrom 92 %»).
- **Strom je Auftrag** (seit 31.12.2026): Solange ein Auftrag `laeuft`, liest die API alle 10 s `/report` der
  myStrom-Messsteckdose des Render-PCs (`STECKDOSE=192.168.1.68` in `3dach/compose.yml`, nur lesen, schaltet nie) und
  summiert die Energie je 10-min-Fenster (gleiche Fenster wie das homi-Archiv) in `"strom": {"beginn", "kwh", "fenster"}`
  (gespeichert jede Minute; neuer `beginn` = neu gerechnet → Messung neu). Ist gemessen, rechnet der Solar-Thread
  kWh × Solaranteil des Hauses je Fenster: `"solar": {"anteil", "kwh", "solar_kwh"}` – der Anteil ist dann nach dem
  Verbrauch des PCs gewichtet. Anzeige «⚡ Strom 1.24 kWh (☀️ 0.98 kWh)», während der Rechenzeit «… bisher».
- **Einschalten / Ausschalten** (seit 30.12.2026): Container `3dach-wecker` (`3dach/wecker/wecker.py`, eigenes Image
  `3dach-wecker:lokal` = python:3.13-alpine + openssh-client, `pull_policy: build` – das Image-Update überspringt es;
  neu bauen mit `docker compose build wecker`) im **Hostnetz** des NUC. Wartet oder läuft ein Auftrag und kommt seit 45 s
  kein Puls, schickt er ein Wake-on-LAN-Paket an nautilus (enp34s0, MAC `00:d8:61:da:bd:bb`, Broadcast Port 9),
  alle 2½ min erneut (nach 6 Versuchen alle 15 min); ebenso nach dem Knopf «⚡ Render-PC einschalten» auf der Seite
  (`POST /api/render/wecken`). Bis der Worker sich meldet: rund 80 s. Ist der Render-PC 20 min ohne Auftrag
  (`AUS_NACH_MIN`), schaltet ihn der Wecker per `ssh renderpc` mit `sudo -n /usr/bin/systemctl poweroff` aus – **nur wenn
  dort niemand angemeldet ist** (`loginctl list-users` ausser `claude`/`gdm`). Austausch mit der API nur über Dateien in
  `3dach/daten/wecker/` (`puls`, `wecken` von der API; `status.json` vom Wecker, die Seite zeigt Zustand und
  «schaltet sich in … min aus»). Voraussetzungen auf nautilus (von Patrick gesetzt, 30.12.2026): BIOS-Grundeinstellung reicht;
  `nmcli con modify "Wired connection 1" 802-3-ethernet.wake-on-lan magic` und die Verbindung «für andere Benutzer verfügbar»
  (sonst kommt das Netz erst nach der Anmeldung); fürs Ausschalten `/etc/sudoers.d/3dach-ausschalten` mit
  `claude ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff` – fehlt die Datei, bleibt der PC an (Hinweis auf der Seite).
  Wer den PC von Hand ausschaltet, während ein Auftrag wartet, bekommt ihn nach spätestens 2½ min wieder geweckt.

Einrichten:
```bash
cd ~/domus/3dach && docker compose up -d     # API und Wecker (baut 3dach-wecker:lokal beim ersten Mal)
docker exec nginx nginx -t && docker exec nginx nginx -s reload
~/domus/3dach/worker/deploy.sh      # Worker auf dem Render-PC
```

### T-Shirt-Shop shop.biber.solar (`shop/`)

Test seit 31.12.2026 (Patrick: Monetarisierung testen – Kunden kaufen per Karte/TWINT, gedruckt auf Bestellung bei einer
Schweizer Druckerei). Container `shop` (python:3.13-alpine, `shop/api/server.py`, nur stdlib, read-only, nur über den
Proxy), Seiten in `shop/www/` (ohne Inline-Script, CSP streng), Artikel/Designs/Preise in `shop/katalog.json`
(Vorschläge: T-Shirt Bio CHF 39, Versand CHF 7, CH + LI; Designs als SVG in `www/designs/` – Platzhalter, bis Patrick
eigene liefert).
- **Ablauf:** Design, Farbe, Grösse → Warenkorb (localStorage) → Lieferadresse → `POST /api/bestellung`. Der Server
  rechnet den Preis selbst, speichert `daten/bestellungen/<id>.json` (Zugangsschlüssel für die Statusseite) und erstellt
  bei Payrexx ein Gateway (`POST https://api.payrexx.com/v1.19/Gateway/`, Kopf `X-API-KEY`, Betrag in Rappen,
  `pm` twint/visa/mastercard, `referenceId` = Bestellnummer). Bezahlt wird nur, wenn `GET Gateway/<id>` `confirmed` und
  den richtigen Betrag meldet – angestossen vom Webhook `POST /api/payrexx` (Inhalt nur als Hinweis) oder von der
  Statusseite `/bestellt.html`. Danach Mails (an `SHOP_MELDEN_AN` und an den Kunden) über `daten/ausgang/` →
  `shop/shop-mail.py` (User-Units `shop-mail.path`/`.service`, msmtp Konto proton, Absender «Biber Shop
  <domus@biber.solar>», Antwort an `SHOP_ANTWORT`). Im Testbetrieb gehen Kundenmails nur an `SHOP_TEST_DOMAENEN`
  (sonst `ausgang/gesperrt/`), Betreff mit «[TEST]».
- **Demo-Modus:** ohne `PAYREXX_INSTANZ`/`PAYREXX_SCHLUESSEL` in `.env` (`shop/.env` → `../.env`) statt Payrexx die
  Seite `/demo-zahlung.html` (TWINT/Karte/Abbrechen simuliert). `SHOP_MODUS=live` blendet den Test-Balken und das
  noindex aus – erst nach Patricks «ok».
- **Verwaltung** `/admin` (nginx `auth_request` → homi-login, Instanz `shop`, `login/data/instanzen/shop.json`): alle
  Bestellungen mit Adresse, Status «bei Druckerei bestellt» / «versendet» (mit Sendungsnummer, Mail an den Kunden) /
  «storniert» (Rückzahlung von Hand in Payrexx), Notiz. Den Druckauftrag gibt Patrick vorerst von Hand bei der
  Druckerei auf (Lieferadresse = Kunde); eine API-Anbindung folgt, wenn der Test läuft.
- **Datenschutz:** Abschnitt 6c in homi.solar/datenschutz.html (DE/EN); unbezahlte Bestellungen nach 7 Tagen gelöscht,
  bezahlte 10 Jahre (Geschäftsunterlagen). AGB-Entwurf `www/agb.html` (kein Umtausch bei Druck auf Bestellung, Ersatz
  bei Fehlern innert 14 Tagen). Umami-Website «shop.biber.solar».
- Proxy `proxy/conf.d/shop.biber.solar.conf` (Let's Encrypt seit 31.12.2026, Bremse 6 Bestellungen/min pro Adresse);
  in den Reserve-Dienstlisten eingetragen.

### Kurzfilm «Ein Tag mit homi» (`film/`)

72 Sekunden (TEMPO 1.2 in homi-film.html) im Stil von home.biber.solar: ein Oktobertag im Zeitraffer (Sonnenaufgang, Figur mit Sprüchen, Geräte,
E-Auto lädt mit Überschuss, Tagesbilanz), Format 1080×1350 (4:5) für LinkedIn.
Sonne = echte 10-min-Werte vom 12.10.2026, Tarife/Gerätewatt/Beratertipps echt; Geräteablauf und E-Auto nachgestellt
(steht im Film). `film/homi-film.html` im Browser öffnen = Vorschau in Echtzeit; `film/render.sh` erzeugt
`film/out/homi-film.mp4` (dauert auf dem NUC rund 30 min, `film/out/` ist nicht im Repo).

### Updates und Neustarts (`system/`)

- **Ubuntu** (`unattended-upgrades`, Ergänzung in `/etc/apt/apt.conf.d/52domus-unattended`): täglich ~06:00
  Sicherheitsupdates, Fehlerbehebungen (`-updates`) und Docker CE. Neustart **nur wenn nötig**, dann um **03:30**.
  Bericht per Mail an root (→ patrick@biber.solar), wenn sich etwas geändert hat. Release-Upgrades (z. B. 28.04) nie automatisch.
- **Nach jedem Neustart** schickt `system/boot-report.sh` (User-Dienst `domus-boot-report`, 3 min nach dem Start) eine Mail:
  Kernel, Grund, Home Assistant, homi/Fronius, nginx, Container.
- **Docker-Images** (Home Assistant, nginx, certbot, Python): `system/image-update.sh` (Timer `domus-image-update`,
  Montag 04:15) holt neue Images, macht vor einem Home-Assistant-Update automatisch ein Backup, merkt das alte Image
  als `domus-rollback/<dienst>:letzte`, erstellt nur geänderte Container neu und prüft danach (bis 5 min):
  HA antwortet (200), homi liefert `/api/status`, domus.biber.solar 200, home.biber.solar 401, die beiden Webseiten-Container antworten im Proxy-Netz, certbot läuft.
  Schlägt die Prüfung fehl, wird automatisch die alte Version wiederhergestellt. Mail an root nur bei Änderung/Fehler.
  Test des Zurückrollens: `NO_PULL=1 PRUEF_VERSUCHE=6 system/image-update.sh` mit absichtlich falsch getaggtem Image.

```bash
ln -sf ~/domus/system/domus-boot-report.service ~/domus/system/domus-image-update.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable domus-boot-report.service && systemctl --user enable --now domus-image-update.timer
systemctl --user start domus-image-update.service   # Update sofort ausführen
cat /var/run/reboot-required 2>/dev/null   # Neustart nötig?
```

### Überwachung der öffentlichen IP (`system/ip-check.sh`)

Timer `domus-ip-check` alle 5 min: ermittelt die öffentliche IPv4 (mindestens zwei von ipify, icanhazip, ifconfig.me
müssen übereinstimmen) und prüft, ob biber.solar, www, training, domus, home, test und energy darauf zeigen.
- IP geändert → **sofort** Mail „ÖFFENTLICHE IP GEÄNDERT -> <neue IP>“ mit allen anzupassenden A-Einträgen (OVH).
- DNS zeigt nicht auf die IP → Mail, danach Erinnerung höchstens alle 6 h; wieder in Ordnung → Entwarnung.
- Zustand in `~/.local/state/domus/` (`public_ip`, `ip_meldung`).
- **Automatische DNS-Nachführung:** Stimmt ein A-Eintrag nicht, setzt `system/ovh-dns.py --setzen <ip>` die Einträge
  über die OVH-API neu (nur A-Einträge von biber.solar, www, training, domus, home, test, energy, `*` sowie homi.solar, www, `*`;
  MX/TXT bleiben unberührt) und
  lädt die Zone neu. Zugangsdaten `OVH_*` in `.env` (Vorlage `.env.example`, Token-Rechte dort beschrieben).
  Ohne Zugangsdaten oder bei Fehler: Mail mit Anleitung für die manuelle Änderung. `system/ovh-dns.py` ohne
  Argument zeigt die aktuellen A-Einträge laut OVH.
- Wildcard `*.biber.solar` (A, seit 07.10.2026, TTL 300 s): neue Subdomains brauchen keinen DNS-Eintrag mehr,
  nur eine nginx-Datei mit Zertifikat. Unbekannte Namen lehnt `proxy/conf.d/00-default.conf` ab (HTTP 444, HTTPS
  `ssl_reject_handshake`), damit nie das Zertifikat einer anderen Seite erscheint.
- TTL der A-Einträge: 300 s (home.biber.solar 60 s), gesetzt am 03.10.2026 – nach einem IP-Wechsel sind die Seiten
  so nach spätestens ca. 10 Minuten wieder erreichbar.

```bash
ln -sf ~/domus/system/domus-ip-check.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now domus-ip-check.timer
```

### Aufbewahrung von Daten und Logs

| Was | Wo | Wie lange |
|---|---|---|
| Livewerte, 24-h-Diagramm, Börsenpreise | Arbeitsspeicher Energie-Dienst | bis zum nächsten Abruf bzw. 24 h, nach Neustart leer |
| Speicher-Simulation | `energie/data/speicher.json` | unbegrenzt (ein Eintrag pro Tag) |
| homi-Archiv (10 min) | `energie/data/archiv/` | 5 Jahre, danach automatisch gelöscht |
| HA-Zustände und 5-min-Werte | `home-assistant_v2.db` | 10 Tage (HA-Standard) |
| HA-Stundenstatistik (Energie, Kosten) | `home-assistant_v2.db` | unbegrenzt |
| Tarifarchiv GWS | `strompreise/data/` | unbegrenzt |
| HA-Backups | `backups/` | die letzten 10 (`backup.sh`) |
| Container-Logs | Docker (`json-file`) | höchstens 3 × 10 MB pro Container (`logging:` in jeder `compose.yml`) |
| nginx home.biber.solar | Container-Log | Seitenaufrufe, Logins, Fehler; erfolgreiche `/api/…`-Abrufe werden nicht protokolliert |

## Regeln

Siehe [CLAUDE.md](CLAUDE.md): keine Secrets im Repo, keine öffentlichen Ports ohne Rückfrage.

## Host-Konfiguration

- Zeitzone: `Europe/Zurich` (`timedatectl set-timezone`).
- Zusätzliche IP `192.168.1.23/24` auf `eno1` (ohne Gateway), in derselben Netplan-Datei.
- DNS: Cloudflare `1.1.1.1` / `1.0.0.1` statt Router, gesetzt in `/etc/netplan/00-installer-config.yaml` (`use-dns: false` für DHCP/RA + `nameservers`).
