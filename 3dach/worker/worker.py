#!/usr/bin/env python3
"""3dach-worker: läuft auf dem Render-PC (192.168.1.50, Container 3dach-worker) und holt Aufträge selbst ab.

Ablauf: alle 5 s ein Puls an https://3dach.biber.solar/api/worker/puls mit der
Auslastung des Rechners. Ist der Worker frei und wartet ein Auftrag, kommt er in der Antwort mit. Dann:
Fotos holen → OpenDroneMap im Container opendronemap/odm rechnen lassen (über den Docker-Socket des Render-PC) →
Ergebnis (modell.glb, ortho.jpg, stats.json) hochladen → Arbeitsordner löschen. Auf dem Render-PC ist kein Port offen.

Umgebung: SERVER, TOKEN_DATEI, ARBEIT (gleicher Pfad innen und aussen, weil ODM als Geschwister-Container startet),
HOST_PROC/HOST_SYS (/proc und /sys des Rechners, nur lesen), ODM_IMAGE, ODM_USER, THREADS.
"""
import glob
import json
import os
import re
import shutil
import subprocess
import threading
import sys
import time
import urllib.error
import urllib.request

SERVER = os.environ.get("SERVER", "https://3dach.biber.solar").rstrip("/")
TOKEN = open(os.environ.get("TOKEN_DATEI", "/secrets/worker-token")).read().strip()
ARBEIT = os.environ.get("ARBEIT", "/media/paede/SamsungSSD/odm/auftraege")
PROC = os.environ.get("HOST_PROC", "/host/proc")
SYS = os.environ.get("HOST_SYS", "/host/sys")
IMAGE = os.environ.get("ODM_IMAGE", "opendronemap/odm")
GLTF_IMAGE = os.environ.get("GLTF_IMAGE", "3dach-gltf")
ODM_USER = os.environ.get("ODM_USER", "1002:1002")
THREADS = os.environ.get("THREADS", "10")     # 2 von 12 Threads bleiben frei – der PC ist auch Patricks Desktop
NAME = os.environ.get("RECHNER", "Render-PC")

QUALITAET = {
    "schnell": ["--feature-quality", "medium", "--pc-quality", "low", "--mesh-size", "150000",
                "--orthophoto-resolution", "5"],
    "normal": ["--feature-quality", "high", "--pc-quality", "medium", "--mesh-size", "200000",
               "--orthophoto-resolution", "3"],
    "fein": ["--feature-quality", "high", "--pc-quality", "high", "--mesh-size", "400000",
             "--orthophoto-resolution", "2"],
}
# ODM-Schritte mit ungefährem Anteil an der Rechenzeit (aus dem Probelauf 29.12.2026)
SCHRITTE = [("dataset", 2, "Fotos einlesen"), ("split", 1, "Aufteilen"), ("merge", 1, "Zusammenführen"),
            ("opensfm", 40, "Kamerapositionen und Merkmale (OpenSfM)"), ("openmvs", 28, "Dichte Punktwolke (OpenMVS)"),
            ("odm_filterpoints", 2, "Punkte filtern"), ("odm_meshing", 7, "3D-Netz erzeugen"),
            ("mvs_texturing", 10, "Texturen aufbringen"), ("odm_georeferencing", 3, "Georeferenzieren"),
            ("odm_dem", 2, "Höhenmodell"), ("odm_orthophoto", 3, "Draufsicht (Orthofoto)"),
            ("odm_report", 0, "Bericht"), ("odm_postprocess", 1, "Abschluss")]
UNTERSCHRITTE = {"detect_features": "Merkmale suchen", "match_features": "Merkmale vergleichen",
                 "create_tracks": "Spuren bilden", "reconstruct": "Kameras rekonstruieren",
                 "undistort": "Entzerren", "export_openmvs": "Export", "DensifyPointCloud": "Punktwolke verdichten",
                 "texrecon": "Texturen berechnen", "obj2glb": "3D-Modell für den Browser"}

zustand = {"auftrag": None, "schritt": "", "fortschritt": 0, "log": [], "abbrechen": False}
sperre = threading.Lock()
cpu_vorher = {}
prozesse_vorher = {}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def anfrage(methode, weg, daten=None, roh=None, timeout=60):
    kopf = {"Authorization": f"Bearer {TOKEN}"}
    body = None
    if daten is not None:
        body = json.dumps(daten).encode()
        kopf["Content-Type"] = "application/json"
    elif roh is not None:
        body = roh
        kopf["Content-Type"] = "application/octet-stream"
    req = urllib.request.Request(SERVER + weg, data=body, headers=kopf, method=methode)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def hochladen(weg, datei):
    groesse = os.path.getsize(datei)
    with open(datei, "rb") as f:
        req = urllib.request.Request(SERVER + weg, data=f, method="PUT", headers={
            "Authorization": f"Bearer {TOKEN}", "Content-Type": "application/octet-stream",
            "Content-Length": str(groesse)})
        with urllib.request.urlopen(req, timeout=1800) as r:
            r.read()


# ---- Auslastung des Render-PC ----
def lese(p, standard=None):
    try:
        with open(p) as f:
            return f.read().strip()
    except OSError:
        return standard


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


def system():
    s = {"name": NAME}
    try:
        kerne = []
        for z in lese(f"{PROC}/stat", "").splitlines():
            if not z.startswith("cpu"):
                break
            teile = z.split()
            w = [int(x) for x in teile[1:]]
            total, leer = sum(w), w[3] + w[4]
            v = cpu_vorher.get(teile[0])
            cpu_vorher[teile[0]] = (total, leer)
            wert = round(100 * (1 - (leer - v[1]) / (total - v[0])), 1) if v and total > v[0] else None
            if teile[0] == "cpu":
                s["cpu"] = wert
            else:
                kerne.append(wert)
        s["kerne_last"] = kerne
        s["kerne"] = len(kerne)
        mem = {}
        for z in lese(f"{PROC}/meminfo", "").splitlines():
            k, _, w = z.partition(":")
            mem[k] = int(w.split()[0]) * 1024
        s["ram_total"] = mem.get("MemTotal")
        s["ram_belegt"] = mem.get("MemTotal", 0) - mem.get("MemAvailable", 0)
        s["last"] = float(lese(f"{PROC}/loadavg", "0").split()[0])
        s["laufzeit"] = float(lese(f"{PROC}/uptime", "0").split()[0])
        s["prozesse"] = top_prozesse(PROC, prozesse_vorher)
        st = os.statvfs(ARBEIT)
        s["disk_total"], s["disk_frei"] = st.f_blocks * st.f_frsize, st.f_bavail * st.f_frsize
        for hw in glob.glob(f"{SYS}/class/hwmon/hwmon*"):
            name = lese(f"{hw}/name")
            if name in ("k10temp", "coretemp", "zenpower"):
                t = lese(f"{hw}/temp1_input")
                if t:
                    s["temp_cpu"] = round(int(t) / 1000, 1)
            if name == "amdgpu":
                t = lese(f"{hw}/temp1_input")
                if t:
                    s["temp_gpu"] = round(int(t) / 1000, 1)
        for karte in glob.glob(f"{SYS}/class/drm/card[0-9]/device"):
            b = lese(f"{karte}/gpu_busy_percent")
            if b is not None:
                s["gpu"] = int(b)
                vt, vu = lese(f"{karte}/mem_info_vram_total"), lese(f"{karte}/mem_info_vram_used")
                if vt and vu:
                    s["vram_total"], s["vram_belegt"] = int(vt), int(vu)
                s["gpu_name"] = "AMD Radeon PRO WX 2100"
                break
    except (OSError, ValueError, ZeroDivisionError) as e:
        s["fehler"] = str(e)
    return s


# ---- Auftrag rechnen ----
def melden(aid, **d):
    with sperre:
        d.setdefault("log", zustand["log"][-40:])
    try:
        anfrage("POST", f"/api/worker/status/{aid}", d)
    except Exception as e:      # noqa: BLE001
        log("Status melden fehlgeschlagen:", e)


def setze(schritt=None, fortschritt=None, zeile=None):
    with sperre:
        if schritt is not None:
            zustand["schritt"] = schritt
        if fortschritt is not None:
            zustand["fortschritt"] = round(fortschritt, 1)
        if zeile:
            zustand["log"].append(zeile)
            del zustand["log"][:-200]


def rechnen(a):
    aid = a["id"]
    ordner = os.path.join(ARBEIT, aid)
    t0, aufraeumen = time.time(), False
    try:
        # Reste eines abgebrochenen Laufs löschen, nur die Fotos behalten (geprüft über die Grösse): ODM würde sonst
        # halb geschriebene Zwischenstände weiterverwenden – nach einem Stromausfall «EOFError: No data left in file» (30.12.2026)
        if os.path.isdir(ordner):
            for alt in os.listdir(ordner):
                if alt != "images":
                    p = os.path.join(ordner, alt)
                    shutil.rmtree(p, ignore_errors=True) if os.path.isdir(p) and not os.path.islink(p) else os.unlink(p)
        os.makedirs(os.path.join(ordner, "images"), exist_ok=True)
        n = len(a["bilder"])
        for i, b in enumerate(a["bilder"]):
            if zustand["abbrechen"]:
                raise InterruptedError
            ziel = os.path.join(ordner, "images", b["name"])
            if not (os.path.exists(ziel) and os.path.getsize(ziel) == b["groesse"]):
                roh = anfrage("GET", f"/api/worker/bild/{aid}/{urllib.request.quote(b['name'])}", timeout=600)
                with open(ziel, "wb") as f:
                    f.write(roh)
            setze(f"Fotos übertragen ({i + 1}/{n})", 3 * (i + 1) / n)

        grenze = []
        if isinstance(a.get("grenze"), dict):        # GeoJSON-Polygon (WGS84): nur dieses Gebiet rechnen, z. B. das Haus
            with open(os.path.join(ordner, "grenze.geojson"), "w") as f:
                json.dump(a["grenze"], f)
            grenze = ["--boundary", f"/datasets/{aid}/grenze.geojson"]
        befehl = ["docker", "run", "--rm", "--name", f"odm-{aid}", "--cpu-shares", "512", "--user", ODM_USER,
                  "-w", f"/datasets/{aid}",   # PoissonRecon schreibt Zwischendateien ins aktuelle Verzeichnis (/code: kein Schreibrecht)
                  "-v", f"{ARBEIT}:/datasets", IMAGE, "--project-path", "/datasets", aid,
                  "--max-concurrency", THREADS, "--dsm", "--gltf", "--skip-report",
                  "--optimize-disk-space"] + grenze + QUALITAET.get(a.get("qualitaet"), QUALITAET["normal"])
        setze("OpenDroneMap startet", 3, "$ " + " ".join(befehl[5:]))
        p = subprocess.Popen(befehl, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        gesamt = sum(g for _, g, _ in SCHRITTE)
        bisher, aktuell, text = 0, None, ""
        for zeile in p.stdout:
            zeile = re.sub(r"\x1b\[[0-9;]*m", "", zeile).rstrip()
            if not zeile or "MMMM" in zeile:
                continue
            m = re.search(r"Running (\w+) stage", zeile)
            if m:
                namen = [s for s, _, _ in SCHRITTE]
                if m.group(1) in namen:
                    k = namen.index(m.group(1))
                    bisher = sum(g for _, g, _ in SCHRITTE[:k])
                    aktuell, text = SCHRITTE[k], SCHRITTE[k][2]
            for schl, txt in UNTERSCHRITTE.items():
                if schl in zeile and "running" in zeile.lower():
                    text = f"{aktuell[2] if aktuell else ''} · {txt}".strip(" ·")
            anteil = bisher + (aktuell[1] * 0.3 if aktuell else 0)
            setze(text or "OpenDroneMap rechnet", 3 + 90 * anteil / gesamt, zeile[:300])
            if zustand["abbrechen"]:
                subprocess.run(["docker", "kill", f"odm-{aid}"], capture_output=True)
        code = p.wait()
        if zustand["abbrechen"]:
            raise InterruptedError
        if code != 0:
            raise RuntimeError(f"OpenDroneMap endete mit Code {code}")

        setze("Ergebnis aufbereiten", 94)
        ergebnis = os.path.join(ordner, "ergebnis")
        os.makedirs(ergebnis, exist_ok=True)
        glb = os.path.join(ordner, "odm_texturing", "odm_textured_model_geo.glb")
        ortho = os.path.join(ordner, "odm_orthophoto", "odm_orthophoto.tif")
        if os.path.exists(ortho):
            subprocess.run(["docker", "run", "--rm", "--user", ODM_USER, "-v", f"{ordner}:/d", "--entrypoint",
                            "/code/SuperBuild/install/bin/gdal_translate", IMAGE, "-q", "-of", "JPEG",
                            "-outsize", "3000", "0", "-b", "1", "-b", "2", "-b", "3", "-co", "QUALITY=85",
                            "/d/odm_orthophoto/odm_orthophoto.tif", "/d/ergebnis/ortho.jpg"], check=False)
        # Modell für den Browser verkleinern: Texturen WebP ≤ 4096 px, Netz meshopt (Decoder in der Seite)
        if os.path.exists(glb):
            setze("3D-Modell für den Browser verkleinern", 95)
            r = subprocess.run(["docker", "run", "--rm", "--user", ODM_USER, "-v", f"{ordner}:/d", GLTF_IMAGE,
                                "optimize", "/d/odm_texturing/odm_textured_model_geo.glb", "/d/ergebnis/modell.glb",
                                "--compress", "meshopt", "--texture-compress", "webp", "--texture-size", "4096"],
                               capture_output=True, text=True)
            if r.returncode == 0 and os.path.exists(os.path.join(ergebnis, "modell.glb")):
                glb = os.path.join(ergebnis, "modell.glb")
            else:
                setze(zeile="gltf-transform: " + (r.stderr or r.stdout)[-300:])
        # Paket für PV*SOL premium / CAD: OBJ + MTL + JPG-Texturen (worker/pvsol.py im ODM-Container)
        if os.path.exists(os.path.join(ordner, "odm_texturing", "odm_textured_model_geo.obj")):
            setze("Paket für PV*SOL (OBJ) packen", 96)
            shutil.copy("/pvsol.py", os.path.join(ordner, "pvsol.py"))
            r = subprocess.run(["docker", "run", "--rm", "--user", ODM_USER, "-v", f"{ordner}:/d", "--entrypoint",
                                "/code/venv/bin/python3", IMAGE, "/d/pvsol.py", "/d"], capture_output=True, text=True)
            setze(zeile=(r.stdout or r.stderr).strip()[-300:])
        stats = os.path.join(ordner, "opensfm", "stats", "stats.json")
        dateien = [("modell.glb", glb), ("ortho.jpg", os.path.join(ergebnis, "ortho.jpg")), ("stats.json", stats),
                   ("pvsol.zip", os.path.join(ergebnis, "pvsol.zip"))]
        if not os.path.exists(glb):
            raise RuntimeError("kein 3D-Modell entstanden (zu wenig Überlappung?)")
        for i, (name, quelle) in enumerate(dateien):
            if os.path.exists(quelle):
                setze(f"Ergebnis hochladen: {name} ({os.path.getsize(quelle) / 1e6:.0f} MB)", 97 + i * 0.7)
                hochladen(f"/api/worker/ergebnis/{aid}/{name}", quelle)
        dauer = round(time.time() - t0)
        setze("fertig", 100, f"fertig nach {dauer // 60} min {dauer % 60} s")
        melden(aid, status="fertig", schritt="fertig", fortschritt=100, dauer=dauer)
        aufraeumen = True
    except InterruptedError:
        setze("abgebrochen", zeile="abgebrochen")
        melden(aid, status="abgebrochen", schritt="abgebrochen", dauer=round(time.time() - t0))
        aufraeumen = True
    except Exception as e:      # noqa: BLE001
        log("Fehler:", e)
        setze("Fehler", zeile=f"FEHLER: {e}")
        melden(aid, status="fehler", schritt="Fehler", fehler=str(e)[:300], dauer=round(time.time() - t0))
        # Arbeitsordner bleibt für die Fehlersuche; der nächste Auftrag räumt nichts davon weg
    finally:
        with sperre:
            zustand.update(auftrag=None, abbrechen=False)
    # Erst jetzt aufräumen (dauert bei grossen Aufträgen Sekunden): vorher meldete der Puls den Auftrag noch als
    # laufend, nachdem er schon fertig war, und der Server reihte ihn neu ein (30.12.2026)
    if aufraeumen:
        shutil.rmtree(ordner, ignore_errors=True)


MARKE = os.path.join(ARBEIT, ".3dach-arbeitsordner")


def bereit():
    """Arbeitsordner wirklich auf der Samsung-SSD? Ist sie nicht eingehängt (z. B. nach Wake-on-LAN ohne Anmeldung),
    legt Docker einen leeren Ordner auf der Systemplatte an – dort fehlt die Marke (30.12.2026)."""
    return os.path.exists(MARKE) and os.access(ARBEIT, os.W_OK)


def main():
    system()
    log(f"3dach-worker → {SERVER}, Arbeitsordner {ARBEIT}")
    nicht_bereit_seit = None
    while True:
        ok = bereit()
        if ok:
            nicht_bereit_seit = None
        elif nicht_bereit_seit is None:
            nicht_bereit_seit = time.time()
            log("Arbeitsordner nicht verfügbar (SSD nicht eingehängt?) – nehme keine Aufträge an")
        elif not zustand["auftrag"] and time.time() - nicht_bereit_seit > 120:
            # Container neu starten lassen (restart: unless-stopped): erst dann sieht er eine inzwischen eingehängte SSD
            log("Arbeitsordner weiterhin nicht verfügbar – Neustart")
            sys.exit(3)
        with sperre:
            aid = zustand["auftrag"]
            d = {"system": system(), "auftrag": aid, "bereit": ok}
            if aid:
                d.update(schritt=zustand["schritt"], fortschritt=zustand["fortschritt"], log=zustand["log"][-40:])
        try:
            antwort = json.loads(anfrage("POST", "/api/worker/puls", d) or b"{}")
            if aid and antwort.get("abbrechen"):
                zustand["abbrechen"] = True
            if not aid and antwort.get("auftrag"):
                a = antwort["auftrag"]
                log("Auftrag", a["id"], a["name"], len(a["bilder"]), "Fotos")
                with sperre:
                    zustand.update(auftrag=a["id"], schritt="Fotos übertragen", fortschritt=0, log=[], abbrechen=False)
                threading.Thread(target=rechnen, args=(a,), daemon=True).start()
                continue
        except (urllib.error.URLError, OSError, ValueError) as e:
            log("Puls fehlgeschlagen:", e)
        time.sleep(5)


if __name__ == "__main__":
    main()
