"""Schalter «Fernsehluege» (Retro-homi): Netflix und YouTube im ganzen Haus erlauben oder sperren.

Sperrt über Pi-hole-Regex-Sperrlisten (API v6) mit dem Kommentar «domus-sperre …» – dieselben Einträge wie das
Kommandozeilen-Skript pihole/sperre.py (Muster dort gleich halten). Aus = gesperrt, bis jemand wieder einschaltet.
Umgehbar mit mobilen Daten, VPN, iCloud Privat-Relay oder DNS über HTTPS im Browser; laufende Videos spielen weiter,
bis die App eine Adresse neu abfragt. pihole-zweit auf der Reserve bekommt die Sperre nicht."""
import threading
import time
import urllib.parse

from . import netzwerk

KENNUNG = "domus-sperre"
SPERREN = {
    "netflix": [r"(^|\.)netflix\.(com|net)$", r"(^|\.)nflx(video|so|img|ext)\.(com|net)$"],
    "youtube": [r"(^|\.)youtube\.com$", r"(^|\.)youtu\.be$", r"(^|\.)ytimg\.com$", r"(^|\.)googlevideo\.com$",
                r"(^|\.)youtube-nocookie\.com$", r"^youtubei\.googleapis\.com$", r"^yt3\.ggpht\.com$"],
}
_lock = threading.Lock()
_cache = {"zeit": 0.0, "daten": None}


def _eigene():
    return [d for d in netzwerk._pihole("/api/domains/deny/regex").get("domains", [])
            if (d.get("comment") or "").startswith(KENNUNG)]


def bericht(max_alter=30):
    """{"an": True = Netflix/YouTube erlaubt, "gesperrt": [...], "fehler"}; höchstens alle 30 s bei Pi-hole nachfragen."""
    with _lock:
        if _cache["daten"] and time.time() - _cache["zeit"] < max_alter:
            return _cache["daten"]
        try:
            eigene = [d for d in _eigene() if d.get("enabled", True)]
            gesperrt = sorted(n for n, muster in SPERREN.items() if any(d["domain"] in muster for d in eigene))
            d = {"an": not gesperrt, "gesperrt": gesperrt, "fehler": None}
        except (OSError, ValueError, KeyError) as e:
            print("Fernsehluege:", e, flush=True)
            d = {"an": None, "gesperrt": [], "fehler": "Pi-hole antwortet nicht"}
        _cache.update(zeit=time.time(), daten=d)
        return d


def setzen(an):
    """an=True: alle domus-Sperren weg; an=False: Netflix und YouTube sperren."""
    with _lock:
        eigene = _eigene()
        if an:
            for d in eigene:
                netzwerk._pihole("/api/domains/deny/regex/" + urllib.parse.quote(d["domain"], safe=""), "DELETE")
        else:
            da = {d["domain"] for d in eigene}
            for name, muster in SPERREN.items():
                neu = [m for m in muster if m not in da]
                if neu:
                    netzwerk._pihole("/api/domains/deny/regex", "POST",
                                     {"domain": neu, "comment": f"{KENNUNG} {name}", "groups": [0], "enabled": True})
        _cache["zeit"] = 0.0
    return bericht()
