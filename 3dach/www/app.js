// 3Dach – Oberfläche: Aufträge, Hochladen, Auslastung, 3D-Ansicht (three.js, selbst gehostet unter /vendor/three)
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS = { neu: "neu", wartet: "wartet", laeuft: "läuft", fertig: "fertig", fehler: "Fehler", abgebrochen: "abgebrochen" };
const QUAL = { schnell: "Schnell", normal: "Normal", fein: "Fein" };
const gb = (b) => (b / 1e9).toFixed(b > 1e11 ? 0 : 1) + " GB";
const dauer = (s) => (s == null ? "–" : s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const datum = (t) => new Date(t * 1000).toLocaleString("de-CH", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function api(weg, opt = {}) {
  const r = await fetch(weg, { credentials: "same-origin", ...opt });
  if (r.status === 401) { location.href = "/login/?ziel=/"; throw new Error("nicht angemeldet"); }
  const d = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (!r.ok) throw new Error(d?.fehler || `Fehler ${r.status}`);
  return d;
}

// ---------------- Anmeldung ----------------
fetch("/login/ich").then((r) => r.json()).then((d) => { if (d.email) $("#wer").textContent = d.email; }).catch(() => {});
$("#abmelden").onclick = async () => { await fetch("/login/abmelden", { method: "POST" }); location.href = "/login/"; };

// ---------------- 3D-Ansicht ----------------
const canvas = $("#szene");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const szene = new THREE.Scene();
szene.background = new THREE.Color(0x0d141c);
const kamera = new THREE.PerspectiveCamera(45, 1, 0.1, 10000);
const steuerung = new OrbitControls(kamera, canvas);
steuerung.enableDamping = true;
steuerung.screenSpacePanning = true;
steuerung.maxPolarAngle = Math.PI * 0.495;
szene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
let modell = null, radius = 50, gitter = false, gewaehlt = null, geladen = null;

function groesse() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    kamera.aspect = w / h;
    kamera.updateProjectionMatrix();
  }
}
renderer.setAnimationLoop(() => { groesse(); steuerung.update(); renderer.render(szene, kamera); });

function ansicht(oben = false) {
  if (oben) kamera.position.set(0, radius * 2.3, 0.001);
  else kamera.position.set(radius * 1.1, radius * 0.9, radius * 1.3);
  steuerung.target.set(0, 0, 0);
  kamera.near = radius / 200; kamera.far = radius * 40; kamera.updateProjectionMatrix();
  steuerung.update();
}
$("#w-reset").onclick = () => ansicht(false);
$("#w-oben").onclick = () => ansicht(true);
$("#w-dreh").onclick = (e) => { steuerung.autoRotate = !steuerung.autoRotate; steuerung.autoRotateSpeed = 0.8; e.currentTarget.classList.toggle("an", steuerung.autoRotate); };
$("#w-gitter").onclick = (e) => {
  gitter = !gitter; e.currentTarget.classList.toggle("an", gitter);
  modell?.traverse((o) => { if (o.isMesh) o.material.wireframe = gitter; });
};
$("#w-voll").onclick = () => { const b = $(".buehne"); document.fullscreenElement ? document.exitFullscreen() : b.requestFullscreen?.(); };

function modellLaden(a) {
  if (geladen === a.id) return;
  geladen = a.id;
  if (modell) { szene.remove(modell); modell.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); }); modell = null; }
  $("#v-leer").hidden = true;
  $("#v-laden").hidden = false;
  $("#v-laden-b").style.width = "0%";
  const mb = ((a.ergebnis?.["modell.glb"] || 0) / 1e6).toFixed(0);
  $("#v-laden-t").textContent = `3D-Modell wird geladen (${mb} MB) …`;
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(`/api/auftraege/${a.id}/ergebnis/modell.glb`, (gltf) => {
    if (geladen !== a.id) return;
    const obj = gltf.scene;
    // Photogrammetrie: Farben stecken in der Textur → unbeleuchtet anzeigen (keine falschen Schatten)
    obj.traverse((o) => {
      if (o.isMesh) {
        const map = o.material.map;
        if (map) map.colorSpace = THREE.SRGBColorSpace;
        o.material = new THREE.MeshBasicMaterial({ map, color: map ? 0xffffff : 0x999999, side: THREE.DoubleSide, wireframe: gitter });
      }
    });
    // Senkrechte bestimmen: bei einem Gelände-Modell ist die kleinste Ausdehnung die Höhe → auf Y drehen
    let box = new THREE.Box3().setFromObject(obj);
    const s = box.getSize(new THREE.Vector3());
    if (s.z < s.y && s.z < s.x) obj.rotation.x = -Math.PI / 2;
    else if (s.x < s.y && s.x < s.z) obj.rotation.z = Math.PI / 2;
    obj.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(obj);
    const mitte = box.getCenter(new THREE.Vector3());
    obj.position.sub(mitte);
    const huelle = new THREE.Group(); huelle.add(obj);
    szene.add(huelle);
    modell = huelle;
    const g = box.getSize(new THREE.Vector3());
    radius = Math.max(g.x, g.z) * 0.6 || 50;
    ansicht(false);
    $("#v-laden").hidden = true;
  }, (p) => {
    const total = p.total || a.ergebnis?.["modell.glb"] || 0;
    if (total) $("#v-laden-b").style.width = `${Math.min(100, (100 * p.loaded) / total).toFixed(0)}%`;
  }, (e) => {
    $("#v-laden-t").textContent = "Laden fehlgeschlagen: " + (e?.message || e);
    geladen = null;
  });
}

// Reiter 3D / Draufsicht / Protokoll
document.querySelectorAll(".reiter button").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".reiter button").forEach((x) => x.classList.toggle("aktiv", x === b));
  for (const r of ["3d", "ortho", "log"]) $("#r-" + r).hidden = r !== b.dataset.reiter;
});

async function zeigen(a) {
  gewaehlt = a.id;
  $("#v-titel").textContent = a.name;
  const z = [a.bilder ? `<span>Fotos <b>${a.bilder}</b> (${a.bilder_mb} MB)</span>` : "", `<span>Qualität <b>${QUAL[a.qualitaet] || a.qualitaet}</b></span>`];
  if (a.dauer) z.push(`<span>Rechenzeit <b>${dauer(a.dauer)}</b></span>`);
  if (a.ergebnis?.["modell.glb"]) z.push(`<span>3D-Modell <b>${(a.ergebnis["modell.glb"] / 1e6).toFixed(0)} MB</b></span>`);
  $("#v-zahlen").innerHTML = z.join("");
  const e = a.ergebnis || {}, mbx = (n) => `<small>${(e[n] / 1e6).toFixed(0)} MB</small>`;
  const url = (n) => `/api/auftraege/${a.id}/ergebnis/${n}?laden=1`;
  $("#v-laden-knoepfe").innerHTML = [
    e["pvsol.zip"] ? `<a class="pvsol" href="${url("pvsol.zip")}" title="OBJ + MTL + JPG-Texturen, Meter, Z oben – für PV*SOL premium, SketchUp, Blender">⬇ Für PV*SOL (OBJ, ZIP) ${mbx("pvsol.zip")}</a>` : "",
    e["modell.glb"] ? `<a href="${url("modell.glb")}" title="glTF binär (meshopt, WebP) – Browser, Blender, three.js">⬇ 3D-Modell (GLB) ${mbx("modell.glb")}</a>` : "",
    e["ortho.jpg"] ? `<a href="${url("ortho.jpg")}">⬇ Draufsicht (JPG) ${mbx("ortho.jpg")}</a>` : "",
  ].join("");
  $("#log").textContent = (a.log || []).join("\n") || "Noch kein Protokoll.";
  $("#ortho").src = a.ergebnis?.["ortho.jpg"] ? `/api/auftraege/${a.id}/ergebnis/ortho.jpg` : "";
  if (a.ergebnis?.["modell.glb"]) modellLaden(a);
  else { $("#v-leer").hidden = false; $("#v-leer").innerHTML = a.status === "laeuft" || a.status === "wartet" ? `Wird gerechnet … ${Math.round(a.fortschritt || 0)} %<br><small>${esc(a.schritt)}</small>` : "Für diesen Auftrag gibt es noch kein 3D-Modell."; }
  if (a.ergebnis?.["stats.json"]) {
    try {
      const st = await (await fetch(`/api/auftraege/${a.id}/ergebnis/stats.json`)).json();
      const rs = st.reconstruction_statistics || {}, ps = st.processing_statistics || {};
      const extra = [];
      if (rs.reconstructed_shots_count) extra.push(`<span>verwendet <b>${rs.reconstructed_shots_count}/${rs.initial_shots_count}</b> Fotos</span>`);
      if (rs.reconstructed_points_count) extra.push(`<span>Punkte <b>${rs.reconstructed_points_count.toLocaleString("de-CH")}</b></span>`);
      if (ps.area) extra.push(`<span>Fläche <b>${Math.round(ps.area).toLocaleString("de-CH")} m²</b></span>`);
      if (st.reprojection_errors?.average_error) extra.push(`<span>Genauigkeit <b>${st.reprojection_errors.average_error.toFixed(2)} px</b></span>`);
      $("#v-zahlen").insertAdjacentHTML("beforeend", extra.join(""));
    } catch { /* Kennzahlen sind Zugabe */ }
  }
  zeichneListe();
}

// ---------------- Aufträge ----------------
let auftraege = [];
// Wer den Auftrag geschickt (und ggf. neu gestartet oder abgebrochen) hat – alle Angemeldeten sehen alle Aufträge
function vonText(a) {
  const t = [];
  if (a.von) t.push(`von <b>${esc(a.von)}</b>`);
  if (a.gestartet_von && a.gestartet_von !== a.von) t.push(`gestartet von <b>${esc(a.gestartet_von)}</b>`);
  if (a.abgebrochen_von && ["abgebrochen", "fehler"].includes(a.status)) t.push(`abgebrochen von <b>${esc(a.abgebrochen_von)}</b>`);
  return t.join(" · ");
}
function zeichneListe() {
  const el = $("#liste");
  if (!auftraege.length) { el.innerHTML = '<p class="leer-liste">Noch keine Aufträge. Rechts Fotos hochladen.</p>'; return; }
  el.innerHTML = auftraege.map((a) => {
    const laeuft = a.status === "laeuft" || a.status === "wartet";
    const zeit = a.status === "laeuft" && a.beginn ? ` · läuft seit ${dauer(Date.now() / 1000 - a.beginn)}` : a.dauer ? ` · ${dauer(a.dauer)}` : "";
    return `<div class="auftrag${a.id === gewaehlt ? " gewaehlt" : ""}" data-id="${a.id}">
      <div><span class="a-name">${esc(a.name)}</span><span class="status s-${a.status}">${STATUS[a.status] || a.status}</span>
        <div class="a-meta">${datum(a.erstellt)} · ${a.bilder ? a.bilder + " Fotos · " : ""}${QUAL[a.qualitaet] || ""}${zeit}</div>
        ${vonText(a) ? `<div class="a-meta a-von">${vonText(a)}</div>` : ""}</div>
      <div class="a-knoepfe">
        ${a.ergebnis?.["modell.glb"] ? '<button class="ansehen" data-tun="ansehen">3D ansehen</button>' : '<button data-tun="ansehen">Details</button>'}
        ${laeuft ? '<button data-tun="abbrechen">Abbrechen</button>' : ""}
        ${["fehler", "abgebrochen", "neu"].includes(a.status) && a.bilder >= 5 ? '<button data-tun="start">Rendern</button>' : ""}
        ${a.status !== "laeuft" ? '<button data-tun="loeschen" title="Löschen">Löschen</button>' : ""}
      </div>
      ${laeuft ? `<div class="a-balken balken"><i style="width:${a.fortschritt || 0}%"></i></div>` : ""}
      ${a.schritt || a.fehler ? `<div class="a-schritt">${laeuft ? `${Math.round(a.fortschritt || 0)} % · ` : ""}${esc(a.fehler || a.schritt)}</div>` : ""}
    </div>`;
  }).join("");
}
$("#liste").onclick = async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = b.closest(".auftrag").dataset.id, a = auftraege.find((x) => x.id === id);
  try {
    if (b.dataset.tun === "ansehen") { zeigen(a); $(".ansicht").scrollIntoView({ behavior: "smooth" }); }
    if (b.dataset.tun === "abbrechen" && confirm(`«${a.name}» abbrechen?`)) await api(`/api/auftraege/${id}/abbrechen`, { method: "POST" });
    if (b.dataset.tun === "start") await api(`/api/auftraege/${id}/start`, { method: "POST" });
    if (b.dataset.tun === "loeschen" && confirm(`«${a.name}» mit allen Fotos und dem Modell löschen?`)) {
      await api(`/api/auftraege/${id}`, { method: "DELETE" });
      if (gewaehlt === id) { gewaehlt = null; }
    }
    ladeAuftraege();
  } catch (err) { alert(err.message); }
};

async function ladeAuftraege() {
  try { auftraege = await api("/api/auftraege"); } catch { return; }
  if (!gewaehlt) {
    const erst = auftraege.find((a) => a.ergebnis?.["modell.glb"]) || auftraege.find((a) => a.status === "laeuft");
    if (erst) return zeigen(erst);
  } else {
    const a = auftraege.find((x) => x.id === gewaehlt);
    if (a) {
      $("#log").textContent = (a.log || []).join("\n") || "Noch kein Protokoll.";
      if (a.ergebnis?.["modell.glb"] && geladen !== a.id) return zeigen(a);
      if (!a.ergebnis?.["modell.glb"] && (a.status === "laeuft" || a.status === "wartet")) {
        $("#v-leer").hidden = false;
        $("#v-leer").innerHTML = `Wird gerechnet … ${Math.round(a.fortschritt || 0)} %<br><small>${esc(a.schritt)}</small>`;
      }
    }
  }
  zeichneListe();
}

// ---------------- Neuer Auftrag: Hochladen ----------------
// Einträge: {name, size, holen()} – bei Fotos die Datei selbst, bei ZIP-Archiven wird erst beim Hochladen entpackt
// (im Browser, DecompressionStream), damit auch grosse Archive nicht ganz in den Speicher müssen.
const BILD_RE = /\.(jpe?g|png|tiff?|dng)$/i;
let dateien = [];
const drop = $("#drop");

async function zipEintraege(zip) {
  const lies = async (von, bis) => new DataView(await zip.slice(von, bis).arrayBuffer());
  const endeLen = Math.min(zip.size, 65557);
  const ende = await lies(zip.size - endeLen, zip.size);
  let eocd = -1;
  for (let i = endeLen - 22; i >= 0; i--) if (ende.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error(`${zip.name}: kein gültiges ZIP-Archiv`);
  let anzahl = ende.getUint16(eocd + 10, true), cdLen = ende.getUint32(eocd + 12, true), cdPos = ende.getUint32(eocd + 16, true);
  if (cdPos === 0xffffffff || anzahl === 0xffff) {                      // ZIP64 (Archive über 4 GB)
    const loc = eocd - 20;
    if (loc < 0 || ende.getUint32(loc, true) !== 0x07064b50) throw new Error(`${zip.name}: ZIP64 ohne Verzeichnis`);
    const e64 = await lies(Number(ende.getBigUint64(loc + 8, true)), Number(ende.getBigUint64(loc + 8, true)) + 56);
    anzahl = Number(e64.getBigUint64(32, true)); cdLen = Number(e64.getBigUint64(40, true)); cdPos = Number(e64.getBigUint64(48, true));
  }
  const cd = await lies(cdPos, cdPos + cdLen);
  const td = new TextDecoder(), liste = [];
  for (let o = 0, i = 0; i < anzahl && o + 46 <= cd.byteLength; i++) {
    if (cd.getUint32(o, true) !== 0x02014b50) break;
    const methode = cd.getUint16(o + 10, true);
    let komp = cd.getUint32(o + 20, true), roh = cd.getUint32(o + 24, true), lokal = cd.getUint32(o + 42, true);
    const nLen = cd.getUint16(o + 28, true), xLen = cd.getUint16(o + 30, true), kLen = cd.getUint16(o + 32, true);
    const name = td.decode(new Uint8Array(cd.buffer, cd.byteOffset + o + 46, nLen));
    for (let x = o + 46 + nLen; x + 4 <= o + 46 + nLen + xLen;) {        // ZIP64-Zusatzfeld: grosse Werte stehen dort
      const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (roh === 0xffffffff) { roh = Number(cd.getBigUint64(q, true)); q += 8; }
        if (komp === 0xffffffff) { komp = Number(cd.getBigUint64(q, true)); q += 8; }
        if (lokal === 0xffffffff) { lokal = Number(cd.getBigUint64(q, true)); }
      }
      x += 4 + len;
    }
    o += 46 + nLen + xLen + kLen;
    const kurz = name.split("/").pop();
    if (name.endsWith("/") || name.includes("__MACOSX/") || kurz.startsWith(".") || !BILD_RE.test(kurz)) continue;
    if (methode !== 0 && methode !== 8) throw new Error(`${zip.name}: ${kurz} ist mit einem unbekannten Verfahren gepackt`);
    liste.push({ name: kurz, size: roh, holen: async () => {
      const kopf = await lies(lokal, lokal + 30);
      const start = lokal + 30 + kopf.getUint16(26, true) + kopf.getUint16(28, true);
      const daten = zip.slice(start, start + komp);
      if (methode === 0) return daten;
      return new Response(daten.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
    } });
  }
  return liste;
}

async function dateienSetzen(liste) {
  const neu = [], fehler = [];
  for (const f of [...liste]) {
    if (/\.zip$/i.test(f.name)) {
      $("#n-info").textContent = `${f.name} wird gelesen …`;
      try { neu.push(...await zipEintraege(f)); } catch (e) { fehler.push(e.message); }
    } else if (BILD_RE.test(f.name)) neu.push({ name: f.name, size: f.size, holen: async () => f });
  }
  const namen = new Map();                                              // gleiche Namen aus verschiedenen Ordnern
  for (const d of neu) {
    const n = namen.get(d.name.toLowerCase()) || 0;
    namen.set(d.name.toLowerCase(), n + 1);
    if (n) d.name = d.name.replace(/(\.[^.]+)$/, `_${n + 1}$1`);
  }
  dateien = neu;
  const mb = dateien.reduce((s, f) => s + f.size, 0) / 1e6;
  $("#n-info").innerHTML = (dateien.length
    ? `${dateien.length} Fotos · ${mb.toFixed(0)} MB` + (dateien.length < 30 ? ' · <span class="warn">wenige Fotos – das Modell wird lückenhaft</span>' : "")
    : "") + fehler.map((t) => ` <span class="warn">${t.replace(/</g, "&lt;")}</span>`).join("");
  $("#n-start").disabled = dateien.length < 5;
}
$("#n-dateien").onchange = (e) => dateienSetzen(e.target.files);
["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("ueber"); }));
["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("ueber")));
drop.addEventListener("drop", (e) => { e.preventDefault(); dateienSetzen(e.dataTransfer.files); });

function hochladen(id, f, fort) {
  return new Promise((ok, nein) => {
    const x = new XMLHttpRequest();
    x.open("PUT", `/api/auftraege/${id}/bilder/${encodeURIComponent(f.name)}`);
    x.upload.onprogress = (e) => fort(e.loaded);
    x.onload = () => (x.status === 200 ? ok() : nein(new Error(`${f.name}: ${JSON.parse(x.responseText || "{}").fehler || x.status}`)));
    x.onerror = () => nein(new Error(`${f.name}: Verbindung unterbrochen`));
    f.holen().then((b) => x.send(b), nein);
  });
}

$("#n-start").onclick = async () => {
  const knopf = $("#n-start");
  knopf.disabled = true;
  $("#n-fort").hidden = false;
  const total = dateien.reduce((s, f) => s + f.size, 0);
  const geladenJe = new Map();
  const zeige = () => {
    const s = [...geladenJe.values()].reduce((a, b) => a + b, 0);
    $("#n-fort-b").style.width = `${(100 * s / total).toFixed(1)}%`;
    $("#n-fort-t").textContent = `Hochladen ${(s / 1e6).toFixed(0)} / ${(total / 1e6).toFixed(0)} MB`;
  };
  try {
    const a = await api("/api/auftraege", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: $("#n-name").value, qualitaet: $("#n-qual").value }) });
    gewaehlt = a.id;
    const warteschlange = [...dateien];
    const arbeiter = async () => {
      while (warteschlange.length) {
        const f = warteschlange.shift();
        for (let versuch = 1; ; versuch++) {
          try { await hochladen(a.id, f, (n) => { geladenJe.set(f, n); zeige(); }); break; }
          catch (e) { if (versuch >= 3) throw e; }
        }
        geladenJe.set(f, f.size); zeige();
      }
    };
    await Promise.all([arbeiter(), arbeiter(), arbeiter()]);
    $("#n-fort-t").textContent = "Fotos oben – Auftrag wird gestartet …";
    await api(`/api/auftraege/${a.id}/start`, { method: "POST" });
    $("#n-fort-t").textContent = "Gestartet. Der Render-PC holt den Auftrag in den nächsten Sekunden ab.";
    dateienSetzen([]); $("#n-name").value = ""; $("#n-dateien").value = "";
    geladen = null;
    ladeAuftraege();
  } catch (e) {
    $("#n-fort-t").textContent = "Fehler: " + e.message;
    knopf.disabled = false;
  }
};

// ---------------- Auslastung ----------------
const verlauf = { render: [], nuc: [] };
function mess(name, wert, max, text) {
  const p = max ? Math.min(100, (100 * wert) / max) : wert;
  const farbe = p > 90 ? "var(--schlecht)" : p > 70 ? "var(--warn)" : "var(--akzent)";
  return `<div class="mess"><span>${name}</span><div class="balken"><i style="width:${(p || 0).toFixed(1)}%;background:${farbe}"></i></div><span>${text}</span></div>`;
}
function spark(c, werte) {
  const dpr = devicePixelRatio || 1, w = c.clientWidth * dpr, h = c.clientHeight * dpr;
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.strokeStyle = "#e1e6ec"; g.lineWidth = 1;
  for (const y of [0.25, 0.5, 0.75]) { g.beginPath(); g.moveTo(0, h * y); g.lineTo(w, h * y); g.stroke(); }
  if (werte.length < 2) return;
  const n = 120, dx = w / (n - 1), x0 = w - (werte.length - 1) * dx;
  g.beginPath();
  werte.forEach((v, i) => { const x = x0 + i * dx, y = h - (h * (v ?? 0)) / 100; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.lineTo(w, h); g.lineTo(x0, h); g.closePath();
  g.fillStyle = "#1f6feb22"; g.fill();
  g.beginPath();
  werte.forEach((v, i) => { const x = x0 + i * dx, y = h - (h * (v ?? 0)) / 100; i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = "#1f6feb"; g.lineWidth = 1.6 * dpr; g.stroke();
}
// Top 10 Prozesse (aufklappbar; bleibt offen, obwohl alle 3 s neu gezeichnet wird). CPU als Anteil am ganzen Rechner.
const prozesseOffen = {};
function prozessListe(s, schluessel) {
  if (!s.prozesse?.length) return "";
  const n = s.kerne || 1;
  const zeilen = s.prozesse.map((p) => {
    const anteil = p.cpu / n;
    return `<tr><td>${esc(p.name)}</td><td class="zahl">${p.pid}</td>
      <td class="zahl"><span class="mini"><i style="width:${Math.min(100, anteil).toFixed(1)}%"></i></span>${anteil.toFixed(1)} %</td>
      <td class="zahl">${p.ram >= 1e9 ? (p.ram / 1e9).toFixed(1) + " GB" : (p.ram / 1e6).toFixed(0) + " MB"}</td></tr>`;
  }).join("");
  return `<details class="prozesse"${prozesseOffen[schluessel] ? " open" : ""}><summary>Top 10 Prozesse</summary>
    <table><thead><tr><th>Prozess</th><th class="zahl">PID</th><th class="zahl">CPU</th><th class="zahl">RAM</th></tr></thead>
    <tbody>${zeilen}</tbody></table></details>`;
}
function rechner(el, s, online, untertitel, schluessel, extra = "") {
  if (!s) { el.innerHTML = `<div class="r-kopf"><span><i class="punkt"></i>${schluessel === "render" ? "Render-PC" : "NUC"}</span><span class="r-sub">${untertitel}</span></div>`; return; }
  if (s.cpu != null) { verlauf[schluessel].push(s.cpu); if (verlauf[schluessel].length > 120) verlauf[schluessel].shift(); }
  const kerne = (s.kerne_last || []).map((k) => `<i style="height:${Math.max(4, k || 0)}%" title="${k ?? "–"} %"></i>`).join("");
  el.innerHTML = `<div class="r-kopf"><span><i class="punkt${online ? " an" : ""}"></i>${esc(s.name)}</span><span class="r-sub">${untertitel}</span></div>
    <canvas class="spark"></canvas>
    ${kerne ? `<div class="kerne" title="Auslastung je Thread">${kerne}</div>` : ""}
    ${mess("CPU", s.cpu ?? 0, 100, s.cpu != null ? `${s.cpu.toFixed(0)} %` : "–")}
    ${mess("RAM", s.ram_belegt, s.ram_total, `${gb(s.ram_belegt)} / ${gb(s.ram_total)}`)}
    ${mess("Platz", s.disk_total - s.disk_frei, s.disk_total, `${gb(s.disk_frei)} frei`)}
    ${s.gpu != null ? mess("GPU", s.gpu, 100, `${s.gpu} %`) : ""}
    <div class="r-info">${s.last != null ? `<span>Last <b>${s.last.toFixed(2)}</b> / ${s.kerne || "?"} Threads</span>` : ""}
      ${s.temp_cpu ? `<span>CPU <b>${s.temp_cpu.toFixed(0)} °C</b></span>` : ""}${s.temp_gpu ? `<span>GPU <b>${s.temp_gpu.toFixed(0)} °C</b></span>` : ""}
      ${s.laufzeit ? `<span>an seit <b>${dauer(s.laufzeit)}</b></span>` : ""}${extra}</div>
    ${prozessListe(s, schluessel)}`;
  const det = el.querySelector("details");
  if (det) det.ontoggle = () => { prozesseOffen[schluessel] = det.open; };
  spark(el.querySelector(".spark"), verlauf[schluessel]);
}
async function ladeSystem() {
  let d;
  try { d = await api("/api/system"); } catch { return; }
  const online = d.render_alter != null && d.render_alter < 20;
  const a = d.render_auftrag && auftraege.find((x) => x.id === d.render_auftrag);
  rechner($("#sys-render"), d.render, online,
    !d.render ? "hat sich noch nie gemeldet" : online ? (a ? "rechnet" : "bereit, wartet auf Arbeit") : `offline seit ${dauer(d.render_alter)}`,
    "render", a ? `<span>Auftrag <b>${esc(a.name)}</b>${a.gestartet_von || a.von ? ` von <b>${esc(a.gestartet_von || a.von)}</b>` : ""}</span>` : "");
  rechner($("#sys-nuc"), d.nuc, true, "Ablage und Webseite", "nuc");
}

ladeAuftraege(); ladeSystem();
setInterval(ladeAuftraege, 3000);
setInterval(ladeSystem, 3000);
