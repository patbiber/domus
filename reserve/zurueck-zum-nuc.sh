#!/usr/bin/env bash
# Zurückwechseln von der Reserve auf den NUC (von Hand, auf dem NUC als claude: ~/domus/reserve/zurueck-zum-nuc.sh).
# 1. Sicherung des alten NUC-Stands nach backups/vor-rueckwechsel-<Zeit>.tar.gz
# 2. Reserve: Datenbank-Kopien ziehen, Timer und Container stoppen
# 3. Daten Reserve → NUC kopieren (die Reserve hat die neueren)
# 4. Reserve gibt 192.168.1.23 ab, wird wieder «reserve», zweiter Pi-hole startet
# 5. NUC übernimmt .23, Docker und Container starten, Umami-Datenbank aus dem Auszug
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/rollen.conf"
DOMUS="$HOME/domus"
RESERVE=claude@$RESERVE_IP
SSHO=(-i "$HOME/.ssh/domus_reserve" -o BatchMode=yes -o ConnectTimeout=10 -o UserKnownHostsFile="$HOME/.ssh/known_hosts")
R() { ssh "${SSHO[@]}" "$RESERVE" "$@"; }
ZEIT=$(date +%F-%H%M)

[ "$(R 'cat /var/lib/domus/rolle 2>/dev/null')" = "aktiv" ] || { echo "Die Reserve ist nicht aktiv – nichts zu tun."; exit 0; }
echo "1/5 Sicherung des alten NUC-Stands"
sudo tar czf "$DOMUS/backups/vor-rueckwechsel-$ZEIT.tar.gz" --exclude='./backups' --exclude='./umami/data/postgres' -C "$DOMUS" . || [ $? -eq 1 ]
ls -1t "$DOMUS"/backups/vor-rueckwechsel-*.tar.gz | tail -n +4 | xargs -r sudo rm -f --   # die letzten 3 behalten

echo "2/5 Reserve anhalten"
R 'set -e
   d=/home/claude/domus/backups/reserve-stand; mkdir -p $d
   docker exec umami-db pg_dump -U umami --clean --if-exists umami | gzip > $d/umami.sql.gz || echo "Umami-Auszug fehlgeschlagen"
   for u in $(grep -E "\.(timer|path)\$" $d/units-aktiv.txt); do
     systemctl --user stop "$u" >/dev/null 2>&1 || true
     rm -f ~/.config/systemd/user/*.wants/"$u"
   done
   systemctl --user daemon-reload; systemctl --user reset-failed || true
   tmux kill-session -t claude 2>/dev/null || true
   sudo systemctl stop homi-login
   docker ps --format "{{.Names}}" | { grep -vx pihole-zweit || true; } | xargs -r docker stop -t 60 >/dev/null'

echo "3/5 Daten Reserve → NUC"
sudo rsync -aHAX --numeric-ids --delete -e "ssh ${SSHO[*]}" --rsync-path="sudo rsync" \
  --exclude='/backups/' --exclude='*.tmp' --exclude='/umami/data/postgres/' --exclude='/pihole-zweit/' \
  --exclude='/reserve/' \
  "$RESERVE:/home/claude/domus/" "$DOMUS/"
sudo rsync -a -e "ssh ${SSHO[*]}" --rsync-path="sudo rsync" "$RESERVE:/home/claude/domus/backups/reserve-stand/umami.sql.gz" "$DOMUS/backups/reserve-stand/umami.sql.gz" || true

# Claude: Unterhaltungen, Gedächtnis und (falls dort erneuert) die Anmeldung zurück – nur neuere Dateien
rsync -a --update -e "ssh ${SSHO[*]}" "$RESERVE:/home/claude/.claude/projects/" "$HOME/.claude/projects/" || echo "Hinweis: Claude-Unterhaltungen nicht zurückkopiert"
rsync -a --update -e "ssh ${SSHO[*]}" "$RESERVE:/home/claude/.claude/.credentials.json" "$HOME/.claude/.credentials.json" || true

echo "4/5 Reserve gibt $VIP ab"
R "sudo ip addr del $VIP/24 dev $DEV 2>/dev/null || true"
R '
   echo reserve | sudo tee /var/lib/domus/rolle >/dev/null; sudo rm -f /var/lib/domus/datenbanken-eingesetzt
   cd /home/claude/domus/pihole-zweit && docker compose up -d >/dev/null'

echo "5/5 NUC übernimmt"
nochmals=()
sudo ip addr add "$VIP/24" dev "$DEV" 2>/dev/null || true
sudo arping -q -U -c 3 -I "$DEV" "$VIP" 2>/dev/null || true
sudo systemctl reset-failed domus-vorrang.service docker.service 2>/dev/null || true
sudo systemctl start domus-vorrang.service docker.service
for d in pihole homeassistant energie umami proxy energy academy academy-test biber-solar biber-solar-test training mypv 3dach shop shine unifi projekte; do
  [ -f "$DOMUS/$d/compose.yml" ] && { (cd "$DOMUS/$d" && docker compose up -d) >/dev/null 2>&1 || nochmals+=("$d"); }
done
for d in "${nochmals[@]}"; do (cd "$DOMUS/$d" && docker compose up -d --force-recreate) >/dev/null || echo "FEHLER: $d startet nicht"; done
if [ ${#nochmals[@]} -gt 0 ]; then docker restart nginx >/dev/null; fi
# Timer, die beim Zurücktreten angehalten wurden, wieder starten
sudo rm -f /run/domus-timer-gestoppt
systemctl --user list-unit-files --state=enabled --no-legend | awk '{print $1}' | grep -E '\.(timer|path)$' \
  | while read -r u; do systemctl --user start "$u" 2>/dev/null || echo "Hinweis: $u startet nicht"; done
if [ -s "$DOMUS/backups/reserve-stand/umami.sql.gz" ]; then
  for _ in $(seq 1 30); do docker exec umami-db pg_isready -U umami -d umami >/dev/null 2>&1 && break; sleep 2; done
  gunzip -c "$DOMUS/backups/reserve-stand/umami.sql.gz" | docker exec -i umami-db psql -q -U umami -d umami >/dev/null 2>&1 || echo "Hinweis: Umami-Auszug nicht eingespielt"
fi
docker ps --format '{{.Names}}' | sort | tr '\n' ' '; echo
printf 'Der NUC betreibt wieder alle Dienste (%s). Der Reserve-PC ist wieder Reserve, der Abgleich läuft weiter.\nAlter NUC-Stand gesichert: backups/vor-rueckwechsel-%s.tar.gz\n' "$(date '+%d.%m.%Y %H:%M')" "$ZEIT" \
  | mail -s "domus: zurück auf dem NUC" root || true
echo "Fertig – der NUC ist wieder aktiv."
