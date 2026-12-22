#!/usr/bin/env python3
"""mypv-api: Ablage der Impulsberatungen (Beratungsmodus im Solarcheck mypv.biber.solar) auf dem NUC.

Seit 22.12.2026 (Patrick: Fotos, auch Drohnenbilder, in voller Auflösung auf den Server; nichts verlieren, wenn das
Handy weg ist). Nur Python-Standardbibliothek. Läuft im Container mypv-api im Netz proxy_default, ohne eigenen Port.

Zugang: nginx (proxy/conf.d/mypv.biber.solar.conf) lässt /api/beratung/ nur mit gültiger homi-login-Sitzung der
Instanz «mypv» durch (auth_request). Hier zusätzlich: schreibende Anfragen nur mit Kopf X-Mypv: 1 und Origin
https://mypv.biber.solar (gegen Fremdseiten).

Daten (nicht im Repo) in /data = mypv/beratungen/:
  b/<sha256(Adresse)[:24]>/beratung.json   {"label", "d" (Formular), "fotos": [{id, kat, text, anno, t}], "t"}
  b/<…>/fotos/<sha256(id)[:24]>-<art>      art: data (verkleinert), bild (mit Zeichnung), orig (Original)
  papierkorb/<…>-<Zeit>/                   gelöschte Beratungen (von Hand endgültig löschen)

Wege:
  GET    /api/beratung/ping                      200 = angemeldet (sonst 401 von nginx)
  GET    /api/beratung/liste                     [{label, kunde, datum, t, fotos}]
  GET    /api/beratung/b?l=<Adresse>             Beratung + vorhandene Dateien je Foto (404 = keine)
  PUT    /api/beratung/b?l=<Adresse>             {d, fotos} (≤ 2 MB); Fotodateien ohne Eintrag werden entfernt
  DELETE /api/beratung/b?l=<Adresse>             → Papierkorb
  PUT    /api/beratung/foto?l=&id=&art=          Bild (JPEG/PNG/HEIC/WebP, ≤ 80 MB)
  GET    /api/beratung/foto?l=&id=&art=
  GET    /api/beratung/eingang                   Drohnenfotos im Eingang ohne Zuordnung
  GET    /api/beratung/eingang/vorschau?n=       kleines Vorschaubild
  POST   /api/beratung/eingang/zuordnen?l=       {namen: [...]} → Fotos dieser Beratung zuordnen
  POST   /api/beratung/eingang/ignorieren        {namen: [...]}

Höhenmodell (seit 22.12.2026, öffentlich ohne Anmeldung, Proxy-Weg /api/dsm):
  GET    /api/dsm?e=<LV95 E>&n=<LV95 N>          Oberflächenmodell swissSURFACE3D Raster (swisstopo, 0.5 m) im
         Umkreis von 75 m: {e0, n0 (Nordwest-Ecke), res, w, h, z0, jahr, b64 (uint16 LE, cm über z0, 65535 = leer)}.
  Die Seite erkennt damit Kamine, Lukarnen, Dachaufbauten und Bäume auf den Dachflächen und spart sie bei der
  Belegung aus. Kacheln (1 km², ca. 12 MB) holt der Dienst bei Bedarf von data.geo.admin.ch (STAC) und behält die
  letzten DSM_MAX in /dsm (= mypv/dsm-cache/, nicht im Repo, nicht in der Sicherung).

Eingang (seit 22.12.2026): Das Handy (FolderSync) lädt Drohnenfotos per WebDAV in eingang/ (Container mypv-eingang,
dufs, nur hochladen). Alle 30 s liest dieser Dienst neue JPEGs (fertig = 45 s unverändert), GPS und Aufnahmezeit
(EXIF, Pillow aus ./pakete), legt ein Vorschaubild an und ordnet das Foto der nächsten Beratung mit Ort (d.ort,
setzt die Seite) im Umkreis von 250 m zu: Original als Hardlink, Vorschau 1600 px, Eintrag mit quelle «drohne»,
standardmässig nicht im Bericht. Die Dateien bleiben im Eingang (sonst lädt FolderSync sie erneut hoch);
eingang-index.json merkt sich, was erledigt ist. PUT b führt die Fotoliste zusammen: Fotos, die nur auf dem Server
sind (z. B. zugeordnete Drohnenfotos), bleiben, ausser ihre id steht in d.geloescht.
"""
import hashlib
import json
import os
import re
import math
import shutil
import threading
import time
import base64
import struct
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

DATEN = os.environ.get("DATEN", "/data")
URSPRUNG = os.environ.get("URSPRUNG", "https://mypv.biber.solar")
MAX_JSON = 2 * 1024 * 1024
MAX_BILD = 80 * 1024 * 1024
ARTEN = ("data", "bild", "orig")
EINGANG = os.path.join(DATEN, "eingang")
INDEX = os.path.join(DATEN, "eingang-index.json")
VORSCHAU = os.path.join(DATEN, "eingang-vorschau")
RADIUS_M = 250
DSM = os.environ.get("DSM", "/dsm")
DSM_MAX = 150                    # Kacheln im Zwischenspeicher (je ca. 12 MB)
DSM_R = 75                       # m um den Punkt
STAC = "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swisssurface3d-raster/items"
DSM_SPERRE = threading.Lock()
SPERRE = threading.RLock()       # beratung.json und eingang-index.json: Anfragen und Eingang-Prüfung schreiben beide


def h(s, n=24):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:n]


def ordner(label):
    return os.path.join(DATEN, "b", h(label))


def bildtyp(kopf):
    if kopf[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if kopf[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if kopf[:4] == b"RIFF" and kopf[8:12] == b"WEBP":
        return "image/webp"
    if kopf[4:8] == b"ftyp" and kopf[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc", b"avif"):
        return "image/heic" if kopf[8:12] != b"avif" else "image/avif"
    return None


def lesen(pfad, standard=None):
    try:
        with open(pfad, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return standard


def schreiben_atomar(pfad, inhalt: bytes):
    os.makedirs(os.path.dirname(pfad), exist_ok=True)
    tmp = f"{pfad}.{os.getpid()}.{time.time_ns()}.tmp"
    with open(tmp, "wb") as f:
        f.write(inhalt)
    os.replace(tmp, pfad)


def foto_eintrag(f):
    e = {"id": f["id"], "kat": str(f.get("kat") or "")[:60], "text": str(f.get("text") or "")[:300],
         "anno": f.get("anno") if isinstance(f.get("anno"), list) else [], "t": f.get("t")}
    if f.get("quelle") == "drohne":
        e["quelle"] = "drohne"
    if isinstance(f.get("bericht"), bool):
        e["bericht"] = f["bericht"]
    return e


# ---------------------------------------------------------------- Eingang (Drohnenfotos)

def gps_zeit(pfad):
    from PIL import Image
    with Image.open(pfad) as im:
        ex = im.getexif()
        g, e = ex.get_ifd(0x8825), ex.get_ifd(0x8769)

    def grad(v, ref):
        d, m, s = (float(x) for x in v)
        r = d + m / 60 + s / 3600
        return -r if str(ref).upper() in ("S", "W") else r
    lat = lon = None
    try:
        if 2 in g and 4 in g:
            lat, lon = grad(g[2], g.get(1, "N")), grad(g[4], g.get(3, "E"))
            if abs(lat) < 0.001 and abs(lon) < 0.001:
                lat = lon = None
    except (TypeError, ValueError, ZeroDivisionError):
        lat = lon = None
    zeit = None
    z = e.get(36867) or ex.get(306)
    if z:
        try:
            zeit = time.mktime(time.strptime(str(z).strip()[:19], "%Y:%m:%d %H:%M:%S"))
        except ValueError:
            pass
    return lat, lon, zeit


def verkleinern(quelle, ziel, max_px):
    from PIL import Image, ImageOps
    with Image.open(quelle) as im:
        im = ImageOps.exif_transpose(im)
        im.thumbnail((max_px, max_px))
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        tmp = ziel + ".tmp"
        im.convert("RGB").save(tmp, "JPEG", quality=82)
        os.replace(tmp, ziel)


def abstand_m(a1, o1, a2, o2):
    r = math.pi / 180
    x = math.sin((a2 - a1) * r / 2) ** 2 + math.cos(a1 * r) * math.cos(a2 * r) * math.sin((o2 - o1) * r / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))


def beratungen_mit_ort():
    basis = os.path.join(DATEN, "b")
    for s in os.listdir(basis) if os.path.isdir(basis) else []:
        b = lesen(os.path.join(basis, s, "beratung.json"))
        o = b and (b.get("d") or {}).get("ort")
        if isinstance(o, dict) and isinstance(o.get("lat"), (int, float)) and isinstance(o.get("lon"), (int, float)):
            yield b["label"], o["lat"], o["lon"]


def zuordnen(rel, label, eintrag):
    """Foto aus dem Eingang einer Beratung anhängen (Original als Hardlink, Vorschau 1600 px)"""
    quelle = os.path.join(EINGANG, rel)
    fid = "drohne|" + rel
    fo = os.path.join(ordner(label), "fotos")
    os.makedirs(fo, exist_ok=True)
    orig = os.path.join(fo, f"{h(fid)}-orig")
    if not os.path.exists(orig):
        try:
            os.link(quelle, orig)
        except OSError:
            shutil.copyfile(quelle, orig)
    verkleinern(quelle, os.path.join(fo, f"{h(fid)}-data"), 1600)
    with SPERRE:
        pb = os.path.join(ordner(label), "beratung.json")
        b = lesen(pb) or {"label": label, "d": {}, "fotos": []}
        if not any(f.get("id") == fid for f in b["fotos"]):
            b["fotos"].append({"id": fid, "kat": "Drohne", "text": "", "anno": [], "quelle": "drohne", "bericht": False,
                               "t": int((eintrag.get("zeit") or os.path.getmtime(quelle)) * 1000)})
            b["fotos"].sort(key=lambda f: f.get("t") or 0)
        b["t"] = time.time()
        schreiben_atomar(pb, json.dumps(b, ensure_ascii=False).encode())
    eintrag.update(status="zugeordnet", l=label)


def eingang_pruefen():
    if not os.path.isdir(EINGANG):
        return
    with SPERRE:
        idx = lesen(INDEX, {})
    neu = {}
    orte = None
    for wurzel, ordner_, dateien in os.walk(EINGANG):
        ordner_[:] = [o for o in ordner_ if not o.startswith(".")]
        for n in dateien:
            if n.startswith(".") or n.endswith(".tmp"):
                continue
            p = os.path.join(wurzel, n)
            rel = os.path.relpath(p, EINGANG)
            try:
                st = os.stat(p)
            except OSError:
                continue
            alt = idx.get(rel)
            if alt and alt.get("groesse") == st.st_size:
                continue
            if time.time() - st.st_mtime < 45:          # wird noch hochgeladen
                continue
            e = {"groesse": st.st_size, "status": "offen", "gesehen": time.time()}
            if not n.lower().endswith((".jpg", ".jpeg")):
                e["status"] = "anderes Format"           # z. B. DNG, Video: bleibt nur im Eingang
            else:
                try:
                    e["lat"], e["lon"], e["zeit"] = gps_zeit(p)
                    verkleinern(p, os.path.join(VORSCHAU, h(rel) + ".jpg"), 480)
                except Exception as ex:                 # defektes Bild
                    e["status"] = "Fehler: " + str(ex)[:80]
                if e["status"] == "offen" and e.get("lat") is not None:
                    if orte is None:
                        orte = list(beratungen_mit_ort())
                    naechste = min(((abstand_m(e["lat"], e["lon"], a, o), l) for l, a, o in orte), default=None)
                    if naechste and naechste[0] <= RADIUS_M:
                        try:
                            zuordnen(rel, naechste[1], e)
                            print(f"Eingang: Foto zugeordnet ({round(naechste[0])} m)", flush=True)
                        except Exception as ex:
                            print("Eingang: Zuordnung fehlgeschlagen", ex, flush=True)
            neu[rel] = e
    if neu:
        with SPERRE:
            aktuell = lesen(INDEX, {})
            aktuell.update(neu)
            schreiben_atomar(INDEX, json.dumps(aktuell, ensure_ascii=False).encode())


def eingang_schleife():
    while True:
        try:
            eingang_pruefen()
        except Exception as ex:
            print("Eingang: Fehler", ex, flush=True)
        time.sleep(30)


# --- Höhenmodell swissSURFACE3D
def lv95_zu_wgs(e, n):
    """Näherungsformel swisstopo (Genauigkeit ~1 m, reicht für die Kachelsuche)."""
    y, x = (e - 2600000) / 1e6, (n - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return lon * 100 / 36, lat * 100 / 36


def dsm_kachel(te, tn):
    """Pfad der Kachel (te, tn in km) im Zwischenspeicher; holt sie bei Bedarf. None = keine Daten."""
    os.makedirs(DSM, exist_ok=True)
    idx_pfad = os.path.join(DSM, "index.json")
    with DSM_SPERRE:
        idx = lesen(idx_pfad, {})
        k = f"{te}-{tn}"
        if k in idx:
            if not idx[k]:
                return None
            pfad = os.path.join(DSM, idx[k]["datei"])
            if os.path.exists(pfad):
                os.utime(pfad)
                return pfad
        lon, lat = lv95_zu_wgs(te * 1000 + 500, tn * 1000 + 500)
        url = f"{STAC}?bbox={lon - 0.0005:.5f},{lat - 0.0005:.5f},{lon + 0.0005:.5f},{lat + 0.0005:.5f}&limit=20"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "mypv-solarcheck"}), timeout=20) as r:
            items = json.load(r).get("features", [])
        best = None
        for it in items:
            if not it.get("id", "").endswith(f"_{k}"):
                continue
            for a in it.get("assets", {}).values():
                href = a.get("href", "")
                if href.endswith(".tif") and href.startswith("https://data.geo.admin.ch/") and "_0.5_" in href:
                    jahr = (it.get("properties", {}).get("datetime") or "")[:4]
                    if not best or jahr > best[0]:
                        best = (jahr, href)
        if not best:
            idx[k] = None
            schreiben_atomar(idx_pfad, json.dumps(idx).encode())
            return None
        datei = f"{k}-{best[0]}.tif"
        pfad = os.path.join(DSM, datei)
        with urllib.request.urlopen(urllib.request.Request(best[1], headers={"User-Agent": "mypv-solarcheck"}), timeout=120) as r, \
                open(pfad + ".tmp", "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        os.replace(pfad + ".tmp", pfad)
        idx[k] = {"datei": datei, "jahr": best[0]}
        # Zwischenspeicher begrenzen: älteste (zuletzt benutzte) Kacheln weg
        tifs = sorted((os.path.getmtime(os.path.join(DSM, x)), x) for x in os.listdir(DSM) if x.endswith(".tif"))
        for _, x in tifs[:max(0, len(tifs) - DSM_MAX)]:
            os.remove(os.path.join(DSM, x))
            for kk, v in list(idx.items()):
                if v and v.get("datei") == x:
                    del idx[kk]
        schreiben_atomar(idx_pfad, json.dumps(idx).encode())
        return pfad


def dsm_ausschnitt(e, n):
    from PIL import Image
    res = 0.5
    w = h_ = int(2 * DSM_R / res)
    e0 = math.floor((e - DSM_R) / res) * res
    n0 = math.ceil((n + DSM_R) / res) * res
    bild = Image.new("F", (w, h_), -9999.0)
    jahre = set()
    idx = None
    for te in range(int(e0 // 1000), int((e0 + w * res) // 1000) + 1):
        for tn in range(int((n0 - h_ * res) // 1000), int(n0 // 1000) + 1):
            pfad = dsm_kachel(te, tn)
            if not pfad:
                continue
            idx = idx or lesen(os.path.join(DSM, "index.json"), {})
            jahre.add((idx.get(f"{te}-{tn}") or {}).get("jahr", ""))
            with Image.open(pfad) as k:
                kw, kh = k.size                                  # 2000 × 2000, Nordwest-Ecke (te·1000, tn·1000 + 1000)
                x0 = round((e0 - te * 1000) / res)
                y0 = round((tn * 1000 + 1000 - n0) / res)
                box = (max(0, x0), max(0, y0), min(kw, x0 + w), min(kh, y0 + h_))
                if box[0] >= box[2] or box[1] >= box[3]:
                    continue
                bild.paste(k.crop(box), (box[0] - x0, box[1] - y0))
    werte = struct.unpack(f"={w * h_}f", bild.tobytes())
    gueltig = [v for v in werte if v > -1000]
    if not gueltig:
        return None
    z0 = math.floor(min(gueltig))
    roh = struct.pack(f"<{len(werte)}H", *[min(65534, max(0, round((v - z0) * 100))) if v > -1000 else 65535 for v in werte])
    return {"e0": e0, "n0": n0, "res": res, "w": w, "h": h_, "z0": z0, "jahr": max(jahre) if jahre else "",
            "b64": base64.b64encode(roh).decode()}


class Handler(BaseHTTPRequestHandler):
    server_version = "mypv-api"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        if not fmt.startswith('"GET'):
            print(self.command, urlsplit(self.path).path, *a[1:2], flush=True)

    def antwort(self, code, daten=None, roh=None, typ="application/json; charset=utf-8", cache="private, no-store"):
        body = roh if roh is not None else json.dumps(daten if daten is not None else {}, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", typ)
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def koerper(self, maximum):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= maximum:
            raise ValueError("Grösse")
        teile, rest = [], n
        while rest:
            stueck = self.rfile.read(min(rest, 1 << 20))
            if not stueck:
                raise ValueError("abgebrochen")
            teile.append(stueck)
            rest -= len(stueck)
        return b"".join(teile)

    def parameter(self):
        q = parse_qs(urlsplit(self.path).query)
        label = (q.get("l") or [""])[0].strip()
        if not 3 <= len(label) <= 200:
            raise ValueError("Adresse")
        fid = (q.get("id") or [""])[0]
        art = (q.get("art") or [""])[0]
        return label, fid, art

    def schreiben_erlaubt(self):
        return self.headers.get("X-Mypv") == "1" and self.headers.get("Origin") == URSPRUNG \
            and (self.headers.get("Sec-Fetch-Site") in (None, "same-origin"))

    # --- Wege
    def do_GET(self):
        pfad = urlsplit(self.path).path
        try:
            if pfad in ("/", "/api/beratung/ping"):
                return self.antwort(200, {"ok": True})
            if pfad == "/api/dsm":
                q = parse_qs(urlsplit(self.path).query)
                e, n = float((q.get("e") or ["0"])[0]), float((q.get("n") or ["0"])[0])
                if not (2480000 < e < 2840000 and 1070000 < n < 1300000):
                    raise ValueError("Koordinaten")
                try:
                    d = dsm_ausschnitt(e, n)
                except Exception as ex:                       # swisstopo nicht erreichbar o. ä.
                    print("DSM-Fehler", type(ex).__name__, flush=True)   # ohne Koordinaten (Datenschutz)
                    return self.antwort(502, {"fehler": "swissSURFACE3D nicht erreichbar"})
                if not d:
                    return self.antwort(404, {"fehler": "keine Höhendaten"})
                return self.antwort(200, d, cache="public, max-age=86400")
            if pfad == "/api/beratung/liste":
                out = []
                basis = os.path.join(DATEN, "b")
                for s in os.listdir(basis) if os.path.isdir(basis) else []:
                    b = lesen(os.path.join(basis, s, "beratung.json"))
                    if b and b.get("label"):
                        d = b.get("d") or {}
                        out.append({"label": b["label"], "kunde": str(d.get("kunde") or "")[:120], "datum": d.get("datum"),
                                    "t": b.get("t"), "fotos": len(b.get("fotos") or [])})
                out.sort(key=lambda x: x.get("t") or 0, reverse=True)
                return self.antwort(200, out)
            if pfad == "/api/beratung/b":
                label, _, _ = self.parameter()
                b = lesen(os.path.join(ordner(label), "beratung.json"))
                if not b:
                    return self.antwort(404, {"fehler": "keine Beratung"})
                fo = os.path.join(ordner(label), "fotos")
                b["dateien"] = {f["id"]: [a for a in ARTEN if os.path.exists(os.path.join(fo, f"{h(f['id'])}-{a}"))]
                                for f in b.get("fotos") or [] if isinstance(f, dict) and f.get("id")}
                return self.antwort(200, b)
            if pfad == "/api/beratung/eingang":
                with SPERRE:
                    idx = lesen(INDEX, {})
                offen = [{"n": k, "zeit": v.get("zeit"), "lat": v.get("lat"), "lon": v.get("lon")} for k, v in idx.items() if v.get("status") == "offen"]
                offen.sort(key=lambda x: x.get("zeit") or 0, reverse=True)
                return self.antwort(200, {"offen": offen, "andere": sum(1 for v in idx.values() if v.get("status") == "anderes Format")})
            if pfad == "/api/beratung/eingang/vorschau":
                n = (parse_qs(urlsplit(self.path).query).get("n") or [""])[0]
                try:
                    with open(os.path.join(VORSCHAU, h(n) + ".jpg"), "rb") as f:
                        return self.antwort(200, roh=f.read(), typ="image/jpeg")
                except OSError:
                    return self.antwort(404, {"fehler": "keine Vorschau"})
            if pfad == "/api/beratung/foto":
                label, fid, art = self.parameter()
                if art not in ARTEN or not fid:
                    return self.antwort(400, {"fehler": "Parameter"})
                p = os.path.join(ordner(label), "fotos", f"{h(fid)}-{art}")
                try:
                    with open(p, "rb") as f:
                        roh = f.read()
                except OSError:
                    return self.antwort(404, {"fehler": "kein Foto"})
                return self.antwort(200, roh=roh, typ=bildtyp(roh[:16]) or "application/octet-stream")
            return self.antwort(404, {"fehler": "unbekannt"})
        except ValueError as e:
            return self.antwort(400, {"fehler": str(e)})

    do_HEAD = do_GET

    def do_PUT(self):
        pfad = urlsplit(self.path).path
        if not self.schreiben_erlaubt():
            return self.antwort(403, {"fehler": "nicht erlaubt"})
        try:
            label, fid, art = self.parameter()
            if pfad == "/api/beratung/b":
                j = json.loads(self.koerper(MAX_JSON))
                if not isinstance(j, dict) or not isinstance(j.get("d"), dict) or not isinstance(j.get("fotos"), list):
                    raise ValueError("Format")
                fotos = [foto_eintrag(f) for f in j["fotos"][:2000]
                         if isinstance(f, dict) and isinstance(f.get("id"), str) and 0 < len(f["id"]) <= 300]
                geloescht = {x for x in j["d"].get("geloescht") or [] if isinstance(x, str)}
                with SPERRE:
                    pb = os.path.join(ordner(label), "beratung.json")
                    ids = {f["id"] for f in fotos}
                    # Fotos, die nur auf dem Server sind (zugeordnete Drohnenfotos, anderes Gerät), behalten
                    fotos += [f for f in (lesen(pb) or {}).get("fotos") or [] if f.get("id") not in ids and f.get("id") not in geloescht]
                    fotos.sort(key=lambda f: f.get("t") or 0)
                    t = time.time()
                    schreiben_atomar(pb, json.dumps({"label": label, "d": j["d"], "fotos": fotos, "t": t}, ensure_ascii=False).encode())
                    fo = os.path.join(ordner(label), "fotos")
                    gueltig = {f"{h(f['id'])}-{a}" for f in fotos for a in ARTEN}
                    for n in os.listdir(fo) if os.path.isdir(fo) else []:
                        if n not in gueltig and not n.endswith(".tmp"):
                            os.remove(os.path.join(fo, n))
                return self.antwort(200, {"ok": True, "t": t, "ids": [f["id"] for f in fotos]})
            if pfad == "/api/beratung/foto":
                if art not in ARTEN or not 0 < len(fid) <= 300:
                    raise ValueError("Parameter")
                roh = self.koerper(MAX_BILD)
                if not bildtyp(roh[:16]):
                    raise ValueError("kein Bild")
                schreiben_atomar(os.path.join(ordner(label), "fotos", f"{h(fid)}-{art}"), roh)
                return self.antwort(200, {"ok": True, "bytes": len(roh)})
            return self.antwort(404, {"fehler": "unbekannt"})
        except ValueError as e:
            return self.antwort(400, {"fehler": str(e)})

    def do_POST(self):
        pfad = urlsplit(self.path).path
        if not self.schreiben_erlaubt():
            return self.antwort(403, {"fehler": "nicht erlaubt"})
        try:
            j = json.loads(self.koerper(MAX_JSON))
            namen = [n for n in (j.get("namen") or []) if isinstance(n, str)][:1000] if isinstance(j, dict) else []
            with SPERRE:
                idx = lesen(INDEX, {})
            n_ok = 0
            if pfad == "/api/beratung/eingang/zuordnen":
                label, _, _ = self.parameter()
                for n in namen:
                    e = idx.get(n)
                    if e and e.get("status") == "offen" and os.path.isfile(os.path.join(EINGANG, n)):
                        zuordnen(n, label, e)
                        n_ok += 1
            elif pfad == "/api/beratung/eingang/ignorieren":
                for n in namen:
                    if n in idx and idx[n].get("status") == "offen":
                        idx[n]["status"] = "ignoriert"
                        n_ok += 1
            else:
                return self.antwort(404, {"fehler": "unbekannt"})
            with SPERRE:
                aktuell = lesen(INDEX, {})
                aktuell.update({n: idx[n] for n in namen if n in idx})
                schreiben_atomar(INDEX, json.dumps(aktuell, ensure_ascii=False).encode())
            return self.antwort(200, {"ok": True, "anzahl": n_ok})
        except ValueError as e:
            return self.antwort(400, {"fehler": str(e)})

    def do_DELETE(self):
        if not self.schreiben_erlaubt():
            return self.antwort(403, {"fehler": "nicht erlaubt"})
        try:
            if urlsplit(self.path).path != "/api/beratung/b":
                return self.antwort(404, {"fehler": "unbekannt"})
            label, _, _ = self.parameter()
            o = ordner(label)
            if os.path.isdir(o):
                ziel = os.path.join(DATEN, "papierkorb", f"{os.path.basename(o)}-{time.strftime('%Y%m%d-%H%M%S')}")
                os.makedirs(os.path.dirname(ziel), exist_ok=True)
                shutil.move(o, ziel)
            return self.antwort(200, {"ok": True})
        except ValueError as e:
            return self.antwort(400, {"fehler": str(e)})


if __name__ == "__main__":
    os.makedirs(os.path.join(DATEN, "b"), exist_ok=True)
    threading.Thread(target=eingang_schleife, daemon=True).start()
    print("mypv-api auf :8000", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
