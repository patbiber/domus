#!/usr/bin/env python3
"""Top 10 der Seiten aus der Webstatistik Umami für homi (Retro, Reiter «System», seit 31.12.2026).

Fragt die Umami-Datenbank (Container umami-db, Postgres) nur lesend per docker exec … psql ab – Umami zählt seit
31.12.2026 alle Seiten (umami/, proxy/conf.d/02-umami.conf). Gezählt werden Seitenaufrufe (event_type 1) je Seite
(Hostname + Pfad, ohne Abfrageteil) für 24 h, 7 und 30 Tage, dazu Besucher (verschiedene Sitzungen) und die Summe je
Website. Schreibt energie/data/webstatistik.json; homi liefert sie unter /api/webstatistik (nur Retro).
Läuft alle 10 Minuten (Timer homi-webstatistik, User-Unit)."""
import json
import os
import subprocess
import sys
import time

HIER = os.path.dirname(os.path.abspath(__file__))
ZIEL = os.path.join(HIER, "data", "webstatistik.json")
BEREICHE = {"24h": "1 day", "7t": "7 days", "30t": "30 days"}

SQL = """
select json_build_object(
  'seiten', coalesce((select json_agg(x) from (
      select hostname as host, url_path as pfad, count(*) as aufrufe, count(distinct session_id) as besucher
      from website_event where event_type = 1 and created_at > now() - interval '{iv}'
      group by 1, 2 order by 3 desc, 4 desc limit 10) x), '[]'),
  'websites', coalesce((select json_agg(x) from (
      select hostname as host, count(*) as aufrufe, count(distinct session_id) as besucher
      from website_event where event_type = 1 and created_at > now() - interval '{iv}'
      group by 1 order by 2 desc) x), '[]'),
  'summe', (select json_build_object('aufrufe', count(*), 'besucher', count(distinct session_id))
      from website_event where event_type = 1 and created_at > now() - interval '{iv}'))
"""


def abfragen(iv):
    r = subprocess.run(["docker", "exec", "umami-db", "psql", "-U", "umami", "-d", "umami", "-At", "-c",
                        SQL.format(iv=iv)], capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise RuntimeError(r.stderr.strip()[:300])
    return json.loads(r.stdout)


def main():
    try:
        daten = {"zeit": int(time.time()), "bereiche": {k: abfragen(iv) for k, iv in BEREICHE.items()}}
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as e:
        print(f"webstatistik: {e}", file=sys.stderr)
        return 1
    tmp = ZIEL + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(daten, f, ensure_ascii=False)
    os.replace(tmp, ZIEL)
    return 0


if __name__ == "__main__":
    sys.exit(main())
