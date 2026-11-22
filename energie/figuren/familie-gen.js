// Familie für das homi-Haus: drei Kinder im Stil von Patricks Heldenzeichnung (held.png).
// Gleiche Machart wie der Held: Blick nach rechts (3/4-Ansicht), dunkle Kontur, Schatten links, Licht rechts oben,
// 7 Bildpunkte je Szenenpixel. Die Beine zeichnet die Szene selbst (Gehzyklus wie beim Helden), hier nur Oberkörper,
// Rock und Werkzeug. Jede Figur ist ein Streifen mit Posen nebeneinander.
// Erzeugen: familie-gen.html im Browser öffnen (oder per Puppeteer, siehe README), PNGs nach energie/www/.
const P = 7;                       // Bildpunkte je Szenenpixel (wie held.png: 196 px / 28)
const K = "#2a1810";               // Kontur
const HAUT = ["#f7caa2", "#d9966a", "#ffe4c8"], HAUT_H = ["#e2ac84", "#c07e56", "#f2c29a"];

// ---------- Werkzeug: Formen mit Kontur und Zellschattierung ----------
function leinwand(def) {
  const c = document.createElement("canvas");
  c.width = Math.round((def.x1 - def.x0) * P); c.height = Math.round(def.oben * P);
  const g = c.getContext("2d"); g.setTransform(P, 0, 0, P, -def.x0 * P, def.oben * P);
  return [c, g];
}
function kopie(g) { const o = document.createElement("canvas"); o.width = g.canvas.width; o.height = g.canvas.height; const q = o.getContext("2d"); q.setTransform(g.getTransform()); return q; }
function aufsetzen(g, q, op = "source-over") { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = op; g.drawImage(q.canvas, 0, 0); g.restore(); }
// Form = Funktion (ctx, farbe, wachsen): malt sich in einer Farbe, um «wachsen» Einheiten dicker (für die Kontur)
const ell = (cx, cy, rx, ry, rot = 0) => (q, c, w) => { q.beginPath(); q.ellipse(cx, cy, rx + w, ry + w, rot, 0, Math.PI * 2); q.fillStyle = c; q.fill(); };
function rund(pts, r = .6) {          // Vieleck mit abgerundeten Ecken
  return (q, c, w) => {
    q.beginPath(); const n = pts.length;
    const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    q.moveTo(...m(pts[n - 1], pts[0]));
    for (let i = 0; i < n; i++) q.arcTo(pts[i][0], pts[i][1], ...m(pts[i], pts[(i + 1) % n]), r);
    q.closePath(); q.fillStyle = c; q.fill();
    if (w > 0) { q.lineWidth = w * 2; q.lineJoin = "round"; q.strokeStyle = c; q.stroke(); }
  };
}
function glatt(pts) {                  // weiche geschlossene Kurve durch die Kantenmitten
  return (q, c, w) => {
    q.beginPath(); const n = pts.length;
    const m = i => [(pts[i % n][0] + pts[(i + 1) % n][0]) / 2, (pts[i % n][1] + pts[(i + 1) % n][1]) / 2];
    q.moveTo(...m(n - 1));
    for (let i = 0; i < n; i++) q.quadraticCurveTo(pts[i][0], pts[i][1], ...m(i));
    q.closePath(); q.fillStyle = c; q.fill();
    if (w > 0) { q.lineWidth = w * 2; q.lineJoin = "round"; q.strokeStyle = c; q.stroke(); }
  };
}
const glied = (pts, r) => (q, c, w) => {   // Arm, Stiel: dicke Linie mit runden Enden
  q.beginPath(); q.moveTo(...pts[0]);
  if (pts.length === 3) q.quadraticCurveTo(...pts[1], ...pts[2]); else for (const p of pts.slice(1)) q.lineTo(...p);
  q.lineCap = "round"; q.lineJoin = "round"; q.lineWidth = (r + w) * 2; q.strokeStyle = c; q.stroke();
};
function sichel(q, form, farbe, dx, dy) {   // Form minus verschobene Form → Schatten- oder Lichtkante
  const r = kopie(q); form(r, farbe, 0);
  r.globalCompositeOperation = "destination-out"; r.translate(dx, dy); form(r, "#000", 0);
  aufsetzen(q, r, "source-atop");
}
// Teil zeichnen: Kontur aussen, Grundfarbe, Licht oben rechts, Schatten links; optional Muster darauf
function teil(g, form, [grund, schatten, licht], { s = .75, h = .35, lw = .3, muster = null, kontur = K } = {}) {
  if (lw) form(g, kontur, lw);
  const q = kopie(g); form(q, grund, 0);
  if (muster) { const m = kopie(q); muster(m); aufsetzen(q, m, "source-atop"); }
  if (licht) sichel(q, form, licht, -h, h);
  if (schatten) sichel(q, form, schatten, s, -s * .15);
  aufsetzen(g, q);
}
function strich(g, pts, c, b = .2) { g.beginPath(); g.moveTo(...pts[0]); if (pts.length === 3) g.quadraticCurveTo(...pts[1], ...pts[2]); else for (const p of pts.slice(1)) g.lineTo(...p); g.strokeStyle = c; g.lineWidth = b; g.lineCap = "round"; g.lineJoin = "round"; g.stroke(); }
function punkt(g, x, y, r, c) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = c; g.fill(); }

// ---------- Gesicht (wie beim Helden: grosse Augen, offenes Lachen, Bäckchen) ----------
function gesicht(g, k, o = {}) {
  const { cx, cy, rx } = k, f = rx / 3.3, iris = o.iris || "#3a78c8", zu = o.zu, wimpern = o.wimpern, mund = o.mund || "lachen";
  const ex = [cx + .7 * f, cx + 2.25 * f], ey = cy - .15 * f;
  const aug = [[.58 * f, .74 * f], [.4 * f, .68 * f]];
  for (let i = 0; i < 2; i++) {
    const [ax, ay] = aug[i];
    if (zu) { strich(g, [[ex[i] - ax, ey + .1], [ex[i], ey - .5 * f], [ex[i] + ax, ey + .1]], K, .24); continue; }
    g.beginPath(); g.ellipse(ex[i], ey, ax, ay, 0, 0, 7); g.fillStyle = "#ffffff"; g.fill();
    g.save(); g.clip();
    punkt(g, ex[i] + ax * .35, ey + .1 * f, ay * .62, iris);
    punkt(g, ex[i] + ax * .42, ey + .15 * f, ay * .3, "#140a06");
    g.restore();
    punkt(g, ex[i] + ax * .12, ey - .12 * f, ay * .16, "#ffffff");
    g.beginPath(); g.ellipse(ex[i], ey, ax, ay, 0, Math.PI * 1.02, Math.PI * 1.98); g.strokeStyle = K; g.lineWidth = .26; g.stroke();   // Lidstrich
    g.beginPath(); g.ellipse(ex[i], ey, ax, ay, 0, Math.PI * .15, Math.PI * .85); g.strokeStyle = "#c08a6a"; g.lineWidth = .14; g.stroke();
    if (wimpern) { strich(g, [[ex[i] + ax * .7, ey - ay * .65], [ex[i] + ax * 1.25, ey - ay * 1.05]], K, .18); strich(g, [[ex[i] + ax * .2, ey - ay * .95], [ex[i] + ax * .45, ey - ay * 1.45]], K, .18); }
  }
  if (o.brauen) for (let i = 0; i < 2; i++) strich(g, [[ex[i] - .45 * f, ey - 1.1 * f + (o.boese ? (i ? .05 : -.05) : 0)], [ex[i] + .45 * f, ey - 1.25 * f + (o.boese ? .35 : 0)]], o.brauen, .28);
  g.fillStyle = "rgba(255,110,120,.36)"; g.beginPath(); g.ellipse(cx + .1 * f, cy + 1.2 * f, .7 * f, .45 * f, 0, 0, 7); g.fill();
  g.beginPath(); g.ellipse(cx + 2.75 * f, cy + 1.15 * f, .35 * f, .35 * f, 0, 0, 7); g.fill();
  if (o.sommersprossen) for (const [fx, fy] of [[-.4, .85], [.15, .7], [.55, 1.05], [-.05, 1.3], [2.35, .9], [2.7, 1.2]]) punkt(g, cx + fx * f, cy + fy * f, .11, "#c0643a");
  teil(g, ell(cx + rx - .05, cy + .7 * f, .45 * f, .5 * f), HAUT, { s: .25, h: .12, lw: .2 });   // Nase
  const m0 = [cx + .5 * f, cy + 1.55 * f], m1 = [cx + 2.45 * f, cy + 1.4 * f], mm = (m0[0] + m1[0]) / 2;
  if (mund === "lachen" || mund === "ruf") {
    const tief = (mund === "ruf" ? 1.8 : 1.25) * f;
    const pfad = () => { g.beginPath(); g.moveTo(...m0); g.quadraticCurveTo(mm, m0[1] + tief * 1.4, ...m1); g.closePath(); };
    pfad(); g.fillStyle = "#7a2420"; g.fill(); g.save(); g.clip();
    g.fillStyle = "#ffffff"; g.fillRect(m0[0], m1[1] - .3, 3, .48 * f + .1);
    if (o.zahnluecke) { g.fillStyle = "#7a2420"; g.fillRect(mm - .1, m1[1] - .3, .24, .7); }
    g.fillStyle = "#e86a6a"; g.beginPath(); g.ellipse(mm + .1, m0[1] + tief * .95, .6 * f, .4 * f, 0, 0, 7); g.fill(); g.restore();
    pfad(); g.strokeStyle = K; g.lineWidth = .2; g.stroke();
  } else if (mund === "grinsen") {
    strich(g, [m0, [mm, cy + 2.15 * f], [m1[0] + .15, cy + 1.15 * f]], K, .24);
    strich(g, [[m1[0] - .05, cy + 1.3 * f], [m1[0] + .3, cy + 1.0 * f]], K, .2);
  }
}
function ohr(g, k, haut = HAUT) { const f = k.rx / 3.3; teil(g, ell(k.cx - k.rx * .4, k.cy + .5 * f, .5 * f, .72 * f), haut, { s: .3, h: .15, lw: .25 }); strich(g, [[k.cx - k.rx * .4 - .05, k.cy + .2], [k.cx - k.rx * .4 + .2, k.cy + .55], [k.cx - k.rx * .4, k.cy + .85]], haut[1], .16); }
function kopf(g, k) { teil(g, ell(k.cx, k.cy, k.rx, k.ry), HAUT, { s: .9, h: .4 }); }

// Axt: Stiel von a nach b, Kopf am Ende b, Schneide quer zum Stiel (Seite +y im Stielsystem = Schwungrichtung)
function axt(g, a, b) {
  teil(g, glied([a, b], .3), ["#c88c4c", "#8a5a2a", "#eab676"], { s: .25, h: .12, lw: .22 });
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  g.save(); g.translate(...b); g.rotate(ang);
  teil(g, (q, c, w) => { q.beginPath(); q.moveTo(-1.5 - w, -.65 - w); q.lineTo(.5 + w, -.65 - w); q.lineTo(.4 + w, .9); q.quadraticCurveTo(1.4 + w, 2.1 + w, .9 + w, 2.6 + w); q.quadraticCurveTo(-.5, 2.25 + w, -2.3 - w, 2.7 + w); q.quadraticCurveTo(-2.5 - w, 1.6, -1.4 - w, .9); q.closePath(); q.fillStyle = c; q.fill(); },
    ["#8a9098", "#5a6068", "#d8e0ea"], { s: .3, h: .25, lw: .24 });
  strich(g, [[-2.1, 2.45], [-.5, 2.15], [.85, 2.4]], "#f4f8ff", .28);   // geschliffene Schneide
  g.restore();
}

// Gemeinsam: Arm aus Schulter, Ellbogen, Hand (Ärmel bis «bis» entlang, Rest Haut)
function arm(g, [s, e, h], stoff, haut, { r = .68, hr = .5, bis = 1, muster = null, buendchen = null } = {}) {
  if (bis >= 1) teil(g, glied([s, e, h], r), stoff, { s: .4, h: .2, muster });
  else {
    teil(g, glied([e, h], r * .8), haut, { s: .3, h: .15 });
    teil(g, glied([s, e], r), stoff, { s: .4, h: .2, muster });
  }
  if (buendchen) teil(g, glied([[h[0] + (e[0] - h[0]) * .22, h[1] + (e[1] - h[1]) * .22], [h[0] + (e[0] - h[0]) * .12, h[1] + (e[1] - h[1]) * .12]], r * 1.02), buendchen, { s: .25, lw: .24 });
  const d = Math.hypot(h[0] - e[0], h[1] - e[1]) || 1;
  teil(g, ell(h[0] + (h[0] - e[0]) / d * hr * .9, h[1] + (h[1] - e[1]) / d * hr * .9, hr, hr * 1.1), haut, { s: .22, h: .12, lw: .26 });
}

// ---------- 1) Der coole Junge: Kappe verkehrt, Hoodie mit Blitz, Kopfhörer um den Hals ----------
const JUNGE = { name: "junge", x0: -7, x1: 8, oben: 23, posen: ["normal", "musik"] };
function junge(g, pose) {
  const k = { cx: .85, cy: -18.3, rx: 2.65, ry: 2.95 };
  const HOOD = ["#f28a2c", "#c4601a", "#ffb870"], HOOD_D = ["#d8721e", "#a84e12", "#f09a48"], JEANS = ["#3d5f9e", "#2a4478", "#6688c8"];
  const HAAR = ["#a8703a", "#7a4c22", "#d4a466"], CAP = ["#e23a3a", "#b02424", "#ff7a6a"], KH = ["#2a2a32", "#16161c", "#4a4a58"];
  arm(g, [[-1.3, -14.0], [-1.9, -12.0], [-1.6, -10.3]], HOOD_D, HAUT_H, { r: .72, buendchen: ["#b85a14", "#8a4210", null] });
  teil(g, rund([[-2.0, -10.4], [2.75, -10.4], [2.9, -8.6], [-2.1, -8.6]], .4), JEANS, { s: .5 });
  strich(g, [[1.0, -10.2], [1.05, -8.8]], "#24386a", .16);
  teil(g, rund([[-2.05, -13.9], [-1.0, -14.75], [2.0, -14.75], [3.05, -13.9], [3.15, -10.0], [-2.25, -10.0]], .8), HOOD, { s: .85, h: .4 });
  teil(g, rund([[-2.25, -10.6], [3.15, -10.6], [3.15, -9.85], [-2.25, -9.85]], .3), HOOD_D, { s: .4, h: .15, lw: .24 });
  strich(g, [[.35, -10.6], [.6, -11.9], [2.6, -11.9], [2.85, -10.6]], "#b0561a", .18);       // Bauchtasche
  strich(g, [[-.6, -13.6], [-.8, -10.8]], "#c86a1e", .14);                                   // Falte
  teil(g, (q, c, w) => { q.beginPath(); q.moveTo(1.75, -13.55); q.lineTo(1.05, -12.65); q.lineTo(1.6, -12.65); q.lineTo(1.2, -11.8); q.lineTo(2.3, -12.95); q.lineTo(1.75, -12.95); q.lineTo(2.2, -13.55); q.closePath(); q.fillStyle = c; q.fill(); if (w) { q.lineWidth = w * 2; q.strokeStyle = c; q.lineJoin = "round"; q.stroke(); } }, ["#ffe14a", "#e0b020", null], { s: .12, lw: .17 });
  teil(g, ell(-.9, -14.75, 1.6, .8), HOOD_D, { s: .45, h: .2 });                          // Kapuze im Nacken
  teil(g, glied([[.75, -15.6], [.8, -14.6]], .65), HAUT_H, { s: .25 });                    // Hals
  if (pose !== "musik") {
    strich(g, [[-.35, -14.9], [1.0, -13.6], [2.55, -14.9]], "#1c1c22", .4);
    teil(g, ell(-.3, -14.85, .5, .66), KH, { s: .2, lw: .2 }); teil(g, ell(2.55, -14.85, .46, .62), KH, { s: .2, lw: .2 });
    punkt(g, 2.55, -14.85, .24, "#ff3a5a");
  }
  strich(g, [[1.35, -14.6], [1.25, -13.2]], "#ffffff", .18); strich(g, [[2.15, -14.6], [2.25, -13.35]], "#ffffff", .18);
  // Kopf
  teil(g, ell(k.cx - .9, k.cy - .2, 2.35, 2.7), HAAR, { s: .45 });
  kopf(g, k);
  gesicht(g, k, pose === "musik" ? { zu: true, mund: "lachen", brauen: HAAR[1] } : { iris: "#6a4a2a", mund: "grinsen", brauen: HAAR[1] });
  teil(g, ell(k.cx - 2.25, k.cy - .1, .6, .9, -.2), HAAR, { s: .3, lw: .22 });
  ohr(g, k);
  const kap = (q, c, w) => { q.beginPath(); q.moveTo(k.cx - 2.8 - w, k.cy - .65); q.bezierCurveTo(k.cx - 2.95 - w, k.cy - 4.1 - w, k.cx + 2.8 + w, k.cy - 4.4 - w, k.cx + 2.85 + w, k.cy - 1.05); q.quadraticCurveTo(k.cx, k.cy - 1.75 + w, k.cx - 2.8 - w, k.cy - .65); q.closePath(); q.fillStyle = c; q.fill(); };
  teil(g, (q, c, w) => { q.beginPath(); q.moveTo(k.cx - 2.4, k.cy - 1.05); q.lineTo(k.cx - 4.7 - w, k.cy - .85); q.quadraticCurveTo(k.cx - 4.95 - w, k.cy - .2 + w, k.cx - 4.35, k.cy - .2 + w); q.lineTo(k.cx - 2.1, k.cy - .4 + w); q.closePath(); q.fillStyle = c; q.fill(); if (w) { q.lineWidth = w * 2; q.strokeStyle = c; q.stroke(); } }, ["#c42c2c", "#901c1c", "#e85050"], { s: .25, lw: .24 });
  teil(g, kap, CAP, { s: .8, h: .35 });
  strich(g, [[k.cx - 2.7, k.cy - 1.0], [k.cx, k.cy - 1.95], [k.cx + 2.75, k.cy - 1.4]], "#901c1c", .28);
  strich(g, [[k.cx - .6, k.cy - 3.7], [k.cx - .2, k.cy - 1.9]], "#b02424", .14); strich(g, [[k.cx + 1.2, k.cy - 3.6], [k.cx + 1.3, k.cy - 1.9]], "#b02424", .14);
  punkt(g, k.cx - .1, k.cy - 3.8, .26, "#b02424");
  teil(g, ell(k.cx + 1.35, k.cy - 1.75, .7, .45), HAAR, { s: .2, lw: .2 });              // Verschluss vorn, Haar schaut raus
  for (const [hx, hy, l] of [[1.9, -1.55, .8], [2.45, -1.4, .85], [1.35, -1.65, .6]])
    teil(g, (q, c, w) => { q.beginPath(); q.moveTo(k.cx + hx - .38 - w, k.cy + hy); q.lineTo(k.cx + hx + .38 + w, k.cy + hy); q.lineTo(k.cx + hx + .18, k.cy + hy + l + w); q.closePath(); q.fillStyle = c; q.fill(); }, HAAR, { s: .1, lw: .18 });
  if (pose === "musik") {
    strich(g, [[k.cx - 1.2, k.cy + .3], [k.cx - 1.1, k.cy - 4.6], [k.cx + 1.4, k.cy - 3.9]], "#1c1c22", .45);
    teil(g, ell(k.cx - 1.15, k.cy + .4, .8, 1.0), KH, { s: .3, lw: .24 }); punkt(g, k.cx - 1.15, k.cy + .4, .38, "#ff3a5a");
  }
  arm(g, [[2.15, -14.0], [2.75, -12.0], [2.8, -10.35]], HOOD, HAUT, { r: .74, buendchen: HOOD_D });
}

// ---------- 2) Das Girly: Pferdeschwanz mit Masche, rosa Shirt mit Herz, Tüllrock ----------
const GIRLY = { name: "girly", x0: -7, x1: 7, oben: 19, posen: ["normal", "jubel"] };
function girly(g, pose) {
  const k = { cx: .7, cy: -14.85, rx: 2.55, ry: 2.8 };
  const HAAR = ["#f2c446", "#c8922a", "#fff0a0"], ROSA = ["#ff7ac0", "#d8509a", "#ffb4dc"], MASCHE = ["#ff4fa0", "#c82a78", "#ff9ad0"];
  const jubel = pose === "jubel";
  if (jubel) arm(g, [[-1.2, -11.0], [-2.6, -12.6], [-2.6, -14.4]], HAUT_H, HAUT_H, { r: .48, hr: .45 });
  else arm(g, [[-1.25, -10.8], [-1.75, -9.4], [-1.5, -8.2]], HAUT_H, HAUT_H, { r: .48, hr: .45 });
  // Pferdeschwanz
  const zopf = (q, c, w) => { q.beginPath(); q.moveTo(k.cx - 1.7, k.cy - 3.0 - w); q.bezierCurveTo(k.cx - 5.0 - w, k.cy - 3.6 - w, k.cx - 5.4 - w, k.cy + .4, k.cx - 3.7, k.cy + 3.6 + w);
    q.bezierCurveTo(k.cx - 3.9 + w, k.cy + 1.6, k.cx - 3.3 + w, k.cy - .6, k.cx - 1.9, k.cy - 1.4 + w); q.closePath(); q.fillStyle = c; q.fill(); };
  teil(g, zopf, HAAR, { s: .55, h: .3 });
  strich(g, [[k.cx - 2.6, k.cy - 2.7], [k.cx - 4.3, k.cy - 1.2], [k.cx - 3.9, k.cy + 2.4]], HAAR[1], .14);
  strich(g, [[k.cx - 2.9, k.cy - 2.0], [k.cx - 3.9, k.cy - .4], [k.cx - 3.6, k.cy + 1.4]], HAAR[2], .12);
  // Tüllrock, Shirt, Band
  const rock = (y0, y1, l, r, n) => (q, c, w) => {
    q.beginPath(); q.moveTo(-1.45 - w, y0 - w); q.lineTo(2.35 + w, y0 - w); q.lineTo(r + w, y1);
    for (let i = n; i > 0; i--) { const xa = l + (r - l) * i / n, xb = l + (r - l) * (i - 1) / n; q.quadraticCurveTo((xa + xb) / 2, y1 + .6 + w, xb, y1); }
    q.closePath(); q.fillStyle = c; q.fill();
  };
  teil(g, rock(-8.6, -5.9, -3.2, 4.2, 6), ["#ffc8e6", "#f0a0cc", "#fff0f8"], { s: .45 });
  teil(g, rock(-8.6, -6.6, -2.6, 3.6, 5), ["#ff8ccc", "#e060a8", "#ffc0e4"], { s: .55, h: .3 });
  for (const [sx, sy] of [[-1.4, -7.2], [.4, -7.6], [2.2, -7.1], [-.5, -6.6], [3.0, -6.3], [1.3, -6.5]]) punkt(g, sx, sy, .14, "#ffffff");
  teil(g, rund([[-1.55, -11.1], [-.75, -11.75], [1.75, -11.75], [2.55, -11.1], [2.35, -8.45], [-1.45, -8.45]], .6), ROSA, { s: .6, h: .3 });
  teil(g, rund([[-1.55, -8.95], [2.45, -8.95], [2.45, -8.3], [-1.55, -8.3]], .22), ["#a060e8", "#7a40c0", "#c8a0ff"], { s: .25, lw: .2 });
  const herz = (hx, hy, s) => (q, c, w) => { q.beginPath(); q.moveTo(hx, hy + .9 * s + w); q.bezierCurveTo(hx - 1.5 * s - w, hy - .1 * s, hx - .6 * s - w, hy - 1.1 * s - w, hx, hy - .35 * s); q.bezierCurveTo(hx + .6 * s + w, hy - 1.1 * s - w, hx + 1.5 * s + w, hy - .1 * s, hx, hy + .9 * s + w); q.fillStyle = c; q.fill(); };
  teil(g, herz(1.25, -10.05, .7), ["#ffffff", "#ffd0e8", null], { s: .15, lw: .18 });
  teil(g, herz(1.25, -10.0, .42), ["#ff3a7a", "#d02060", null], { s: .1, lw: 0 });
  teil(g, glied([[.7, -12.4], [.72, -11.6]], .55), HAUT_H, { s: .2 });
  punkt(g, .75, -11.55, .5, "#ffd4ec"); punkt(g, .75, -11.55, .26, "#ff7ac0");
  teil(g, ell(-1.05, -10.95, .78, .62), ROSA, { s: .3 });
  // Kopf
  kopf(g, k);
  gesicht(g, k, jubel ? { zu: true, mund: "ruf", brauen: HAAR[1] } : { iris: "#3a8ad8", wimpern: true, mund: "lachen", brauen: HAAR[1] });
  teil(g, glatt([[k.cx - 2.75, k.cy + .9], [k.cx - 2.85, k.cy - 2.1], [k.cx - .5, k.cy - 3.25], [k.cx + 1.9, k.cy - 2.95], [k.cx + 2.85, k.cy - 1.3], [k.cx + 2.6, k.cy - .7],
    [k.cx + 2.0, k.cy - 1.25], [k.cx + 1.4, k.cy - .65], [k.cx + .7, k.cy - 1.35], [k.cx - .1, k.cy - .75], [k.cx - 1.1, k.cy - 1.15], [k.cx - 1.4, k.cy + .4], [k.cx - 1.8, k.cy + 1.7]]), HAAR, { s: .6, h: .3 });
  strich(g, [[k.cx - 1.0, k.cy - 2.55], [k.cx + .7, k.cy - 1.9]], HAAR[2], .2); strich(g, [[k.cx - 1.9, k.cy - 1.5], [k.cx - 1.3, k.cy - .4]], HAAR[1], .16);
  teil(g, ell(k.cx - 2.95, k.cy - 3.0, .9, .6, -.6), MASCHE, { s: .25, h: .18, lw: .22 });
  teil(g, ell(k.cx - 1.55, k.cy - 2.9, .9, .6, .5), MASCHE, { s: .25, h: .18, lw: .22 });
  teil(g, ell(k.cx - 2.2, k.cy - 2.7, .4, .4), ["#ff2a88", "#c01a68", null], { s: .1, lw: .2 });
  // vorderer Arm
  teil(g, ell(2.15, -10.95, .78, .62), ROSA, { s: .3, h: .18 });
  if (jubel) arm(g, [[2.2, -10.95], [3.4, -12.5], [3.6, -14.3]], HAUT, HAUT, { r: .5, hr: .47 });
  else arm(g, [[2.2, -10.65], [2.6, -9.4], [2.65, -8.2]], HAUT, HAUT, { r: .5, hr: .47 });
  punkt(g, jubel ? 3.55 : 2.65, jubel ? -13.75 : -8.5, .26, "#a060e8");
}

// ---------- 3) Der junge Holzhacker: Strickmütze mit Bommel, Karohemd, Gürtel, Axt ----------
const HOLZ = { name: "holzhacker", x0: -7, x1: 11, oben: 25, posen: ["tragen", "ausholen", "hacken"] };
function holzhacker(g, pose) {
  const k = { cx: .85, cy: -16.75, rx: 2.6, ry: 2.85 };
  const HEMD = ["#cc3a30", "#982620", "#f06a54"], HEMD_H = ["#a82e26", "#7a1e18", "#cc3a30"], HOSE = ["#7a6040", "#5a442a", "#9e8460"];
  const HAAR = ["#e07a30", "#b0521a", "#ffaa62"], MUETZE = ["#2f7a52", "#1f5a3a", "#58a878"];
  const karo = m => { m.fillStyle = "rgba(30,8,8,.5)"; for (let x = -6; x < 9; x += 1.2) m.fillRect(x, -18, .48, 13); for (let y = -16; y < -6; y += 1.2) m.fillRect(-6, y, 15, .48); m.fillStyle = "rgba(255,220,120,.3)"; for (let x = -5.65; x < 9; x += 1.2) m.fillRect(x, -18, .1, 13); };
  const aermel = (pts, hinten) => arm(g, pts, hinten ? HEMD_H : HEMD, hinten ? HAUT_H : HAUT, { r: .7, bis: .5, muster: karo });
  const S_H = [-1.3, -12.9], S_V = [2.1, -12.95];
  if (pose === "tragen") { axt(g, [3.4, -10.9], [-3.6, -15.2]); aermel([S_H, [-1.9, -11.0], [-1.6, -9.3]], true); }
  if (pose === "ausholen") { aermel([S_H, [-1.0, -17.2], [1.2, -21.6]], true); axt(g, [2.9, -22.2], [-3.4, -20.4]); }
  if (pose === "hacken") aermel([S_H, [.4, -10.9], [3.6, -10.9]], true);
  teil(g, rund([[-2.0, -8.9], [2.85, -8.9], [2.95, -7.4], [-2.1, -7.4]], .4), HOSE, { s: .5 });
  teil(g, rund([[-2.15, -12.7], [-1.05, -13.55], [2.05, -13.55], [3.1, -12.7], [3.0, -8.8], [-2.15, -8.8]], .7), HEMD, { s: .85, h: .4, muster: karo });
  strich(g, [[1.25, -12.9], [1.35, -9.1]], "#6a1812", .16);
  for (const by of [-12.2, -11.1, -10.0]) punkt(g, 1.52, by, .15, "#f4e8d0");
  teil(g, rund([[-2.2, -9.15], [3.05, -9.15], [3.05, -8.45], [-2.2, -8.45]], .2), ["#5a3a1e", "#3a240e", "#7a5430"], { s: .25, lw: .2 });
  teil(g, rund([[1.7, -9.3], [2.55, -9.3], [2.55, -8.3], [1.7, -8.3]], .14), ["#f0c040", "#b08a20", "#fff0a0"], { s: .15, lw: .18 });
  teil(g, glied([[.8, -14.0], [.85, -13.2]], .65), HAUT_H, { s: .25 });
  teil(g, (q, c, w) => { q.beginPath(); q.moveTo(-.2 - w, -13.65 - w); q.lineTo(1.3, -12.45 + w); q.lineTo(1.4, -13.65 - w); q.closePath(); q.fillStyle = c; q.fill(); }, HEMD, { s: .2, lw: .2, muster: karo });
  teil(g, (q, c, w) => { q.beginPath(); q.moveTo(1.4, -13.65 - w); q.lineTo(1.5, -12.45 + w); q.lineTo(2.6 + w, -13.6 - w); q.closePath(); q.fillStyle = c; q.fill(); }, HEMD, { s: .1, h: .1, lw: .2, muster: karo });
  // Kopf
  teil(g, ell(k.cx - 1.1, k.cy - .3, 1.8, 2.1), HAAR, { s: .4 });
  kopf(g, k);
  gesicht(g, k, { iris: "#3a8a5a", sommersprossen: true, mund: pose === "hacken" ? "ruf" : "lachen", zahnluecke: pose === "tragen", brauen: HAAR[1], boese: pose === "ausholen" });
  ohr(g, k);
  for (const [hx, hy, a, l] of [[-2.45, .2, .5, .55], [-2.15, 1.0, .3, .5], [2.35, -.55, -.5, .45], [2.8, -.45, -.8, .4]])
    teil(g, ell(k.cx + hx, k.cy + hy, .42, l, a), HAAR, { s: .15, lw: .2 });
  teil(g, glatt([[k.cx - 2.85, k.cy - .9], [k.cx - 2.8, k.cy - 3.6], [k.cx, k.cy - 4.45], [k.cx + 2.75, k.cy - 3.45], [k.cx + 2.95, k.cy - 1.0]]), MUETZE, { s: .8, h: .35 });
  for (let x = -2.1; x < 2.6; x += .75) strich(g, [[k.cx + x, k.cy - 1.7], [k.cx + x * 1.05, k.cy - 3.0 + Math.abs(x) * .3]], MUETZE[1], .14);
  teil(g, rund([[k.cx - 2.95, k.cy - 2.05], [k.cx + 3.05, k.cy - 2.15], [k.cx + 3.1, k.cy - .75], [k.cx - 2.9, k.cy - .6]], .4), ["#3a8a60", "#24603e", "#68b888"], { s: .35, h: .18 });
  for (let x = -2.55; x < 2.9; x += .5) strich(g, [[k.cx + x, k.cy - 1.85], [k.cx + x, k.cy - .85]], "#24603e", .09);
  teil(g, ell(k.cx - .15, k.cy - 4.5, .95, .88), ["#f4ecd8", "#c8bca0", "#ffffff"], { s: .35, h: .18 });
  if (pose === "tragen") aermel([S_V, [3.2, -10.7], [2.75, -11.85]], false);
  if (pose === "ausholen") aermel([S_V, [4.7, -16.3], [2.6, -21.5]], false);
  if (pose === "hacken") { axt(g, [3.9, -11.1], [8.1, -4.7]); aermel([S_V, [3.4, -11.1], [4.4, -10.25]], false); }
}

const FIGUREN = [[JUNGE, junge], [GIRLY, girly], [HOLZ, holzhacker]];
// Streifen erzeugen: Posen nebeneinander, Alpha hart (Pixelkanten wie in der Zeichnung)
function streifen(def, fn) {
  const [c0] = leinwand(def), fw = c0.width;
  const s = document.createElement("canvas"); s.width = fw * def.posen.length; s.height = c0.height;
  const sg = s.getContext("2d");
  def.posen.forEach((p, i) => {
    const [c, g] = leinwand(def); fn(g, p);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let j = 3; j < d.data.length; j += 4) d.data[j] = d.data[j] >= 110 ? 255 : 0;
    g.putImageData(d, 0, 0); sg.drawImage(c, i * fw, 0);
  });
  return s;
}
if (typeof module !== "undefined") module.exports = {};
