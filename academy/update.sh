#!/usr/bin/env bash
# Live-Academy (academy.biber.solar) auf den freigegebenen Stand bringen, neu bauen und starten. Prüft danach /healthz.
# Ablauf: entwickeln in ./repo (Branch main) → Test-Site test.academy.biber.solar (../academy-test/update.sh)
#         → nach Patricks «ok»: git -C repo branch -f freigegeben main && ./update.sh
set -euo pipefail
cd "$(dirname "$0")"
git -C live checkout -q --detach freigegeben
echo "Live-Stand: $(git -C live log --oneline -1)"
docker compose build --pull -q
docker compose up -d
for i in $(seq 1 20); do
  docker exec nginx wget -q -O /dev/null http://academy:8000/healthz 2>/dev/null && { echo "academy läuft"; exit 0; }
  sleep 2
done
echo "academy antwortet nicht" >&2; docker compose logs --tail 30; exit 1
