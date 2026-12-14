# Projektdokumentation Domus

Stand: 27. September 2026

Domus ist ein Home-System für ein Haus in Stäfa. Es läuft auf einem kleinen Intel NUC mit Ubuntu Server und
bündelt Hausautomation, Photovoltaik-Monitoring, Strompreise und Benachrichtigungen an einem Ort. Die gesamte
Konfiguration liegt versioniert im Git-Repository `patbiber/domus`; Geheimnisse und Betriebsdaten bleiben lokal.

---

## 1. Ziele

- **Ein zentrales System** für das Haus statt vieler Hersteller-Apps: Home Assistant als Herzstück.
- **Energie verstehen:** Was produziert die Solaranlage, was verbraucht das Haus, was kostet oder bringt das gerade?
- **Nachvollziehbar und reproduzierbar:** Jeder Dienst in einem eigenen Ordner mit eigener `compose.yml`,
  jede Änderung als Git-Commit mit deutscher Commit-Message.
- **Sicher:** Keine Secrets im Repo, keine Portfreigaben ohne bewusste Entscheidung, Backups vor jeder Änderung
  an Home Assistant.

## 2. Hardware und Grundsystem

| Komponente | Details |
|---|---|
| Rechner | Intel NUC, Intel Core i3-4010U, 7 GB RAM |
| Betriebssystem | Ubuntu Server 26.04 LTS |
| Container | Docker mit Docker Compose |
| Zeitzone | `Europe/Zurich` |
| DNS | Cloudflare `1.1.1.1` / `1.0.0.1` (per Netplan statt Router) |
| Netzwerk | `eno1` mit DHCP-Adresse und zusätzlicher statischer IP `192.168.1.23/24` |

### Geräte im Haus

| Gerät | Adresse | Anbindung |
|---|---|---|
| Fronius-Wechselrichter (Datamanager, Solar API v1) | `192.168.1.221` | HTTP und Modbus TCP, rund um die Uhr erreichbar (Nachtmodus) |
| Fronius Smart Meter TS 65A-3 | über den Wechselrichter | Einbauort Verbrauchszweig (`Meter_Location: load`) |

## 3. Architektur

```mermaid
flowchart LR
    Internet((Internet)) -->|443| Router[Router<br/>Portfreigabe 80/443]
    Router --> nginx

    subgraph NUC [Intel NUC – Ubuntu Server]
        nginx[nginx + certbot<br/>proxy/]
        HA[Home Assistant<br/>homeassistant/]
        EN[Energie-Dienst<br/>energie/ :8099]
        SP[Tarifarchiv<br/>strompreise/ – Timer]
        MAIL[msmtp / mail]
        CL[Claude Code<br/>Remote Control]
    end

    nginx -->|domus.biber.solar| HA
    nginx -->|home.biber.solar| EN
    nginx -->|kunde.homi.solar| KU[Kunden-homi<br/>kunden/kunde.py]
    EN -->|Solar API| FR[Fronius<br/>192.168.1.221]
    FR --- SM[Smart Meter]
    SP -->|monatlich| GWS[gws.ch<br/>Tarife JSON + PDF]
    SP --> EN
    HA -->|REST-Sensoren| EN
    HA -->|SMTP| Proton[Proton SMTP]
    MAIL --> Proton
```

### Dienste

| Ordner | Dienst | Art | Erreichbar |
|---|---|---|---|
| `homeassistant/` | Home Assistant (stable) | Docker, `network_mode: host` | https://domus.biber.solar |
| `proxy/` | nginx + certbot (Let's Encrypt) | Docker | Ports 80/443 |
| `energie/` | Energie-API und Retro-Webseite | Docker (`python:3.13-alpine`), `network_mode: host` | https://home.biber.solar, LAN-Port 8099 |
| `strompreise/` | Monatliches Archiv der GWS-Stromtarife | Bash-Skript + systemd-User-Timer | – |
| `kunden/` | Kunden-Instanzen `<name>.homi.solar` (nginx-Konfiguration, Zertifikat, Passwort) | Python-Skript `kunde.py` | https://beispiel.homi.solar |
| `claude-remote/` | Claude-Hauptsitzung mit Remote Control «domus» | tmux, Autostart per systemd-User-Dienst | claude.ai/code, Claude-App |
| (Host) | E-Mail-Versand | `msmtp`, `msmtp-mta`, `bsd-mailx` | – |

Geplant: `mosquitto/` (MQTT), `zigbee2mqtt/` (Zigbee-Stick folgt), Philips Hue über die Hue Bridge.

## 4. Komponenten im Detail

### 4.1 Home Assistant

- Container `ghcr.io/home-assistant/home-assistant:stable`, Konfiguration in `homeassistant/config/`
  (YAML-Dateien im Repo, Zugangsdaten in `secrets.yaml` und `.storage/` nicht)
  (per `.gitignore` ausgeschlossen).
- Zugriff von aussen über nginx; Proxy-Einstellungen (`use_x_forwarded_for`, `trusted_proxies`, IP-Sperre nach
  5 Fehlversuchen) liegen seit 2026 in `config/.storage/http`.
- 2-Faktor-Login (TOTP) für alle Benutzer.
- **SMTP-Benachrichtigungen:** Integration „domus_mail“, Entität `notify.domus_mail_patrick_biber_solar`,
  Absender `domus@biber.solar` über Proton SMTP.
- **Energie-Sensoren** (per `rest` vom Energie-Dienst):

  | Entität | Einheit | Bedeutung |
  |---|---|---|
  | `sensor.strompreis_bezug` | CHF/kWh | aktueller Bezugspreis inkl. MWST |
  | `sensor.ruckliefervergutung` | CHF/kWh | aktuelle Rückliefervergütung (Sommer/Winter) |
  | `sensor.stromkosten_aktuell` | CHF/h | was der Netzbezug gerade kostet |
  | `sensor.einspeiseerlos_aktuell` | CHF/h | was die Einspeisung gerade bringt |
  | `sensor.borsenpreis_day_ahead` | Rp/kWh | Day-Ahead-Börsenpreis Schweiz (EPEX Spot) |
  | `binary_sensor.borsenpreis_negativ` | – | an, wenn der Börsenpreis gerade negativ ist |
  | `sensor.borsenpreise_prognose` | Rp/kWh | tiefster kommender Preis, alle Stundenwerte als Attribut |
  | `sensor.borsenpreis_day_ahead_chf` | CHF/kWh | Börsenpreis für den Vergleich mit den GWS-Tarifen |

- **Dashboard „Energie & Börse“** (`/energie-boerse`): Energie-Karten plus Börsenpreise, Verlauf Börse vs. GWS
  und Tabelle der kommenden Stunden. Das eingebaute Energie-Dashboard lässt sich nicht um eigene Karten erweitern.

### 4.2 Reverse Proxy und Zertifikate (`proxy/`)

- nginx terminiert TLS für `domus.biber.solar` (Home Assistant, WebSockets) und `home.biber.solar` (Energie-Seite).
- Unbekannte Hostnamen und direkte IP-Zugriffe werden verworfen (HTTP `return 444`, HTTPS `ssl_reject_handshake`) –
  wichtig seit dem Wildcard-Eintrag `*.biber.solar`, der alle Namen auf den NUC zeigen lässt.
- certbot prüft alle 12 h die Erneuerung, nginx lädt alle 6 h neu.
- `home.biber.solar`: Passwortschutz (Basic Auth), nur GET/HEAD, Rate-Limit, strenge Content-Security-Policy.

### 4.3 Tarifarchiv GWS (`strompreise/`)

- `fetch-tarife.sh` lädt jeden Monatsersten um 06:17 (systemd-Timer, verpasste Läufe werden nachgeholt) von
  https://gws.ch/strom-tarife-produkte/ die maschinenlesbaren Tarife (`tarife.json`) und alle Tarif-PDFs.
- Ablage in `strompreise/data/<Datum>/` mit `SHA256SUMS` und `quellen.txt`; `data/latest` zeigt auf den neuesten Stand.
- Bei geänderten Dateien oder Fehlern kommt eine E-Mail.

### 4.4 Energie-Dienst (`energie/`)

- `server.py` (nur Python-Standardbibliothek) fragt alle 5 s den Fronius ab (`GetPowerFlowRealtimeData`).
- Der Strompreis wird aus `tarife.json` (Produkt ÖkoStrom + Netztarif) und `energie/tarif.json` berechnet
  (Gemeindeabgabe, MWST, Rückliefervergütung, Korrekturen gemäss PDF). Nachgerechnet gegen die GWS-PDFs:
  26.68 Rp/kWh (2026) bzw. 24.65 Rp/kWh (2027) inkl. MWST.
- Endpunkte: `/api/status` (live), `/api/history` (Minutenwerte der letzten 24 h, nur im Speicher),
  `/api/boerse` (Day-Ahead-Börsenpreise CH von Energy-Charts, in Rp/kWh zum EZB-Kurs),
  `/api/speicher` (Speicher-Simulation: 2, 5 und 10 kWh virtuell mit echten Netzwerten, Ersparnis in CHF),
  `/api/archiv` (10-Minuten-Archiv, 5 Jahre, ~5 MB) mit der Logbuch-Ansicht `logbuch.html`.
- Die Webseite heisst intern **homi**.
- Der Wechselrichter läuft im Nachtmodus und liefert rund um die Uhr Werte; fällt er aus, meldet die API `fronius_ok: false`.

### 4.5 Retro-Webseite https://home.biber.solar

Eine Live-Ansicht im Stil der klassischen SCUMM-Adventures der 80er-Jahre:

- Haus im Querschnitt mit Solarziegeln, Stromleitung zum Gebäude der Gemeindewerke Stäfa.
- Eine Figur mit Hut läuft zwischen Geräten umher; die Geräte werden zufällig so gewürfelt, dass ihre Summe dem
  aktuellen Smart-Meter-Verbrauch entspricht („Standby-Gespenster“ füllen den Rest).
- Stromfunken auf der Leitung, ein rückwärts drehender Ferraris-Zähler, Münzen zwischen Sparschwein und GWS.
- Börsenticker mit Day-Ahead-Preisen für heute/morgen; bei negativen Preisen schwitzt das GWS-Gebäude.
- Klickbare Verb-Leiste („Schalte aus“, „Lies“, „Nimm“ …), Kassenbuch mit Leistung und CHF/h, 24-h-Diagramme.
- Eine einzige Datei (`energie/www/index.html`), ohne externe Ressourcen.
- **Als App installierbar (PWA)** mit Push-Nachrichten: Minuspreis-Alarm 06:45, Solarprognose 19:00, Störungsmeldung.
  Web Push mit VAPID, Ende-zu-Ende verschlüsselt (RFC 8291), Versand vom NUC aus (`energie/push.py`); kein App Store,
  kein Konto bei Google/Apple nötig. Ein App-Store-Auftritt (Capacitor-Hülle) lohnt sich erst mit Kundenkonten.

### 4.6 E-Mail-Versand

- Host: `msmtp` als `sendmail`, `mail` aus `bsd-mailx`; Konfiguration in `/etc/msmtprc` (`root:msmtp`, `640`),
  `msmtp` setgid `msmtp` – jeder Benutzer kann senden, niemand das Passwort lesen.
- `/etc/aliases` leitet `root` und alle lokalen Empfänger an `patrick@biber.solar`.

### 4.7 Kunden-Domain homi.solar (`kunden/`)

- Jede Kundin, jeder Kunde bekommt eine eigene Adresse `<name>.homi.solar`; Wildcard-DNS `*.homi.solar` → NUC.
- `kunden/kunde.py neu <name>` richtet alles in einem Schritt ein (Zertifikat, Passwort, nginx); das Ziel ist zuerst
  eine Platzhalterseite und wird später auf die homi-Instanz der Kundschaft umgestellt (Container, LAN oder WireGuard).
- Konfigurationen und Passwörter der Kunden liegen nur auf dem NUC, nicht im Repo.
- Kunden sehen eine eigene, moderne Oberfläche (`energie/www-kunde/`); der Server wählt sie anhand der Adresse.
- `homi.solar` selbst ist seit 09.10.2026 die Hauptadresse der Verkaufsseite; energy.biber.solar leitet dauerhaft dorthin (308).

### 4.8 Claude Code Remote Control (`claude-remote/`)

- Eine Hauptsitzung in tmux (`claude`), über Remote Control als «domus» in claude.ai/code und der Claude-App
  erreichbar; `claude-sitzung.service` öffnet sie nach einem Neustart mit derselben Unterhaltung wieder (Linger aktiv).
  Bis 25.10.2026 gab es zusätzlich den Spawn-Dienst `claude-remote.service`; ersetzt durch die Hauptsitzung.
- Arbeitsregeln in `CLAUDE.md`: deutsch antworten und committen, keine Secrets, keine Portfreigaben ohne
  Rückfrage, keine Datenträger formatieren, Backup vor Änderungen an Home Assistant.
- Die Hauptsitzung läuft ohne Rückfragen (`--dangerously-skip-permissions`).

## 5. Sicherheit und Datenschutz

| Thema | Umsetzung |
|---|---|
| Secrets | Nur `.env.example` im Repo; `.env`, `secrets.yaml`, `/etc/msmtprc` bleiben lokal |
| Betriebsdaten | `homeassistant/config/` (ausser `configuration.yaml`, `automations.yaml`, `scripts.yaml`, `scenes.yaml` – ohne Secrets, im Repo), `strompreise/data/`, `energie/data/`, `backups/` per `.gitignore` ausgeschlossen |
| Updates | Ubuntu und Docker CE täglich, Neustart nur wenn nötig um 03:30; Container-Images wöchentlich mit HA-Backup, Prüfung und automatischem Zurückrollen; Mail-Bericht |
| Aufbewahrung | Container-Logs max. 3 × 10 MB, keine Protokollierung der laufenden API-Abrufe, HA-Backups: letzte 10 |
| Öffentliche Ports | Nur 80/443 (Router → NUC); Port 8099 nur im LAN |
| Home Assistant | TLS, IP-Sperre, 2-Faktor-Login |
| Kunden-Instanzen | Wildcard-Zertifikat (Namen nicht in CT-Logs), Anmeldung per Code/Passkey (homi-login, nur im Docker-Netz erreichbar), unbekannte Namen werden abgelehnt, Konfiguration nicht im Repo |
| Energie-Seite | Passwortschutz (Basic Auth), nur lesend (ausser Push-Anmeldung, nur bekannte Push-Dienste), Rate-Limit, CSP |
| Push | VAPID-Privatschlüssel nur in `energie/data/push/`; Inhalte für Google/Apple/Mozilla unlesbar verschlüsselt |

## 6. Betrieb

```bash
# Dienst starten / aktualisieren (vorher Backup bei Home Assistant!)
cd <dienst> && docker compose pull && docker compose up -d

# Backup Home Assistant
~/domus/homeassistant/backup.sh   # behält die letzten 10

# Tarife sofort abrufen, Timer ansehen
systemctl --user start strompreise.service
systemctl --user list-timers

# Energie-API prüfen
curl -s http://127.0.0.1:8099/api/status | jq

# Mailversand testen
echo "Test" | mail -s "Test" patrick@biber.solar
```

Details zu Einrichtung und Wiederherstellung stehen im [README](../README.md).

## 7. Projektverlauf

| Datum | Meilenstein |
|---|---|
| 26.09.2026 | Grundstruktur, Home Assistant, DNS, Zeitzone, Netzwerk |
| 26.09.2026 | nginx + Let's Encrypt, https://domus.biber.solar |
| 26.09.2026 | Claude Code Remote Control als dauerhafter Dienst |
| 27.09.2026 | Fronius-Wechselrichter und Smart Meter gefunden und dokumentiert |
| 27.09.2026 | E-Mail-Versand über Proton SMTP (Home Assistant und Host) |
| 27.09.2026 | Monatliches Archiv der GWS-Stromtarife |
| 27.09.2026 | Energie-Dienst, Strompreis-Sensoren, Retro-Webseite https://home.biber.solar |
| 28.09.2026 | Fronius-Integration und Energie-Dashboard mit GWS-Tarifen |
| 29.09.2026 | Day-Ahead-Börsenpreise in Home Assistant und auf home.biber.solar, Dashboard „Energie & Börse“ |
| 30.09.2026 | Nachtmodus am Wechselrichter, Nachtansicht und Passwortschutz für home.biber.solar |
| 30.09.2026 | Speicher-Simulation (2/5/10 kWh) in Energie-Dienst und Home Assistant |
| 01.10.2026 | Log-Rotation, Backup-Rotation, 10-Minuten-Archiv (5 Jahre) und Logbuch in homi |
| 01.10.2026 | Automatische OS- und Docker-Image-Updates mit Prüfung und Zurückrollen, Neustart-Bericht |
| 02.10.2026 | Testseite https://test.biber.solar aus github.com/patbiber/biber-solar im eigenen Container |
| 02.10.2026 | Umzug biber.solar von OVH auf den NUC vorbereitet (Container, Vorschau, automatische Aktivierung nach DNS-Wechsel) |
| 03.10.2026 | https://biber.solar live auf dem NUC (www → biber.solar, Let's Encrypt) |
| 03.10.2026 | https://training.biber.solar (MkDocs, github.com/patbiber/solartech) auf den NUC umgezogen |
| 03.10.2026 | Überwachung der öffentlichen IP mit sofortiger Mail bei Änderung, automatische DNS-Nachführung über die OVH-API |
| 03.10.2026 | Solarprognose (Open-Meteo, selbstgeeicht) mit Abendmail, HA-Sensoren und Anzeige auf homi |
| 05.10.2026 | Verkaufsseite https://energy.biber.solar: homi als Angebot mit simulierter Live-Demo, KI-Demo und Anfrageformular |
| 07.10.2026 | Dynamische Einspeisetarife: Einspeise-Fahrplan mit Batterie-Optimierung, Minuspreis-Warnband in homi, Gratis-Warnung per Mail (Double-Opt-in) und Abo-Angebot auf energy |
| 07.10.2026 | Wildcard `*.biber.solar`, unbekannte Hostnamen werden auch per HTTPS abgelehnt |
| 07.10.2026 | homi als App (PWA): installierbar, Push bei Minuspreisen, Prognose und Störungen; Abschnitt «homi als App» auf energy |
| 09.10.2026 | Domain homi.solar als Basis für Kunden-Instanzen (`<name>.homi.solar`), Skript `kunden/kunde.py`, Musterseite beispiel.homi.solar |
| 09.10.2026 | homi.solar ist die Hauptadresse der Verkaufsseite (energy.biber.solar leitet mit 308 weiter) |
| 09.10.2026 | Neuer OVH-Token für beide Zonen; Wildcard-Zertifikat `*.homi.solar` per DNS-01 (eigener Hook), Kundennamen nicht mehr in CT-Logs |
| 09.10.2026 | Erste Kunden-Instanz: Patricks homi unter https://biber.homi.solar |
| 09.10.2026 | Kunden-Oberfläche `energie/www-kunde/` (modernes Layout, App, Push) für alle `<name>.homi.solar`; home.biber.solar bleibt Retro |
| 10.10.2026 | Amortisation in homi: zurückverdient, Break-even, Hebel Eigenverbrauch (Investition 33'000 CHF) |
| 10.10.2026 | Alle Funktionen in allen Oberflächen: Amortisation/Batterie-Simulation in Retro, Verlauf Tag/Gesamt in der Kunden-UI, neue HA-Sensoren |
| 11.10.2026 | Energieberater: drei Tipps mit CHF/Jahr und Batterie-Empfehlung in Kunden-UI, Retro und Home Assistant |
| 12.10.2026 | Aufgeräumt: server.py in Module (homi/) aufgeteilt, HA-Konfiguration im Repo |
| 12.10.2026 | Kunden-Login statt Browser-Passwort: Code per Mail, Passkey (Face ID/Fingerabdruck), 180 Tage angemeldet (`login/`) |
| 12.10.2026 | Wochenbericht jeden Montag per Mail und Push, in App, Retro und Home Assistant |
| 13.10.2026 | Mail-DNS für homi.solar bei Proton (MX, SPF, DMARC, Bestätigung, DKIM) |
| 13.10.2026 | homi-Mails von support@homi.solar (Anmeldung, Wochenbericht, Prognose, Warnungen, Anfragen); Systemmails weiter domus@biber.solar |
| 14.10.2026 | Verschlüsseltes Gesamt-Backup nachts (lokal); Autoinstall für den Reserve-PC domus-reserve (Ausfallsicherung) |
| 15.10.2026 | homi.solar neu: kurz, ohne Preise, alle (auch geplanten) Funktionen, Plattform-/Technik- und Investoren-Teil, Anmeldung mit Systemangaben per Mail |
| 25.10.2026 | Claude-Hauptsitzung mit Autostart ersetzt den Remote-Control-Spawn-Dienst |
| 05.11.2026 | UniFi-AP (WLAN «homi», Controller `unifi/`), Infrarotheizung lokal in homi: Zeitplan, Solarwärme bei Überschuss/Minuspreis, Kuschel-Knopf (Retro, App, Home Assistant, homi.solar) |
| 06.11.2026 | EnergyHub Academy (academy.biber.solar, eigenes Repo): Login, Mitgliedschaft mit Fähigkeiten, Track 1 EN/FR, Admin-Übersicht |
| 06.11.2026 | Academy: Zertifikate pro Track und Assessment-Report pro Markt |
| 06.11.2026 | Academy: Push-Meldungen (News, Antworten, Freigabe; Admins bei Fragen und Bewerbungen) |
| 06.11.2026 | Academy: Track 2 Verkauf C&I und Track 3 Technik EN/FR, Fragen pro Lektion, Themen-Voting |
| 06.11.2026 | Pi-hole (`pihole/`) als DNS-Werbeblocker und DHCP-Server fürs Heimnetz (Router-DHCP aus), NUC mit festen Adressen |
| 04.11.2026 | Nach dem Solar-Manager-Webinar: Abregel-Übersicht ab 2027 (Retro, App, Home Assistant), Herkunftsnachweise nach Sommer/Winter und ohne Zuschlag bei Minuspreisen |
| 13.12.2026 | Solarcheck https://mypv.biber.solar (Test): Adresse → Dach- und Gebäudedaten aus Sonnendach.ch und GWR, Bauzone (Nutzungsplanung/ARE), Elektrizitätswerk und Strompreis (ElCom), Empfehlungen und Anfrage-Mail |

## 8. Offene Punkte

- Reserve-PC domus-reserve installieren (Autoinstall per Mail verschickt), dann Abgleich, Backups auf der grossen Platte und automatische Übernahme einrichten.
- Rückliefervergütung 2027 nachtragen, sobald die GWS sie veröffentlichen (`energie/tarif.json`).
- MQTT, Zigbee2MQTT und Hue einbinden.
