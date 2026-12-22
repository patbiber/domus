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
"""
import hashlib
import json
import os
import re
import shutil
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

DATEN = os.environ.get("DATEN", "/data")
URSPRUNG = os.environ.get("URSPRUNG", "https://mypv.biber.solar")
MAX_JSON = 2 * 1024 * 1024
MAX_BILD = 80 * 1024 * 1024
ARTEN = ("data", "bild", "orig")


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


class Handler(BaseHTTPRequestHandler):
    server_version = "mypv-api"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        if not fmt.startswith('"GET'):
            print(self.command, urlsplit(self.path).path, *a[1:2], flush=True)

    def antwort(self, code, daten=None, roh=None, typ="application/json; charset=utf-8"):
        body = roh if roh is not None else json.dumps(daten if daten is not None else {}, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", typ)
        self.send_header("Cache-Control", "private, no-store")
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
                fotos = []
                for f in j["fotos"][:500]:
                    if isinstance(f, dict) and isinstance(f.get("id"), str) and 0 < len(f["id"]) <= 300:
                        fotos.append({"id": f["id"], "kat": str(f.get("kat") or "")[:60], "text": str(f.get("text") or "")[:300],
                                      "anno": f.get("anno") if isinstance(f.get("anno"), list) else [], "t": f.get("t")})
                t = time.time()
                b = {"label": label, "d": j["d"], "fotos": fotos, "t": t}
                schreiben_atomar(os.path.join(ordner(label), "beratung.json"), json.dumps(b, ensure_ascii=False).encode())
                # Dateien gelöschter Fotos entfernen
                fo = os.path.join(ordner(label), "fotos")
                gueltig = {f"{h(f['id'])}-{a}" for f in fotos for a in ARTEN}
                for n in os.listdir(fo) if os.path.isdir(fo) else []:
                    if n not in gueltig and not n.endswith(".tmp"):
                        os.remove(os.path.join(fo, n))
                return self.antwort(200, {"ok": True, "t": t})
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
    print("mypv-api auf :8000", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
