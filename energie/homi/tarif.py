"""Stromtarif der GWS: Bezugs- und Rücklieferpreis zum aktuellen Zeitpunkt."""
import os
from datetime import datetime

from .konfig import TARIFE_JSON, TARIF_CFG, WEEKDAYS, load_json


def minutes(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)

def energy_price(tariff, now):
    """Arbeitspreis (CHF/kWh) des Zeitfensters, in dem 'now' liegt."""
    day = WEEKDAYS[now.weekday()]
    t = now.hour * 60 + now.minute
    for e in tariff["prices"]["energy"]:
        if day not in e["weekdays"]:
            continue
        start, end = minutes(e["from"]), minutes(e["to"])
        if start == end or (start < end and start <= t < end) or (start > end and (t >= start or t < end)):
            return e["price"]
    raise ValueError(f"kein Zeitfenster für {tariff['tariffName']} um {now:%a %H:%M}")

def find_tariff(tariffs, name, today):
    for t in tariffs:
        if t["tariffName"] == name and t["startDate"] <= today.isoformat() <= t["endDate"]:
            return t
    raise ValueError(f"Tarif {name} für {today} nicht gefunden")

def year_value(table, year):
    """Wert für das Jahr oder – falls nicht vorhanden – das letzte bekannte Jahr davor."""
    years = sorted(int(y) for y in table if y.isdigit() and int(y) <= year)
    return table[str(years[-1])] if years else None

def rueck_satz(rueck, tag):
    """Rückliefervergütung CHF/kWh an einem Tag: fester Tarif (sommer/winter) oder Referenz-Marktpreis des Quartals,
    mindestens die Minimalvergütung (+ HKN, wenn an den Netzbetreiber übertragen). RMP: offizieller BFE-Wert bzw.
    Schätzung homi aus dem Zwischenspeicher von verguetung.py (ohne neu zu rechnen); sonst die Minimalvergütung."""
    if not rueck:
        return None
    if rueck.get("modell") != "referenzmarkt":
        return rueck["sommer" if 4 <= tag.month <= 9 else "winter"]
    from . import verguetung                                # spät importieren: verguetung braucht das Archiv
    q = f"{tag.year}-Q{(tag.month - 1) // 3 + 1}"
    rmp = None
    d = verguetung._cache.get("daten") or {}
    for z in d.get("quartale", []):
        if z.get("quartal") == q and z.get("rmp_rp") is not None:
            rmp = z["rmp_rp"] / 100
    satz = max(rmp or 0, rueck.get("minimal", 0))
    return round(satz + (rueck.get("hkn", 0) if rueck.get("hkn_an_gws") else 0), 4)

def _mit_leg(satz, tag):
    try:
        from .leg import rueck_mit_leg        # spät importieren: leg.py importiert tarif.py
        return rueck_mit_leg(satz, tag)
    except Exception as e:                    # LEG-Daten fehlen oder sind kaputt: GWS-Satz
        print("LEG-Mischsatz:", e, flush=True)
        return satz


def current_tariff(now=None):
    now = now or datetime.now()
    cfg = load_json(TARIF_CFG)
    data = load_json(TARIFE_JSON)
    today = now.date()
    energie = energy_price(find_tariff(data["tariffs"], cfg["produkt"], today), now)
    netz = energy_price(find_tariff(data["tariffs"], cfg["netztarif"], today), now)
    exkl = energie + netz + cfg["gemeindeabgabe_exkl"]
    override = cfg.get("bezug_exkl_override", {}).get(str(today.year))
    if override:
        exkl = override
    rueck = year_value(cfg["rueckliefer"], today.year)
    sommer = 4 <= today.month <= 9
    return {
        "produkt": cfg["produkt"],
        "bezug_chf_kwh": round(exkl * (1 + cfg["mwst"]), 4),
        "bezug_exkl_chf_kwh": round(exkl, 4),
        "rueckliefer_chf_kwh": rueck_satz(rueck, today),
        "rueckliefer_modell": (rueck or {}).get("modell", "fix"),
        "rueckliefer_mit_leg_chf_kwh": _mit_leg(rueck_satz(rueck, today), today),   # Mischsatz mit LEG (homi/leg.py)
        "saison": "Sommer" if sommer else "Winter",
        "stand": os.path.basename(os.path.dirname(os.path.realpath(TARIFE_JSON))),
    }
