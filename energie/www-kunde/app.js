/* homi – Kunden-Oberfläche: Live-Daten, Diagramme (eigenes SVG, keine Fremdbibliothek), App und Push. */
"use strict";
const $ = id => document.getElementById(id);
const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WT_LANG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MON = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const D = { status: null, hist: [], boerse: null, ein: null, prog: null, heute: null, info: null, speicher: null, amort: null };
const zahl = (x, n = 1) => x == null || isNaN(x) ? "–" : Number(x).toLocaleString("de-CH", { minimumFractionDigits: n, maximumFractionDigits: n });
const kw = w => w == null ? "–" : (Math.abs(w) < 1000 ? `${Math.round(w)} W` : `${zahl(w / 1000, 2)} kW`);
const chf = x => x == null ? "–" : `${x < 0 ? "−" : ""}CHF ${zahl(Math.abs(x), 2)}`;
const rp = x => x == null ? "–" : `${zahl(x, 1)} Rp.`;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const datum = s => { const d = new Date(s); return `${WT[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`; };
async function holen(pfad, versuch = 0) {
  // Bei Fehlern (z. B. 503 der Ratenbegrenzung beim gleichzeitigen Start) bis zu zweimal kurz warten und neu versuchen
  try {
    const r = await fetch("/api/" + pfad, { cache: "no-store" });
    if (r.status === 401 && !r.headers.get("WWW-Authenticate")) {      // Sitzung abgelaufen: zur Anmeldung
      location.href = "/login/?ziel=" + encodeURIComponent(location.pathname);
      throw new Error("nicht angemeldet");
    }
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch (e) {
    if (versuch >= 2) throw e;
    await new Promise(ok => setTimeout(ok, 1200 * (versuch + 1)));
    return holen(pfad, versuch + 1);
  }
}

/* ======================= Tabs ======================= */
function tabZeigen(name, merken = true) {
  document.querySelectorAll(".tabs button").forEach(b => {
    const an = b.dataset.tab === name;
    b.classList.toggle("aktiv", an);
    an ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("aktiv", t.id === "tab-" + name));
  if (merken) history.replaceState(null, "", name === "uebersicht" ? location.pathname : "#" + name);
  window.scrollTo({ top: 0 });
  if (name === "verlauf") { verlaufLaden(); if (!wocheAktuell) wocheLaden(); }
  zeichnen();
}
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => tabZeigen(b.dataset.tab));

/* ======================= Diagramme (SVG) ======================= */
const NS = "http://www.w3.org/2000/svg";
function el(tag, attrs = {}, eltern) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (eltern) eltern.appendChild(e);
  return e;
}
function farbe(name) { return getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim(); }
function schoeneSkala(max) {
  if (max <= 0) return { max: 1, schritt: 0.25 };
  const roh = max / 4, p = Math.pow(10, Math.floor(Math.log10(roh)));
  const schritt = [1, 2, 2.5, 5, 10].map(f => f * p).find(s => s >= roh);
  return { max: Math.ceil(max / schritt) * schritt, schritt };
}
function tipZeigen(x, y, html) { const t = $("tip"); t.innerHTML = html; t.style.left = x + "px"; t.style.top = y + "px"; t.hidden = false; }
function tipWeg() { $("tip").hidden = true; }

/* Gemeinsamer Rahmen: Achsen, Gitter, Interaktion. n Punkte, xLabel(i) -> Text oder null */
function rahmen(box, { n, min, max, einheit, xLabel, tip, fmt = v => v === 0 ? "0" : zahl(v, Math.abs(v) < 10 ? 1 : 0) }) {
  box.innerHTML = "";
  const B = Math.max(260, box.clientWidth), H = +box.dataset.hoehe || 200;
  const L = 40, R = 8, O = 10, U = 24;
  const svg = el("svg", { viewBox: `0 0 ${B} ${H}`, height: H }, box);
  const lo = Math.min(0, min), sk = schoeneSkala(Math.max(max, -lo, 0.001));
  const yMin = lo < 0 ? -Math.ceil(-lo / sk.schritt) * sk.schritt : 0;
  const yMax = sk.max;
  const y = v => O + (yMax - v) / (yMax - yMin) * (H - O - U);
  const x = i => L + (n <= 1 ? 0 : i * (B - L - R) / (n - 1));
  for (let v = yMin; v <= yMax + 1e-9; v += sk.schritt) {
    el("line", { x1: L, x2: B - R, y1: y(v), y2: y(v), class: v === 0 ? "achse" : "gitter" }, svg);
    el("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, svg).textContent = fmt(v);
  }
  for (let i = 0; i < n; i++) {
    const t = xLabel(i);
    if (t) el("text", { x: x(i), y: H - 6, "text-anchor": "middle" }, svg).textContent = t;
  }
  const zeiger = el("line", { y1: O, y2: H - U, class: "zeiger", visibility: "hidden" }, svg);
  const bewegen = ev => {
    const r = svg.getBoundingClientRect();
    const px = (ev.clientX - r.left) * B / r.width;
    const i = Math.max(0, Math.min(n - 1, Math.round((px - L) / ((B - L - R) / Math.max(1, n - 1)))));
    zeiger.setAttribute("x1", x(i)); zeiger.setAttribute("x2", x(i)); zeiger.setAttribute("visibility", "visible");
    const html = tip(i);
    html ? tipZeigen(r.left + x(i) * r.width / B, r.top + 8, html) : tipWeg();
  };
  svg.addEventListener("pointermove", bewegen);
  svg.addEventListener("pointerdown", bewegen);
  svg.addEventListener("pointerleave", () => { zeiger.setAttribute("visibility", "hidden"); tipWeg(); });
  return { svg, x, y, B, H, L, R, O, U, einheit };
}

function linienChart(box, { punkte, reihen, xLabel, tip }) {
  const n = punkte.length;
  if (!n) { box.innerHTML = '<p class="leise">Noch keine Daten.</p>'; return; }
  const alle = reihen.flatMap(r => r.werte).filter(v => v != null);
  const f = rahmen(box, { n, min: Math.min(...alle), max: Math.max(...alle), xLabel, tip });
  for (const r of reihen) {
    const pfad = r.werte.map((v, i) => `${i ? "L" : "M"}${f.x(i).toFixed(1)} ${f.y(v ?? 0).toFixed(1)}`).join(" ");
    if (r.flaeche) {
      const id = "g" + Math.random().toString(36).slice(2);
      const g = el("linearGradient", { id, x1: 0, x2: 0, y1: 0, y2: 1 }, el("defs", {}, f.svg));
      el("stop", { offset: "0", "stop-color": r.farbe, "stop-opacity": ".45" }, g);
      el("stop", { offset: "1", "stop-color": r.farbe, "stop-opacity": ".03" }, g);
      el("path", { d: `${pfad} L${f.x(n - 1)} ${f.y(0)} L${f.x(0)} ${f.y(0)} Z`, fill: `url(#${id})` }, f.svg);
    }
    el("path", { d: pfad, fill: "none", stroke: r.farbe, "stroke-width": 2.2, "stroke-linejoin": "round", "stroke-linecap": "round" }, f.svg);
  }
}

function balkenChart(box, { labels, gruppen, xLabel, tip, farbeFn, hervor = -1, fmt }) {
  const n = labels.length;
  if (!n) { box.innerHTML = '<p class="leise">Noch keine Daten.</p>'; return; }
  const alle = gruppen.flatMap(g => g.werte);
  const f = rahmen(box, { n, min: Math.min(...alle), max: Math.max(...alle), xLabel, tip, fmt });
  const slot = (f.B - f.L - f.R) / n;
  // Balken in Slots statt auf Punkten: x(i) des Rahmens verschieben
  const mitte = i => f.L + slot * (i + .5);
  f.svg.querySelectorAll("text[text-anchor=middle]").forEach(t => t.remove());
  for (let i = 0; i < n; i++) {
    const t = xLabel(i);
    if (t) el("text", { x: mitte(i), y: f.H - 6, "text-anchor": "middle" }, f.svg).textContent = t;
  }
  const breite = Math.max(2, Math.min(26, slot * .78 / gruppen.length));
  gruppen.forEach((g, gi) => g.werte.forEach((v, i) => {
    const x0 = mitte(i) - breite * gruppen.length / 2 + gi * breite;
    const y0 = f.y(Math.max(0, v)), y1 = f.y(Math.min(0, v));
    el("rect", { x: x0 + .5, y: y0, width: Math.max(1, breite - 1), height: Math.max(v ? 1 : 0, y1 - y0), rx: Math.min(4, breite / 3),
      fill: farbeFn ? farbeFn(v, i, gi) : g.farbe, opacity: hervor >= 0 && hervor !== i ? .55 : 1 }, f.svg);
  }));
  // Zeiger auf Slot-Mitte korrigieren
  const zeiger = f.svg.querySelector(".zeiger");
  const r0 = () => f.svg.getBoundingClientRect();
  const bewegen = ev => {
    const r = r0(), px = (ev.clientX - r.left) * f.B / r.width;
    const i = Math.max(0, Math.min(n - 1, Math.floor((px - f.L) / slot)));
    zeiger.setAttribute("x1", mitte(i)); zeiger.setAttribute("x2", mitte(i)); zeiger.setAttribute("visibility", "visible");
    tipZeigen(r.left + mitte(i) * r.width / f.B, r.top + 8, tip(i));
    ev.stopImmediatePropagation();
  };
  f.svg.addEventListener("pointermove", bewegen, true);
  f.svg.addEventListener("pointerdown", bewegen, true);
}

/* ======================= Übersicht ======================= */
function flussZeichnen() {
  const s = D.status;
  const live = $("live");
  if (!s) return;
  const alter = (Date.now() - new Date(s.zeit).getTime()) / 1000;
  if (!s.fronius_ok) { live.className = "live schlaf"; live.lastElementChild.textContent = "Wechselrichter schläft"; }
  else if (alter > 60) { live.className = "live fehler"; live.lastElementChild.textContent = "keine neuen Daten"; }
  else { live.className = "live ok"; live.lastElementChild.textContent = "Live"; }
  $("fluss-zeit").textContent = `Stand ${new Date(s.zeit).toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;

  const pv = Math.max(0, s.pv_w || 0), haus = Math.max(0, s.verbrauch_w || 0);
  const bezug = Math.max(0, s.bezug_w || 0), ein = Math.max(0, s.einspeisung_w || 0);
  const direkt = Math.max(0, pv - ein);
  const setze = (id, an, klasse, w) => {
    const p = $(id);
    p.setAttribute("class", "leitung" + (an ? " an " + klasse : ""));
    // schneller fliessen bei mehr Leistung
    p.style.animationDuration = an ? `${Math.max(.35, 1.6 - Math.min(1.2, w / 4000))}s` : "";
  };
  setze("l-pv-haus", direkt > 15, "sonne", direkt);
  setze("l-pv-netz", ein > 15, "gruen", ein);
  setze("l-netz-haus", bezug > 15, "blau", bezug);
  $("l-pv-netz").setAttribute("d", "M60 92 L60 140");
  document.querySelector(".knoten.sonne").classList.toggle("an", pv > 15);
  $("t-pv").textContent = kw(pv);
  $("t-haus").textContent = kw(haus);
  $("t-netz").textContent = ein > 15 ? kw(ein) : kw(bezug);
  $("t-netz-l").textContent = ein > 15 ? "ins Netz" : bezug > 15 ? "aus dem Netz" : "Netz";

  let satz;
  if (!s.fronius_ok) satz = "Der Wechselrichter ruht – sobald die Sonne aufgeht, ist er wieder da.";
  else if (pv < 15) satz = `Die Sonne ist weg. Dein Haus braucht <b>${kw(haus)}</b> aus dem Netz, das kostet gerade <b>${zahl((s.kosten_chf_h || 0) * 100, 1)} Rp. pro Stunde</b>.`;
  else if (ein > 15) satz = `Deine Anlage deckt den ganzen Verbrauch und liefert <b>${kw(ein)}</b> ins Netz – das bringt <b>${zahl((s.erloes_chf_h || 0) * 100, 1)} Rp. pro Stunde</b>.`;
  else satz = `Die Sonne deckt <b>${Math.round(100 * direkt / Math.max(1, haus))} %</b> deines Verbrauchs, <b>${kw(bezug)}</b> kommen aus dem Netz.`;
  $("fluss-satz").innerHTML = satz;
}

function kpisZeichnen() {
  const s = D.status, h = D.heute;
  if (s) { $("k-pv").textContent = `${zahl(s.pv_heute_kwh, 1)} kWh`; }
  const p = s && s.prognose && s.prognose.heute;
  $("k-pv2").textContent = p ? `erwartet ${zahl(p.kwh, 0)} kWh` : " ";
  if (h) {
    $("k-verbrauch").textContent = `${zahl(h.verbrauch_kwh, 1)} kWh`;
    $("k-verbrauch2").textContent = `${zahl(h.bezug_kwh, 1)} kWh vom Netz`;
    $("k-autarkie").textContent = `${Math.round(h.autarkie_pct ?? 0)} %`;
    const b = $("k-bilanz");
    b.textContent = `${h.saldo_chf >= 0 ? "+" : "−"}${zahl(Math.abs(h.saldo_chf), 2)}`;
    b.className = h.saldo_chf >= 0 ? "plus" : "minus";
    $("k-bilanz2").textContent = `CHF, Erlös minus Kosten`;
  }
}

function prognoseZeichnen() {
  const p = D.prog, s = D.status;
  if (!p || !p.morgen) return;
  const m = p.morgen;
  $("p-tag").textContent = WT_LANG[new Date(m.datum).getDay()];
  $("p-symbol").textContent = m.kwh >= 20 ? "☀️" : m.kwh >= 8 ? "⛅" : "☁️";
  $("p-kwh").textContent = `${zahl(m.kwh, 1)} kWh`;
  $("p-fenster").innerHTML = m.bestes_fenster
    ? `Beste Zeit für Waschmaschine &amp; Co.: <b>${m.bestes_fenster.von}–${m.bestes_fenster.bis} Uhr</b>`
    : "Kaum Sonne erwartet.";
  const ist = s ? s.pv_heute_kwh : null;
  $("p-heute").textContent = `${zahl(ist, 1)} / ${zahl(p.heute && p.heute.kwh, 1)} kWh`;
  if (p.uebermorgen) {
    $("p-ueber-l").textContent = WT_LANG[new Date(p.uebermorgen.datum).getDay()];
    $("p-ueber").textContent = `${zahl(p.uebermorgen.kwh, 1)} kWh`;
  }
  const t = (p.treffer || []).filter(x => x.ist_kwh);
  if (t.length >= 3) {
    const f = t.reduce((a, x) => a + Math.abs(x.prognose_kwh - x.ist_kwh) / x.ist_kwh, 0) / t.length;
    $("a-treffer").textContent = `± ${Math.round(100 * f)} % (${t.length} Tage)`;
  }
}

function preisZeichnen() {
  const s = D.status;
  if (!s || !s.tarif) return;
  const t = s.tarif, b = s.boerse;
  $("pr-tarif").textContent = t.produkt || "";
  $("pr-bezug").textContent = `${zahl(t.bezug_chf_kwh * 100, 2)} Rp./kWh`;
  $("pr-rueck").textContent = t.rueckliefer_chf_kwh != null ? `${zahl(t.rueckliefer_chf_kwh * 100, 2)} Rp./kWh` : "–";
  if (b) {
    const el_ = $("pr-boerse");
    el_.textContent = `${zahl(b.rp_kwh, 1)} Rp./kWh`;
    el_.className = b.negativ ? "minus" : "";
    $("pr-hinweis").textContent = b.naechster_negativer
      ? `Nächster negativer Börsenpreis: ${new Date(b.naechster_negativer.zeit || b.naechster_negativer).toLocaleString("de-CH", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`
      : `Heute zwischen ${zahl(b.min_rp_kwh, 1)} und ${zahl(b.max_rp_kwh, 1)} Rp./kWh`;
  }
  $("t-produkt").textContent = t.produkt || "–";
  $("t-stand").textContent = t.stand ? `Stand ${new Date(t.stand).toLocaleDateString("de-CH")}` : "";
  $("t-bezug").textContent = `${zahl(t.bezug_chf_kwh * 100, 2)} Rp./kWh`;
  $("t-rueck").textContent = t.rueckliefer_chf_kwh != null ? `${zahl(t.rueckliefer_chf_kwh * 100, 2)} Rp./kWh` : "–";
  $("t-vorteil").textContent = t.rueckliefer_chf_kwh != null ? `${zahl((t.bezug_chf_kwh - t.rueckliefer_chf_kwh) * 100, 2)} Rp./kWh` : "–";
}

function warnungZeichnen() {
  const e = D.ein, w = $("warnung");
  if (!e) return;
  const teile = [];
  if (e.heute && e.heute.minuspreis_bloecke && e.heute.minuspreis_bloecke.length) teile.push(`heute ${e.heute.minuspreis_bloecke.join(" und ")}`);
  if (e.morgen && e.morgen.minuspreis_bloecke && e.morgen.minuspreis_bloecke.length) teile.push(`morgen ${e.morgen.minuspreis_bloecke.join(" und ")}`);
  if (!teile.length) { w.hidden = true; return; }
  w.innerHTML = `<span class="ico" aria-hidden="true">⚡</span><div><b>Negative Strompreise ${teile.join(", ")}</b>
    <span>Dann lohnt es sich, Strom selbst zu verbrauchen: Waschmaschine, Boiler oder E-Auto in diese Stunden legen. Details unter «Strompreis».</span></div>`;
  w.hidden = false;
}

function verlauf24Zeichnen() {
  const box = $("chart-24h");
  if (!box.offsetParent || !D.hist.length) return;
  // auf 10-Minuten-Raster mitteln
  const ende = Date.now(), start = ende - 24 * 3600e3, schritt = 600e3;
  const n = Math.ceil((ende - start) / schritt);
  const sum = Array.from({ length: n }, () => ({ pv: 0, v: 0, k: 0 }));
  for (const p of D.hist) {
    const t = new Date(p.zeit).getTime();
    const i = Math.floor((t - start) / schritt);
    if (i >= 0 && i < n) { sum[i].pv += p.pv_w || 0; sum[i].v += p.verbrauch_w || 0; sum[i].k++; }
  }
  const pv = [], vb = [], zeiten = [];
  let lpv = 0, lv = 0;
  sum.forEach((s, i) => {
    if (s.k) { lpv = s.pv / s.k; lv = s.v / s.k; }
    pv.push(lpv / 1000); vb.push(lv / 1000); zeiten.push(new Date(start + (i + .5) * schritt));
  });
  linienChart(box, {
    punkte: zeiten,
    reihen: [{ werte: pv, farbe: farbe("sonne"), flaeche: true }, { werte: vb, farbe: farbe("blau") }],
    xLabel: i => { const d = zeiten[i]; return d.getMinutes() < 10 && d.getHours() % 6 === 0 ? `${String(d.getHours()).padStart(2, "0")}:00` : null; },
    tip: i => `<b>${zeiten[i].toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })}</b><br>Solar ${zahl(pv[i], 2)} kW<br>Verbrauch ${zahl(vb[i], 2)} kW`,
  });
}

/* ======================= Verlauf ======================= */
let verlaufZeitraum = "woche", verlaufDaten = null;
async function verlaufLaden() {
  const heute = new Date();
  let von, aufl, titel;
  if (verlaufZeitraum === "tag") { von = heute; aufl = "stunde"; titel = "Heute"; }
  else if (verlaufZeitraum === "gesamt") { von = new Date(Date.now() - 5 * 365 * 864e5); aufl = "jahr"; titel = "Alle Jahre"; }
  else if (verlaufZeitraum === "woche") { von = new Date(heute - 6 * 864e5); aufl = "tag"; titel = "Letzte 7 Tage"; }
  else if (verlaufZeitraum === "monat") { von = new Date(heute - 29 * 864e5); aufl = "tag"; titel = "Letzte 30 Tage"; }
  else { von = new Date(heute.getFullYear(), heute.getMonth() - 11, 1); aufl = "monat"; titel = "Letzte 12 Monate"; }
  $("v-titel").textContent = titel;
  try { verlaufDaten = await holen(`archiv?aufloesung=${aufl}&von=${iso(von)}&bis=${iso(heute)}`); } catch { return; }
  verlaufZeichnen();
}
function verlaufZeichnen() {
  const d = verlaufDaten, box = $("chart-verlauf");
  if (!d || !box.offsetParent) return;
  const z = d.zeilen, monat = d.aufloesung === "monat", stunde = d.aufloesung === "stunde", jahr = d.aufloesung === "jahr";
  const lab = r => jahr ? r.zeit.slice(0, 4) : stunde ? `${+r.zeit.slice(11, 13)}–${+r.zeit.slice(11, 13) + 1} Uhr`
    : monat ? MON[+r.zeit.slice(5, 7) - 1] : datum(r.zeit);
  balkenChart(box, {
    labels: z.map(lab),
    gruppen: [{ werte: z.map(r => r.pv_kwh), farbe: farbe("sonne") }, { werte: z.map(r => r.verbrauch_kwh), farbe: farbe("blau") }],
    xLabel: i => jahr ? z[i].zeit.slice(0, 4) : stunde ? (+z[i].zeit.slice(11, 13) % 6 === 0 ? `${+z[i].zeit.slice(11, 13)}h` : null)
      : z.length <= 12 ? (monat ? MON[+z[i].zeit.slice(5, 7) - 1] : WT[new Date(z[i].zeit).getDay()])
      : (i % 5 === 0 ? `${+z[i].zeit.slice(8, 10)}.${+z[i].zeit.slice(5, 7)}.` : null),
    tip: i => `<b>${lab(z[i])}</b><br>Erzeugt ${zahl(z[i].pv_kwh, 1)} kWh<br>Verbraucht ${zahl(z[i].verbrauch_kwh, 1)} kWh<br>Bilanz ${chf(z[i].saldo_chf)}`,
  });
  const s = d.summe || {};
  const k = (titel, wert, klein, art = "") => `<div class="kpi ${art}"><span>${titel}</span><b>${wert}</b><small>${klein}</small></div>`;
  $("v-summen").innerHTML =
    k("Erzeugt", `${zahl(s.pv_kwh, 0)} kWh`, "Solaranlage", "sonne") +
    k("Verbraucht", `${zahl(s.verbrauch_kwh, 0)} kWh`, "im ganzen Haus", "blau") +
    k("Autarkie", `${Math.round(s.autarkie_pct || 0)} %`, "aus eigenem Strom", "gruen") +
    k("Eingespeist", `${zahl(s.einspeisung_kwh, 0)} kWh`, `Erlös ${chf(s.erloes_chf)}`) +
    k("Bezogen", `${zahl(s.bezug_kwh, 0)} kWh`, `Kosten ${chf(s.kosten_chf)}`) +
    k("Bilanz", `<span class="${(s.saldo_chf || 0) >= 0 ? "plus" : "minus"}">${chf(s.saldo_chf)}</span>`, "Erlös minus Kosten");
  $("v-hinweis").textContent = d.erste_daten && new Date(d.erste_daten) > new Date(d.von)
    ? `homi misst seit ${new Date(d.erste_daten).toLocaleDateString("de-CH")} – frühere Tage sind leer.` : " ";
}
document.querySelectorAll("#seg-verlauf button").forEach(b => b.onclick = () => {
  document.querySelectorAll("#seg-verlauf button").forEach(x => x.classList.toggle("an", x === b));
  verlaufZeitraum = b.dataset.z; verlaufLaden();
});

/* ======================= Wochenbericht ======================= */
let wocheAktuell = null, wocheNeueste = null;
const isoWoche = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const tag = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - tag); const j = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t - j) / 864e5 + 1) / 7)).padStart(2, "0")}`; };
const wocheVersetzt = (w, n) => { const [j, k] = w.split("-W").map(Number); const d = new Date(Date.UTC(j, 0, 4));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() || 7) - 1) + (k - 1 + n) * 7); return isoWoche(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); };
async function wocheLaden(w) {
  let b;
  const spaeter = () => { if (!w) setTimeout(() => { if (!wocheAktuell) wocheLaden(); }, 30000); };   // z. B. kurz nach Neustart
  try { b = await holen("wochenbericht" + (w ? `?woche=${w}` : "")); } catch { spaeter(); return; }
  if (!b.aktiv) { if (!w) { spaeter(); return; } $("w-satz").textContent = b.grund || "Keine Daten."; $("w-titel").textContent = w; $("w-zahlen").innerHTML = ""; $("w-tage").innerHTML = ""; $("w-mehr").textContent = ""; $("w-tipp").hidden = true; wocheAktuell = w; navWoche(); return; }
  if (!w) wocheNeueste = b.woche;
  wocheAktuell = b.woche;
  $("woche").hidden = false;
  $("w-titel").textContent = b.titel;
  $("w-satz").textContent = b.satz;
  const v = b.vergleich, pfeil = p => p == null ? "" : `${p > 0 ? "+" : p < 0 ? "−" : "±"}${Math.abs(p)} % zur Vorwoche`;
  const kachel = (t, w2, k) => `<div><span>${t}</span><b>${w2}</b><small>${k || "\u00a0"}</small></div>`;
  $("w-zahlen").innerHTML =
    kachel("Erzeugt", `${zahl(b.pv_kwh, 0)} kWh`, v ? pfeil(v.pv_pct) : "") +
    kachel("Verbraucht", `${zahl(b.verbrauch_kwh, 0)} kWh`, v ? pfeil(v.verbrauch_pct) : "") +
    kachel("Autarkie", b.autarkie_pct != null ? `${b.autarkie_pct} %` : "–", "aus eigenem Strom") +
    kachel("Bilanz", `<span class="${b.saldo_chf >= 0 ? "plus" : "minus"}">${b.saldo_chf >= 0 ? "+" : "−"}${zahl(Math.abs(b.saldo_chf), 2)}</span>`, v ? `Vorwoche ${v.vorwoche_saldo_chf >= 0 ? "+" : "−"}${zahl(Math.abs(v.vorwoche_saldo_chf), 2)}` : "CHF");
  const max = Math.max(...b.tage.map(t => t.pv_kwh), 1);
  $("w-tage").innerHTML = b.tage.map(t => `<div class="${t.tag === b.bester_tag.tag ? "bester" : ""}" title="${t.name}: ${zahl(t.pv_kwh, 1)} kWh Sonne, ${zahl(t.verbrauch_kwh, 1)} kWh verbraucht">
      <i style="height:${Math.max(3, Math.round(70 * t.pv_kwh / max))}px"></i><b>${zahl(t.pv_kwh, 0)}</b><span>${t.name.slice(0, 2)}</span></div>`).join("");
  const teile = [`Bester Tag: ${b.bester_tag.name} mit ${zahl(b.bester_tag.pv_kwh, 1)} kWh`];
  if (b.minuspreis_stunden) teile.push(`${b.minuspreis_stunden} Stunden mit negativen Börsenpreisen`);
  if (b.amortisation) teile.push(`Solarstrom-Wert CHF ${zahl(b.amortisation.wert_chf, 2)} – Anlage +${zahl(b.amortisation.plus_pct, 2)} % abbezahlt`);
  if (b.batterie && b.batterie.length) { const bb = b.batterie.reduce((a, x) => x.ersparnis_chf > a.ersparnis_chf ? x : a); teile.push(`Eine ${bb.kwh}-kWh-Batterie hätte CHF ${zahl(bb.ersparnis_chf, 2)} gespart`); }
  if (b.vollstaendig_pct < 95) teile.push(`${100 - b.vollstaendig_pct} % der Woche ohne Messwerte`);
  $("w-mehr").textContent = teile.join(" · ");
  const t = b.tipp, tk = $("w-tipp");
  if (t) { tk.hidden = false; tk.innerHTML = `<b>Tipp der Woche</b>${esc(t.titel)}${t.chf_jahr ? ` (rund CHF ${t.chf_jahr} im Jahr)` : ""}: ${esc(t.aktion)}`; } else tk.hidden = true;
  navWoche();
}
function navWoche() { $("w-vor").disabled = !wocheAktuell || wocheAktuell === wocheNeueste; }
$("w-zurueck").onclick = () => wocheAktuell && wocheLaden(wocheVersetzt(wocheAktuell, -1));
$("w-vor").onclick = () => wocheAktuell && wocheAktuell !== wocheNeueste && wocheLaden(wocheVersetzt(wocheAktuell, 1));

/* ======================= Wer braucht den Strom? (Schätzung aus dem Zähler) ======================= */
function werZeichnen() {
  const z = D.zuordnung;
  if (!z || !z.aktiv) { $("wer").hidden = true; return; }
  $("wer").hidden = false;
  $("wer-zeit").textContent = `${z.zeitraum} · ${zahl(z.gesamt_kwh, 0)} kWh`;
  const j = (z.jetzt || []).filter(x => x.w >= 5);
  $("wer-jetzt").innerHTML = j.length ? `<b>Läuft gerade vermutlich:</b> ${j.map(x => `${esc(x.name)} ${zahl(x.w, 0)} W`).join(" · ")}` : "";
  const g = (z.geraete || []).filter(x => x.kwh >= 0.05), max = Math.max(...g.map(x => x.kwh), 1);
  const SICHER = { gemessen: "gemessen", sicher: "sicher", wahrscheinlich: "wahrscheinlich", vermutet: "vermutet" };
  $("wer-liste").innerHTML = g.map(x => {
    const netz = x.netz_pct ?? 0, breite = 100 * x.kwh / max;
    return `<li title="${esc(x.hinweis || "")}"><div class="wer-kopf"><span>${esc(x.name)}${x.sicherheit ? ` <small class="s-${x.sicherheit}">${SICHER[x.sicherheit] || ""}</small>` : ""}</span>
      <b>${zahl(x.kwh_tag, x.kwh_tag < .1 ? 2 : 1)} kWh/Tag</b></div>
      <div class="wer-balken" style="width:${Math.max(2, breite).toFixed(1)}%"><i class="sonne" style="width:${100 - netz}%"></i><i class="netz" style="width:${netz}%"></i></div>
      <small>${zahl(x.anteil_pct, 0)} % des Verbrauchs${x.chf ? ` · Netzstrom CHF ${zahl(x.chf, 2)}` : ""}${x.ereignisse ? ` · ${x.ereignisse}×` : ""}${x.w ? ` · ${zahl(x.w, 0)} W` : ""}</small></li>`;
  }).join("");
  $("wer-hinweis").textContent = z.hinweis || "";
}

/* ======================= Strompreis ======================= */
let planTag = "heute";
function boerseZeichnen() {
  const box = $("chart-boerse"), b = D.boerse;
  if (!b || !box.offsetParent) return;
  const ab = new Date(); ab.setHours(0, 0, 0, 0);
  const p = (b.preise || []).filter(x => new Date(x.zeit) >= ab);
  const jetzt = p.findIndex(x => { const t = new Date(x.zeit).getTime(); return Date.now() >= t && Date.now() < t + 3600e3; });
  balkenChart(box, {
    labels: p.map(x => x.zeit),
    gruppen: [{ werte: p.map(x => x.rp_kwh), farbe: farbe("blau") }],
    farbeFn: (v, i) => i === jetzt ? farbe("sonne") : v < 0 ? farbe("rot") : farbe("blau"),
    xLabel: i => {                     // schmal: nur Datum und Mittag, breit: alle 6 Stunden
      const h = new Date(p[i].zeit).getHours();
      if (h === 0) return datum(p[i].zeit);
      return (box.clientWidth < 560 ? h === 12 : h % 6 === 0) ? `${h}h` : null;
    },
    tip: i => `<b>${datum(p[i].zeit)} ${new Date(p[i].zeit).getHours()}–${new Date(p[i].zeit).getHours() + 1} Uhr</b><br>${zahl(p[i].rp_kwh, 2)} Rp./kWh`,
  });
}
function planZeichnen() {
  const e = D.ein;
  if (!e) return;
  const h = e.heute;
  if (h) {
    $("e-dyn").textContent = chf(h.einspeisung_dynamisch_chf);
    $("e-fix").textContent = chf(h.einspeisung_fix_chf);
    $("e-batt").textContent = h.batterie ? `+ ${chf(h.batterie.mehrwert_chf)}` : "–";
  }
  const t = e[planTag], ol = $("plan");
  if (!t) { ol.innerHTML = '<li class="leer">Die Börsenpreise für morgen kommen am frühen Nachmittag.</li>'; return; }
  const jetzt = new Date().getHours();
  // Nur Stunden mit Solarüberschuss: einspeisen – oder bei negativem Preis selbst verbrauchen
  const zeilen = t.stunden.filter(x => (x.ueberschuss_kwh || 0) >= 0.05 && (planTag !== "heute" || x.stunde >= jetzt));
  const text = x => x.preis_rp < 0 ? `⚡ ${zahl(x.ueberschuss_kwh, 1)} kWh selbst verbrauchen`
                                    : `☀️ ${zahl(x.ueberschuss_kwh, 1)} kWh Überschuss`;
  ol.innerHTML = zeilen.length ? zeilen.map(x => `<li class="${x.preis_rp < 0 ? "negativ" : ""} ${planTag === "heute" && x.stunde === jetzt ? "jetzt" : ""}">
      <span class="h">${String(x.stunde).padStart(2, "0")}:00</span><span>${text(x)}</span><span class="p">${zahl(x.preis_rp, 1)} Rp.</span></li>`).join("")
    : `<li class="leer">${planTag === "heute" ? "Heute gibt es keinen Solarüberschuss mehr." : "Morgen wird kaum Solarüberschuss erwartet."}</li>`;
}
document.querySelectorAll("#seg-plan button").forEach(b => b.onclick = () => {
  document.querySelectorAll("#seg-plan button").forEach(x => x.classList.toggle("an", x === b));
  planTag = b.dataset.t; planZeichnen();
});

/* ======================= Amortisation ======================= */
const chf0 = x => x == null ? "–" : `CHF ${Math.round(x).toLocaleString("de-CH")}`;
const monatJahr = s => { const d = new Date(s); return `${["Jan.", "Feb.", "März", "April", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."][d.getMonth()]} ${d.getFullYear()}`; };
function amortZeichnen() {
  const a = D.amort;
  if (!a || !a.aktiv) return;
  $("amort").hidden = false; $("amort-rechnung").hidden = false;
  const fertig = a.amortisiert_pct >= 100;
  $("am-pct").textContent = `${zahl(a.amortisiert_pct, 1)} %`;
  $("am-bisher").textContent = `${chf0(a.bisher_chf)} von ${chf0(a.netto_chf)}`;
  $("am-datum").textContent = fertig ? "erreicht" : monatJahr(a.break_even);
  $("am-rest").textContent = fertig ? "die Anlage verdient jetzt" : `in ${zahl(a.rest_jahre, 1)} Jahren`;
  $("am-jahr").textContent = chf0(a.pro_jahr_chf);
  // heutiger Beitrag: selbst verbraucht × Bezugstarif + eingespeist × Rücklieferung
  const h = D.heute;
  if (h) {
    const heute = (Math.max(0, h.pv_kwh - h.einspeisung_kwh) * a.bezug_rp_kwh + h.einspeisung_kwh * a.rueck_rp_kwh) / 100;
    $("am-heute").textContent = `heute + CHF ${zahl(heute, 2)}`;
  }
  $("am-satz").textContent = fertig ? "bezahlt" : a.foerderung_chf
    ? `${chf0(a.investition_chf)} Investition − ${chf0(a.foerderung_chf)} Förderung = ${chf0(a.netto_chf)}` : `${chf0(a.netto_chf)} Investition`;
  $("am-fuellung").style.width = `${Math.min(100, a.amortisiert_pct)}%`;
  $("am-heute-marke").style.left = `calc(${Math.min(100, a.amortisiert_pct)}% - 1px)`;
  $("am-balken").setAttribute("aria-valuenow", a.amortisiert_pct);
  $("am-start").textContent = `${a.inbetriebnahme_geschaetzt ? "ca. " : ""}${monatJahr(a.inbetriebnahme)}`;
  $("am-ziel").textContent = a.break_even ? `${monatJahr(a.break_even)}` : "–";
  // Rechnung im Bereich «Mehr»
  $("ar-inv").textContent = chf0(a.investition_chf);
  $("ar-foerd").textContent = a.foerderung_chf ? `− ${chf0(a.foerderung_chf)}` : "noch nicht erfasst";
  $("ar-netto").textContent = chf0(a.netto_chf);
  $("ar-start").textContent = `${monatJahr(a.inbetriebnahme)}${a.inbetriebnahme_geschaetzt ? " (geschätzt aus dem Zähler)" : ""}`;
  $("ar-prod").textContent = `${a.produktion_kwh.toLocaleString("de-CH")} kWh`;
  $("ar-eigen").textContent = `${zahl(a.eigenverbrauch_pct, 1)} % · ${a.eigenverbrauch_kwh.toLocaleString("de-CH")} kWh`;
  $("ar-wert").textContent = `${zahl(a.wert_rp_kwh, 2)} Rp.`;
  $("ar-bisher").textContent = chf0(a.bisher_chf);
  $("ar-jahr").textContent = `${a.jahresertrag_kwh.toLocaleString("de-CH")} kWh = ${chf0(a.pro_jahr_chf)}`;
  $("ar-be").textContent = fertig ? "erreicht" : `${monatJahr(a.break_even)} · nach ${zahl(a.gesamtdauer_jahre, 1)} Jahren`;
  // Hebel: doppelt so viel Eigenverbrauch
  if (!fertig && a.eigenverbrauch_pct < 50) {
    const ev = Math.min(.6, 2 * a.eigenverbrauch_pct / 100);
    const proJahr = a.jahresertrag_kwh * (ev * a.bezug_rp_kwh + (1 - ev) * a.rueck_rp_kwh) / 100;
    const frueher = a.rest_jahre - a.rest_chf / proJahr;
    $("ar-hebel").innerHTML = `<b>Hebel:</b> Jede selbst verbrauchte kWh bringt ${zahl(a.bezug_rp_kwh - a.rueck_rp_kwh, 1)} Rp. mehr als eingespeist.
      Mit ${Math.round(ev * 100)} % statt ${Math.round(a.eigenverbrauch_pct)} % Eigenverbrauch (z. B. Boiler, E-Auto, Batterie)
      wäre die Anlage rund <b>${zahl(frueher, 1)} Jahre früher</b> bezahlt.`;
  }
}
$("am-details").onclick = () => { tabZeigen("mehr"); setTimeout(() => $("amort-rechnung").scrollIntoView({ behavior: "smooth", block: "start" }), 50); };

/* ======================= Energieberater ======================= */
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function beraterZeichnen() {
  const b = D.berater;
  if (!b) return;
  if (!b.aktiv) { $("b-stand").textContent = b.grund || "Noch keine Tipps."; return; }
  const st = new Date(b.stand);
  $("b-stand").textContent = `Drei Tipps aus deinen Messwerten der letzten ${Math.round(b.tage)} Tage, sortiert nach Wirkung · berechnet am ${st.toLocaleDateString("de-CH")}, neu jeden Sonntag`;
  const s = $("b-summe");
  if (b.summe_chf_jahr > 0) {
    s.innerHTML = `Setzt du alle drei um, bringt das rund <b>CHF ${Math.round(b.summe_chf_jahr).toLocaleString("de-CH")} pro Jahr</b>`
      + (b.monate_frueher > 0 ? ` – und deine Anlage ist <b>${b.monate_frueher >= 24 ? zahl(b.monate_frueher / 12, 1) + " Jahre" : b.monate_frueher + " Monate"} früher</b> bezahlt.` : ".")
      + (b.tipps.some(t => t.bedingung) ? ` <span class="leise">Vorausgesetzt, die Bedingung bei Tipp ${b.tipps.findIndex(t => t.bedingung) + 1} trifft zu.</span>` : "");
    s.hidden = false;
  } else s.hidden = true;
  const offen = [...document.querySelectorAll("#b-tipps details")].map(d => d.open);   // geöffnete Erklärungen behalten
  $("b-tipps").innerHTML = b.tipps.map(t => `<li class="tipp${t.akut ? " akut" : ""}">
      <div class="tipp-kopf"><h3>${esc(t.titel)}</h3>${t.chf_jahr ? `<span class="wert">CHF ${Math.round(t.chf_jahr).toLocaleString("de-CH")}/Jahr</span>` : ""}</div>
      <p>${esc(t.text)}</p>
      <div class="aktion"><b>So geht's</b>${esc(t.aktion)}</div>
      ${t.bedingung ? `<span class="bedingung">Gilt, ${esc(t.bedingung)}.</span>` : ""}
      ${t.warum ? `<details class="erkl"><summary>Warum dieser Tipp?</summary><p>${esc(t.warum)}</p></details>` : ""}
      ${t.rechnung && t.rechnung.length ? `<details class="erkl"><summary>So hat homi gerechnet</summary><ol>${t.rechnung.map(r => `<li>${esc(r)}</li>`).join("")}</ol></details>` : ""}</li>`).join("");
  document.querySelectorAll("#b-tipps details").forEach((d, i) => { d.open = !!offen[i]; });
  if (b.auswahl) {
    $("b-auswahl").hidden = false;
    $("b-auswahl-text").textContent = b.auswahl;
    $("b-basis").textContent = `Datenbasis: ${b.basis}. Tarif: Bezug ${zahl(b.tarif.bezug_rp, 2)} Rp., Rücklieferung ${zahl(b.tarif.rueck_rp, 2)} Rp. pro kWh.`;
    $("b-geprueft").innerHTML = b.geprueft && b.geprueft.length ? `<b>Ebenfalls geprüft:</b><ul class="geprueft">`
      + b.geprueft.map(g => `<li>${esc(g.titel)}<span>${esc(g.ergebnis)}</span></li>`).join("") + "</ul>" : "";
  }
  const bat = b.batterie, k = $("b-batterie");
  if (!bat) return;
  k.hidden = false;
  if (bat.modus === "optimieren") {
    $("b-bat-titel").textContent = bat.titel; $("b-urteil").textContent = "";
    $("b-bat-text").textContent = bat.warum || ""; $("b-bat-tabelle").innerHTML = "";
    $("b-bat-tipps").innerHTML = bat.tipps.map(x => `<li>${esc(x)}</li>`).join("");
    return;
  }
  const u = $("b-urteil");
  u.textContent = bat.urteil;
  u.className = "urteil " + ({ "lohnt sich": "ja", "knapp": "knapp", "lohnt sich nicht": "nein" }[bat.urteil] || "");
  $("b-bat-text").textContent = bat.text;
  if (bat.warum) { $("b-bat-warum").hidden = false; $("b-bat-warum").querySelector("p").textContent = bat.warum; }
  if (bat.rechnung) { $("b-bat-rechnung").hidden = false; $("b-bat-rechnung").querySelector("ol").innerHTML = bat.rechnung.map(r => `<li>${esc(r)}</li>`).join(""); }
  $("b-bat-tabelle").innerHTML = bat.optionen.length ? `<table><thead><tr><th>Grösse</th><th>spart/Jahr</th><th>Preis ca.</th><th>bezahlt</th></tr></thead><tbody>`
    + bat.optionen.map(o => `<tr class="${o.kwh === bat.beste_kwh ? "beste" : ""}"><td>${o.kwh} kWh</td><td>${o.ersparnis_jahr_chf}.–</td>
        <td>${o.preis_chf.toLocaleString("de-CH")}.–</td><td>${zahl(o.amortisation_jahre, 0)} J.</td></tr>`).join("") + "</tbody></table>" : "";
  $("b-bat-tipps").innerHTML = "";
  $("b-bat-hinweis").textContent = bat.hinweis || "";
}

/* ======================= Strompreis: Wechselrichter-Steuerung ======================= */
let wrBestaetigen = null;
function steuerungZeichnen() {
  const s = D.steuerung;
  $("steuerung").hidden = !s || !s.modus || s.modus === "aus";
  if ($("steuerung").hidden) return;
  const m = s.modbus || {}, su = s.summe || {}, test = s.modus !== "scharf", aus = s.schalter.wr === "aus";
  const tag = d => new Date(d).toLocaleDateString("de-CH", { day: "numeric", month: "numeric" });
  $("st-modus").textContent = test ? "Testmodus" : "Steuerung aktiv";
  $("st-modus").className = "wr-modus" + (test ? "" : " scharf");
  const [farbe, text] = !m.verbunden ? ["grau", "Keine Verbindung"] : aus ? ["rot", m.eingeschaltet ? "Fährt herunter …" : "Ausgeschaltet (Standby)"]
    : !m.eingeschaltet ? ["gelb", "Startet – Netzprüfung, ca. 2 Minuten"] : m.begrenzung_aktiv ? ["gelb", `Gedrosselt auf ${zahl(m.begrenzung_pct, 0)} %`]
    : ["", `Am Netz · ${zahl(m.leistung_w / 1000, 2)} kW`];
  $("st-punkt").className = "wr-punkt " + farbe;
  $("st-zustand").textContent = text;
  $("st-jetzt").textContent = s.jetzt.grund;
  if (!wrBestaetigen) {
    $("st-knopf").className = "wr-knopf" + (aus ? " ein" : "");
    $("st-knopf-text").textContent = aus ? "Einschalten" : "Ausschalten";
    $("st-knopf-klein").textContent = aus ? "wieder ans Netz" : "Standby, speist nicht mehr ein";
  }
  $("st-knopf").hidden = test;
  $("st-regel").checked = !!s.schalter.regel;
  const vg = s.verguetung || {};
  $("st-schwelle").textContent = vg.schwelle_rp == null ? `nie · 2027: unter ${zahl(vg.schwelle_2027_rp, 1)} Rp.`
    : `unter ${zahl(vg.schwelle_rp, 1)} Rp.`;
  $("st-h").textContent = `${zahl(su.minuspreis_h, 1)} h`;
  $("st-kwh").textContent = `${zahl(su.abregeln_kwh, 1)} kWh`;
  $("st-fix").textContent = chf(-su.verlust_fix_chf);
  $("st-dyn").textContent = chf(-su.boerse_chf);
  $("st-regeltext").textContent = s.regel + ` Zahlen seit ${tag(s.seit)}.`;
  $("st-log").innerHTML = (s.aktionen || []).slice(0, 5).map(a => `<li>${new Date(a.zeit).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} · ${a.text}${a.von ? ` (${a.von})` : ""}</li>`).join("");
}
async function steuerungSenden(daten) {
  const m = $("st-meldung"); m.hidden = false; m.className = "wr-meldung"; m.textContent = "Sende …"; $("st-knopf").disabled = true;
  try {
    const r = await fetch("api/steuerung", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(daten) });
    if (!r.ok) throw new Error(r.status === 401 ? "Bitte neu anmelden." : r.status === 403 ? "Schalten ist hier nicht erlaubt." : `Fehler ${r.status}`);
    D.steuerung = await r.json(); steuerungZeichnen();
    m.textContent = daten.wr === "aus" ? "Ausgeschaltet. homi hält den Standby, bis du wieder einschaltest." : daten.wr === "ein" ? "Eingeschaltet. Der Wechselrichter prüft das Netz und speist in ca. 2 Minuten wieder ein." : "Gespeichert.";
    for (const t of [4000, 15000, 60000, 150000]) setTimeout(async () => { try { D.steuerung = await holen("steuerung"); steuerungZeichnen(); } catch {} }, t);
  } catch (e) { m.className = "wr-meldung fehler"; m.textContent = e.message; }
  $("st-knopf").disabled = false;
}
$("st-knopf").addEventListener("click", () => {
  const s = D.steuerung; if (!s) return;
  const ziel = s.schalter.wr === "aus" ? "ein" : "aus";
  if (ziel === "aus" && !wrBestaetigen) {      // Ausschalten braucht einen zweiten Tipp innert 5 s
    wrBestaetigen = setTimeout(() => { wrBestaetigen = null; steuerungZeichnen(); }, 5000);
    $("st-knopf").className = "wr-knopf bestaetigen";
    $("st-knopf-text").textContent = "Wirklich ausschalten?"; $("st-knopf-klein").textContent = "nochmals tippen";
    return;
  }
  clearTimeout(wrBestaetigen); wrBestaetigen = null;
  steuerungSenden({ wr: ziel });
});
$("st-regel").addEventListener("change", e => steuerungSenden({ regel: e.target.checked }));

/* ======================= Übersicht: Steckdosen (myStrom) ======================= */
const LADEN = '<svg viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12.5 7 10 12h4l-2.5 5"/></svg>';
const watt = w => w >= 1000 ? `${zahl(w / 1000, w % 1000 ? 1 : 0)} kW` : `${zahl(w, 0)} W`;
function geraeteZeichnen() {
  const d = D.geraete;
  $("geraete-karten").innerHTML = (d && d.geraete || []).map(g => {
    const l = g.live || {}, h = g.heute || {}, w = g.woche || {};
    if (g.nur_messen) return `<article class="karte geraet">
      <div class="karte-kopf"><h2>${g.name}</h2><span class="leise">misst nur</span></div>
      <div class="g-oben"><span class="g-icon">${LADEN}</span><div><b>${l.erreichbar === false ? "Steckdose nicht erreichbar" : `${zahl(l.leistung_w || 0, 0)} W`}</b><small>${l.grund || "&nbsp;"}</small></div></div>
      <div class="zeile"><span>Heute</span><b>${zahl(h.kwh, 2)} kWh · ${h.kwh ? Math.round(100 * h.solar_kwh / h.kwh) : 0} % Solar</b></div>
      <div class="zeile"><span>Letzte 7 Tage</span><b>${zahl(w.kwh, 1)} kWh</b></div>
      <details class="erkl"><summary>So misst homi</summary><p>${g.regel}</p></details>
    </article>`;
    const zustand = l.erreichbar === false ? "Steckdose nicht erreichbar" : l.an ? `Lädt · ${zahl(l.leistung_w, 0)} W` : "Aus";
    return `<article class="karte geraet${l.an ? " an" : ""}">
      <div class="karte-kopf"><h2>${g.name}</h2><span class="leise">an ab ${watt(g.ein_ab_w)} Überschuss</span></div>
      <div class="g-oben"><span class="g-icon">${LADEN}</span><div><b>${zustand}</b><small>${l.grund || "&nbsp;"}</small></div></div>
      <div class="seg klein" role="group" aria-label="Modus">${[["auto", "Automatik"], ["ein", "Ein"], ["aus", "Aus"]].map(([m, t]) =>
        `<button type="button" data-id="${g.id}" data-modus="${m}" class="${g.modus === m ? "an" : ""}" aria-pressed="${g.modus === m}">${t}</button>`).join("")}</div>
      <div class="zeile"><span>Heute</span><b>${zahl(h.kwh, 2)} kWh · ${h.kwh ? Math.round(100 * h.solar_kwh / h.kwh) : 0} % Solar</b></div>
      <div class="zeile"><span>Letzte 7 Tage</span><b>${zahl(w.kwh, 1)} kWh · ${zahl(w.laufzeit_h, 1)} h</b></div>
      <details class="erkl"><summary>So schaltet homi</summary><p>${g.regel}</p></details>
    </article>`;
  }).join("");
}
$("geraete-karten").addEventListener("click", async e => {
  const b = e.target.closest("button[data-modus]"); if (!b) return;
  try {
    const r = await fetch("api/geraete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: b.dataset.id, modus: b.dataset.modus }) });
    if (!r.ok) throw new Error();
    D.geraete = await r.json(); geraeteZeichnen();
    setTimeout(async () => { try { D.geraete = await holen("geraete"); geraeteZeichnen(); } catch {} }, 4000);
  } catch { b.textContent = "Fehler"; }
});

/* ======================= Übersicht: Infrarotheizung (Tuya) ======================= */
function heizungZeichnen() {
  const d = D.heizung;
  $("heizung").hidden = !d || !d.aktiv;
  if (!d || !d.aktiv) return;
  const l = d.live || {}, v = d.vorgabe || {}, k = d.kuscheln || {}, n = d.naechster || {};
  const grad = c => c == null ? "aus" : `${zahl(c, c % 1 ? 1 : 0)} °C`;
  $("heizung").classList.toggle("an", !!l.heizt); $("heizung").classList.toggle("kuschel", !!k.aktiv);
  $("hz-name").textContent = d.name;
  $("hz-plan").textContent = (d.plan || []).map(p => `${p.ab} ${grad(p.soll_c)}`).join(" · ");
  $("hz-ist").textContent = l.erreichbar === false ? "Heizung nicht erreichbar" : l.ist_c != null ? `${zahl(l.ist_c, 1)} °C im Raum` : "–";
  $("hz-grund").textContent = v.grund || "\u00a0";
  $("hz-soll").textContent = l.erreichbar ? (l.an ? grad(l.soll_c) + (l.heizt ? ` · heizt ~${watt(l.leistung_w)}` : " · heizt nicht") : "aus") : "–";
  const h = d.heute || {}, w = d.woche || {};
  $("hz-heute").textContent = `${zahl(h.kwh, 2)} kWh · ${h.kwh ? Math.round(100 * h.solar_kwh / h.kwh) : 0} % Solar`;
  $("hz-woche").textContent = `${zahl(w.kwh, 1)} kWh · ${zahl(w.heiz_h, 1)} h geheizt`;
  $("hz-naechst").textContent = k.aktiv ? `Kuscheln bis ${k.bis.slice(11, 16)}` : n.zeit ? `${n.zeit.slice(11, 16)} → ${grad(n.soll_c)}` : "–";
  $("hz-kuscheln").textContent = k.aktiv ? `Kuscheln beenden (läuft bis ${k.bis.slice(11, 16)})` : `Kuscheln · ${k.soll_c} °C für ${k.stunden} Stunden`;
  $("hz-regel").textContent = d.regel;
}
$("hz-kuscheln").addEventListener("click", async e => {
  const b = e.currentTarget, an = !(D.heizung && D.heizung.kuscheln && D.heizung.kuscheln.aktiv);
  b.disabled = true;
  try {
    const r = await fetch("api/heizung", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kuscheln: an }) });
    if (!r.ok) throw new Error();
    D.heizung = await r.json(); heizungZeichnen();
    setTimeout(async () => { try { D.heizung = await holen("heizung"); heizungZeichnen(); } catch {} }, 4000);
  } catch { b.textContent = "Fehler – nochmals versuchen"; }
  b.disabled = false;
});

/* ======================= Strompreis: Vergütung ab 2027 ======================= */
function verguetungZeichnen() {
  const v = D.verguetung;
  $("verguetung").hidden = !v || !v.quartale || !v.quartale.length;
  if ($("verguetung").hidden) return;
  const MOD = [["fix", "Fester Tarif (heute)"], ["referenzmarkt", "Quartalsdurchschnitt"], ["boerse", "Börsenpreis + Ausgleich"], ["boerse_abgeregelt", "… mit Abregeln"]];
  const qs = v.quartale.slice(-2);
  $("vg-modell").textContent = `dein Modell: ${v.modell_name}`;
  const q = qs[qs.length - 1], w = q.wert_chf, best = MOD.reduce((a, m) => w[m[0]] > w[a[0]] ? m : a);
  $("vg-satz").innerHTML = `Im ${q.laufend ? "laufenden " : ""}Quartal ${q.quartal.replace("-", " ")} hätte dir <b>${best[1]}</b> am meisten gebracht. `
    + `Minimalvergütung ${zahl(v.minimal_rp, 1)} Rp., Quartalsdurchschnitt bisher ${zahl(q.rmp_rp, 1)} Rp. → Ausgleich <b>${zahl(q.ausgleich_rp, 2)} Rp./kWh</b>, `
    + `abregeln lohnt sich ab 2027 erst unter <b>${zahl(q.schwelle_rp, 1)} Rp.</b>`;
  $("vg-tabelle").innerHTML = `<thead><tr><th>CHF</th>${qs.map(x => `<th>${x.quartal.slice(5)}${x.laufend ? "*" : ""}</th>`).join("")}</tr></thead><tbody>`
    + MOD.map(([k, t]) => `<tr${k === best[0] ? ' class="best"' : ""}><td>${t}</td>${qs.map(x => `<td>${zahl(x.wert_chf[k], 2)}</td>`).join("")}</tr>`).join("")
    + `<tr class="klein"><td>Eingespeist</td>${qs.map(x => `<td>${zahl(x.einspeisung_mit_preis_kwh, 0)} kWh</td>`).join("")}</tr>`
    + `<tr class="klein"><td>Quartalsdurchschnitt</td>${qs.map(x => `<td>${zahl(x.rmp_rp, 1)} Rp.</td>`).join("")}</tr></tbody>`;
  $("vg-erkl").textContent = v.erklaerung;
  $("vg-basis").textContent = `* laufendes Quartal (${qs.map(x => x.quartal).join(", ")}). Verglichen werden die eingespeisten kWh, für die homi den Börsenpreis kennt. Quartalsdurchschnitt: ${q.rmp_quelle}.`
    + (v.ausgleich_bei_minuspreis ? "" : " Annahme: bei negativen Preisen kein Ausgleich.");
}

/* ======================= LEG: Lokale Elektrizitätsgemeinschaft ======================= */
function legZeichnen() {
  const l = D.leg;
  $("leg").hidden = !l || !l.aktiv || !l.monate || !l.monate.length;
  if ($("leg").hidden) return;
  const alle = l.monate, ms = alle.slice(-6), m = alle[alle.length - 1], s = l.summe || {};
  const vz = x => x == null ? "–" : (x > 0 ? "+" : "") + chf(x);
  const mname = x => new Date(x.monat + "-01").toLocaleDateString("de-CH", { month: "short", year: "2-digit" });
  $("leg-stand").textContent = l.abruf && l.abruf.zuletzt ? `abgerufen ${new Date(l.abruf.zuletzt).toLocaleString("de-CH", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}${l.abruf.ok === false ? " · Abruf gestört" : ""}` : "";
  $("leg-satz").innerHTML = `Im ${new Date(m.monat + "-01").toLocaleDateString("de-CH", { month: "long" })} gingen <b>${zahl(m.an_leg_kwh, 0)} kWh</b> deines Solarstroms an die Gemeinschaft (${zahl(m.leg_anteil_pct, 0)} % der Einspeisung), `
    + `zu ${zahl(m.leg_rp, 2)} Rp. statt ${zahl(m.gws_rp, 2)} Rp. beim Netzbetreiber: <b class="${m.vorteil_chf < 0 ? "minus" : "plus"}">${vz(m.vorteil_chf)}</b>.`;
  // Kennzahlen und Aufteilung seit Beginn
  const anteil = s.einspeisung_kwh ? 100 * s.an_leg_kwh / s.einspeisung_kwh : 0;
  $("leg-k-vorteil").textContent = vz(s.vorteil_chf); $("leg-k-vorteil").className = s.vorteil_chf < 0 ? "minus" : "plus";
  $("leg-k-an").textContent = `${zahl(s.an_leg_kwh, 0)} kWh`;
  $("leg-k-aus").textContent = `${zahl(s.bezug_leg_kwh, 0)} kWh`;
  const sp = $("leg-split").children;
  sp[0].style.width = anteil + "%"; sp[1].style.width = (100 - anteil) + "%";
  $("leg-split").setAttribute("aria-label", `Seit Beginn ${zahl(anteil, 0)} % der Einspeisung an die Gemeinschaft, ${zahl(100 - anteil, 0)} % ins Netz`);
  $("leg-l-an").textContent = `an die Gemeinschaft ${zahl(anteil, 0)} %`; $("leg-l-netz").textContent = `ins Netz ${zahl(100 - anteil, 0)} %`;
  // Diagramme über alle Monate
  const box1 = $("chart-leg-kwh"), box2 = $("chart-leg-chf");
  const xl = i => alle.length <= 12 || i % 2 === 0 ? mname(alle[i]) : null;
  if (box1.offsetParent) balkenChart(box1, {
    labels: alle.map(x => x.monat), xLabel: xl, fmt: v => `${zahl(v, 0)}`,
    gruppen: [{ werte: alle.map(x => x.an_leg_kwh), farbe: farbe("gruen") }, { werte: alle.map(x => x.ins_netz_kwh), farbe: farbe("blau") }],
    tip: i => `<b>${mname(alle[i])}${alle[i].tage < 28 ? " (bis jetzt)" : ""}</b><br>${zahl(alle[i].an_leg_kwh, 0)} kWh an die Gemeinschaft (${zahl(alle[i].leg_anteil_pct, 0)} %)<br>${zahl(alle[i].ins_netz_kwh, 0)} kWh ins Netz<br>${zahl(alle[i].bezug_leg_kwh, 0)} kWh aus der Gemeinschaft bezogen`,
  });
  if (box2.offsetParent) balkenChart(box2, {
    labels: alle.map(x => x.monat), xLabel: xl, fmt: v => `${zahl(v, 0)} Fr.`,
    gruppen: [{ werte: alle.map(x => x.vorteil_chf), farbe: farbe("gruen") }],
    farbeFn: v => v < 0 ? farbe("rot") : farbe("gruen"),
    tip: i => `<b>${mname(alle[i])}</b><br>${vz(alle[i].vorteil_chf)}<br>LEG ${zahl(alle[i].leg_rp, 2)} Rp. statt ${zahl(alle[i].gws_rp, 2)} Rp. beim Netzbetreiber`,
  });
  $("leg-tabelle").innerHTML = `<thead><tr><th></th>${ms.map(x => `<th>${x.monat.slice(5)}.${x.monat.slice(2, 4)}${x.tage < 28 ? "*" : ""}</th>`).join("")}</tr></thead><tbody>`
    + `<tr><td>An die LEG</td>${ms.map(x => `<td>${zahl(x.an_leg_kwh, 0)} kWh</td>`).join("")}</tr>`
    + `<tr><td>Ins Netz</td>${ms.map(x => `<td>${zahl(x.ins_netz_kwh, 0)} kWh</td>`).join("")}</tr>`
    + `<tr class="klein"><td>Anteil LEG</td>${ms.map(x => `<td>${zahl(x.leg_anteil_pct, 0)} %</td>`).join("")}</tr>`
    + `<tr class="klein"><td>LEG / Netz Rp.</td>${ms.map(x => `<td>${zahl(x.leg_rp, 1)} / ${zahl(x.gws_rp, 1)}</td>`).join("")}</tr>`
    + `<tr class="best"><td>Vorteil LEG</td>${ms.map(x => `<td>${vz(x.vorteil_chf)}</td>`).join("")}</tr></tbody>`;
  $("leg-erkl").textContent = "Die Viertelstundenwerte kommen täglich aus dem Portal der LEG-Betreiberin. Für jede kWh an die Gemeinschaft erhältst du den LEG-Preis (minus Gebühr) "
    + "statt der Rückliefervergütung deines Netzbetreibers; im Winter kann das weniger sein. Dazu kommt der Netzrabatt auf Strom, den du aus der Gemeinschaft beziehst. "
    + "Kassenbuch und Verlauf rechnen die Tage nach, sobald die Daten da sind; Prognose, Amortisation und Wochenbericht nutzen einen Mischsatz aus deinem LEG-Anteil. "
    + "* Monat noch nicht vollständig (die Daten kommen mit etwa einem Tag Verzug).";
}

/* ======================= Strompreis: Abregelung ab 2027 ======================= */
function abregelungZeichnen() {
  const a = D.abregelung;
  $("abregelung").hidden = !a || a.startet || !a.heute;
  if ($("abregelung").hidden) return;
  const tag = (n, t) => !t ? `${n} noch offen (Preise ab dem frühen Nachmittag)` : t.stopps.length
    ? `${n} <b>${t.stopps.join(" und ")}</b> – ${zahl(t.betroffen_kwh, 1)} kWh betroffen${t.ohne_stopp_chf < 0 ? `, trotzdem einspeisen kostete ${chf(-t.ohne_stopp_chf)}` : ""}`
    : `${n} kein Stopp`;
  $("ab-satz").innerHTML = `${tag("Heute", a.heute)}. ${tag("Morgen", a.morgen)}. `
    + (a.abregeln_aktiv ? "homi drosselt in diesen Zeiten automatisch auf den Hausverbrauch." : "Mit deinem festen Tarif regelt homi nicht ab – so sähe es ab 2027 aus.");
  const box = $("chart-abregelung");
  if (box.offsetParent) {
    const h = [a.heute, a.morgen].filter(Boolean).flatMap(t => t.stunden.map(x => ({ ...x, datum: t.datum })));
    balkenChart(box, {
      labels: h.map(x => x.stunde),
      gruppen: [{ werte: h.map(x => x.einspeisung_kwh), farbe: farbe("gruen") }],
      farbeFn: (v, i) => h[i].stopp ? farbe("rot") : farbe("gruen"),
      xLabel: i => h[i].stunde === 0 ? datum(h[i].datum) : (box.clientWidth < 560 ? h[i].stunde === 12 : h[i].stunde % 6 === 0) ? `${h[i].stunde}h` : null,
      tip: i => `<b>${datum(h[i].datum)} ${h[i].stunde}–${h[i].stunde + 1} Uhr</b><br>${zahl(h[i].einspeisung_kwh, 2)} kWh Einspeisung (Prognose)<br>${zahl(h[i].preis_rp, 1)} Rp./kWh${h[i].stopp ? "<br><b>Stopp</b>" : ""}`,
    });
  }
  const m = (a.monate || []).slice(-6);
  const MN = ["Jan.", "Feb.", "März", "April", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."];
  $("ab-tabelle").innerHTML = `<thead><tr><th>Monat</th><th>Stopp-Tage</th><th>Std.</th><th>kWh Stopp</th><th>Einsp.</th></tr></thead><tbody>`
    + m.map(x => `<tr><td>${MN[+x.monat.slice(5) - 1]} ${x.monat.slice(2, 4)}</td><td>${x.stopp_tage}</td><td>${zahl(x.stopp_h, 1)}</td><td>${zahl(x.stopp_kwh, 1)}</td><td>${zahl(x.einspeisung_kwh, 0)}</td></tr>`).join("") + "</tbody>";
  $("ab-erkl").textContent = a.erklaerung + " Rückblick aus deinen Messwerten: Stunden, in denen der Börsenpreis unter der Schwelle lag, und was du in dieser Zeit eingespeist hast.";
}

/* ======================= Mehr: Speicher, Anlage ======================= */
function speicherZeichnen() {
  const s = D.speicher;
  if (!s || !s.speicher) return;
  const max = Math.max(...s.speicher.map(x => x.ersparnis_pro_jahr_chf || 0), 1);
  $("s-tage").textContent = `${zahl(s.speicher[0].tage_gemessen, 0)} Tage gemessen`;
  $("speicher").innerHTML = s.speicher.map(x => `<div class="speicher"><b>${x.name}</b><b>${chf(x.ersparnis_pro_jahr_chf)} / Jahr</b>
    <div class="balken"><i style="width:${Math.round(100 * (x.ersparnis_pro_jahr_chf || 0) / max)}%"></i></div>
    <small>${Math.round(x.autarkie_plus_pct || 0)} % weniger Netzbezug · Ladestand jetzt ${Math.round(x.soc_pct || 0)} %</small></div>`).join("")
    + '<p class="leise">Hochrechnung aus den bisher gemessenen Tagen, Winter und Sommer unterscheiden sich stark.</p>';
}

/* ======================= Laden ======================= */
function zeichnen() {
  flussZeichnen(); kpisZeichnen(); prognoseZeichnen(); preisZeichnen(); warnungZeichnen();
  verlauf24Zeichnen(); verlaufZeichnen(); boerseZeichnen(); planZeichnen(); speicherZeichnen(); amortZeichnen(); beraterZeichnen(); werZeichnen(); steuerungZeichnen(); geraeteZeichnen(); heizungZeichnen(); verguetungZeichnen(); legZeichnen(); abregelungZeichnen();
}
function serverZeichnen() {
  const sv = D.status && D.status.server;
  if (!sv || !sv.leistung_w) return;
  const warn = sv.warnungen || [];
  $("a-server").textContent = `${zahl(sv.leistung_w, 1)} W · ${zahl(sv.temp_c, 0)} °C`;
  $("a-server2").textContent = warn.length ? `⚠ ${warn.join(" · ")}` : `${zahl(sv.cpu_pct, 0)} % · ${zahl(sv.ram_pct, 0)} % · ${zahl(sv.disk_pct, 0)} %`;
  $("a-server2").classList.toggle("minus", warn.length > 0);
}
async function status() {
  try { D.status = await holen("status"); flussZeichnen(); kpisZeichnen(); preisZeichnen(); serverZeichnen(); }
  catch { const l = $("live"); l.className = "live fehler"; l.lastElementChild.textContent = "offline"; }
}
async function minute() {
  try { D.hist = await holen("history"); } catch {}
  try { const r = await holen(`archiv?aufloesung=tag&von=${iso(new Date())}&bis=${iso(new Date())}`); D.heute = r.zeilen[0] || null; } catch {}
  try { D.steuerung = await holen("steuerung"); } catch {}
  try { D.geraete = await holen("geraete"); } catch {}
  try { D.heizung = await holen("heizung"); } catch {}
  kpisZeichnen(); verlauf24Zeichnen(); amortZeichnen(); steuerungZeichnen(); geraeteZeichnen(); heizungZeichnen();
}
async function selten() {
  for (const [k, p] of [["boerse", "boerse"], ["ein", "einspeisung"], ["prog", "prognose"], ["speicher", "speicher"], ["amort", "amortisation"], ["berater", "berater"], ["zuordnung", "zuordnung"], ["steuerung", "steuerung"], ["verguetung", "verguetung"], ["leg", "leg"], ["abregelung", "abregelung"]]) {
    try { D[k] = await holen(p); } catch {}
  }
  zeichnen();
}
async function start() {
  try { sessionStorage.removeItem("homi-neuladen"); } catch {}   // Neuladen-Seite: Wartezeit wieder von vorne
  try {
    D.info = await holen("info");
    $("titel").textContent = D.info.titel; $("a-titel").textContent = D.info.titel;
    $("a-kwp").textContent = D.info.kwp ? `${zahl(D.info.kwp, 1)} kW` : "–";
    document.title = `homi · ${D.info.titel}`;
  } catch {}
  await status(); await minute(); await selten();
  try { const a = await holen(`archiv?aufloesung=monat&von=${iso(new Date(Date.now() - 5 * 365 * 864e5))}&bis=${iso(new Date())}`); if (a.erste_daten) $("a-seit").textContent = new Date(a.erste_daten).toLocaleDateString("de-CH"); } catch {}
  setInterval(status, 5000);
  setInterval(minute, 60000);
  setInterval(selten, 10 * 60000);
}
let groesse = 0;
addEventListener("resize", () => { clearTimeout(groesse); groesse = setTimeout(zeichnen, 150); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { status(); minute(); } });
const anfang = (location.hash || "").slice(1);
if (["verlauf", "preise", "berater", "mehr"].includes(anfang)) tabZeigen(anfang, false);
start();

/* ======================= Konto (homi-login) ======================= */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const kontoMeldung = t => { $("k-meldung").textContent = t; };
const geraetName = () => { const u = navigator.userAgent;
  return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : "Gerät"; };
async function loginPost(pfad, daten) {
  const r = await fetch(pfad, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(daten || {}) });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error(j.fehler || "Fehler " + r.status);
  return j;
}
async function kontoLaden() {
  let r;
  try { r = await fetch("/login/ich", { cache: "no-store" }); } catch { return; }
  if (r.status !== 200) return;                        // Instanz ohne Login (Browser-Passwort oder offen)
  const k = await r.json();
  $("konto").hidden = false;
  $("k-email").textContent = k.email;
  const datumKurz = s => s ? new Date(s).toLocaleDateString("de-CH") : "noch nie";
  $("k-passkeys").innerHTML = k.passkeys.map(p => `<li><div>🔐 ${esc(p.name)}<small>eingerichtet ${datumKurz(p.erstellt)} · zuletzt benutzt ${datumKurz(p.zuletzt)}</small></div>
    <button type="button" data-id="${esc(p.id)}">Entfernen</button></li>`).join("");
  $("k-pk-text").hidden = k.passkeys.length > 0;
  $("k-pk-neu").textContent = k.passkeys.length ? "Weiteres Gerät einrichten" : "Face ID / Fingerabdruck einrichten";
  if (!window.PublicKeyCredential) { $("k-pk-neu").hidden = true; $("k-pk-text").textContent = "Dieser Browser kann keine Passkeys – du meldest dich mit dem Code per Mail an."; }
}
$("k-passkeys").onclick = async e => {
  const b = e.target.closest("button[data-id]");
  if (!b) return;
  try { await loginPost("/login/passkey/entfernen", { id: b.dataset.id }); kontoMeldung("Passkey entfernt."); kontoLaden(); }
  catch (err) { kontoMeldung("Entfernen hat nicht geklappt: " + err.message); }
};
$("k-pk-neu").onclick = async () => {
  try {
    const o = await (await fetch("/login/passkey/neu-optionen", { cache: "no-store" })).json();
    const c = await navigator.credentials.create({ publicKey: {
      challenge: u8(o.challenge), rp: o.rp, user: { ...o.user, id: u8(o.user.id) }, pubKeyCredParams: o.pubKeyCredParams,
      authenticatorSelection: o.authenticatorSelection, attestation: o.attestation, timeout: o.timeout,
      excludeCredentials: (o.excludeCredentials || []).map(x => ({ type: x.type, id: u8(x.id) })) } });
    await loginPost("/login/passkey/neu", { name: geraetName(), credential: { id: c.id, rawId: b64url(c.rawId),
      response: { clientDataJSON: b64url(c.response.clientDataJSON), attestationObject: b64url(c.response.attestationObject) } } });
    kontoMeldung("Eingerichtet! Ab jetzt meldest du dich hier mit Face ID oder Fingerabdruck an.");
    kontoLaden();
  } catch (err) {
    kontoMeldung(err.name === "InvalidStateError" ? "Dieses Gerät ist schon eingerichtet." : err.name === "NotAllowedError" ? "Abgebrochen." : "Einrichten hat nicht geklappt: " + err.message);
  }
};
$("k-abmelden").onclick = async () => {
  try { await loginPost("/login/abmelden"); } catch {}
  location.href = "/login/";
};
kontoLaden();

/* ======================= App & Push ======================= */
const app = {
  reg: null, installEvent: null,
  istIos: /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1),
  installiert: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
};
const meldung = t => { $("app-meldung").textContent = t; };
const themen = () => [...document.querySelectorAll("#app .schalter input")];
function u8(b64) {
  const s = atob((b64 + "=".repeat((4 - b64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
async function pushApi(aktion, abo) {
  const r = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aktion, abo, themen: themen().filter(x => x.checked).map(x => x.value) }) });
  if (!r.ok) throw new Error("Server antwortet " + r.status);
  return r.json();
}
function pushAnzeigen(an) {
  $("push-an").hidden = an; $("push-aus").hidden = !an; $("push-test").hidden = !an;
  const st = $("push-status");
  st.className = "status-zeile" + (an ? " an" : "");
  st.textContent = an ? "✓ Benachrichtigungen sind auf diesem Gerät aktiv" : "Benachrichtigungen sind auf diesem Gerät aus";
}
async function pushZustand() {
  const abo = app.reg && await app.reg.pushManager.getSubscription();
  const imBrowser = !!abo && Notification.permission === "granted";
  pushAnzeigen(imBrowser);
  if (!imBrowser) return abo;
  for (let v = 0; v < 3; v++) {
    try {
      const z = await pushApi("lesen", abo.toJSON());
      if (z.angemeldet) themen().forEach(x => { x.checked = z.themen.includes(x.value); });
      pushAnzeigen(z.angemeldet);
      break;
    } catch { await new Promise(r => setTimeout(r, 1500 * (v + 1))); }
  }
  return abo;
}
$("push-an").onclick = async () => {
  try {
    if (!app.reg || !("PushManager" in window)) {
      return meldung(app.istIos && !app.installiert
        ? "Auf dem iPhone gehen Benachrichtigungen erst, wenn homi auf dem Home-Bildschirm ist (ab iOS 16.4). Danach homi dort öffnen."
        : "Dieser Browser kann leider keine Benachrichtigungen.");
    }
    if (await Notification.requestPermission() !== "granted") return meldung("Benachrichtigungen sind blockiert – bitte in den Einstellungen des Browsers erlauben.");
    const { schluessel } = await holen("push");
    if (!schluessel) return meldung("Benachrichtigungen sind auf dem Server noch nicht eingerichtet.");
    meldung("Einen Moment, ich melde dein Gerät an …");
    const abo = await app.reg.pushManager.getSubscription() || await Promise.race([
      app.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(schluessel) }),
      new Promise((_, nein) => setTimeout(() => nein(new Error("der Push-Dienst des Browsers antwortet nicht")), 20000)),
    ]);
    await pushApi("anmelden", abo.toJSON());
    await pushZustand();
    meldung("Fertig! Tippe auf «Testnachricht senden», um es auszuprobieren.");
  } catch (e) { meldung("Das hat nicht geklappt: " + e.message); }
};
$("push-aus").onclick = async () => {
  try {
    const abo = await app.reg.pushManager.getSubscription();
    if (abo) { await pushApi("abmelden", abo.toJSON()).catch(() => {}); await abo.unsubscribe(); }
    await pushZustand(); meldung("Benachrichtigungen ausgeschaltet.");
  } catch (e) { meldung("Fehler: " + e.message); }
};
$("push-test").onclick = async () => {
  try { await pushApi("test", (await app.reg.pushManager.getSubscription()).toJSON()); meldung("Unterwegs – die Nachricht kommt in ein paar Sekunden."); }
  catch (e) { meldung("Test hat nicht geklappt: " + e.message); }
};
themen().forEach(x => x.onchange = async () => {
  const abo = app.reg && await app.reg.pushManager.getSubscription();
  if (abo && !$("push-aus").hidden) {
    try { await pushApi("anmelden", abo.toJSON()); meldung("Gespeichert."); } catch (e) { meldung("Fehler: " + e.message); }
  }
});
addEventListener("beforeinstallprompt", e => { e.preventDefault(); app.installEvent = e; $("app-install").hidden = false; });
$("app-install").onclick = async () => {
  if (!app.installEvent) return;
  app.installEvent.prompt(); await app.installEvent.userChoice;
  app.installEvent = null; $("app-install").hidden = true;
};
addEventListener("appinstalled", () => meldung("homi ist installiert – du findest es bei deinen Apps."));
if (app.installiert) $("app-text").textContent = "homi läuft als App. Wähle, worüber ich dich benachrichtigen soll:";
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(r => { app.reg = r; pushZustand(); }).catch(() => {});
}
