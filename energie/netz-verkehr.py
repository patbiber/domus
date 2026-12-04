#!/usr/bin/env python3
"""WLAN-Verkehr je Gerät für homi (Reiter «Netzwerk»): liest die 5-Minuten-Statistik des UniFi-Controllers.

Der Controller (unifi/, Container «unifi») speichert für jedes WLAN-Gerät alle 5 Minuten, wie viele Bytes die
Access Points empfangen (rx = Upload des Geräts) und gesendet haben (tx = Download), dazu Signalstärke und AP.
Dieses Skript fragt die eingebaute MongoDB im Container nur lesend ab (docker exec … mongo, kein Passwort nötig, sie
lauscht nur auf localhost) und schreibt energie/data/netzverkehr.json; homi (homi/netzwerk.py) hängt die Werte an die
Geräteliste. Nur WLAN: Geräte am Kabel (NUC, Fronius …) und der Internet-Verkehr am Sunrise-Router fehlen.

Läuft alle 5 Minuten (Timer homi-netz-verkehr, User-Unit). Ändert Ubiquiti das Datenbankschema, fehlt der Verkehr
einfach (homi zeigt die Liste trotzdem)."""
import json
import os
import subprocess
import sys
import time

HIER = os.path.dirname(os.path.abspath(__file__))
ZIEL = os.path.join(HIER, "data", "netzverkehr.json")

JS = r"""
function n(v) { return v && typeof v == "object" && v.toNumber ? v.toNumber() : (v || 0); }   // NumberLong → Zahl
var s = db.getSiblingDB("ace_stat").stat_5minutes, jetzt = Date.now();
var letzte = s.find({o: "user"}).sort({time: -1}).limit(1).toArray();
var t5 = letzte.length ? n(letzte[0].time) : 0;
var mitternacht = new Date(); mitternacht.setHours(0, 0, 0, 0);
var ab24 = jetzt - 24 * 3600e3, geraete = {}, stunden = {};
s.find({o: "user", time: {$gte: ab24}}, {user: 1, time: 1, rx_bytes: 1, tx_bytes: 1, signal: 1, "x-set-ap_macs": 1}).forEach(function (x) {
  var g = geraete[x.user] || (geraete[x.user] = {rx_24h: 0, tx_24h: 0, rx_heute: 0, tx_heute: 0});
  var rx = n(x.rx_bytes), tx = n(x.tx_bytes), zeit = n(x.time);
  g.rx_24h += rx; g.tx_24h += tx;
  if (zeit >= mitternacht.getTime()) { g.rx_heute += rx; g.tx_heute += tx; }
  if (zeit == t5) { g.rx_5min = rx; g.tx_5min = tx; g.signal = x.signal; g.ap = (x["x-set-ap_macs"] || [])[0]; }
  var h = Math.floor(zeit / 3600e3) * 3600e3;
  var st = stunden[h] || (stunden[h] = {rx: 0, tx: 0}); st.rx += rx; st.tx += tx;
});
print(JSON.stringify({t5: t5, geraete: geraete, stunden: stunden}));
"""


def main():
    try:
        aus = subprocess.run(["docker", "exec", "unifi", "mongo", "--port", "27117", "--quiet", "--eval", JS],
                             capture_output=True, text=True, timeout=60)
        d = json.loads(aus.stdout.strip().splitlines()[-1])
    except (subprocess.SubprocessError, ValueError, IndexError, OSError) as e:
        print("UniFi-Statistik nicht lesbar:", e, file=sys.stderr)
        sys.exit(1)
    ergebnis = {
        "zeit": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "stand": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(d["t5"] / 1000 + 300)) if d["t5"] else None,
        "geraete": {mac: {k: round(v, 1) if isinstance(v, float) else v for k, v in g.items()} for mac, g in d["geraete"].items()},
        "stunden": [{"ts": int(h) // 1000, "rx": round(v["rx"]), "tx": round(v["tx"])} for h, v in sorted(d["stunden"].items(), key=lambda x: int(x[0]))],
    }
    tmp = ZIEL + ".neu"
    with open(tmp, "w") as f:
        json.dump(ergebnis, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, ZIEL)


if __name__ == "__main__":
    main()
