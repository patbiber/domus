"""Ladenglocke im Gang (Sensor «Sensi» im Büro → Monitor-Pi klingelt): Ein/Aus-Knopf in der Retro-Webseite.

homi schaltet nichts selbst. Es legt nur den Wunsch ab (/data/klingel.json); klingel/klingeln.sh auf dem NUC liest ihn
vor jedem Klingeln und schreibt nach dem Klingeln /data/klingel-zuletzt.json (Zeit, ob der Pi erreichbar war)."""
import json
import os
import time

from .konfig import KLINGEL_FILE, KLINGEL_ZULETZT_FILE


def _lesen(pfad):
    try:
        with open(pfad) as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def bericht():
    k, z = _lesen(KLINGEL_FILE), _lesen(KLINGEL_ZULETZT_FILE)
    return {"an": k.get("an") is not False, "zuletzt": z.get("zeit"), "ok": z.get("ok"),
            "fenster": "07–22 Uhr, höchstens alle 10 Minuten"}


def setzen(an, von):
    tmp = KLINGEL_FILE + ".neu"
    with open(tmp, "w") as f:
        json.dump({"an": bool(an), "von": von, "zeit": time.strftime("%Y-%m-%dT%H:%M:%S")}, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, KLINGEL_FILE)
    return bericht()
