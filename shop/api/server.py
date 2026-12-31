#!/usr/bin/env python3
"""shop-api: T-Shirt-Shop https://shop.biber.solar (Test seit 31.12.2026, Biber Energy Network).

Ablauf: Kunde wählt Design, Farbe, Grösse → Formular mit Lieferadresse → POST /api/bestellung. Der Server rechnet den
Preis selbst (katalog.json, nie aus dem Browser), legt die Bestellung an und erstellt bei Payrexx ein «Gateway»
(Bezahlseite für Karte und TWINT). Der Kunde zahlt auf der Seite von Payrexx (Kartendaten kommen nie auf den NUC) und
kommt auf /bestellt.html zurück. Bezahlt ist eine Bestellung erst, wenn der Server bei Payrexx nachgefragt hat
(GET Gateway: Status «confirmed», Betrag stimmt) – ausgelöst durch den Webhook /api/payrexx oder die Statusseite.
Danach legt er Mails in daten/ausgang/ (verschickt shop-mail.py auf dem Host: an Patrick und an den Kunden).
Gedruckt wird auf Bestellung: Patrick bestellt das Shirt in der Verwaltung (/admin, Anmeldung über homi-login,
Instanz «shop») bei der Druckerei und setzt den Status.

Ohne PAYREXX_INSTANZ/PAYREXX_SCHLUESSEL läuft der Shop im Demo-Modus: statt Payrexx eine eigene Demo-Bezahlseite
(/demo-zahlung.html), nichts wird belastet. SHOP_MODUS=live schaltet den Test-Balken und das noindex ab.

Wege:
  GET  /api/katalog                      Artikel, Designs, Preise, Modus
  POST /api/bestellung                   {posten:[{design, artikel, farbe, groesse, anzahl}], kunde:{…}, agb:true}
                                         → {id, link}
  GET  /api/bestellung/<id>?t=<zugang>   Status für die Statusseite (prüft bei Payrexx nach, solange offen)
  POST /api/demo-zahlung/<id> {t, ok}    nur im Demo-Modus
  POST /api/payrexx                      Webhook von Payrexx (nur Auslöser, geprüft wird per API)
  GET  /api/admin/bestellungen           nur mit X-Homi-Email (nginx auth_request)
  POST /api/admin/bestellung/<id>        {status: bestellt|versendet|storniert, notiz?, sendung?}

Daten (nicht im Repo) in /data: bestellungen/<id>.json, ausgang/*.json (Mails). Unbezahlte Bestellungen werden nach
7 Tagen gelöscht; bezahlte bleiben (Buchhaltung: 10 Jahre).
"""
import hmac
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DATEN = os.environ.get("DATEN", "/data")
BESTELLUNGEN = os.path.join(DATEN, "bestellungen")
AUSGANG = os.path.join(DATEN, "ausgang")
WWW = os.environ.get("WWW", "/www")
KATALOG = os.environ.get("KATALOG", "/app/katalog.json")
PORT = int(os.environ.get("PORT", "8000"))
URL = os.environ.get("SHOP_URL", "https://shop.biber.solar").rstrip("/")
MODUS = os.environ.get("SHOP_MODUS", "test")                 # test | live
PX_INSTANZ = os.environ.get("PAYREXX_INSTANZ", "").strip()
PX_SCHLUESSEL = os.environ.get("PAYREXX_SCHLUESSEL", "").strip()
PX_API = "https://api.payrexx.com/v1.19"
DEMO = not (PX_INSTANZ and PX_SCHLUESSEL)

ID_RE = re.compile(r"^[a-z0-9]{10}$")
MAIL_RE = re.compile(r"^[^@\s<>\"',;]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$")
TYPEN = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
         ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
         ".json": "application/json"}
STATUS = ("offen", "bezahlt", "bestellt", "versendet", "storniert", "abgebrochen")
sperre = threading.Lock()


def katalog():
    with open(KATALOG, encoding="utf-8") as f:
        return json.load(f)


def pfad(bid):
    return os.path.join(BESTELLUNGEN, bid + ".json")


def lesen(bid):
    try:
        with open(pfad(bid), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def schreiben(b):
    tmp = pfad(b["id"]) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(b, f, ensure_ascii=False, indent=1)
    os.replace(tmp, pfad(b["id"]))


def chf(x):
    return f"CHF {x:,.2f}".replace(",", "'")


def text(x, n):
    """Eingabe säubern: Text, ohne Steuerzeichen, gekürzt."""
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(x or "")).strip()[:n]


# ---------- Payrexx ----------
def payrexx(methode, objekt, daten=None):
    url = f"{PX_API}/{objekt}/?instance={urllib.parse.quote(PX_INSTANZ)}"
    body = json.dumps(daten).encode() if daten is not None else None
    req = urllib.request.Request(url, data=body, method=methode,
                                 headers={"X-API-KEY": PX_SCHLUESSEL, "Content-Type": "application/json",
                                          "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as f:
        r = json.load(f)
    if r.get("status") != "success" or not r.get("data"):
        raise RuntimeError(f"Payrexx: {r.get('message') or r.get('status')}")
    return r["data"][0]


def gateway_erstellen(b):
    k = b["kunde"]
    zurueck = f"{URL}/bestellt.html?b={b['id']}&t={b['zugang']}"
    g = payrexx("POST", "Gateway", {
        "amount": round(b["total_chf"] * 100), "currency": "CHF", "referenceId": b["id"],
        "purpose": f"Bestellung {b['id']} – Biber Shop", "language": "de",
        "pm": ["twint", "visa", "mastercard"], "validity": 60, "skipResultPage": True,
        "successRedirectUrl": zurueck, "failedRedirectUrl": zurueck + "&fehl=1", "cancelRedirectUrl": zurueck + "&abbruch=1",
        "basket": [{"name": p["titel"], "quantity": p["anzahl"], "amount": round(p["preis_chf"] * 100)} for p in b["posten"]]
                  + [{"name": "Versand", "quantity": 1, "amount": round(b["versand_chf"] * 100)}],
        "fields": {"forename": {"value": k["vorname"]}, "surname": {"value": k["nachname"]}, "email": {"value": k["email"]},
                   "street": {"value": k["strasse"]}, "postcode": {"value": k["plz"]}, "place": {"value": k["ort"]},
                   "country": {"value": k["land"]}},
    })
    return g["id"], g["link"]


def nachpruefen(b):
    """Bei Payrexx nachfragen, ob die Bestellung bezahlt ist (nur der API-Antwort wird geglaubt)."""
    if b["status"] != "offen" or DEMO or not b.get("gateway"):
        return b
    try:
        g = payrexx("GET", f"Gateway/{int(b['gateway'])}")
    except (OSError, ValueError, RuntimeError) as e:
        print(f"{b['id']}: Nachfrage bei Payrexx fehlgeschlagen: {e}", flush=True)
        return b
    rechnungen = g.get("invoices") if isinstance(g.get("invoices"), list) else []
    tx = (rechnungen[0].get("transactions") or []) if rechnungen and isinstance(rechnungen[0], dict) else []
    betrag_ok = int(g.get("amount") or 0) == round(b["total_chf"] * 100) and str(g.get("referenceId")) == b["id"]
    if g.get("status") == "confirmed" and betrag_ok:
        modus = next((t.get("mode") for t in tx if t.get("mode")), None)
        return bezahlt(b["id"], {"quelle": "payrexx", "gateway": g.get("id"), "modus": modus or "?"})
    if g.get("status") in ("cancelled", "declined", "expired", "error"):
        with sperre:
            b = lesen(b["id"])
            if b and b["status"] == "offen":
                b.update(status="abgebrochen", zahlung={"quelle": "payrexx", "status": g.get("status")})
                schreiben(b)
    return b


def bezahlt(bid, zahlung):
    with sperre:
        b = lesen(bid)
        if not b or b["status"] != "offen":
            return b
        b.update(status="bezahlt", bezahlt=int(time.time()), zahlung=zahlung)
        schreiben(b)
    print(f"{bid}: bezahlt ({zahlung.get('quelle')}, {zahlung.get('modus', '')}) {chf(b['total_chf'])}", flush=True)
    mails_bezahlt(b)
    return b


# ---------- Mails (verschickt shop-mail.py auf dem Host) ----------
def mail(name, an, betreff, inhalt):
    os.makedirs(AUSGANG, exist_ok=True)
    tmp = os.path.join(AUSGANG, f".{name}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"an": an, "betreff": betreff, "text": inhalt}, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(AUSGANG, name + ".json"))


def posten_text(b):
    z = [f"  {p['anzahl']} × {p['titel']}  {chf(p['preis_chf'] * p['anzahl'])}" for p in b["posten"]]
    z.append(f"  Versand  {chf(b['versand_chf'])}")
    z.append(f"  Total  {chf(b['total_chf'])}")
    return "\n".join(z)


def adresse_text(k):
    return f"{k['vorname']} {k['nachname']}\n{k['strasse']}\n{k['plz']} {k['ort']}\n{katalog()['laender'].get(k['land'], k['land'])}"


def mails_bezahlt(b):
    test = "[TEST] " if MODUS != "live" or b.get("zahlung", {}).get("modus") in ("TEST", "DEMO") else ""
    k = b["kunde"]
    mail(f"{b['id']}-patrick", "@patrick", f"{test}Neue Bestellung {b['id']} · {chf(b['total_chf'])}",
         f"Neue bezahlte Bestellung im Biber Shop.\n\n{posten_text(b)}\n\nLieferadresse:\n{adresse_text(k)}\n"
         f"E-Mail: {k['email']}{(' · Tel. ' + k['telefon']) if k.get('telefon') else ''}\n"
         f"{('Bemerkung: ' + k['bemerkung'] + chr(10)) if k.get('bemerkung') else ''}\n"
         f"Zahlung: {b['zahlung'].get('quelle')} {b['zahlung'].get('modus', '')}\n\n"
         f"Jetzt bei der Druckerei bestellen und den Status setzen: {URL}/admin\n")
    mail(f"{b['id']}-kunde", k["email"], f"{test}Danke für deine Bestellung {b['id']}",
         f"Hallo {k['vorname']}\n\nDanke für deine Bestellung im Biber Shop – die Zahlung ist eingegangen.\n\n"
         f"{posten_text(b)}\n\nLieferung an:\n{adresse_text(k)}\n\n"
         f"Jedes Shirt wird für dich gedruckt. Lieferzeit: {katalog()['lieferzeit']}. Wir melden uns, sobald es "
         f"unterwegs ist.\n\nStatus: {URL}/bestellt.html?b={b['id']}&t={b['zugang']}\n\n"
         f"Fragen? Einfach auf diese Mail antworten.\n\nBiber Energy Network · {URL}\n")


def mail_versendet(b):
    test = "[TEST] " if MODUS != "live" else ""
    k = b["kunde"]
    mail(f"{b['id']}-versendet", k["email"], f"{test}Deine Bestellung {b['id']} ist unterwegs",
         f"Hallo {k['vorname']}\n\nDein Paket ist unterwegs."
         f"{(' Sendungsnummer: ' + b['sendung']) if b.get('sendung') else ''}\n\n{posten_text(b)}\n\n"
         f"Viel Freude damit!\n\nBiber Energy Network · {URL}\n")


# ---------- Bestellung prüfen ----------
def bestellung_bauen(d):
    kat = katalog()
    posten = []
    for p in (d.get("posten") or [])[:20]:
        design = next((x for x in kat["designs"] if x["id"] == p.get("design")), None)
        art = kat["artikel"].get(p.get("artikel"))
        if not design or not art or p.get("artikel") not in design["artikel"]:
            raise ValueError("Unbekannter Artikel")
        if p.get("farbe") not in art["farben"] or p.get("groesse") not in art["groessen"]:
            raise ValueError("Farbe oder Grösse gibt es nicht")
        n = p.get("anzahl")
        if not isinstance(n, int) or not 1 <= n <= 10:
            raise ValueError("Anzahl 1–10")
        posten.append({"design": design["id"], "artikel": p["artikel"], "farbe": p["farbe"], "groesse": p["groesse"],
                       "anzahl": n, "preis_chf": art["preis_chf"],
                       "titel": f"{art['name']} «{design['name']}», {art['farben'][p['farbe']]['name']}, {p['groesse']}"})
    if not posten:
        raise ValueError("Der Warenkorb ist leer")
    k = d.get("kunde") or {}
    kunde = {"vorname": text(k.get("vorname"), 60), "nachname": text(k.get("nachname"), 60),
             "strasse": text(k.get("strasse"), 100), "plz": text(k.get("plz"), 8), "ort": text(k.get("ort"), 60),
             "land": text(k.get("land"), 2).upper(), "email": text(k.get("email"), 120).lower(),
             "telefon": text(k.get("telefon"), 30), "bemerkung": text(k.get("bemerkung"), 300)}
    for f in ("vorname", "nachname", "strasse", "plz", "ort"):
        if not kunde[f]:
            raise ValueError("Bitte die ganze Lieferadresse ausfüllen")
    if kunde["land"] not in kat["laender"]:
        raise ValueError("Wir liefern nur in die Schweiz und nach Liechtenstein")
    if not re.fullmatch(r"\d{4}", kunde["plz"]):
        raise ValueError("Postleitzahl: 4 Ziffern")
    if not MAIL_RE.match(kunde["email"]):
        raise ValueError("Bitte eine gültige E-Mail-Adresse")
    if d.get("agb") is not True:
        raise ValueError("Bitte die AGB und die Datenschutzerklärung bestätigen")
    waren = sum(p["preis_chf"] * p["anzahl"] for p in posten)
    return {"id": "".join(secrets.choice("abcdefghijkmnpqrstuvwxyz23456789") for _ in range(10)),
            "zugang": secrets.token_urlsafe(18), "erstellt": int(time.time()), "status": "offen",
            "posten": posten, "kunde": kunde, "waren_chf": round(waren, 2), "versand_chf": kat["versand_chf"],
            "total_chf": round(waren + kat["versand_chf"], 2), "modus": "demo" if DEMO else "payrexx", "log": []}


def oeffentlich(b):
    """Was die Statusseite sieht (mit Zugangsschlüssel): keine Adresse ausser dem Namen."""
    return {"id": b["id"], "status": b["status"], "posten": b["posten"], "versand_chf": b["versand_chf"],
            "total_chf": b["total_chf"], "vorname": b["kunde"]["vorname"], "erstellt": b["erstellt"],
            "sendung": b.get("sendung"), "demo": b.get("modus") == "demo"}


def aufraeumen():
    """Hintergrund: unbezahlte Bestellungen nach 7 Tagen löschen (Datenschutz)."""
    while True:
        try:
            for n in os.listdir(BESTELLUNGEN):
                if n.endswith(".json"):
                    b = lesen(n[:-5])
                    if b and b["status"] in ("offen", "abgebrochen") and time.time() - b["erstellt"] > 7 * 86400:
                        os.remove(pfad(b["id"]))
                        print(f"{b['id']}: unbezahlt gelöscht", flush=True)
        except OSError:
            pass
        time.sleep(3600)


class H(BaseHTTPRequestHandler):
    server_version = "shop"
    sys_version = ""

    def log_message(self, *a):
        pass

    def antwort(self, code, daten=None, typ="application/json", kopf=None):
        body = daten if isinstance(daten, bytes) else json.dumps(daten if daten is not None else {}, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store" if typ == "application/json" else "no-cache")
        for k, v in (kopf or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fehler(self, code, text_):
        self.antwort(code, {"fehler": text_})

    def koerper(self, maximal=20000):
        n = int(self.headers.get("Content-Length") or 0)
        if n > maximal:
            raise ValueError("zu gross")
        roh = self.rfile.read(n) if n else b""
        typ = self.headers.get("Content-Type", "")
        if "application/x-www-form-urlencoded" in typ:
            return {k: v[0] for k, v in urllib.parse.parse_qs(roh.decode("utf-8", "replace")).items()}
        return json.loads(roh or b"{}")

    def admin(self):
        return bool(self.headers.get("X-Homi-Email"))          # setzt nur nginx nach auth_request

    def statisch(self, p):
        if p in ("/", ""):
            p = "/index.html"
        if p == "/admin":
            p = "/admin.html"
        datei = os.path.normpath(os.path.join(WWW, p.lstrip("/")))
        if not datei.startswith(WWW + os.sep) or not os.path.isfile(datei):
            return self.fehler(404, "nicht gefunden")
        typ = TYPEN.get(os.path.splitext(datei)[1])
        if not typ:
            return self.fehler(404, "nicht gefunden")
        with open(datei, "rb") as f:
            inhalt = f.read()
        kopf = {"X-Robots-Tag": "noindex, nofollow"} if MODUS != "live" else None
        self.antwort(200, inhalt, typ, kopf)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        p, q = u.path, urllib.parse.parse_qs(u.query)
        if p == "/api/katalog":
            k = katalog()
            k.pop("hinweis", None)
            for a in k["artikel"].values():
                a.pop("lieferant", None)
            return self.antwort(200, dict(k, modus=MODUS, demo=DEMO))
        m = re.fullmatch(r"/api/bestellung/([a-z0-9]{10})", p)
        if m:
            b = lesen(m.group(1))
            if not b or not hmac.compare_digest(b["zugang"], (q.get("t") or [""])[0]):
                return self.fehler(404, "Bestellung nicht gefunden")
            return self.antwort(200, oeffentlich(nachpruefen(b)))
        if p == "/api/admin/bestellungen":
            if not self.admin():
                return self.fehler(401, "Anmeldung nötig")
            liste = []
            for n in sorted(os.listdir(BESTELLUNGEN), reverse=True):
                if n.endswith(".json") and (b := lesen(n[:-5])):
                    liste.append(nachpruefen(b) if b["status"] == "offen" else b)
            liste.sort(key=lambda b: b["erstellt"], reverse=True)
            return self.antwort(200, {"bestellungen": liste, "demo": DEMO, "modus": MODUS})
        if p.startswith("/api/"):
            return self.fehler(404, "unbekannt")
        return self.statisch(p)

    def do_POST(self):
        p = urllib.parse.urlsplit(self.path).path
        try:
            d = self.koerper()
        except (ValueError, OSError):
            return self.fehler(400, "Ungültige Anfrage")
        if p == "/api/bestellung":
            try:
                b = bestellung_bauen(d if isinstance(d, dict) else {})
            except ValueError as e:
                return self.fehler(400, str(e))
            with sperre:
                schreiben(b)
            if DEMO:
                link = f"/demo-zahlung.html?b={b['id']}&t={b['zugang']}"
            else:
                try:
                    gid, link = gateway_erstellen(b)
                except (OSError, ValueError, RuntimeError, urllib.error.HTTPError) as e:
                    print(f"{b['id']}: Payrexx-Fehler: {e}", flush=True)
                    return self.fehler(502, "Die Bezahlseite ist gerade nicht erreichbar. Bitte später nochmals.")
                with sperre:
                    b = lesen(b["id"])
                    b["gateway"] = gid
                    schreiben(b)
            print(f"{b['id']}: neu, {chf(b['total_chf'])}", flush=True)
            return self.antwort(200, {"id": b["id"], "link": link})
        m = re.fullmatch(r"/api/demo-zahlung/([a-z0-9]{10})", p)
        if m:
            b = lesen(m.group(1))
            if not DEMO or not b or not hmac.compare_digest(b["zugang"], str(d.get("t") or "")):
                return self.fehler(404, "nicht gefunden")
            if d.get("ok"):
                b = bezahlt(b["id"], {"quelle": "demo", "modus": "DEMO", "art": text(d.get("art"), 20)})
            else:
                with sperre:
                    b = lesen(b["id"])
                    if b["status"] == "offen":
                        b.update(status="abgebrochen")
                        schreiben(b)
            return self.antwort(200, oeffentlich(b))
        if p == "/api/payrexx":
            # Webhook: Inhalt nur als Hinweis, welche Bestellung; ob bezahlt, sagt erst die API (nachpruefen)
            tx = d.get("transaction") if isinstance(d, dict) else None
            ref = str((tx or {}).get("referenceId") or (tx or {}).get("invoice", {}).get("referenceId") or "")
            if ID_RE.match(ref) and (b := lesen(ref)):
                nachpruefen(b)
            return self.antwort(200, {"ok": True})
        m = re.fullmatch(r"/api/admin/bestellung/([a-z0-9]{10})", p)
        if m:
            if not self.admin():
                return self.fehler(401, "Anmeldung nötig")
            neu = d.get("status")
            if neu not in ("bestellt", "versendet", "storniert") and "notiz" not in d:
                return self.fehler(400, "Status unbekannt")
            with sperre:
                b = lesen(m.group(1))
                if not b:
                    return self.fehler(404, "nicht gefunden")
                if neu and b["status"] in ("offen", "abgebrochen") and neu != "storniert":
                    return self.fehler(400, "Noch nicht bezahlt")
                if "notiz" in d:
                    b["notiz"] = text(d.get("notiz"), 500)
                if d.get("sendung") is not None:
                    b["sendung"] = text(d.get("sendung"), 60)
                vorher = b["status"]
                if neu:
                    b["status"] = neu
                    b["log"].append([int(time.time()), neu, self.headers.get("X-Homi-Email", "")[:120]])
                schreiben(b)
            if neu == "versendet" and vorher != "versendet":
                mail_versendet(b)
            return self.antwort(200, b)
        self.fehler(404, "unbekannt")


if __name__ == "__main__":
    os.makedirs(BESTELLUNGEN, exist_ok=True)
    os.makedirs(AUSGANG, exist_ok=True)
    threading.Thread(target=aufraeumen, daemon=True).start()
    print(f"shop-api auf Port {PORT}, {'Demo-Modus (ohne Payrexx)' if DEMO else 'Payrexx ' + PX_INSTANZ}, Modus {MODUS}",
          flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
