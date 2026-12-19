#!/usr/bin/env python3
"""Mails der EnergyHub Academy verschicken: data/outbox/*.json ({to, subject, text, optional html und headers}) → msmtp (Konto academy).
Absender academy@biber.solar (eigenes msmtp-Konto «academy», Proton-SMTP-Token nur für diese Adresse).
Gestartet von academy-mail.path, sobald eine Datei im Ausgang liegt. Fehlgeschlagene Mails landen in outbox/failed/.
«academy-mail.py test» (academy-test-mail.path): Ausgang der Test-Site ../academy-test/data/outbox; verschickt nur an die
Admins (ACADEMY_ADMINS in ../.env) mit [TEST] im Betreff, alles andere wird nicht verschickt (outbox/blocked/)."""
import glob
import json
import os
import sys
import time

HIER = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HIER, "..", "energy"))
from mailer import senden  # noqa: E402

TEST = sys.argv[1:] == ["test"]
AUSGANG = os.path.join(HIER, "..", "academy-test", "data", "outbox") if TEST else os.path.join(HIER, "data", "outbox")
ADMINS = set()
if TEST:
    with open(os.path.join(HIER, "..", ".env"), encoding="utf-8") as f:
        for z in f:
            if z.startswith("ACADEMY_ADMINS="):
                ADMINS = {a.strip().lower() for a in z.split("=", 1)[1].strip().strip('"').split(",") if a.strip()}
ABSENDER = "EnergyHub Academy <academy@biber.solar>"
ANTWORT = "academy@biber.solar"

for datei in sorted(glob.glob(os.path.join(AUSGANG, "*.json"))):
    try:
        with open(datei, encoding="utf-8") as f:
            m = json.load(f)
        if TEST:
            if m["to"].strip().lower() not in ADMINS:              # Test-Site: nie an echte Mitglieder
                os.makedirs(os.path.join(AUSGANG, "blocked"), exist_ok=True)
                os.replace(datei, os.path.join(AUSGANG, "blocked", os.path.basename(datei)))
                print(f"Test-Site: nicht verschickt (kein Admin): {os.path.basename(datei)}")
                continue
            m["subject"] = "[TEST] " + m["subject"]
        senden(m["to"], m["subject"], m["text"], absender=ABSENDER, reply_to=ANTWORT, konto="academy",
               html=m.get("html"), header=m.get("headers"))       # HTML und List-Unsubscribe: Newsletter
        time.sleep(1)                                        # Newsletter: Proton nicht mit vielen Mails auf einmal fluten
        os.remove(datei)
        print(f"gesendet an {m['to']}: {m['subject'][:60]}")
    except Exception as e:                                   # nicht endlos neu versuchen
        os.makedirs(os.path.join(AUSGANG, "failed"), exist_ok=True)
        os.replace(datei, os.path.join(AUSGANG, "failed", os.path.basename(datei)))
        print(f"FEHLER {os.path.basename(datei)}: {e}", file=sys.stderr)
