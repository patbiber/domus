#!/usr/bin/env bash
# Test-Site (test.academy.biber.solar) aus der Arbeitskopie ../academy/repo neu bauen und starten. Prüft danach /healthz.
set -euo pipefail
cd "$(dirname "$0")"
echo "Test-Stand: $(git -C ../academy/repo log --oneline -1)$(git -C ../academy/repo diff --quiet HEAD || echo ' + nicht committete Änderungen')"
docker compose build -q
docker compose up -d
for i in $(seq 1 20); do
  docker exec nginx wget -q -O /dev/null http://academy-test:8000/healthz 2>/dev/null && { echo "academy-test läuft"; exit 0; }
  sleep 2
done
echo "academy-test antwortet nicht" >&2; docker compose logs --tail 30; exit 1
