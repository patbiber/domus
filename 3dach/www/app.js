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
let ziel = new THREE.Vector3(), radiusVoll = 50;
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
renderer.setAnimationLoop(() => { groesse(); steuerung.update(); renderer.render(szene, kamera); masseZeichnen(); });

function ansicht(oben = false) {
  if (oben) kamera.position.set(ziel.x, ziel.y + radius * 2.3, ziel.z + 0.001);
  else kamera.position.set(ziel.x + radius * 1.1, ziel.y + radius * 0.9, ziel.z + radius * 1.3);
  steuerung.target.copy(ziel);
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
  masseLoeschen();
  schnittWelt = null; angewandt = "null"; zuletztStand = null; dachLauf++; dachWeg();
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
    versatz = obj.position.clone();
    const huelle = new THREE.Group(); huelle.add(obj);
    szene.add(huelle);
    modell = huelle;
    const g = box.getSize(new THREE.Vector3());
    radius = radiusVoll = Math.max(g.x, g.z) * 0.6 || 50; ziel.set(0, 0, 0);
    ansicht(false);
    schnittAnwenden(a.zuschnitt || null);
    $("#v-laden").hidden = true;
  }, (p) => {
    const total = p.total || a.ergebnis?.["modell.glb"] || 0;
    if (total) $("#v-laden-b").style.width = `${Math.min(100, (100 * p.loaded) / total).toFixed(0)}%`;
  }, (e) => {
    $("#v-laden-t").textContent = "Laden fehlgeschlagen: " + (e?.message || e);
    geladen = null;
  });
}


// ---------------- Messen: Strecke und Dachfläche ----------------
// Einheiten: das ODM-Modell ist in Metern. Nach dem Drehen gilt in der Szene: X = Osten, Y = oben, −Z = Norden.
const masse = [];                     // {art: "strecke"|"flaeche", punkte: [Vector3], objekte: [Object3D], etiketten: [{el, pos}]}
let messModus = null, entwurf = null;
const ebene = $("#masse-ebene");
const FARBE_STRECKE = 0xf5a623, FARBE_FLAECHE = 0x3fb6ff;
const strahl = new THREE.Raycaster();
const HIMMEL = ["N", "NNO", "NO", "ONO", "O", "OSO", "SO", "SSO", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const m = (x, n = 2) => x.toLocaleString("de-CH", { minimumFractionDigits: n, maximumFractionDigits: n });

function punktGroesse() { return Math.max(0.04, radius / 250); }
function kugel(p, farbe) {
  const k = new THREE.Mesh(new THREE.SphereGeometry(punktGroesse(), 12, 8),
    new THREE.MeshBasicMaterial({ color: farbe, depthTest: false, transparent: true }));
  k.position.copy(p); k.renderOrder = 10; szene.add(k); return k;
}
function linie(punkte, farbe, geschlossen = false) {
  const g = new THREE.BufferGeometry().setFromPoints(geschlossen ? [...punkte, punkte[0]] : punkte);
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: farbe, depthTest: false, transparent: true }));
  l.renderOrder = 9; szene.add(l); return l;
}
function etikett(html, pos, klasse = "", loeschbar = false) {
  const el = document.createElement("div");
  el.className = "mass " + klasse; el.innerHTML = html + (loeschbar ? '<button class="weg" title="Dieses Mass löschen">✕</button>' : "");
  ebene.append(el);
  return { el, pos: pos.clone() };
}
ebene.addEventListener("click", (e) => {
  if (!e.target.classList.contains("weg")) return;
  const i = masse.findIndex((x) => x.etiketten.some((t) => t.el.contains(e.target)));
  if (i >= 0) { const [x] = masse.splice(i, 1); entsorgen(x.objekte, x.etiketten); masseListe(); }
});
function entsorgen(objekte, etiketten) {
  objekte.forEach((o) => { szene.remove(o); o.geometry?.dispose(); o.material?.dispose(); });
  etiketten.forEach((e) => e.el.remove());
}

// Ebene durch die Punkte (Newell): Normale und Flächenvektor; Fläche = halbe Länge des Flächenvektors
function flaecheRechnen(p) {
  const n = new THREE.Vector3();
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  const flaeche = n.length() / 2;
  n.normalize();
  if (n.y < 0) n.negate();                                   // Normale nach oben
  const neigung = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, n.y)));
  // Ausrichtung: wohin die Fläche schaut (waagrechter Anteil der Normalen), 0° = Nord, 90° = Ost, 180° = Süd
  let azimut = (THREE.MathUtils.radToDeg(Math.atan2(n.x, -n.z)) + 360) % 360;
  const grundriss = flaeche * n.y;
  return { flaeche, neigung, azimut, grundriss, mitte: p.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(p.length) };
}
function richtung(az) { return HIMMEL[Math.round(az / 22.5) % 16]; }

function streckeFertig(a, b) {
  const d = a.distanceTo(b), dh = Math.abs(b.y - a.y), dw = Math.hypot(b.x - a.x, b.z - a.z);
  const objekte = [kugel(a, FARBE_STRECKE), kugel(b, FARBE_STRECKE), linie([a, b], FARBE_STRECKE)];
  const mitte = a.clone().add(b).multiplyScalar(0.5);
  const etiketten = [etikett(`<b>${m(d)} m</b><small>waagrecht ${m(dw)} m · Höhe ${m(dh)} m</small>`, mitte, "", true)];
  masse.push({ art: "strecke", punkte: [a, b], objekte, etiketten, text: `Strecke <b>${m(d)} m</b> (waagrecht ${m(dw)} m, Höhenunterschied ${m(dh)} m)` });
  masseListe();
}
function flaecheFertig(p) {
  if (p.length < 3) return;
  const r = flaecheRechnen(p);
  const objekte = [...p.map((q) => kugel(q, FARBE_FLAECHE)), linie(p, FARBE_FLAECHE, true)];
  // halbdurchsichtig füllen (Fächer genügt für die meist konvexen Dachflächen)
  const pos = [];
  for (let i = 1; i < p.length - 1; i++) pos.push(...p[0].toArray(), ...p[i].toArray(), ...p[i + 1].toArray());
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const fl = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: FARBE_FLAECHE, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthTest: false }));
  fl.renderOrder = 8; szene.add(fl); objekte.push(fl);
  const etiketten = [etikett(`<b>${m(r.flaeche, 1)} m²</b><small>Neigung ${m(r.neigung, 0)}° · ${richtung(r.azimut)} (${m(r.azimut, 0)}°)</small>`, r.mitte, "mass-flaeche", true)];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; etiketten.push(etikett(`${m(a.distanceTo(b))} m`, a.clone().add(b).multiplyScalar(0.5), "kante")); });
  masse.push({ art: "flaeche", punkte: p, objekte, etiketten,
    text: `Dachfläche <b>${m(r.flaeche, 1)} m²</b> · Neigung <b>${m(r.neigung, 0)}°</b> · Ausrichtung <b>${richtung(r.azimut)} ${m(r.azimut, 0)}°</b> (0° = Nord, 180° = Süd) · Grundriss ${m(r.grundriss, 1)} m² · Kanten ${p.map((a, i) => m(a.distanceTo(p[(i + 1) % p.length]))).join(" / ")} m` });
  masseListe();
}
function entwurfWeg() { if (entwurf) { entsorgen(entwurf.objekte, []); entwurf = null; } }
function entwurfZeichnen() {
  entsorgen(entwurf.objekte, []); entwurf.objekte = [];
  const farbe = messModus === "strecke" ? FARBE_STRECKE : FARBE_FLAECHE;
  entwurf.punkte.forEach((q) => entwurf.objekte.push(kugel(q, farbe)));
  if (entwurf.punkte.length > 1) entwurf.objekte.push(linie(entwurf.punkte, farbe));
}
function masseLoeschen() {
  entwurfWeg();
  masse.splice(0).forEach((x) => entsorgen(x.objekte, x.etiketten));
  masseListe();
}
function masseListe() {
  const el = $("#masse-liste");
  el.hidden = !masse.length;
  $("#w-masse-weg").hidden = !masse.length;
  el.innerHTML = masse.map((x, i) => `<div><span>${x.text}</span><button data-weg="${i}" title="Dieses Mass löschen">✕ löschen</button></div>`).join("");
}
$("#masse-liste").onclick = (e) => {
  const i = e.target.dataset?.weg; if (i == null) return;
  const [x] = masse.splice(+i, 1); entsorgen(x.objekte, x.etiketten); masseListe();
};
$("#w-masse-weg").onclick = masseLoeschen;

function modusSetzen(neu) {
  if (entwurf && messModus === "flaeche" && entwurf.punkte.length >= 3) { const p = entwurf.punkte; entwurfWeg(); flaecheFertig(p); }
  entwurfWeg();
  messModus = messModus === neu ? null : neu;
  $("#w-strecke").classList.toggle("an", messModus === "strecke");
  $("#w-flaeche").classList.toggle("an", messModus === "flaeche");
  canvas.style.cursor = messModus ? "crosshair" : "";
  hinweis();
}
function hinweis() {
  const h = $("#mess-hinweis");
  h.hidden = !messModus;
  if (messModus === "strecke") h.textContent = entwurf ? "Zweiten Punkt anklicken" : "Strecke: ersten Punkt auf dem Modell anklicken (Esc = fertig)";
  if (messModus === "flaeche") h.textContent = !entwurf ? "Dachfläche: Ecken der Reihe nach anklicken"
    : entwurf.punkte.length < 3 ? `Nächste Ecke anklicken (${entwurf.punkte.length} gesetzt)`
    : `${entwurf.punkte.length} Ecken – ersten Punkt oder doppelt anklicken (oder Enter) zum Schliessen`;
}
$("#w-strecke").onclick = () => modusSetzen("strecke");
$("#w-flaeche").onclick = () => modusSetzen("flaeche");
addEventListener("keydown", (e) => {
  if (!messModus) return;
  if (e.key === "Escape") { entwurfWeg(); modusSetzen(messModus); }
  if (e.key === "Enter" && messModus === "flaeche" && entwurf?.punkte.length >= 3) { const p = entwurf.punkte; entwurfWeg(); flaecheFertig(p); hinweis(); }
  if (e.key === "Backspace" && entwurf) { entwurf.punkte.pop(); entwurf.punkte.length ? entwurfZeichnen() : entwurfWeg(); hinweis(); }
});

function treffer(e) {
  if (!modell) return null;
  const r = canvas.getBoundingClientRect();
  strahl.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), kamera);
  return strahl.intersectObject(modell, true).find((h) => imSchnitt(h.point))?.point || null;
}
function bildschirm(p) {
  const v = p.clone().project(kamera);
  return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight, sichtbar: v.z < 1 && v.z > -1 };
}
// Klick (nicht Ziehen) setzt einen Punkt; Ziehen dreht weiter wie gewohnt
let unten = null;
canvas.addEventListener("pointerdown", (e) => { unten = { x: e.clientX, y: e.clientY, t: Date.now() }; });
canvas.addEventListener("pointerup", (e) => {
  if (!messModus || !unten || e.button !== 0 || Math.hypot(e.clientX - unten.x, e.clientY - unten.y) > 5) return;
  const p = treffer(e); if (!p) return;
  if (messModus === "strecke") {
    if (!entwurf) { entwurf = { punkte: [p], objekte: [] }; entwurfZeichnen(); }
    else { const a = entwurf.punkte[0]; entwurfWeg(); streckeFertig(a, p); }
  } else {
    if (!entwurf) entwurf = { punkte: [], objekte: [] };
    const erster = entwurf.punkte[0];
    if (erster && entwurf.punkte.length >= 3) {
      const s = bildschirm(erster), r = canvas.getBoundingClientRect();
      if (Math.hypot(s.x - (e.clientX - r.left), s.y - (e.clientY - r.top)) < 14) { const q = entwurf.punkte; entwurfWeg(); flaecheFertig(q); hinweis(); return; }
    }
    entwurf.punkte.push(p); entwurfZeichnen();
  }
  hinweis();
});
canvas.addEventListener("dblclick", () => {
  if (messModus === "flaeche" && entwurf?.punkte.length >= 3) {
    // der Doppelklick hat vorher noch einen (doppelten) Punkt gesetzt → wieder weg
    const q = entwurf.punkte; if (q.length > 3 && q.at(-1).distanceTo(q.at(-2)) < punktGroesse() * 3) q.pop();
    entwurfWeg(); flaecheFertig(q); hinweis();
  }
});
function masseZeichnen() {
  for (const x of [...masse, { etiketten: dachEtiketten }]) for (const e of x.etiketten) {
    if (e.el.hidden) continue;
    const s = bildschirm(e.pos);
    e.el.style.display = s.sichtbar ? "" : "none";
    e.el.style.left = s.x + "px"; e.el.style.top = s.y + "px";
  }
}

// ---------------- Draufsicht zuschneiden (im Browser, volle Auflösung des Orthofotos) ----------------
let schneiden = false, auswahl = null, ziehStart = null;     // auswahl in Anteilen des Bildes {x, y, w, h}
const orthoBild = $("#ortho"), rahmen = $("#ortho-rahmen"), aRect = $("#ausschnitt");
function auswahlZeigen() {
  aRect.hidden = !auswahl;
  $("#o-laden").hidden = $("#o-weg").hidden = !auswahl;
  if (!auswahl) { $("#o-info").textContent = schneiden ? "Rechteck über das Bild ziehen" : ""; return; }
  Object.assign(aRect.style, { left: auswahl.x * 100 + "%", top: auswahl.y * 100 + "%", width: auswahl.w * 100 + "%", height: auswahl.h * 100 + "%" });
  $("#o-info").textContent = `${Math.round(auswahl.w * orthoBild.naturalWidth)} × ${Math.round(auswahl.h * orthoBild.naturalHeight)} Pixel`;
}
$("#o-schneiden").onclick = (e) => {
  schneiden = !schneiden; e.currentTarget.classList.toggle("an", schneiden);
  rahmen.classList.toggle("schneiden", schneiden); auswahlZeigen();
};
$("#o-weg").onclick = () => { auswahl = null; auswahlZeigen(); };
const anteil = (e) => {
  const r = orthoBild.getBoundingClientRect();
  return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
};
rahmen.addEventListener("pointerdown", (e) => {
  if (!schneiden || !orthoBild.naturalWidth) return;
  e.preventDefault(); rahmen.setPointerCapture(e.pointerId); ziehStart = anteil(e);
});
rahmen.addEventListener("pointermove", (e) => {
  if (!ziehStart) return;
  const p = anteil(e);
  auswahl = { x: Math.min(p.x, ziehStart.x), y: Math.min(p.y, ziehStart.y), w: Math.abs(p.x - ziehStart.x), h: Math.abs(p.y - ziehStart.y) };
  auswahlZeigen();
});
rahmen.addEventListener("pointerup", () => {
  ziehStart = null;
  if (auswahl && (auswahl.w < 0.01 || auswahl.h < 0.01)) { auswahl = null; auswahlZeigen(); }
});
$("#o-laden").onclick = () => {
  const W = orthoBild.naturalWidth, H = orthoBild.naturalHeight;
  const sx = Math.round(auswahl.x * W), sy = Math.round(auswahl.y * H), sw = Math.round(auswahl.w * W), sh = Math.round(auswahl.h * H);
  const c = document.createElement("canvas"); c.width = sw; c.height = sh;
  c.getContext("2d").drawImage(orthoBild, sx, sy, sw, sh, 0, 0, sw, sh);
  c.toBlob((blob) => {
    const a = document.createElement("a");
    const name = ($("#v-titel").textContent || "draufsicht").replace(/[^\wäöüÄÖÜ -]+/g, "").trim().replace(/\s+/g, "-");
    a.href = URL.createObjectURL(blob); a.download = `${name}-draufsicht-ausschnitt.jpg`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, "image/jpeg", 0.92);
};
orthoBild.addEventListener("load", () => { auswahl = null; auswahlZeigen(); });


// ---------------- Dachflächen automatisch erkennen (im Browser, im Zuschnitt) ----------------
// 1. Dreiecke im Zuschnitt sammeln. 2. Gelände als (schräge) Ebene durch die tiefsten Punkte je 3-m-Zelle (Hanglage).
// 3. Kandidaten: mind. 2.2 m über dem Gelände, Neigung < 65°. 4. Raster 0.5 m von oben, je Zelle mittlere Normale;
//    unruhige Zellen (Bäume, Kanten) weg. 5. Flächen wachsen lassen: Nachbarzelle dazu, wenn Normale < 10° daneben
//    und < 15 cm (+2 cm/m) neben der Flächenebene. 6. Teile derselben Ebene mit Lücke ≤ 1 m zusammenlegen,
//    unebene Flächen (Abweichung > 12 cm) verwerfen, ab 3 m² = Dachfläche. 7. Gebäude: kleinstes umschliessendes
//    Rechteck der Dachpunkte (Länge × Breite), First- und Traufhöhe über Gelände.
let dachObjekte = [], dachEtiketten = [], dachSichtbar = false, dachDaten = null, dachLauf = 0;
const DACH_FARBEN = [0xe6194b, 0x3cb44b, 0xffe119, 0x4363d8, 0xf58231, 0x911eb4, 0x46f0f0, 0xf032e6, 0xbcf60c, 0xfabebe, 0x008080, 0xe6beff];
function dachWeg() {
  entsorgen(dachObjekte, dachEtiketten); dachObjekte = []; dachEtiketten = []; dachDaten = null;
  $("#dach-liste").hidden = true; $("#w-dach").hidden = true;
}
function dachErkennen() {
  dachWeg();
  const lauf = ++dachLauf;
  if (!modell) return;
  $("#w-dach").hidden = false;
  if (!schnittWelt) {                        // Dachmasse brauchen einen Zuschnitt: Knopf bleibt sichtbar und führt dorthin
    $("#w-dach").textContent = "📐 Dachmasse"; $("#w-dach").title = "Zuerst aufs Haus zuschneiden – dann erkennt die Seite die Dachflächen";
    return;
  }
  $("#w-dach").title = "Automatisch erkannte Dachflächen und Gebäudemasse ein-/ausblenden";
  $("#w-dach").textContent = "📐 erkenne Dach …";
  const swiss = api(`/api/auftraege/${gewaehlt}/sonnendach`).catch(() => null);
  const info = api(`/api/auftraege/${gewaehlt}`).catch(() => null);
  setTimeout(async () => {
    const [sd, a] = await Promise.all([swiss, info]);
    const w = a?.dachwahl;
    dachWahl = w && JSON.stringify(w.zuschnitt) === angewandt && (w.an?.length || w.aus?.length) ? { an: w.an || [], aus: w.aus || [] } : null;
    if (lauf !== dachLauf) return;
    try { dachDaten = dachRechnen(sd); } catch (e) { console.error(e); dachDaten = null; }
    if (lauf !== dachLauf) return;
    dachZeichnen();
    // erste Auswahl dieses Zuschnitts einmal speichern (für DACHFLAECHEN.txt im PV*SOL-Paket)
    if (dachDaten?.quelle?.sonnendach && JSON.stringify(w?.zuschnitt) !== angewandt) dachWahlSpeichern();
  }, 50);
}
// ---------------- Dachflächen aus Sonnendach (BFE) aufs Drohnenmodell legen (seit 31.12.2026) ----------------
// Die API liefert je Dachfläche den Umriss (2D, Ost/Nord), Neigung, Ausrichtung und Eignung aus sonnendach.ch. Die
// Seite sucht die Verschiebung (±6 m, Lage-Ungenauigkeit von Drohnen-GPS und Umrechnung), bei der die Höhen des
// Drohnenmodells innerhalb der Umrisse am besten auf je einer Ebene mit der Sonnendach-Neigung liegen (±15 cm). Daraus
// kommt die Höhe jeder Fläche. Vorausgewählt für die Belegung: ab 2 m², nicht steiler als 60°, Sonnendach-Eignung
// nicht «gering» und keine Terrasse/kein Balkon (= flach, und neben dem Umriss steigt auf ≥ 15 % des Randes eine Wand ≥ 2 m an).
// Von Hand an-/abwählen (Klick aufs Dach oder in die Liste); gespeichert im Auftrag («dachwahl»), für alle sichtbar.
function hoehenRaster(tri) {
  const S = 0.33, summe = new Map(), key = (x, z) => (Math.floor(x / S) + 30000) * 65536 + Math.floor(z / S) + 30000;
  for (const t of tri) {
    if (t.n.y < 0.17) continue;                             // Wände nicht mitteln
    const L = Math.max(t.a.distanceTo(t.b), t.a.distanceTo(t.c), t.b.distanceTo(t.c)), k = Math.max(1, Math.ceil(L / (S * 0.7)));
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k - i; j++) {
      const s = i / k, r = j / k, x = t.a.x + s * (t.b.x - t.a.x) + r * (t.c.x - t.a.x), z = t.a.z + s * (t.b.z - t.a.z) + r * (t.c.z - t.a.z);
      const y = t.a.y + s * (t.b.y - t.a.y) + r * (t.c.y - t.a.y), q = summe.get(key(x, z));
      if (q) { q[0] += y; q[1]++; } else summe.set(key(x, z), [y, 1]);
    }
  }
  const hoch = new Map(); for (const [k, [y, c]] of summe) hoch.set(k, y / c);
  return (x, z) => hoch.get(key(x, z));
}
const imPoly2 = (x, z, p) => { let d = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j];
  if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) d = !d; } return d; };
function sonnendachEinpassen(sd, tri, bodenBei) {
  const H = hoehenRaster(tri), D = Math.PI / 180;
  const fls = sd.flaechen.map((f) => {
    const az = (((f.ausrichtung + 180) % 360) + 360) % 360, ng = f.neigung * D;   // Sonnendach: 0 = Süd, −90 = Ost
    const n = new THREE.Vector3(Math.sin(ng) * Math.sin(az * D), Math.cos(ng), -Math.sin(ng) * Math.cos(az * D));
    let p2 = f.umriss.map(([o, nn]) => [o + versatz.x, -nn + versatz.z]);
    let fl2 = 0; for (let i = 0; i < p2.length; i++) { const a = p2[i], b = p2[(i + 1) % p2.length]; fl2 += a[0] * b[1] - b[0] * a[1]; }
    if (fl2 < 0) p2 = p2.reverse();                          // gegen den Uhrzeigersinn (x, z)
    return { roh: f, n, p2, az, probe: [] };
  });
  // Stichproben in den Umrissen (zusammen höchstens ~6000)
  const gesF = fls.reduce((x, fl) => x + Math.max(fl.roh.f, 1), 0), a = Math.max(0.35, Math.sqrt(gesF / 6000));
  for (const fl of fls) {
    const xs = fl.p2.map((p) => p[0]), zs = fl.p2.map((p) => p[1]);
    for (let x = Math.min(...xs) + a / 2; x < Math.max(...xs); x += a) for (let z = Math.min(...zs) + a / 2; z < Math.max(...zs); z += a)
      if (imPoly2(x, z, fl.p2)) fl.probe.push([x, z, (fl.n.x * x + fl.n.z * z) / fl.n.y]);
    if (!fl.probe.length) { const x = xs.reduce((s, v) => s + v, 0) / xs.length, z = zs.reduce((s, v) => s + v, 0) / zs.length; fl.probe.push([x, z, (fl.n.x * x + fl.n.z * z) / fl.n.y]); }
  }
  const alleProben = fls.reduce((x, fl) => x + fl.probe.length, 0), puffer = new Float64Array(alleProben);
  // c = Höhe der Ebene im Nullpunkt; y(x, z) = c − (n.x·x + n.z·z) / n.y. Je Fläche das dichteste 30-cm-Fenster der c-Werte.
  const bewerten = (dx, dz, mitFlaechen) => {
    let treffer = 0; const je = [];
    for (const fl of fls) {
      const k0 = (fl.n.x * dx + fl.n.z * dz) / fl.n.y; let n = 0;
      for (const [x, z, k] of fl.probe) { const h = H(x + dx, z + dz); if (h !== undefined) puffer[n++] = h + k + k0; }
      if (!n) { je.push({ c: null, t: 0 }); continue; }
      const d = puffer.subarray(0, n).sort();
      let best = 0, bc = d[n >> 1];
      for (let i = 0, j = 0; i < n; i++) { while (d[j] < d[i] - 0.3) j++; if (i - j + 1 > best) { best = i - j + 1; bc = (d[i] + d[j]) / 2; } }
      treffer += best; if (mitFlaechen) je.push({ c: bc, t: best / fl.probe.length });
    }
    return { dx, dz, treffer: treffer / alleProben, je };
  };
  let bestW = null; const alle = [];
  for (let dx = -6; dx <= 6.001; dx += 0.5) for (let dz = -6; dz <= 6.001; dz += 0.5) { const w = bewerten(dx, dz); alle.push(w.treffer); if (!bestW || w.treffer > bestW.treffer) bestW = w; }
  const grob = bestW;
  for (let dx = grob.dx - 0.5; dx <= grob.dx + 0.501; dx += 0.1) for (let dz = grob.dz - 0.5; dz <= grob.dz + 0.501; dz += 0.1) { const w = bewerten(dx, dz); if (w.treffer > bestW.treffer) bestW = w; }
  alle.sort((x, y) => x - y); bestW.typisch = alle[alle.length >> 1];
  console.debug("Sonnendach einpassen", JSON.stringify({ dx: bestW.dx, dz: bestW.dz, treffer: bestW.treffer, typisch: bestW.typisch }));
  if (bestW.treffer < 0.3) return { passtNicht: bestW };
  const { dx, dz } = bestW, je = bewerten(dx, dz, true).je;
  const flaechen = fls.map((fl, i) => {
    const { c, t } = je[i]; if (c == null) return null;
    const n = fl.n, yBei = (x, z) => c - (n.x * x + n.z * z) / n.y;
    const p2w = fl.p2.map(([x, z]) => [x + dx, z + dz]);
    const roh = p2w.map(([x, z]) => new THREE.Vector3(x, yBei(x, z), z));
    const heben = n.clone().multiplyScalar(0.06), [u, v] = ebenenAchsen(n);
    const umriss2 = roh.map((p) => [p.dot(u), p.dot(v)]);
    let fl2 = 0; for (let k = 0; k < umriss2.length; k++) { const A = umriss2[k], B = umriss2[(k + 1) % umriss2.length]; fl2 += A[0] * B[1] - B[0] * A[1]; }
    if (fl2 < 0) { umriss2.reverse(); roh.reverse(); }
    const r = kleinstesRechteck(huelle2d(umriss2)), [e0, e1, e2] = r.ecken;
    const s1 = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]), s2 = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
    let umfang = 0; for (let k = 0; k < umriss2.length; k++) { const A = umriss2[k], B = umriss2[(k + 1) % umriss2.length]; umfang += Math.hypot(B[0] - A[0], B[1] - A[1]); }
    // Terrasse/Balkon: 1 m ausserhalb jeder Kante ist das Modell ≥ 2 m höher als die Fläche (Hauswand darüber)
    let wand = 0, rand = 0;
    for (let k = 0; k < p2w.length; k++) {
      const A = p2w[k], B = p2w[(k + 1) % p2w.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.2) continue;
      const ox = (B[1] - A[1]) / L, oz = -(B[0] - A[0]) / L;  // nach aussen (Umriss gegen den Uhrzeigersinn in x/z → rechts)
      for (let s = 0.25; s < L; s += 0.5) {
        const x = A[0] + (B[0] - A[0]) * s / L, z = A[1] + (B[1] - A[1]) * s / L, sx = imPoly2(x + ox, z + oz, p2w) ? -1 : 1;
        const h = H(x + sx * ox, z + sx * oz); if (h === undefined) continue;
        rand++; if (h - yBei(x, z) > 2) wand++;
      }
    }
    const hs = roh.map((p) => p.y - bodenBei(p.x, p.z)).sort((x, y) => x - y);
    const mitte = roh.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(roh.length);
    const f = fl.roh.f, neigung = fl.roh.neigung, wandAnteil = rand ? wand / rand : 0;
    const grund = f < 2 ? "unter 2 m²" : t < 0.15 ? "passt nicht zum Drohnenmodell (umgebaut?)" : neigung < 10 && wandAnteil >= 0.15 ? "Terrasse/Balkon (Hauswand daneben)"
      : neigung > 60 ? "steiler als 60°" : fl.roh.klasse === 1 ? "Sonnendach: Eignung gering" : "";
    return { id: fl.roh.id, egid: fl.roh.egid, klasse: fl.roh.klasse, ertrag: fl.roh.ertrag, ebene: { n, d: -n.dot(mitte) }, f, umfang,
      roh, umriss: roh.map((p) => p.clone().add(heben)), umriss2, laenge: Math.max(s1, s2), breite: Math.min(s1, s2), neigung, azimut: fl.az,
      unten: hs[0], oben: hs.at(-1), mitte: mitte.clone().add(heben), passt: t, grund, auto: !grund };
  }).filter(Boolean).sort((x, y) => (y.auto - x.auto) || (y.f - x.f));
  if (!flaechen.length) return { passtNicht: bestW };
  const pts = flaechen.filter((fl) => fl.f >= 2).flatMap((fl) => fl.roh.map((p) => [p.x, p.z]));
  const traufe = flaechen.filter((fl) => fl.auto && fl.f > 8 && fl.neigung > 10).map((fl) => fl.unten);
  return { boden: bodenBei(0, 0), bodenBei, flaechen, rechteck: pts.length > 2 ? kleinstesRechteck(huelle2d(pts)) : null,
    first: Math.max(...flaechen.map((fl) => fl.oben)), traufe: traufe.length ? Math.min(...traufe) : null,
    quelle: { name: sd.quelle, sonnendach: true, ost: Math.round(dx * 10) / 10 || 0, nord: Math.round(-dz * 10) / 10 || 0, treffer: bestW.treffer } };
}
function gelaende(tri) {
  // 1. Boden als (schräge) Ebene: tiefster Punkt je 3-m-Zelle, Ebene robust durch diese Punkte (Hanglage!)
  const tief = new Map();
  for (const t of tri) { const k = Math.floor(t.m.x / 3) + "," + Math.floor(t.m.z / 3); const q = tief.get(k); if (!q || t.m.y < q.y) tief.set(k, t.m); }
  const gp = [...tief.values()]; let g = { a: 0, b: 0, c: Math.min(...gp.map((p) => p.y)) };
  const hoeheUeber = (p) => p.y - (g.a * p.x + g.b * p.z + g.c);
  for (let r = 0, lim = [99, 3, 1.5, 0.8, 0.5]; r < lim.length; r++) {
    const nutz = r ? gp.filter((p) => Math.abs(hoeheUeber(p)) < lim[r]) : gp;
    if (nutz.length < 4) break;
    // kleinste Quadrate y = a x + b z + c
    let sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0; const N = nutz.length;
    for (const p of nutz) { sx += p.x; sz += p.z; sy += p.y; sxx += p.x * p.x; szz += p.z * p.z; sxz += p.x * p.z; sxy += p.x * p.y; szy += p.z * p.y; }
    const A = [[sxx, sxz, sx], [sxz, szz, sz], [sx, sz, N]], B = [sxy, szy, sy];
    const det = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const D = det(A); if (Math.abs(D) < 1e-9) break;
    const sp = (i) => A.map((z, j) => z.map((w, k) => (k === i ? B[j] : w)));
    const neu = { a: det(sp(0)) / D, b: det(sp(1)) / D, c: det(sp(2)) / D };
    if (Math.hypot(neu.a, neu.b) > 0.6) break;              // steiler als ~31°: kein Gelände, lieber flach lassen
    g = neu;
    // Ebene nach unten ziehen: Bodenpunkte sollen darauf, nicht darunter liegen
    if (r === 0) { const tiefer = gp.map(hoeheUeber).sort((x, y) => x - y); g.c += tiefer[Math.floor(tiefer.length * 0.1)]; }
  }
  return g;
}
function dachRechnen(sd) {
  // Dreiecke im Zuschnitt sammeln (Weltkoordinaten, y = oben)
  const tri = [];                                           // {a,b,c,m,n,f}
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  modell.updateMatrixWorld(true);
  modell.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
      va.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
      vb.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
      vc.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
      const m = new THREE.Vector3().add(va).add(vb).add(vc).divideScalar(3);
      if (!imSchnitt(m)) continue;
      const nn = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va));
      const f = nn.length() / 2; if (f < 1e-6) continue;
      nn.normalize(); if (nn.y < 0) nn.negate();
      tri.push({ a: va.clone(), b: vb.clone(), c: vc.clone(), m, n: nn, f });
    }
  });
  if (tri.length < 50) return null;
  const g = gelaende(tri), hoeheUeber = (p) => p.y - (g.a * p.x + g.b * p.z + g.c), bodenBei = (x, z) => g.a * x + g.b * z + g.c;
  let swissFehl = null;
  if (sd?.flaechen?.length) {                               // zuerst die Dachflächen von Sonnendach
    const r = sonnendachEinpassen(sd, tri, bodenBei);
    if (r && !r.passtNicht) return r;
    swissFehl = r?.passtNicht || { treffer: 0 };
  }
  // 2. Kandidaten: mind. 2.2 m über dem Gelände, nicht steiler als 65°
  const kand = tri.filter((t) => hoeheUeber(t.m) > 2.2 && t.n.y > 0.42);
  // 3. Raster 0.5 m von oben: je Zelle mittlere Normale und wie einheitlich sie ist (Bäume/Kanten = unruhig)
  const Z = 0.5, zellen = new Map();
  for (const t of kand) {
    const i = Math.floor(t.m.x / Z), j = Math.floor(t.m.z / Z), k = i + "," + j;
    let c = zellen.get(k); if (!c) zellen.set(k, (c = { i, j, k, tri: [], n: new THREE.Vector3(), p: new THREE.Vector3(), f: 0 }));
    c.tri.push(t); c.n.addScaledVector(t.n, t.f); c.p.addScaledVector(t.m, t.f); c.f += t.f;
  }
  for (const c of zellen.values()) { c.ruhe = c.n.length() / c.f; c.n.normalize(); c.p.divideScalar(c.f); }
  const ruhig = [...zellen.values()].filter((c) => c.ruhe > 0.93 && c.f > 0.05).sort((x, y) => y.ruhe - x.ruhe);
  // 4. Flächen wachsen lassen: Nachbarzelle gehört dazu, wenn ihre Normale < 10° von der Flächennormale abweicht
  //    und ihr Mittelpunkt < 15 cm (+2 cm je m Abstand für leicht verzogene Dächer) von der Flächenebene liegt.
  const WINKEL = Math.cos(THREE.MathUtils.degToRad(10)), region = new Map(), flaechen = [];
  for (const s of ruhig) {
    if (region.has(s.k)) continue;
    const fl = { zellen: [s], n: s.n.clone().multiplyScalar(s.f), p: s.p.clone().multiplyScalar(s.f), f: s.f };
    region.set(s.k, fl);
    const rand = [s];
    while (rand.length) {
      const c = rand.pop();
      const nf = fl.n.clone().normalize(), pf = fl.p.clone().divideScalar(fl.f);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const q = zellen.get((c.i + di) + "," + (c.j + dj));
        if (!q || region.has(q.k) || q.ruhe <= 0.93) continue;
        if (q.n.dot(nf) < WINKEL) continue;
        const abst = Math.abs(nf.dot(new THREE.Vector3().subVectors(q.p, pf)));
        if (abst > 0.15 + 0.02 * q.p.distanceTo(pf)) continue;
        region.set(q.k, fl); fl.zellen.push(q); fl.n.addScaledVector(q.n, q.f); fl.p.addScaledVector(q.p, q.f); fl.f += q.f;
        rand.push(q);
      }
    }
    if (fl.f >= 3) flaechen.push(fl);
  }
  // 5. Löcher (unruhige Zellen innerhalb einer Fläche, z. B. Dachfenster-Ränder) nicht nachfüllen – aber
  //    Teile derselben Ebene, die nur durch eine schmale Lücke getrennt sind, zusammenlegen (Lücke ≤ 1 m).
  // Ebene je Fläche: Ausgleichsebene; bei schmalen Streifen (Ausgleich kippt) die mittlere Normale. Unebenes (Bäume) weg.
  const ebeneVon = (ts) => {
    const nm = ts.reduce((s, t) => s.addScaledVector(t.n, t.f), new THREE.Vector3()).normalize();
    const pm = ts.reduce((s, t) => s.addScaledVector(t.m, t.f), new THREE.Vector3()).divideScalar(ts.reduce((x, t) => x + t.f, 0));
    let e = ebeneFit(ts);
    if (!e || e.n.dot(nm) < Math.cos(THREE.MathUtils.degToRad(12))) e = { n: nm, d: -nm.dot(pm) };
    let q = 0, w = 0; for (const t of ts) { const a = e.n.dot(t.m) + e.d; q += t.f * a * a; w += t.f; }
    e.rms = Math.sqrt(q / w); return e;
  };
  let liste = flaechen.map((fl) => { const ts = fl.zellen.flatMap((c) => c.tri); return { tri: ts, ebene: ebeneVon(ts), zk: new Set(fl.zellen.map((c) => c.k)), f: ts.reduce((x, t) => x + t.f, 0) }; })
    .filter((fl) => fl.ebene.rms < 0.12);
  const nah = (A, Bz) => { for (const k of A.zk) { const [i, j] = k.split(",").map(Number); for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) if (Bz.zk.has((i + di) + "," + (j + dj))) return true; } return false; };
  for (let geaendert = true; geaendert;) {
    geaendert = false;
    for (let x = 0; x < liste.length && !geaendert; x++) for (let y = x + 1; y < liste.length && !geaendert; y++) {
      const A = liste[x], Bf = liste[y];
      if (A.ebene.n.dot(Bf.ebene.n) < Math.cos(THREE.MathUtils.degToRad(7))) continue;
      const mb = Bf.tri.reduce((s, t) => s.addScaledVector(t.m, t.f), new THREE.Vector3()).divideScalar(Bf.f);
      if (Math.abs(A.ebene.n.dot(mb) + A.ebene.d) > 0.3) continue;
      if (!nah(A, Bf)) continue;
      const ts = A.tri.concat(Bf.tri);
      liste[x] = { tri: ts, ebene: ebeneVon(ts), zk: new Set([...A.zk, ...Bf.zk]), f: A.f + Bf.f };
      liste.splice(y, 1); geaendert = true;
    }
  }
  const boden = g.c;                                        // nur für Anzeige/Höhenbezug
  const fls = liste.filter((fl) => fl.f >= 3);
  if (!fls.length) return { boden, flaechen: [] };
  fls.forEach((fl) => {
    const n = fl.ebene.n;
    fl.neigung = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, n.y)));
    fl.azimut = (THREE.MathUtils.radToDeg(Math.atan2(n.x, -n.z)) + 360) % 360;
    const hs = fl.tri.flatMap((t) => [t.a, t.b, t.c].map(hoeheUeber)).sort((x, y) => x - y);
    fl.unten = hs[Math.floor(hs.length * 0.02)]; fl.oben = hs[Math.floor(hs.length * 0.98)];
    fl.mitte = fl.tri.reduce((x, t) => x.addScaledVector(t.m, t.f), new THREE.Vector3()).divideScalar(fl.f);
    const um = umriss(fl.tri, fl.ebene); fl.umriss = um.pkt; fl.umriss2 = um.p2; fl.f = um.f; fl.laenge = um.laenge; fl.breite = um.breite;   // Fläche = gerader Umriss
  });
  fls.sort((x, y) => y.f - x.f);
  const pts = fls.flatMap((fl) => fl.tri.flatMap((t) => [[t.a.x, t.a.z], [t.b.x, t.b.z], [t.c.x, t.c.z]]));
  const rechteckG = kleinstesRechteck(huelle2d(pts));
  const first = Math.max(...fls.map((fl) => fl.oben));
  const traufe = fls.filter((fl) => fl.f > 8 && fl.neigung > 10).map((fl) => fl.unten);
  return { boden, bodenBei, flaechen: fls, rechteck: rechteckG, first, traufe: traufe.length ? Math.min(...traufe) : null,
    swissFehl, swissLeer: !sd?.flaechen?.length, sdFehler: sd?.fehler };
}
function ebeneFit(ts) {
  const m = new THREE.Vector3(); let g = 0;
  for (const t of ts) { m.addScaledVector(t.m, t.f); g += t.f; }
  m.divideScalar(g);
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const t of ts) { const x = t.m.x - m.x, y = t.m.y - m.y, z = t.m.z - m.z; xx += t.f * x * x; xy += t.f * x * y; xz += t.f * x * z; yy += t.f * y * y; yz += t.f * y * z; zz += t.f * z * z; }
  // Normale = Kreuzprodukt der Zeilen mit dem grössten Betrag (kleinster Eigenwert, Methode nach Eberly)
  const dx = yy * zz - yz * yz, dy = xx * zz - xz * xz, dz = xx * yy - xy * xy;
  let n;
  if (dx >= dy && dx >= dz) n = new THREE.Vector3(dx, xz * yz - xy * zz, xy * yz - xz * yy);
  else if (dy >= dz) n = new THREE.Vector3(xz * yz - xy * zz, dy, xy * xz - yz * xx);
  else n = new THREE.Vector3(xy * yz - xz * yy, xy * xz - yz * xx, dz);
  if (n.length() < 1e-9) return null;
  n.normalize(); if (n.y < 0) n.negate();
  return { n, d: -n.dot(m) };
}
function ebenenAchsen(n) {
  const u = new THREE.Vector3(0, 1, 0).cross(n); if (u.length() < 1e-3) u.set(1, 0, 0); u.normalize();
  return [u, new THREE.Vector3().crossVectors(n, u).normalize()];
}
function stuecke(ts, n) {                                    // zusammenhängende Teile über ein 0.5-m-Raster in der Ebene
  const [u, v] = ebenenAchsen(n), Z = 0.5, zellen = new Map();
  ts.forEach((t) => { const k = Math.floor(t.m.dot(u) / Z) + "," + Math.floor(t.m.dot(v) / Z); (zellen.get(k) || zellen.set(k, []).get(k)).push(t); });
  const besucht = new Set(), teile = [];
  for (const k of zellen.keys()) {
    if (besucht.has(k)) continue;
    const teil = [], stapel = [k]; besucht.add(k);
    while (stapel.length) {
      const q = stapel.pop(); teil.push(...zellen.get(q));
      const [i, j] = q.split(",").map(Number);
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const nk = (i + di) + "," + (j + dj);
        if (zellen.has(nk) && !besucht.has(nk)) { besucht.add(nk); stapel.push(nk); }
      }
    }
    teile.push(teil);
  }
  return teile;
}
function huelle2d(p) {                                     // konvexe Hülle (Andrew)
  const q = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const kreuz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const unten = [], oben = [];
  for (const x of q) { while (unten.length >= 2 && kreuz(unten.at(-2), unten.at(-1), x) <= 0) unten.pop(); unten.push(x); }
  for (const x of q.reverse()) { while (oben.length >= 2 && kreuz(oben.at(-2), oben.at(-1), x) <= 0) oben.pop(); oben.push(x); }
  return unten.slice(0, -1).concat(oben.slice(0, -1));
}
function kleinstesRechteck(h) {                            // über alle Hüllkanten drehen
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], w = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(w), s = Math.sin(w);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of h) { const x = p[0] * c + p[1] * s, y = -p[0] * s + p[1] * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const f = (x1 - x0) * (y1 - y0);
    if (!best || f < best.f) best = { f, ecken: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x * c - y * s, x * s + y * c]) };
  }
  return best;
}
function umriss(ts, ebene) {                               // gerader Umriss in der Ebene → {pkt: 3D-Punkte, p2, f}
  // Fläche auf 25-cm-Raster in der Ebene legen, Löcher schliessen, Fransen weg, Rand verfolgen,
  // vereinfachen (Douglas-Peucker ab 30 cm, bei grossen Flächen mehr) und Kanten auf die Hauptrichtung rechtwinklig ausrichten.
  const n = ebene.n, o = -ebene.d + Math.min(0.3, 0.05 + 2 * (ebene.rms || 0)), Z = 0.25;   // knapp über Bewuchs/Kies
  let [u, v] = ebenenAchsen(n);
  {                                                        // Raster nach der Fläche ausrichten (kleinstes Rechteck)
    const r = kleinstesRechteck(huelle2d(ts.map((t) => [t.m.dot(u), t.m.dot(v)])));
    const w = Math.atan2(r.ecken[1][1] - r.ecken[0][1], r.ecken[1][0] - r.ecken[0][0]), c = Math.cos(w), si = Math.sin(w);
    [u, v] = [u.clone().multiplyScalar(c).addScaledVector(v, si), v.clone().multiplyScalar(c).addScaledVector(u, -si)];
  }
  const flach = n.y > Math.cos(THREE.MathUtils.degToRad(10));
  const zu3d = ([x, y]) => new THREE.Vector3().addScaledVector(u, x).addScaledVector(v, y).addScaledVector(n, o);
  const p2 = ts.flatMap((t) => [t.a, t.b, t.c, t.m]).map((p) => [p.dot(u), p.dot(v)]);
  const hull = huelle2d(p2);
  const ergebnis = (poly) => { let f = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; f += a[0] * b[1] - b[0] * a[1]; }
    if (f < 0) poly.reverse();
    const r = kleinstesRechteck(huelle2d(poly)), [e0, e1, e2] = r.ecken;
    const s1 = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]), s2 = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
    return { p2: poly, pkt: poly.map(zu3d), f: Math.abs(f) / 2, laenge: Math.max(s1, s2), breite: Math.min(s1, s2) }; };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p2) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const R = 3, W = Math.ceil((x1 - x0) / Z) + 2 * R + 1, H = Math.ceil((y1 - y0) / Z) + 2 * R + 1;
  if (W * H > 4e6) return ergebnis(hull);
  const X = (x) => Math.floor((x - x0) / Z) + R, Y = (y) => Math.floor((y - y0) / Z) + R;
  let g = new Uint8Array(W * H);
  for (const t of ts) {                                    // Dreieck abtasten (Ecken, Kantenmitten, Mitte, Viertel)
    const a = [t.a.dot(u), t.a.dot(v)], b = [t.b.dot(u), t.b.dot(v)], c = [t.c.dot(u), t.c.dot(v)];
    const k = Math.max(1, Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1])) / (Z * 0.7)));
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k - i; j++) {
      const s = i / k, r = j / k, x = a[0] + s * (b[0] - a[0]) + r * (c[0] - a[0]), y = a[1] + s * (b[1] - a[1]) + r * (c[1] - a[1]);
      g[Y(y) * W + X(x)] = 1;
    }
  }
  const morph = (q, rad, dehnen) => { const z = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let val = dehnen ? 0 : 1;
      for (let dy = -rad; dy <= rad && val === (dehnen ? 0 : 1); dy++) for (let dx = -rad; dx <= rad; dx++) {
        const xx = x + dx, yy = y + dy, w = xx >= 0 && yy >= 0 && xx < W && yy < H ? q[yy * W + xx] : 0;
        if (dehnen && w) { val = 1; break; } if (!dehnen && !w) { val = 0; break; }
      }
      z[y * W + x] = val;
    } return z; };
  g = morph(morph(g, 2, true), 2, false);                  // schliessen: Löcher und Risse zu
  const fRoh = ts.reduce((x, t) => x + t.f, 0), gross = Math.sqrt(fRoh);   // Glättung wächst mit der Fläche
  const rOeff = Math.max(1, Math.min(4, Math.round(gross * 0.12 / Z)));
  g = morph(morph(g, rOeff, false), rOeff, true);          // öffnen: Fransen und Ausläufer (Pflanzen, Geländer) weg
  // grösster zusammenhängender Teil
  const lab = new Int32Array(W * H); let best = 0, bestN = 0, nr = 0;
  for (let s = 0; s < W * H; s++) {
    if (!g[s] || lab[s]) continue;
    nr++; let cnt = 0; const st = [s]; lab[s] = nr;
    while (st.length) { const q = st.pop(); cnt++; const x = q % W, y = (q / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy, w = yy * W + xx;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && g[w] && !lab[w]) { lab[w] = nr; st.push(w); } } }
    if (cnt > bestN) { bestN = cnt; best = nr; }
  }
  if (bestN < 8) return ergebnis(hull);
  // Randkanten (gegen den Uhrzeigersinn um jede Zelle), zu Schleifen verketten
  const naechste = new Map(), key = (x, y) => x + "," + y;
  const voll = (x, y) => x >= 0 && y >= 0 && x < W && y < H && lab[y * W + x] === best;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!voll(x, y)) continue;
    if (!voll(x, y - 1)) naechste.set(key(x, y), [x + 1, y]);
    if (!voll(x + 1, y)) naechste.set(key(x + 1, y), [x + 1, y + 1]);
    if (!voll(x, y + 1)) naechste.set(key(x + 1, y + 1), [x, y + 1]);
    if (!voll(x - 1, y)) naechste.set(key(x, y + 1), [x, y]);
  }
  let ring = [];
  for (const [k0] of naechste) {                           // längste Schleife = Aussenrand
    const r = [], gesehen = new Set(); let k = k0;
    while (naechste.has(k) && !gesehen.has(k)) { gesehen.add(k); const [x, y] = k.split(",").map(Number); r.push([x, y]); const nx = naechste.get(k); k = key(nx[0], nx[1]); }
    if (r.length > ring.length) ring = r;
    if (ring.length > naechste.size / 2) break;
  }
  if (ring.length < 4) return ergebnis(hull);
  let poly = ring.map(([x, y]) => [x0 + (x - R) * Z, y0 + (y - R) * Z]);
  if (flach) {                                             // Flachdach: nur rechte Winkel, kleine Stufen weg
    const tolR = Math.max(0.5, gross * 0.05);
    const kollinear = (q) => q.filter((p, i) => { const a = q[(i - 1 + q.length) % q.length], b = q[(i + 1) % q.length];
      return !((Math.abs(a[0] - p[0]) < 1e-6 && Math.abs(b[0] - p[0]) < 1e-6) || (Math.abs(a[1] - p[1]) < 1e-6 && Math.abs(b[1] - p[1]) < 1e-6)); });
    let q = kollinear(poly);
    const len = (i) => { const a = q[i], b = q[(i + 1) % q.length]; return Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]); };
    for (let schutz = 0; q.length > 4 && schutz < 2000; schutz++) {
      let k = -1, kl = tolR;
      for (let i = 0; i < q.length; i++) { const l = len(i); if (l < kl) { kl = l; k = i; } }
      if (k < 0) break;
      const N = q.length, im1 = (k - 1 + N) % N, i1 = (k + 1) % N, i2 = (k + 2) % N;
      const ax = Math.abs(q[i1][0] - q[k][0]) > 1e-6 ? 0 : 1;          // Achse, entlang der die kurze Kante läuft
      if (len(im1) < len(i1)) { q[im1] = ax === 0 ? [q[i1][0], q[im1][1]] : [q[im1][0], q[i1][1]]; }
      else { q[i2] = ax === 0 ? [q[k][0], q[i2][1]] : [q[i2][0], q[k][1]]; }
      q = q.filter((_, i) => i !== k && i !== i1);
      q = kollinear(q);
    }
    const fq = ergebnis(q);
    if (q.length >= 4 && fq.f > bestN * Z * Z * 0.75 && fq.f < bestN * Z * Z * 1.3) return fq;
  }
  // Douglas-Peucker (geschlossen: an den zwei entferntesten Punkten aufteilen)
  const dp = (pts, tol) => { if (pts.length < 3) return pts; const a = pts[0], b = pts.at(-1), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    let im = 0, dm = 0; for (let i = 1; i < pts.length - 1; i++) { const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i][1]) - (a[0] - pts[i][0]) * (b[1] - a[1])) / L; if (d > dm) { dm = d; im = i; } }
    return dm > tol ? dp(pts.slice(0, im + 1), tol).slice(0, -1).concat(dp(pts.slice(im), tol)) : [a, b]; };
  let ia = 0, ib = 0, dmax = 0;
  for (let i = 0; i < poly.length; i += 3) { const d = Math.hypot(poly[i][0] - poly[0][0], poly[i][1] - poly[0][1]); if (d > dmax) { dmax = d; ib = i; } }
  const tol = Math.max(0.3, gross * 0.035), teil1 = dp(poly.slice(ia, ib + 1), tol), teil2 = dp(poly.slice(ib).concat([poly[0]]), tol);
  poly = teil1.slice(0, -1).concat(teil2.slice(0, -1));
  if (poly.length < 3) return ergebnis(hull);
  // Hauptrichtung = längste Kanten (gewichtet), modulo 90°
  let sx = 0, sy = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), w = Math.atan2(b[1] - a[1], b[0] - a[0]) * 4;
    sx += L * L * Math.cos(w); sy += L * L * Math.sin(w); }
  const th = Math.atan2(sy, sx) / 4;
  // jede Kante als Gerade (Richtung, Punkt); nahe an der Hauptrichtung → einrasten
  let kanten = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let w = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const k = Math.round((w - th) / (Math.PI / 2)), rest = w - th - k * Math.PI / 2;
    const fest = Math.abs(rest) < THREE.MathUtils.degToRad(25);
    if (fest) w = th + k * Math.PI / 2;
    kanten.push({ w, k: fest ? ((k % 4) + 4) % 4 : null, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L, a, b });
  }
  // aufeinanderfolgende Kanten gleicher Richtung mit kleinem Versatz zusammenlegen
  for (let geaendert = true; geaendert && kanten.length > 3;) {
    geaendert = false;
    for (let i = 0; i < kanten.length; i++) {
      const A = kanten[i], B = kanten[(i + 1) % kanten.length];
      if (A.k === null || A.k !== B.k) continue;
      const nx = -Math.sin(A.w), ny = Math.cos(A.w), vers = (B.m[0] - A.m[0]) * nx + (B.m[1] - A.m[1]) * ny;
      if (Math.abs(vers) > 0.6) continue;
      const L = A.L + B.L, m = [(A.m[0] * A.L + B.m[0] * B.L) / L, (A.m[1] * A.L + B.m[1] * B.L) / L];
      kanten.splice(i, 1, { ...A, m, L, b: B.b }); kanten.splice((i + 1) % (kanten.length), 1);
      geaendert = true; break;
    }
  }
  // Ecken = Schnitt benachbarter Geraden; parallel (Stufe) → Querstück einfügen
  const neu = [];
  const proj = (p, K) => { const dx = Math.cos(K.w), dy = Math.sin(K.w), s = (p[0] - K.m[0]) * dx + (p[1] - K.m[1]) * dy; return [K.m[0] + s * dx, K.m[1] + s * dy]; };
  for (let i = 0; i < kanten.length; i++) {
    const A = kanten[i], B = kanten[(i + 1) % kanten.length];
    const d1 = [Math.cos(A.w), Math.sin(A.w)], d2 = [Math.cos(B.w), Math.sin(B.w)], kr = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(kr) < 0.17) { neu.push(proj(A.b, A), proj(A.b, B)); continue; }
    const t = ((B.m[0] - A.m[0]) * d2[1] - (B.m[1] - A.m[1]) * d2[0]) / kr;
    neu.push([A.m[0] + t * d1[0], A.m[1] + t * d1[1]]);
  }
  for (let i = 0; neu.length > 4 && i < neu.length;) {     // Mini-Kanten (< 40 cm) weg
    const a = neu[i], b = neu[(i + 1) % neu.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.4) neu.splice((i + 1) % neu.length, 1); else i++;
  }
  const fertig = ergebnis(neu);
  // Plausibilität: Fläche muss zur Rasterfläche passen, sonst die vereinfachte Linie ohne Einrasten
  const rasterF = bestN * Z * Z;
  if (!(fertig.f > rasterF * 0.7 && fertig.f < rasterF * 1.35)) { console.debug("Umriss: Einrasten verworfen", fertig.f, rasterF); return ergebnis(poly); }
  return fertig;
}
let dachWahl = null, dachWahlTimer = null;                 // gespeicherte Abweichungen {an: [ids], aus: [ids]} für diesen Zuschnitt
const MODUL = 1.95;                                         // m² je Modul (ca. 1.72 × 1.13 m)
function dachZeichnen() {
  const d = dachDaten;
  entsorgen(dachObjekte, dachEtiketten); dachObjekte = []; dachEtiketten = [];
  if (!d || !d.flaechen.length) { $("#w-dach").textContent = "📐 kein Dach erkannt"; return; }
  const wahl = !!d.quelle?.sonnendach;
  if (wahl) for (const fl of d.flaechen) fl.gewaehlt = dachWahl?.an?.includes(fl.id) ? true : dachWahl?.aus?.includes(fl.id) ? false : fl.auto;
  else for (const fl of d.flaechen) fl.gewaehlt = true;
  let farbNr = 0;
  d.flaechen.forEach((fl, i) => {
    fl.nr = fl.nr || (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + (i % 26));   // A … Z, AA …
    fl.farbe = fl.gewaehlt ? DACH_FARBEN[farbNr++ % DACH_FARBEN.length] : 0x8a8f98;
    const pos = [];
    for (const [p, q, r] of THREE.ShapeUtils.triangulateShape(fl.umriss2.map(([x, y]) => new THREE.Vector2(x, y)), []))
      pos.push(...fl.umriss[p].toArray(), ...fl.umriss[q].toArray(), ...fl.umriss[r].toArray());
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: fl.farbe, transparent: true, opacity: fl.gewaehlt ? 0.42 : 0.12, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false }));
    mesh.renderOrder = 5; mesh.userData.fl = fl; szene.add(mesh); dachObjekte.push(mesh);
    const l = linie(fl.umriss, fl.farbe, true); l.material.depthTest = true; if (!fl.gewaehlt) { l.material.transparent = true; l.material.opacity = 0.5; } dachObjekte.push(l);
    if (fl.gewaehlt && fl.f >= 8 && farbNr <= 14) dachEtiketten.push(etikett(`<b>${fl.nr} · ${m(fl.f, 1)} m²</b><small>${m(fl.laenge, 1)} × ${m(fl.breite, 1)} m · ${ausrichtung(fl)}</small>`, fl.mitte, "dach"));
  });
  if (d.rechteck) {
    const ecken = d.rechteck.ecken.map(([x, z]) => new THREE.Vector3(x, (d.bodenBei ? d.bodenBei(x, z) : d.boden) + 0.05, z));
    dachObjekte.push(linie(ecken, 0xffffff, true));
    for (let i = 0; i < 2; i++) {
      const a = ecken[i], b = ecken[i + 1];
      dachEtiketten.push(etikett(`${m(a.distanceTo(b))} m`, a.clone().add(b).multiplyScalar(0.5), "kante"));
    }
  }
  const gew = d.flaechen.filter((fl) => fl.gewaehlt);
  const total = gew.reduce((x, fl) => x + fl.f, 0);
  const sued = gew.filter((fl) => fl.azimut > 90 && fl.azimut < 270 && fl.neigung > 5).reduce((x, fl) => x + fl.f, 0);
  const flachF = gew.filter((fl) => fl.neigung < 3).reduce((x, fl) => x + fl.f, 0);
  // grobe Modulzahl: 50 cm Randabstand ringsum; Flachdach aufgeständert (Ost/West) braucht ~2.8 m² je Modul, Schrägdach ~2.15 m²
  const module = gew.reduce((x, fl) => x + Math.max(0, fl.f - (fl.umfang || 0) * 0.5) / (fl.neigung < 10 ? 2.8 : 2.15), 0);
  const seiten = d.rechteck ? d.rechteck.ecken.slice(0, 3).map((p, i, q) => i ? Math.hypot(p[0] - q[i - 1][0], p[1] - q[i - 1][1]) : 0).slice(1).sort((a, b) => b - a) : null;
  const q = d.quelle, herkunft = q
    ? `<b>Dachflächen aus Sonnendach</b> (BFE), Höhe aus dem Drohnenmodell (eingepasst ${m(q.ost, 1)} m Ost, ${m(q.nord, 1)} m Nord, ${m(q.treffer * 100, 0)} % Übereinstimmung).
       <b>Für die Belegung anklicken</b> (im Modell oder in der Liste) – vorausgewählt: ab 2 m², keine Terrassen/Balkone, nicht steiler als 60°, Eignung nicht «gering».
       ${dachWahl ? `<button class="dach-auto" id="dach-auto">Auswahl zurücksetzen</button>` : ""}<br>`
    : `<b>Automatisch erkannt</b> aus dem Drohnenmodell${d.sdFehler ? ` (Sonnendach: ${esc(d.sdFehler)})` : d.swissFehl ? ` (Sonnendach passt hier nicht: ${m((d.swissFehl.treffer || 0) * 100, 0)} % Übereinstimmung – Haus neu oder umgebaut?)` : d.swissLeer ? " (keine Sonnendach-Fläche im Zuschnitt)" : ""} – Richtwerte, bitte mit «Dachfläche» nachmessen:<br>`;
  $("#dach-liste").innerHTML = `<div class="dach-kopf">${herkunft}
      ${seiten ? `Gebäude ca. <b>${m(seiten[0], 1)} × ${m(seiten[1], 1)} m</b> · ` : ""}Firsthöhe <b>${m(d.first, 1)} m</b>${d.traufe != null ? ` · Traufhöhe <b>${m(d.traufe, 1)} m</b>` : ""}
      · ${wahl ? "gewählt" : "Dachfläche total"} <b>${m(total, 1)} m²</b>${sued > 0 ? `, davon Richtung Süd (O über S bis W) <b>${m(sued, 1)} m²</b>` : ""}${flachF > 0 ? `, flach <b>${m(flachF, 1)} m²</b>` : ""}
      ${wahl && total ? `· Platz für grob <b>${m(Math.floor(module), 0)} Module</b> <span class="leise" title="50 cm Randabstand, Flachdach Ost/West aufgeständert ~2.8 m² je Modul, Schrägdach ~2.15 m² – ohne Hindernisse (Lüftungen, Oblichter, Kamine)">(à ${m(MODUL, 2)} m², ohne Hindernisse)</span>` : ""}</div>
    <table><thead><tr>${wahl ? "<th></th>" : ""}<th></th><th>Fläche</th><th>Länge × Breite</th><th>Neigung</th><th>Ausrichtung</th><th>Höhe über Boden</th>${wahl ? "<th>Hinweis</th>" : ""}</tr></thead><tbody>
    ${d.flaechen.filter((fl) => !wahl || fl.f >= 2 || fl.gewaehlt).map((fl) => `<tr data-id="${fl.id ?? ""}" class="${wahl ? "wahl" : ""} ${fl.gewaehlt ? "" : "aus"}">
      ${wahl ? `<td><input type="checkbox" ${fl.gewaehlt ? "checked" : ""} aria-label="Fläche ${fl.nr} für die Belegung"></td>` : ""}
      <td><i style="background:#${fl.farbe.toString(16).padStart(6, "0")}"></i>${fl.nr}</td>
      <td>${m(fl.f, 1)} m²</td><td>${m(fl.laenge, 1)} × ${m(fl.breite, 1)} m</td><td>${m(fl.neigung, 0)}°</td><td>${fl.neigung < 3 ? "flach" : `${richtung(fl.azimut)} ${m(fl.azimut, 0)}°`}</td><td>${m(fl.unten, 1)} – ${m(fl.oben, 1)} m</td>
      ${wahl ? `<td class="leise">${esc(fl.grund || "")}</td>` : ""}</tr>`).join("")}
    </tbody></table>${wahl ? `<p class="leise">Kleinstflächen unter 2 m² sind ausgeblendet. Die gewählten Flächen (mit Ecken) kommen als DACHFLAECHEN.txt ins zugeschnittene PV*SOL-Paket.</p>` : ""}`;
  dachSichtbarSetzen(dachSichtbar);
}
function dachUmschalten(fl) {
  if (!dachDaten?.quelle?.sonnendach || fl.id == null) return;
  const an = new Set(dachWahl?.an || []), aus = new Set(dachWahl?.aus || []), neu = !fl.gewaehlt;
  an.delete(fl.id); aus.delete(fl.id);
  if (neu !== fl.auto) (neu ? an : aus).add(fl.id);
  dachWahl = an.size || aus.size ? { an: [...an], aus: [...aus] } : null;
  dachZeichnen();
  clearTimeout(dachWahlTimer);
  dachWahlTimer = setTimeout(dachWahlSpeichern, 500);
}
async function dachWahlSpeichern() {
  const d = dachDaten; if (!d?.quelle?.sonnendach || !gewaehlt) return;
  const flaechen = d.flaechen.filter((fl) => fl.gewaehlt).map((fl) => ({ id: fl.id, nr: fl.nr, f: fl.f, laenge: fl.laenge, breite: fl.breite, neigung: fl.neigung,
    richtung: fl.neigung < 3 ? "flach" : `${richtung(fl.azimut)} ${Math.round(fl.azimut)}°`,
    ecken: fl.roh.map((p) => [p.x - versatz.x, -(p.z - versatz.z), p.y - versatz.y]) }));
  const body = dachWahl ? { ...dachWahl, flaechen } : { an: [], aus: [], flaechen };
  try { await api(`/api/auftraege/${gewaehlt}/dachwahl`, { method: "PUT", body: JSON.stringify(body) }); }
  catch (e) { console.error(e); $("#w-dach").title = "Auswahl konnte nicht gespeichert werden: " + (e.message || e); }
}
$("#dach-liste").addEventListener("click", (e) => {
  if (e.target.id === "dach-auto") { dachWahl = null; dachZeichnen(); dachWahlSpeichern(); return; }
  const tr = e.target.closest("tr.wahl"); if (!tr || !dachDaten) return;
  const fl = dachDaten.flaechen.find((x) => String(x.id) === tr.dataset.id); if (fl) dachUmschalten(fl);
});
// Klick (nicht Ziehen) auf eine Dachfläche im Modell schaltet sie an/aus – nur wenn kein Messen/Zuschneiden läuft
let dachUnten = null;
canvas.addEventListener("pointerdown", (e) => { dachUnten = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener("pointerup", (e) => {
  if (messModus || schnittModus || !dachSichtbar || !dachDaten?.quelle?.sonnendach || !dachUnten || e.button !== 0) return;
  if (Math.hypot(e.clientX - dachUnten.x, e.clientY - dachUnten.y) > 5) return;
  const r = canvas.getBoundingClientRect();
  strahl.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), kamera);
  const h = strahl.intersectObjects(dachObjekte.filter((o) => o.isMesh && o.userData.fl), false)[0];
  if (h) dachUmschalten(h.object.userData.fl);
});
const ausrichtung = (fl) => fl.neigung < 3 ? "flach" : `${m(fl.neigung, 0)}° · ${richtung(fl.azimut)} ${m(fl.azimut, 0)}°`;
function dachSichtbarSetzen(an) {
  dachSichtbar = an;
  dachObjekte.forEach((o) => { o.visible = an; });
  dachEtiketten.forEach((e) => { e.el.hidden = !an; });
  $("#dach-liste").hidden = !an || !dachDaten?.flaechen.length;
  if (dachDaten?.flaechen.length) $("#w-dach").textContent = an ? "📐 Dachmasse aus" : "📐 Dachmasse ein";
}
$("#w-dach").onclick = () => {
  if (!schnittWelt) { if (!schnittModus) schnittModusSetzen(true); return; }   // ohne Zuschnitt: Zuschneiden starten
  if (dachDaten?.flaechen.length) dachSichtbarSetzen(!dachSichtbar);
};

// ---------------- 3D-Modell auf die Grundfläche zuschneiden ----------------
// Gespeichert wird das Polygon in Modell-Koordinaten (Ost, Nord in Metern, wie modell.obj) – für alle sichtbar; der
// Server schneidet daraus im Hintergrund das PV*SOL-Paket zu. Im Browser: Clipping-Ebenen (Polygon ist konvex).
renderer.localClippingEnabled = true;
let schnittModus = false, schnittStart = null, schnittWelt = null, versatz = new THREE.Vector3();
const zuWelt = ([o, n]) => new THREE.Vector3(o + versatz.x, 0, -n + versatz.z);
const zuModell = (v) => [v.x - versatz.x, -(v.z - versatz.z)];
function imSchnitt(p) {
  if (!schnittWelt) return true;
  let drin = false;
  for (let i = 0, j = schnittWelt.length - 1; i < schnittWelt.length; j = i++) {
    const a = schnittWelt[i], b = schnittWelt[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) drin = !drin;
  }
  return drin;
}
let angewandt = "null", schnittSpeichert = false;
function schnittAnwenden(poly) {
  angewandt = JSON.stringify(poly || null);
  schnittWelt = poly ? poly.map(zuWelt) : null;
  let ebenen = [];
  if (schnittWelt) {
    const mitte = schnittWelt.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(schnittWelt.length);
    ebenen = schnittWelt.map((a, i) => {
      const b = schnittWelt[(i + 1) % schnittWelt.length];
      const n = new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize();
      const e = new THREE.Plane().setFromNormalAndCoplanarPoint(n, a);
      if (e.distanceToPoint(mitte) < 0) e.negate();            // Normale nach innen: aussen wird weggeschnitten
      return e;
    });
  }
  modell?.traverse((o) => { if (o.isMesh) { o.material.clippingPlanes = ebenen; o.material.needsUpdate = true; } });
  $("#w-schnitt-weg").hidden = !schnittWelt;
  $("#w-schnitt").textContent = schnittWelt ? "⬚ Zuschnitt ändern" : "⬚ Zuschneiden";
  // Ansicht auf den Zuschnitt (bzw. wieder aufs ganze Gelände) ausrichten
  if (schnittWelt) {
    const xs = schnittWelt.map((v) => v.x), zs = schnittWelt.map((v) => v.z);
    ziel.set((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2);
    radius = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 0.75;
  } else { ziel.set(0, 0, 0); radius = radiusVoll; }
  if (modell && !schnittModus) ansicht(false);
  dachErkennen();
}
// Ablauf: «Zuschneiden» → von oben ein Rechteck aufziehen → verschieben (innen ziehen) und an den Ecken anpassen →
// «✓ Zuschneiden» übernimmt (für alle), «Abbrechen» verwirft. Ein bestehender Zuschnitt erscheint als Startrechteck.
let rechteck = null, griff = null;   // Bildschirm-Pixel: Mitte cx/cy, Breite w, Höhe h, Drehung a (Bogenmass)
function rechteckEcken(r) {          // lo, ro, ru, lu im Uhrzeigersinn
  const c = Math.cos(r.a), s = Math.sin(r.a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const x = (u * r.w) / 2, y = (v * r.h) / 2;
    return [r.cx + x * c - y * s, r.cy + x * s + y * c];
  });
}
const rEl = $("#schnitt-rechteck");
function rechteckZeigen() {
  rEl.hidden = !rechteck;
  if (rechteck) Object.assign(rEl.style, { left: rechteck.cx - rechteck.w / 2 + "px", top: rechteck.cy - rechteck.h / 2 + "px",
    width: rechteck.w + "px", height: rechteck.h + "px", transform: `rotate(${rechteck.a}rad)` });
  $("#s-ok").disabled = !rechteck;
  $("#s-text").textContent = rechteck ? `Verschieben (innen ziehen), Ecken anpassen, mit dem runden Griff drehen${rechteck.a ? ` (${Math.round(((rechteck.a * 180) / Math.PI + 360) % 360)}°)` : ""} – dann übernehmen` : "Von oben: Rechteck um das Haus aufziehen";
}
function schnittModusSetzen(an) {
  schnittModus = an;
  if (an && messModus) modusSetzen(messModus);
  $("#w-schnitt").classList.toggle("an", an);
  steuerung.enabled = !an;
  canvas.style.cursor = an ? "crosshair" : "";
  $("#schnitt-leiste").hidden = !an;
  rechteck = null; griff = null;
  if (an) {
    ziel.set(0, 0, 0); radius = radiusVoll;                  // ganzes Gelände von oben
    ansicht(true); steuerung.update();
    if (schnittWelt) {                                       // bestehenden Zuschnitt als Startrechteck
      const q = schnittWelt.map((v) => bildschirm(new THREE.Vector3(v.x, 0, v.z)));
      if (q.length === 4) {
        rechteck = { cx: q.reduce((s, p) => s + p.x, 0) / 4, cy: q.reduce((s, p) => s + p.y, 0) / 4,
          w: Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y), h: Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y),
          a: Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) };
      }
    }
    dachLauf++; dachWeg();
    // beim Bearbeiten das ganze Gelände zeigen, damit man das Rechteck sinnvoll verschieben kann
    modell?.traverse((o) => { if (o.isMesh) { o.material.clippingPlanes = []; o.material.needsUpdate = true; } });
  } else if (modell) schnittAnwenden(JSON.parse(angewandt));   // Abbrechen: bisherigen Zuschnitt wieder zeigen
  rechteckZeigen();
}
$("#w-schnitt").onclick = () => schnittModusSetzen(!schnittModus);
$("#s-abbrechen").onclick = () => schnittModusSetzen(false);
$("#w-schnitt-weg").onclick = async () => {
  if (!confirm("Zuschnitt für dieses Modell aufheben (für alle)?")) return;
  await api(`/api/auftraege/${gewaehlt}/zuschnitt`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ polygon: null }) });
  schnittAnwenden(null); ladeAuftraege();
};
addEventListener("keydown", (e) => {
  if (!schnittModus) return;
  if (e.key === "Escape") schnittModusSetzen(false);
  if (e.key === "Enter" && rechteck) $("#s-ok").click();
});
const bodenEbene = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function aufBoden(x, y) {
  const r = canvas.getBoundingClientRect();
  strahl.setFromCamera(new THREE.Vector2((x / r.width) * 2 - 1, -(y / r.height) * 2 + 1), kamera);
  return strahl.ray.intersectPlane(bodenEbene, new THREE.Vector3());
}
const lokal = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
// neues Rechteck auf der Fläche aufziehen
canvas.addEventListener("pointerdown", (e) => {
  if (!schnittModus || e.button !== 0) return;
  const p = lokal(e);
  griff = { art: "neu", start: p };
  rechteck = { x: p.x, y: p.y, w: 0, h: 0 };
  canvas.setPointerCapture(e.pointerId);
});
// bestehendes Rechteck: innen = verschieben, Ecke = Grösse
rEl.addEventListener("pointerdown", (e) => {
  if (!schnittModus || !rechteck) return;
  e.stopPropagation(); e.preventDefault();
  griff = { art: e.target.dataset.ecke || (e.target.dataset.drehen ? "drehen" : "schieben"), start: lokal(e), vorher: { ...rechteck } };
  rEl.setPointerCapture(e.pointerId);
});
function ziehen(e) {
  if (!schnittModus || !griff) return;
  const p = lokal(e), d = { x: p.x - griff.start.x, y: p.y - griff.start.y }, v = griff.vorher;
  if (griff.art === "neu") {
    rechteck = { cx: (p.x + griff.start.x) / 2, cy: (p.y + griff.start.y) / 2, w: Math.abs(d.x), h: Math.abs(d.y), a: 0 };
  } else if (griff.art === "schieben") rechteck = { ...v, cx: v.cx + d.x, cy: v.cy + d.y };
  else if (griff.art === "drehen") {
    let a = Math.atan2(p.y - v.cy, p.x - v.cx) + Math.PI / 2;
    const raster = Math.PI / 36;                                 // auf 5° einrasten (Shift = frei)
    if (!e.shiftKey) a = Math.round(a / raster) * raster;
    rechteck = { ...v, a };
  } else {
    // Ecke ziehen, gegenüberliegende Ecke bleibt stehen (im gedrehten Rahmen rechnen)
    const c = Math.cos(v.a), s = Math.sin(v.a);
    const su = griff.art.includes("l") ? -1 : 1, sv = griff.art.includes("o") ? -1 : 1;
    const fest = [(-su * v.w) / 2, (-sv * v.h) / 2];                       // gegenüber, lokal
    const rel = [p.x - v.cx, p.y - v.cy], neu = [rel[0] * c + rel[1] * s, -rel[0] * s + rel[1] * c];
    const w = Math.max(10, Math.abs(neu[0] - fest[0])), h = Math.max(10, Math.abs(neu[1] - fest[1]));
    const m = [(neu[0] + fest[0]) / 2, (neu[1] + fest[1]) / 2];
    rechteck = { ...v, w, h, cx: v.cx + m[0] * c - m[1] * s, cy: v.cy + m[0] * s + m[1] * c };
  }
  rechteckZeigen();
}
canvas.addEventListener("pointermove", ziehen);
rEl.addEventListener("pointermove", ziehen);
function loslassen() {
  if (!griff) return;
  griff = null;
  if (rechteck && (rechteck.w < 10 || rechteck.h < 10)) rechteck = null;
  rechteckZeigen();
}
canvas.addEventListener("pointerup", loslassen);
rEl.addEventListener("pointerup", loslassen);
$("#s-ok").onclick = async () => {
  if (!rechteck) return;
  const ecken = rechteckEcken(rechteck).map(([a, b]) => aufBoden(a, b));
  if (ecken.some((v) => !v)) return;
  const poly = ecken.map(zuModell).map(([o, n]) => [Math.round(o * 100) / 100, Math.round(n * 100) / 100]);
  schnittModusSetzen(false);
  schnittAnwenden(poly);
  schnittSpeichert = true;
  try {
    await api(`/api/auftraege/${gewaehlt}/zuschnitt`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ polygon: poly }) });
  } catch (err) { alert("Zuschnitt nicht gespeichert: " + err.message); }
  schnittSpeichert = false;
  ladeAuftraege();
};

// Reiter 3D / Draufsicht / Protokoll
document.querySelectorAll(".reiter button").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".reiter button").forEach((x) => x.classList.toggle("aktiv", x === b));
  for (const r of ["3d", "ortho", "log"]) $("#r-" + r).hidden = r !== b.dataset.reiter;
});

function zeigenKnoepfe(a) {
  const e = a.ergebnis || {}, mbx = (n) => `<small>${(e[n] / 1e6).toFixed(0)} MB</small>`;
  const url = (n) => `/api/auftraege/${a.id}/ergebnis/${n}?laden=1`;
  $("#v-laden-knoepfe").innerHTML = [
    e["pvsol-zuschnitt.zip"] ? `<a class="pvsol" href="${url("pvsol-zuschnitt.zip")}" title="Nur die zugeschnittene Grundfläche${a.zuschnitt_info ? " – " + esc(a.zuschnitt_info) : ""}">⬇ PV*SOL, zugeschnitten ${mbx("pvsol-zuschnitt.zip")}</a>`
      : a.zuschnitt_status === "rechnet" ? `<span class="knopf-wartet">PV*SOL-Zuschnitt wird erstellt …</span>`
      : a.zuschnitt_status === "fehler" ? `<span class="knopf-wartet">Zuschnitt fehlgeschlagen: ${esc(a.zuschnitt_info || "")}</span>` : "",
    e["pvsol.zip"] ? `<a class="${e["pvsol-zuschnitt.zip"] ? "" : "pvsol"}" href="${url("pvsol.zip")}" title="OBJ + MTL + JPG-Texturen, Meter, Z oben – für PV*SOL premium, SketchUp, Blender">⬇ ${e["pvsol-zuschnitt.zip"] ? "PV*SOL, ganzes Gelände" : "Für PV*SOL (OBJ, ZIP)"} ${mbx("pvsol.zip")}</a>` : "",
    e["modell.glb"] ? `<a href="${url("modell.glb")}" title="glTF binär (meshopt, WebP) – Browser, Blender, three.js">⬇ 3D-Modell (GLB) ${mbx("modell.glb")}</a>` : "",
    e["ortho.jpg"] ? `<a href="${url("ortho.jpg")}">⬇ Draufsicht (JPG) ${mbx("ortho.jpg")}</a>` : "",
  ].join("");
}
async function zeigen(a) {
  gewaehlt = a.id;
  $("#v-titel").textContent = a.name;
  const z = [a.bilder ? `<span>Fotos <b>${a.bilder}</b> (${a.bilder_mb} MB)</span>` : "", `<span>Qualität <b>${QUAL[a.qualitaet] || a.qualitaet}</b></span>`];
  if (a.dauer) z.push(`<span>Rechenzeit <b>${dauer(a.dauer)}</b></span>`);
  if (a.solar?.anteil != null) z.push(`<span title="Anteil des Hausverbrauchs während der Rechenzeit, den die Solaranlage gedeckt hat">☀️ Solarstrom <b>${a.solar.anteil} %</b></span>`);
  else if (a.solar?.offen) z.push(`<span>☀️ Solarstrom <b>wird berechnet</b></span>`);
  const kwh = a.solar?.kwh ?? a.strom?.kwh;
  if (kwh != null) z.push(`<span title="Gemessen an der Messsteckdose des Render-PCs während der Rechenzeit">⚡ Strom <b>${kwh < 1 ? kwh.toFixed(2) : kwh.toFixed(1)} kWh</b>${a.solar?.solar_kwh != null ? ` (☀️ ${a.solar.solar_kwh.toFixed(2)} kWh)` : a.status === "laeuft" ? " bisher" : ""}</span>`);
  if (a.ergebnis?.["modell.glb"]) z.push(`<span>3D-Modell <b>${(a.ergebnis["modell.glb"] / 1e6).toFixed(0)} MB</b></span>`);
  $("#v-zahlen").innerHTML = z.join("");
  zeigenKnoepfe(a);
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
    const sonne = (a.solar?.anteil != null ? ` · ☀️ ${a.solar.anteil} % Solarstrom` : "") + (a.solar?.kwh != null ? ` · ⚡ ${a.solar.kwh.toFixed(2)} kWh` : "");
    return `<div class="auftrag${a.id === gewaehlt ? " gewaehlt" : ""}" data-id="${a.id}">
      <div><span class="a-name">${esc(a.name)}</span><span class="status s-${a.status}">${STATUS[a.status] || a.status}</span>
        <div class="a-meta">${datum(a.erstellt)} · ${a.bilder ? a.bilder + " Fotos · " : ""}${QUAL[a.qualitaet] || ""}${zeit}${sonne}</div>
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

let zuletztStand = null;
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
      if (geladen === a.id && !schnittSpeichert && JSON.stringify(a.zuschnitt || null) !== angewandt) schnittAnwenden(a.zuschnitt || null);
      const stand = JSON.stringify([a.zuschnitt_status, a.ergebnis]);
      if (geladen === a.id && stand !== zuletztStand) { zuletztStand = stand; zeigenKnoepfe(a); }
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
    !d.render ? "hat sich noch nie gemeldet" : online ? (a ? "rechnet" : d.render_bereit === false ? "⚠ Arbeitsordner (SSD) nicht verfügbar" : "bereit, wartet auf Arbeit") : `offline seit ${dauer(d.render_alter)}`,
    "render", a ? `<span>Auftrag <b>${esc(a.name)}</b>${a.gestartet_von || a.von ? ` von <b>${esc(a.gestartet_von || a.von)}</b>` : ""}</span>` : "");
  rechner($("#sys-nuc"), d.nuc, true, "Ablage und Webseite", "nuc");
  weckerZeigen(d.wecker, online);
}
// Wake-on-LAN (3dach-wecker auf dem NUC): Knopf «einschalten», Zustand, Ausschalten nach dem Rendern
let weckenGeklickt = 0;
function weckerZeigen(w, online) {
  const el = $("#sys-wecker");
  el.hidden = !w;
  if (!w) return;
  const wartet = auftraege.some((x) => x.status === "wartet" || x.status === "laeuft");
  let html;
  if (online) {
    html = w.aus_in != null
      ? `<span>⚡ Schaltet sich in <b>${Math.max(1, Math.round(w.aus_in / 60))} min</b> aus, wenn kein Auftrag kommt.</span>`
      : `<span>⚡ Bleibt an, solange gerechnet wird; danach 20 min Pause, dann aus.</span>`;
  } else if (w.zustand === "wird geweckt" || Date.now() / 1000 - weckenGeklickt < 30) {
    html = `<span class="w-laeuft">⏳ Render-PC wird eingeschaltet …${w.versuche ? ` (Versuch ${w.versuche})` : ""} – dauert etwa 1½ Minuten.</span>`;
  } else if (w.zustand === "fährt herunter") {
    html = `<span>⚡ Render-PC fährt herunter.</span>`;
  } else {
    html = `<button id="w-an">⚡ Render-PC einschalten</button>
      <span class="w-info">${wartet ? "" : "Startet sonst automatisch, sobald ein Auftrag wartet."}</span>`;
  }
  if (w.meldung) html += `<span class="w-meldung">${esc(w.meldung)}</span>`;
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}
document.addEventListener("click", async (e) => {
  if (e.target.id !== "w-an") return;
  e.target.disabled = true;
  weckenGeklickt = Date.now() / 1000;
  try { await api("/api/render/wecken", { method: "POST" }); } catch (err) { alert("Einschalten fehlgeschlagen: " + err.message); weckenGeklickt = 0; }
  ladeSystem();
});

ladeAuftraege(); ladeSystem();
setInterval(ladeAuftraege, 3000);
setInterval(ladeSystem, 3000);
