#!/usr/bin/env python3
"""Mails des Biber Shops verschicken (Host, User-Unit shop-mail.path → shop-mail.service).

Die shop-API legt Mails als JSON in shop/daten/ausgang/ ({an, betreff, text}); «@patrick» = SHOP_MELDEN_AN aus ../.env.
Versand über msmtp, Konto «proton» (Absender domus@biber.solar, Name «Biber Shop», Antwort an SHOP_ANTWORT).
Solange SHOP_MODUS nicht «live» ist, gehen Kundenmails nur an Adressen der Domänen in SHOP_TEST_DOMAENEN
(Standard biber.solar, econnect.ch) – sonst könnte jemand über die Demo-Bezahlung Mails an Fremde auslösen.
Gesperrte und verschickte Mails landen in ausgang/gesperrt/ bzw. werden gelöscht."""
import glob
import json
import os
import subprocess
import sys
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

HIER = os.path.dirname(os.path.abspath(__file__))
AUSGANG = os.path.join(HIER, "daten", "ausgang")


def env():
    w = {}
    try:
        with open(os.path.join(HIER, "..", ".env"), encoding="utf-8") as f:
            for z in f:
                if "=" in z and not z.lstrip().startswith("#"):
                    k, v = z.split("=", 1)
                    w[k.strip()] = v.strip().strip('"')
    except OSError:
        pass
    return w


def main():
    e = env()
    an_patrick = e.get("SHOP_MELDEN_AN", "")
    antwort = e.get("SHOP_ANTWORT", "contact@biber.solar")
    live = e.get("SHOP_MODUS", "test") == "live"
    test_dom = {d.strip().lower() for d in e.get("SHOP_TEST_DOMAENEN", "biber.solar,econnect.ch").split(",") if d.strip()}
    fehler = 0
    for datei in sorted(glob.glob(os.path.join(AUSGANG, "*.json"))):
        try:
            with open(datei, encoding="utf-8") as f:
                m = json.load(f)
            an = an_patrick if m["an"] == "@patrick" else m["an"]
            if not an:
                raise ValueError("SHOP_MELDEN_AN fehlt in .env")
            if m["an"] != "@patrick" and not live and an.rsplit("@", 1)[-1].lower() not in test_dom:
                os.makedirs(os.path.join(AUSGANG, "gesperrt"), exist_ok=True)
                os.replace(datei, os.path.join(AUSGANG, "gesperrt", os.path.basename(datei)))
                print(f"{os.path.basename(datei)}: Testbetrieb, nicht an {an.rsplit('@', 1)[-1]} verschickt")
                continue
            msg = EmailMessage()
            msg["From"] = "Biber Shop <domus@biber.solar>"
            msg["To"] = an
            msg["Reply-To"] = antwort
            msg["Subject"] = m["betreff"]
            msg["Date"] = formatdate(localtime=True)
            msg["Message-ID"] = make_msgid(domain="biber.solar")
            msg.set_content(m["text"])
            subprocess.run(["/usr/bin/msmtp", "-a", "proton", "-t"], input=msg.as_bytes(), check=True, timeout=60)
            os.remove(datei)
            print(f"{os.path.basename(datei)}: verschickt")
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as ex:
            fehler += 1
            print(f"{os.path.basename(datei)}: {ex}", file=sys.stderr)
    return 1 if fehler else 0


if __name__ == "__main__":
    sys.exit(main())
