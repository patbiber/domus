#!/usr/bin/env python3
"""Dienste (Netflix, YouTube …) im ganzen Heimnetz sperren – über Pi-hole-Regex-Sperrlisten (API v6).

  pihole/sperre.py an netflix youtube   sperren (Einträge mit Kommentar «domus-sperre …»)
  pihole/sperre.py aus                  alle domus-Sperren aufheben
  pihole/sperre.py status               zeigen, was gesperrt ist

Bis Mitternacht: zusätzlich `systemd-run --user --on-calendar='<Datum> 23:59:30' --unit=domus-sperre-aus
python3 …/sperre.py aus` (macht das Aufheben automatisch). Passwort PIHOLE_PASSWORT aus ../.env.
Grenzen: Geräte mit eigenem DNS (DNS über HTTPS im Browser, iCloud Privat-Relay, mobile Daten) umgehen die Sperre;
schon laufende Videos können weiterlaufen, bis App oder Gerät die Adresse neu abfragen. Der zweite Pi-hole auf der
Reserve (nur über Mittag wach) bekommt die Sperre nicht."""
import json
import os
import sys
import urllib.request

PIHOLE = "http://192.168.1.23:8053"
KENNUNG = "domus-sperre"
DIENSTE = {
    "netflix": [r"(^|\.)netflix\.(com|net)$", r"(^|\.)nflx(video|so|img|ext)\.(com|net)$"],
    "youtube": [r"(^|\.)youtube\.com$", r"(^|\.)youtu\.be$", r"(^|\.)ytimg\.com$", r"(^|\.)googlevideo\.com$",
                r"(^|\.)youtube-nocookie\.com$", r"^youtubei\.googleapis\.com$", r"^yt3\.ggpht\.com$"],
}


def passwort():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".env")) as f:
        for z in f:
            if z.startswith("PIHOLE_PASSWORT="):
                return z.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("PIHOLE_PASSWORT fehlt in .env")


def api(methode, pfad, sid=None, daten=None):
    req = urllib.request.Request(PIHOLE + pfad, method=methode, data=json.dumps(daten).encode() if daten is not None else None,
                                 headers={"Content-Type": "application/json", **({"sid": sid} if sid else {})})
    with urllib.request.urlopen(req, timeout=15) as r:
        inhalt = r.read()
    return json.loads(inhalt) if inhalt else {}


def main():
    befehl, namen = (sys.argv[1] if len(sys.argv) > 1 else "status"), [n.lower() for n in sys.argv[2:]]
    sid = api("POST", "/api/auth", daten={"password": passwort()})["session"]["sid"]
    try:
        eigene = [d for d in api("GET", "/api/domains/deny/regex", sid)["domains"] if (d.get("comment") or "").startswith(KENNUNG)]
        if befehl == "an":
            unbekannt = [n for n in namen if n not in DIENSTE]
            if unbekannt or not namen:
                sys.exit(f"Unbekannt: {unbekannt or '–'}; möglich: {', '.join(DIENSTE)}")
            da = {d["domain"] for d in eigene}
            for n in namen:
                neu = [m for m in DIENSTE[n] if m not in da]
                if neu:
                    api("POST", "/api/domains/deny/regex", sid, {"domain": neu, "comment": f"{KENNUNG} {n}", "groups": [0], "enabled": True})
            print("gesperrt:", ", ".join(namen))
        elif befehl == "aus":
            for d in eigene:
                api("DELETE", "/api/domains/deny/regex/" + urllib.request.quote(d["domain"], safe=""), sid)
            print(f"aufgehoben: {len(eigene)} Einträge")
        else:
            print("\n".join(f"{d['comment']}: {d['domain']}" for d in eigene) or "keine Sperre")
    finally:
        api("DELETE", "/api/auth", sid)


if __name__ == "__main__":
    main()
