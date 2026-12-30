#!/usr/bin/env python3
"""3dach-api: Demo «Drohnenfotos → 3D-Dach» für https://3dach.biber.solar (seit 29.12.2026).

Läuft im Container 3dach-api (nur Python-Standardbibliothek) hinter dem Proxy. Zwei Arten von Anfragen:

1. Oberfläche (nginx lässt nur Angemeldete durch, homi-login Instanz «3dach»):
   GET    /api/auftraege                       Liste aller Aufträge
   POST   /api/auftraege {name, qualitaet}     neuer Auftrag (Status «neu»); «von» = angemeldete Adresse (X-Homi-Email)
   PUT    /api/auftraege/<id>/bilder/<datei>   ein Foto hochladen (roher Inhalt, nur im Status «neu»)
   DELETE /api/auftraege/<id>/bilder/<datei>   Foto wieder entfernen
   POST   /api/auftraege/<id>/start            → «wartet» (Render-PC holt ihn ab)
   POST   /api/auftraege/<id>/abbrechen        Abbruch anfordern
   DELETE /api/auftraege/<id>                  Auftrag samt Fotos und Ergebnis löschen
   GET    /api/auftraege/<id>/ergebnis/<datei> modell.glb, ortho.jpg, stats.json, pvsol.zip, pvsol-zuschnitt.zip (?laden=1)
   PUT    /api/auftraege/<id>/zuschnitt {polygon: [[ost, nord], …] | null}   3D-Modell auf die Grundfläche zuschneiden
                                          (für alle sichtbar; erzeugt im Hintergrund pvsol-zuschnitt.zip)
   GET    /api/system                          Auslastung Render-PC (letzter Puls), NUC und Wecker-Zustand
   POST   /api/render/wecken                   Render-PC per Wake-on-LAN einschalten (macht 3dach-wecker)

2. Render-PC (Worker in 3dach/worker, Kopf «Authorization: Bearer <Token>», Token in secrets/worker-token):
   POST   /api/worker/puls {system, auftrag?, schritt?, fortschritt?, log?}
          → {"auftrag": {...}} wenn der Worker frei ist und einer wartet, {"abbrechen": true} für den laufenden
   GET    /api/worker/bild/<id>/<datei>
   POST   /api/worker/status/<id> {status, schritt, fortschritt, log, fehler, dauer}
   PUT    /api/worker/ergebnis/<id>/<datei>

Daten (nicht im Repo) in /data/auftraege/<id>/: auftrag.json, bilder/, ergebnis/.
Solaranteil je fertigem Auftrag («solar»: {anteil: %} oder {offen: true}) aus dem homi-Archiv /archiv (10-min-Werte).
"""
import gzip
import hmac
import json
import os
import re
import secrets
import shutil
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

DATEN = os.environ.get("DATEN", "/data")
AUFTRAEGE = os.path.join(DATEN, "auftraege")
ARCHIV = os.environ.get("ARCHIV", "/archiv")   # homi-Energiearchiv (energie/data/archiv, 10-min-Werte, nur lesen)
WECKER = os.path.join(DATEN, "wecker")      # Austausch mit 3dach-wecker (Wake-on-LAN / Ausschalten)
WWW = os.environ.get("WWW", "/www")
TOKEN_DATEI = os.environ.get("TOKEN_DATEI", "/secrets/worker-token")
PORT = int(os.environ.get("PORT", "8000"))

ID_RE = re.compile(r"^[a-z0-9]{10}$")
DATEI_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._ -]{0,120}\.(jpe?g|JPE?G|png|PNG|tiff?|TIFF?|dng|DNG)$")
ERGEBNIS = {"modell.glb": "model/gltf-binary", "ortho.jpg": "image/jpeg", "stats.json": "application/json",
            "pvsol.zip": "application/zip", "pvsol-zuschnitt.zip": "application/zip"}
VOM_WORKER = ("modell.glb", "ortho.jpg", "stats.json", "pvsol.zip")
QUALITAET = ("schnell", "normal", "fein")
MAX_BILD = 100 * 1024 * 1024
MAX_ERGEBNIS = 1500 * 1024 * 1024

sperre = threading.Lock()
puls = {"zeit": 0, "system": None, "auftrag": None, "bereit": True}
nuc_cpu = {"vorher": None}
nuc_prozesse = {"liste": [], "lock": threading.Lock()}   # höchstens alle 2 s neu (mehrere Browser fragen)
HOST_PROC = os.environ.get("HOST_PROC", "/host/proc")


def jetzt():
    return time.time()


def token():
    try:
        with open(TOKEN_DATEI) as f:
            return f.read().strip()
    except OSError:
        return ""


def pfad(aid, *teile):
    return os.path.join(AUFTRAEGE, aid, *teile)


def lesen(aid):
    try:
        with open(pfad(aid, "auftrag.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def schreiben(a):
    p = pfad(a["id"], "auftrag.json")
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(a, f, ensure_ascii=False, indent=1)
    os.replace(tmp, p)


def bilder(aid):
    d = pfad(aid, "bilder")
    try:
        return sorted(({"name": n, "groesse": os.path.getsize(os.path.join(d, n))} for n in os.listdir(d)
                       if DATEI_RE.match(n)), key=lambda b: b["name"])
    except OSError:
        return []


def ergebnisse(aid):
    d = pfad(aid, "ergebnis")
    return {n: os.path.getsize(os.path.join(d, n)) for n in ERGEBNIS if os.path.isfile(os.path.join(d, n))}


MAIL_RE = re.compile(r"^[^@\s<>\"']{1,64}@[a-z0-9.-]{1,190}$", re.I)


def wer(kopf):
    """Angemeldete Adresse aus homi-login (nginx setzt X-Homi-Email aus der Antwort von /pruefen; vom Browser
    mitgeschickte Werte überschreibt nginx)."""
    e = (kopf or "").strip().lower()
    return e if MAIL_RE.match(e) else None


def oeffentlich(a):
    b = bilder(a["id"])
    return dict(a, bilder=len(b), bilder_mb=round(sum(x["groesse"] for x in b) / 1e6, 1),
                ergebnis=ergebnisse(a["id"]))


def alle():
    try:
        ids = [i for i in os.listdir(AUFTRAEGE) if ID_RE.match(i)]
    except OSError:
        ids = []
    liste = [a for a in (lesen(i) for i in ids) if a]
    return sorted(liste, key=lambda a: a.get("erstellt", 0), reverse=True)


# ---- Auslastung des NUC (im Container zeigt /proc die Werte des ganzen Rechners) ----
def _cpu_zeiten():
    with open("/proc/stat") as f:
        werte = [int(x) for x in f.readline().split()[1:]]
    leer = werte[3] + (werte[4] if len(werte) > 4 else 0)
    return sum(werte), leer


def archiv_zeilen(von, bis):
    """10-min-Zeilen des homi-Archivs (Ortszeit) zwischen von und bis (Unix-Zeit): (beginn, sekunden, verbrauch, bezug, pv)."""
    zeilen, tag = [], time.mktime(time.localtime(von)[:3] + (0, 0, 0, 0, 0, -1))
    while tag <= bis:
        d = time.strftime("%Y-%m-%d", time.localtime(tag))
        basis = os.path.join(ARCHIV, d[:4], d + ".csv")
        for datei, oeffnen in ((basis, open), (basis + ".gz", gzip.open)):
            if os.path.exists(datei):
                try:
                    with oeffnen(datei, "rt", encoding="utf-8") as f:
                        kopf = f.readline().strip().split(",")
                        for z in f:
                            w = dict(zip(kopf, z.strip().split(",")))
                            t0 = time.mktime(time.strptime(w["zeit"], "%Y-%m-%dT%H:%M"))
                            zeilen.append((t0, float(w["sekunden"]) or 600, float(w["verbrauch_kwh"]),
                                           float(w["bezug_kwh"]), float(w["pv_kwh"])))
                except (OSError, ValueError, KeyError):
                    pass
                break
        tag = time.mktime(time.localtime(tag + 86400 + 7200)[:3] + (0, 0, 0, 0, 0, -1))   # +2 h: Sommerzeit-Wechsel
    return zeilen


def solar_rechnen(a):
    """Solaranteil der Rechenzeit: Anteil des Hausverbrauchs, den die PV im selben Zeitraum gedeckt hat
    (1 − Netzbezug/Verbrauch, je 10-min-Zeile nach Überlappung gewichtet). Der Render-PC hängt im selben Haus,
    er bekommt denselben Strommix wie alle Verbraucher. None = Archiv deckt den Zeitraum noch nicht ab."""
    ende, dauer = a.get("ende"), a.get("dauer")
    if not ende or not dauer:
        return None
    von, bis = ende - dauer, ende
    verbrauch = bezug = gedeckt = 0.0
    letzte = 0
    for t0, sek, v, b, _pv in archiv_zeilen(von - 600, bis):
        ueber = min(bis, t0 + 600) - max(von, t0)
        letzte = max(letzte, t0 + 600)
        if ueber <= 0:
            continue
        g = ueber / 600
        verbrauch += v * g
        bezug += b * g
        gedeckt += ueber
    if letzte < bis or gedeckt < 0.8 * (bis - von) or verbrauch <= 0:
        return {"offen": True} if time.time() - bis < 3 * 86400 else {"anteil": None}
    return {"anteil": round(max(0.0, min(1.0, 1 - bezug / verbrauch)) * 100)}


def solar_nachtragen():
    """Hintergrund: für fertige Aufträge einmal den Solaranteil ausrechnen und im Auftrag speichern."""
    while True:
        try:
            for aid in os.listdir(AUFTRAEGE):
                if not ID_RE.match(aid):
                    continue
                a = lesen(aid)
                if not a or a.get("status") != "fertig" or (a.get("solar") and not a["solar"].get("offen")):
                    continue
                r = solar_rechnen(a)
                if r and r != a.get("solar"):
                    with sperre:
                        a = lesen(aid)
                        if a and a.get("status") == "fertig":
                            a["solar"] = r
                            schreiben(a)
                    if r.get("anteil") is not None:
                        print(f"{aid}: {r['anteil']} % Solarstrom", flush=True)
        except OSError:
            pass
        time.sleep(120)


def wecker_schreiben(name, wert):
    """Zeitstempel für 3dach-wecker ablegen (Puls bzw. Klick auf «einschalten»)."""
    try:
        os.makedirs(WECKER, exist_ok=True)
        with open(os.path.join(WECKER, name + ".neu"), "w") as f:
            f.write(str(wert))
        os.replace(os.path.join(WECKER, name + ".neu"), os.path.join(WECKER, name))
    except OSError:
        pass


def wecker_status():
    try:
        with open(os.path.join(WECKER, "status.json"), encoding="utf-8") as f:
            st = json.load(f)
    except (OSError, ValueError):
        return None
    return st if jetzt() - (st.get("zeit") or 0) < 60 else None   # Wecker läuft nicht → nichts anzeigen


def top_prozesse(proc, vorher, n=10):
    """Die n Prozesse mit der meisten CPU (seit dem letzten Aufruf), dann RAM. Nur der Kurzname (comm), keine
    Befehlszeile – die kann Passwörter enthalten. CPU in % eines Threads wie bei top (kann über 100 liegen)."""
    jetzt, takt, seite = time.monotonic(), os.sysconf("SC_CLK_TCK"), os.sysconf("SC_PAGE_SIZE")
    alt, dt, liste, neu = vorher.get("pids", {}), jetzt - vorher.get("zeit", jetzt), [], {}
    for pid in os.listdir(proc):
        if not pid.isdigit():
            continue
        try:
            with open(f"{proc}/{pid}/stat") as f:
                roh = f.read()
        except OSError:
            continue
        name, rest = roh[roh.index("(") + 1:roh.rindex(")")], roh[roh.rindex(")") + 2:].split()
        if rest[0] == "Z":                                 # Zombies
            continue
        ticks, ram = int(rest[11]) + int(rest[12]), int(rest[21]) * seite
        if ram == 0:                                       # Kernel-Threads haben kein RSS
            continue
        neu[pid] = (name, ticks)
        cpu = round(100 * (ticks - alt[pid][1]) / takt / dt, 1) if dt > 0.5 and alt.get(pid, (None,))[0] == name else 0.0
        liste.append({"pid": int(pid), "name": name, "cpu": max(cpu, 0.0), "ram": ram})
    vorher["pids"], vorher["zeit"] = neu, jetzt
    liste.sort(key=lambda p: (p["cpu"], p["ram"]), reverse=True)
    return liste[:n]


def nuc_top():
    with nuc_prozesse["lock"]:
        if time.monotonic() - nuc_prozesse.get("zeit", 0) >= 2:
            try:
                nuc_prozesse["liste"] = top_prozesse(HOST_PROC, nuc_prozesse)
            except OSError:
                nuc_prozesse["liste"] = []
        return nuc_prozesse["liste"]


def nuc_system():
    try:
        total, leer = _cpu_zeiten()
        v = nuc_cpu["vorher"]
        nuc_cpu["vorher"] = (total, leer)
        cpu = None
        if v and total > v[0]:
            cpu = round(100 * (1 - (leer - v[1]) / (total - v[0])), 1)
        mem = {}
        with open("/proc/meminfo") as f:
            for z in f:
                k, w = z.split(":")
                mem[k] = int(w.split()[0]) * 1024
        with open("/proc/loadavg") as f:
            last = float(f.read().split()[0])
        st = os.statvfs(DATEN)
        return {"name": "NUC (Ablage)", "cpu": cpu, "kerne": os.cpu_count(), "last": last,
                "ram_total": mem.get("MemTotal"), "ram_belegt": mem.get("MemTotal", 0) - mem.get("MemAvailable", 0),
                "disk_total": st.f_blocks * st.f_frsize, "disk_frei": st.f_bavail * st.f_frsize, "prozesse": nuc_top()}
    except (OSError, ValueError, IndexError):
        return None


# ---- Zuschnitt: PV*SOL-Paket nur mit den Flächen innerhalb der Grundfläche ----
def im_polygon(x, y, poly):
    drin = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            drin = not drin
        j = i
    return drin


def obj_zuschneiden(obj, poly):
    """OBJ (bytes) → OBJ mit den Dreiecken, deren Schwerpunkt (Ost/Nord) im Polygon liegt; Indizes neu nummeriert."""
    v, vt, vn, rest = [], [], [], []
    for z in obj.splitlines():
        if z.startswith(b"v "):
            v.append(z)
        elif z.startswith(b"vt "):
            vt.append(z)
        elif z.startswith(b"vn "):
            vn.append(z)
        else:
            rest.append(z)
    xy = [tuple(map(float, z.split()[1:3])) for z in v]
    neu = {0: {}, 1: {}, 2: {}}
    listen = (v, vt, vn)
    raus = {0: [], 1: [], 2: []}
    koerper, flaechen = [], 0
    def idx(teil, k, n):
        if not teil:
            return b""
        i = int(teil)
        i = i - 1 if i > 0 else n + i
        if i not in neu[k]:
            neu[k][i] = len(raus[k]) + 1
            raus[k].append(listen[k][i])
        return str(neu[k][i]).encode()
    for z in rest:
        if not z.startswith(b"f "):
            if not z.startswith(b"mtllib"):
                koerper.append(z)
            continue
        ecken = [e.split(b"/") for e in z.split()[1:]]
        pts = [xy[int(e[0]) - 1 if int(e[0]) > 0 else len(xy) + int(e[0])] for e in ecken]
        sx, sy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        if not im_polygon(sx, sy, poly):
            continue
        teile = []
        for e in ecken:
            e = e + [b""] * (3 - len(e))
            t = [idx(e[0], 0, len(v)), idx(e[1], 1, len(vt)), idx(e[2], 2, len(vn))]
            teile.append(b"/".join(t).rstrip(b"/") if not t[2] else b"/".join(t))
        koerper.append(b"f " + b" ".join(teile))
        flaechen += 1
    # leere usemtl-Blöcke dürfen bleiben (PV*SOL/Blender ignorieren sie)
    kopf = [b"mtllib modell.mtl"] + raus[0] + raus[1] + raus[2]
    return b"\n".join(kopf + koerper) + b"\n", len(raus[0]), flaechen


def zuschnitt_rechnen(aid, poly, nummer):
    import zipfile
    ziel = pfad(aid, "ergebnis", "pvsol-zuschnitt.zip")
    tmp = ziel + ".teil"
    status, info = "fertig", ""
    try:
        with zipfile.ZipFile(pfad(aid, "ergebnis", "pvsol.zip")) as z, \
                zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as aus:
            obj, punkte, flaechen = obj_zuschneiden(z.read("modell.obj"), poly)
            if not flaechen:
                raise ValueError("keine Flächen innerhalb der Grundfläche")
            aus.writestr("modell.obj", obj)
            for n in z.namelist():
                if n == "modell.obj":
                    continue
                daten = z.read(n)
                if n == "LIESMICH.txt":
                    daten = daten.decode("utf-8", "replace")
                    daten = re.sub(r"Punkte im Netz: [0-9'’]+", f"Punkte im Netz: {punkte:,}".replace(",", "'"), daten)
                    daten = ("ZUGESCHNITTEN auf die Grundfläche (Ost/Nord, Meter): "
                             + ", ".join(f"({x:.1f}, {y:.1f})" for x, y in poly) + "\n\n" + daten).encode()
                aus.writestr(z.getinfo(n), daten, compress_type=zipfile.ZIP_STORED if n.endswith(".jpg") else zipfile.ZIP_DEFLATED)
        info = f"{punkte:,} Punkte".replace(",", "'")
    except (OSError, ValueError, KeyError, IndexError, zipfile.BadZipFile) as e:
        status, info = "fehler", str(e)[:200]
    with sperre:
        a = lesen(aid)
        if not a or a.get("zuschnitt_nr") != nummer:       # inzwischen neu zugeschnitten oder gelöscht
            try:
                os.unlink(tmp)
            except OSError:
                pass
            return
        if status == "fertig":
            os.replace(tmp, ziel)
        else:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        a.update(zuschnitt_status=status, zuschnitt_info=info)
        schreiben(a)


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "3dach"
    sys_version = ""

    def log_message(self, *a):
        pass

    # ---- Hilfen ----
    def antwort(self, code, daten=None, typ="application/json", kopf=None):
        roh = b"" if daten is None else (daten if isinstance(daten, bytes) else
                                          json.dumps(daten, ensure_ascii=False).encode())
        self.send_response(code)
        self.send_header("Content-Type", typ + ("; charset=utf-8" if typ.startswith(("application/json", "text/")) else ""))
        self.send_header("Content-Length", str(len(roh)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (kopf or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(roh)

    def fehler(self, code, text):
        self.antwort(code, {"fehler": text})

    def laenge(self):
        try:
            return int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return -1

    def json_lesen(self):
        n = self.laenge()
        if n < 0 or n > 2_000_000:
            return None
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return None

    def datei_empfangen(self, ziel, maximum):
        n = self.laenge()
        if n <= 0 or n > maximum:
            self.rfile.read(max(0, min(n, 1 << 20)))
            return False
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        tmp = ziel + ".teil"
        rest = n
        with open(tmp, "wb") as f:
            while rest:
                block = self.rfile.read(min(rest, 1 << 20))
                if not block:
                    break
                f.write(block)
                rest -= len(block)
        if rest:
            os.unlink(tmp)
            return False
        os.replace(tmp, ziel)
        return True

    def datei_senden(self, p, typ, name=None):
        try:
            groesse = os.path.getsize(p)
            f = open(p, "rb")
        except OSError:
            return self.fehler(404, "nicht gefunden")
        with f:
            self.send_response(200)
            self.send_header("Content-Type", typ)
            self.send_header("Content-Length", str(groesse))
            self.send_header("Cache-Control", "private, max-age=3600")
            if name:
                self.send_header("Content-Disposition", f'attachment; filename="{name}"')
            self.end_headers()
            if self.command != "HEAD":
                shutil.copyfileobj(f, self.wfile, 1 << 20)

    def worker_ok(self):
        t = token()
        k = self.headers.get("Authorization", "")
        return bool(t) and hmac.compare_digest(k.encode(), f"Bearer {t}".encode())

    def teile(self):
        return [unquote(t) for t in self.path.split("?")[0].split("/") if t]

    # ---- statische Seite ----
    def statisch(self):
        p = self.path.split("?")[0]
        if p.endswith("/"):
            p += "index.html"
        ziel = os.path.realpath(os.path.join(WWW, p.lstrip("/")))
        if not ziel.startswith(os.path.realpath(WWW) + os.sep) or not os.path.isfile(ziel):
            return self.fehler(404, "nicht gefunden")
        typ = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
               ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json"}.get(
            os.path.splitext(ziel)[1], "application/octet-stream")
        with open(ziel, "rb") as f:
            roh = f.read()
        lang = "/vendor/" in ziel
        self.antwort(200, roh, typ, {"Cache-Control": "public, max-age=604800" if lang else "no-cache"})

    # ---- GET ----
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        t = self.teile()
        if t[:1] != ["api"]:
            return self.statisch()
        if t == ["api", "auftraege"]:
            return self.antwort(200, [oeffentlich(a) for a in alle()])
        if t == ["api", "system"]:
            with sperre:
                p = dict(puls)
            return self.antwort(200, {"render": p["system"], "render_alter": round(jetzt() - p["zeit"]) if p["zeit"] else None,
                                      "render_auftrag": p["auftrag"], "render_bereit": p["bereit"], "nuc": nuc_system(), "wecker": wecker_status(),
                                      "zeit": jetzt()})
        if len(t) == 3 and t[1] == "auftraege" and ID_RE.match(t[2]):
            a = lesen(t[2])
            return self.antwort(200, dict(oeffentlich(a), bilder_liste=bilder(t[2]))) if a else self.fehler(404, "unbekannt")
        if len(t) == 5 and t[1] == "auftraege" and ID_RE.match(t[2]) and t[3] == "ergebnis" and t[4] in ERGEBNIS:
            a = lesen(t[2]) or {}
            roh = re.sub(r"[^A-Za-z0-9äöüÄÖÜ_-]+", "-", a.get("name", "3dach")).strip("-")[:50] or "3dach"
            herunter = f"{roh}-{t[4]}" if "laden=1" in self.path else None
            return self.datei_senden(pfad(t[2], "ergebnis", t[4]), ERGEBNIS[t[4]], herunter)
        if len(t) == 5 and t[1:3] == ["worker", "bild"] and ID_RE.match(t[3]) and DATEI_RE.match(t[4]):
            if not self.worker_ok():
                return self.fehler(401, "Token fehlt")
            return self.datei_senden(pfad(t[3], "bilder", t[4]), "application/octet-stream")
        self.fehler(404, "unbekannt")

    # ---- POST ----
    def do_POST(self):
        t = self.teile()
        if t[:2] == ["api", "worker"]:
            if not self.worker_ok():
                return self.fehler(401, "Token fehlt")
            d = self.json_lesen()
            if d is None:
                return self.fehler(400, "JSON erwartet")
            if t[2:] == ["puls"]:
                return self.worker_puls(d)
            if len(t) == 4 and t[2] == "status" and ID_RE.match(t[3]):
                return self.worker_status(t[3], d)
            return self.fehler(404, "unbekannt")

        if t == ["api", "render", "wecken"]:
            wecker_schreiben("wecken", jetzt())
            return self.antwort(202, {"ok": True})
        if t == ["api", "auftraege"]:
            d = self.json_lesen() or {}
            name = str(d.get("name") or "").strip()[:80] or time.strftime("Auftrag %d.%m.%Y %H:%M")
            q = d.get("qualitaet") if d.get("qualitaet") in QUALITAET else "normal"
            aid = "".join(secrets.choice("abcdefghijkmnpqrstuvwxyz23456789") for _ in range(10))
            os.makedirs(pfad(aid, "bilder"))
            a = {"id": aid, "name": name, "qualitaet": q, "status": "neu", "erstellt": jetzt(),
                 "von": wer(self.headers.get("X-Homi-Email")), "schritt": "", "fortschritt": 0, "log": []}
            schreiben(a)
            return self.antwort(201, oeffentlich(a))
        if len(t) == 4 and t[1] == "auftraege" and ID_RE.match(t[2]):
            with sperre:
                a = lesen(t[2])
                if not a:
                    return self.fehler(404, "unbekannt")
                if t[3] == "start":
                    if a["status"] not in ("neu", "fehler", "abgebrochen"):
                        return self.fehler(409, "läuft schon oder ist fertig")
                    if len(bilder(a["id"])) < 5:
                        return self.fehler(400, "mindestens 5 Fotos nötig (besser 50 und mehr)")
                    a.update(status="wartet", gestartet=jetzt(), gestartet_von=wer(self.headers.get("X-Homi-Email")),
                             schritt="wartet auf den Render-PC",
                             fortschritt=0, fehler=None, log=[], abbrechen=False, solar=None)
                elif t[3] == "abbrechen":
                    a["abgebrochen_von"] = wer(self.headers.get("X-Homi-Email"))
                    if a["status"] == "wartet":
                        a.update(status="abgebrochen", schritt="abgebrochen")
                    elif a["status"] == "laeuft":
                        a["abbrechen"] = True
                        a["schritt"] = "Abbruch angefordert …"
                    else:
                        return self.fehler(409, "läuft nicht")
                else:
                    return self.fehler(404, "unbekannt")
                schreiben(a)
            return self.antwort(200, oeffentlich(a))
        self.fehler(404, "unbekannt")

    def worker_puls(self, d):
        system = d.get("system") if isinstance(d.get("system"), dict) else None
        laufend = d.get("auftrag") if isinstance(d.get("auftrag"), str) and ID_RE.match(d.get("auftrag")) else None
        with sperre:
            puls.update(zeit=jetzt(), system=system, auftrag=laufend, bereit=d.get("bereit") is not False)
            wecker_schreiben("puls", puls["zeit"])
            if laufend:
                a = lesen(laufend)
                if not a:
                    return self.antwort(200, {"abbrechen": True})
                if a["status"] not in ("wartet", "laeuft"):
                    # Puls kam nach der Schlussmeldung (Worker räumt noch auf) oder der Auftrag läuft doppelt:
                    # nichts überschreiben – sonst gilt er als «laeuft ohne Worker» und wird neu gerechnet (30.12.2026)
                    return self.antwort(200, {"abbrechen": True})
                a.update({k: d[k] for k in ("schritt", "fortschritt") if k in d})
                if isinstance(d.get("log"), list):
                    a["log"] = [str(z)[:300] for z in d["log"][-40:]]
                a["status"] = "laeuft"
                schreiben(a)
                return self.antwort(200, {"abbrechen": bool(a.get("abbrechen"))})
            if not puls["bereit"]:                          # Arbeitsordner (SSD) fehlt: nichts vergeben, Aufträge warten
                return self.antwort(200, {})
            # Worker ist frei: ältesten wartenden Auftrag geben (ein «laeuft» ohne Worker gilt als verloren → neu)
            for a in sorted(alle(), key=lambda x: x.get("gestartet", 0)):
                if a["status"] == "laeuft":
                    a.update(status="wartet", schritt="neu eingereiht (Render-PC war weg)")
                    schreiben(a)
            for a in sorted(alle(), key=lambda x: x.get("gestartet", 0)):
                if a["status"] == "wartet":
                    a.update(status="laeuft", schritt="Fotos werden übertragen", fortschritt=0, beginn=jetzt())
                    schreiben(a)
                    return self.antwort(200, {"auftrag": {"id": a["id"], "name": a["name"], "qualitaet": a["qualitaet"],
                                                          "grenze": a.get("grenze"), "bilder": bilder(a["id"])}})
        self.antwort(200, {})

    def worker_status(self, aid, d):
        with sperre:
            a = lesen(aid)
            if not a:
                return self.fehler(404, "unbekannt")
            if a["status"] == "fertig":                     # fertig bleibt fertig (neu rechnen nur über «Rendern»)
                return self.antwort(200, {"ok": True, "ignoriert": True})
            if d.get("status") in ("laeuft", "fertig", "fehler", "abgebrochen"):
                a["status"] = d["status"]
            for k in ("schritt", "fortschritt", "fehler", "dauer"):
                if k in d:
                    a[k] = d[k]
            if isinstance(d.get("log"), list):
                a["log"] = [str(z)[:300] for z in d["log"][-40:]]
            if a["status"] in ("fertig", "fehler", "abgebrochen"):
                a["ende"] = jetzt()
                a["abbrechen"] = False
            schreiben(a)
        self.antwort(200, {"ok": True})

    # ---- PUT ----
    def do_PUT(self):
        t = self.teile()
        if len(t) == 5 and t[1] == "auftraege" and ID_RE.match(t[2]) and t[3] == "bilder":
            name = os.path.basename(t[4])
            if not DATEI_RE.match(name):
                return self.fehler(400, "nur JPG/PNG/TIFF/DNG")
            a = lesen(t[2])
            if not a:
                return self.fehler(404, "unbekannt")
            if a["status"] not in ("neu", "fehler", "abgebrochen"):
                return self.fehler(409, "Auftrag läuft schon")
            if not self.datei_empfangen(pfad(t[2], "bilder", name), MAX_BILD):
                return self.fehler(400, "Datei leer, zu gross (max. 100 MB) oder unvollständig")
            return self.antwort(200, {"ok": True, "name": name})
        if len(t) == 4 and t[1] == "auftraege" and ID_RE.match(t[2]) and t[3] == "zuschnitt":
            return self.zuschnitt_setzen(t[2])
        if len(t) == 5 and t[1:3] == ["worker", "ergebnis"] and ID_RE.match(t[3]) and t[4] in VOM_WORKER:
            if not self.worker_ok():
                return self.fehler(401, "Token fehlt")
            if not lesen(t[3]):
                return self.fehler(404, "unbekannt")
            if not self.datei_empfangen(pfad(t[3], "ergebnis", t[4]), MAX_ERGEBNIS):
                return self.fehler(400, "Datei leer oder zu gross")
            return self.antwort(200, {"ok": True})
        self.fehler(404, "unbekannt")

    def zuschnitt_setzen(self, aid):
        """{"polygon": [[ost, nord], …]} in lokalen Modell-Koordinaten (Meter, wie modell.obj) oder {"polygon": null}."""
        d = self.json_lesen()
        if d is None:
            return self.fehler(400, "JSON erwartet")
        poly = d.get("polygon")
        if poly is not None:
            try:
                poly = [[round(float(x), 3), round(float(y), 3)] for x, y in poly]
            except (TypeError, ValueError):
                return self.fehler(400, "Polygon ungültig")
            if not 3 <= len(poly) <= 64 or any(abs(v) > 1e5 for q in poly for v in q):
                return self.fehler(400, "Polygon ungültig")
        with sperre:
            a = lesen(aid)
            if not a:
                return self.fehler(404, "unbekannt")
            if a["status"] != "fertig":
                return self.fehler(409, "erst nach dem Rendern")
            nummer = a.get("zuschnitt_nr", 0) + 1
            a.update(zuschnitt=poly, zuschnitt_nr=nummer, zuschnitt_von=wer(self.headers.get("X-Homi-Email")),
                     zuschnitt_status="rechnet" if poly else None)
            schreiben(a)
        try:
            os.unlink(pfad(aid, "ergebnis", "pvsol-zuschnitt.zip"))
        except OSError:
            pass
        if poly:
            threading.Thread(target=zuschnitt_rechnen, args=(aid, poly, nummer), daemon=True).start()
        return self.antwort(200, {"ok": True})

    # ---- DELETE ----
    def do_DELETE(self):
        t = self.teile()
        if len(t) == 3 and t[1] == "auftraege" and ID_RE.match(t[2]):
            a = lesen(t[2])
            if not a:
                return self.fehler(404, "unbekannt")
            if a["status"] == "laeuft":
                return self.fehler(409, "zuerst abbrechen")
            shutil.rmtree(pfad(t[2]), ignore_errors=True)
            return self.antwort(200, {"ok": True})
        if len(t) == 5 and t[1] == "auftraege" and ID_RE.match(t[2]) and t[3] == "bilder":
            name = os.path.basename(t[4])
            a = lesen(t[2])
            if not a or not DATEI_RE.match(name) or a["status"] not in ("neu", "fehler", "abgebrochen"):
                return self.fehler(409, "nicht möglich")
            try:
                os.unlink(pfad(t[2], "bilder", name))
            except OSError:
                pass
            return self.antwort(200, {"ok": True})
        self.fehler(404, "unbekannt")


if __name__ == "__main__":
    os.makedirs(AUFTRAEGE, exist_ok=True)
    nuc_system()
    threading.Thread(target=solar_nachtragen, daemon=True).start()
    print(f"3dach-api auf Port {PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
