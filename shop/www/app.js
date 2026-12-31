// Biber Shop: Katalog laden, Produkt wählen, Warenkorb (localStorage), Bestellung → Bezahlseite (Payrexx oder Demo)
const $ = (s) => document.querySelector(s);
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const chf = (x) => "CHF " + x.toFixed(2);
let K = null, korb = [], wahl = null;
try { korb = JSON.parse(localStorage.getItem("biber-korb") || "[]"); } catch { korb = []; }
const merken = () => { try { localStorage.setItem("biber-korb", JSON.stringify(korb)); } catch {} zahl(); };
const zahl = () => { $("#korb-zahl").textContent = korb.reduce((s, p) => s + p.anzahl, 0); };

async function start() {
  K = await (await fetch("/api/katalog")).json();
  $("#testbalken").hidden = K.modus === "live";
  if (K.demo) $("#testbalken").textContent += " · Demo-Bezahlung (Payrexx noch nicht verbunden)";
  $("#v-versand").textContent = `${chf(K.versand_chf)} in die Schweiz und nach Liechtenstein · ${K.lieferzeit}`;
  $("#k-land").innerHTML = Object.entries(K.laender).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join("");
  $("#raster").innerHTML = K.designs.map((d) => {
    const a = K.artikel[d.artikel[0]], f = Object.values(a.farben)[0].hex;
    return `<button class="karte" type="button" data-id="${d.id}"><div class="k-bild">${shirtSVG(f, d.bild)}</div>
      <b>${esc(d.name)}</b><span>${esc(a.name)} · ab ${chf(a.preis_chf)}</span></button>`;
  }).join("");
  document.querySelectorAll(".karte").forEach((b) => b.onclick = () => oeffnen(b.dataset.id));
  zahl();
}

function oeffnen(id) {
  const d = K.designs.find((x) => x.id === id), aid = d.artikel[0], a = K.artikel[aid];
  wahl = { design: id, artikel: aid, farbe: Object.keys(a.farben)[0], groesse: a.groessen.includes("M") ? "M" : a.groessen[0] };
  $("#p-name").textContent = d.name;
  $("#p-text").textContent = d.text;
  $("#p-preis").textContent = chf(a.preis_chf);
  $("#p-besch").textContent = a.beschreibung;
  $("#p-anzahl").value = 1;
  $("#p-farben").innerHTML = Object.entries(a.farben).map(([k, f]) =>
    `<button type="button" data-f="${k}" title="${esc(f.name)}" style="background:${f.hex}"></button>`).join("");
  $("#p-groessen").innerHTML = a.groessen.map((g) => `<button type="button" data-g="${g}">${g}</button>`).join("");
  $("#p-farben").querySelectorAll("button").forEach((b) => b.onclick = () => { wahl.farbe = b.dataset.f; zeigen(); });
  $("#p-groessen").querySelectorAll("button").forEach((b) => b.onclick = () => { wahl.groesse = b.dataset.g; zeigen(); });
  zeigen();
  $("#produkt").showModal();
}
function zeigen() {
  const d = K.designs.find((x) => x.id === wahl.design), a = K.artikel[wahl.artikel];
  $("#p-vorschau").innerHTML = shirtSVG(a.farben[wahl.farbe].hex, d.bild);
  $("#p-farben").querySelectorAll("button").forEach((b) => b.classList.toggle("aktiv", b.dataset.f === wahl.farbe));
  $("#p-groessen").querySelectorAll("button").forEach((b) => b.classList.toggle("aktiv", b.dataset.g === wahl.groesse));
}
$("#p-rein").onclick = () => {
  const n = Math.max(1, Math.min(10, parseInt($("#p-anzahl").value, 10) || 1));
  const da = korb.find((p) => p.design === wahl.design && p.artikel === wahl.artikel && p.farbe === wahl.farbe && p.groesse === wahl.groesse);
  if (da) da.anzahl = Math.min(10, da.anzahl + n); else korb.push({ ...wahl, anzahl: n });
  merken();
  $("#produkt").close();
  korbZeigen();
};

function titel(p) {
  const d = K.designs.find((x) => x.id === p.design), a = K.artikel[p.artikel];
  return d && a ? `${a.name} «${d.name}» · ${a.farben[p.farbe]?.name} · ${p.groesse}` : "?";
}
function korbZeigen() {
  korb = korb.filter((p) => K.designs.some((d) => d.id === p.design) && K.artikel[p.artikel]);
  const waren = korb.reduce((s, p) => s + K.artikel[p.artikel].preis_chf * p.anzahl, 0);
  $("#k-liste").innerHTML = korb.length
    ? korb.map((p, i) => `<div class="k-zeile"><div class="k-mini">${shirtSVG(K.artikel[p.artikel].farben[p.farbe].hex, K.designs.find((d) => d.id === p.design).bild)}</div>
        <span>${esc(titel(p))}</span><input type="number" min="1" max="10" value="${p.anzahl}" data-i="${i}" aria-label="Anzahl">
        <b>${chf(K.artikel[p.artikel].preis_chf * p.anzahl)}</b><button type="button" class="weg" data-weg="${i}" aria-label="Entfernen">✕</button></div>`).join("")
      + `<div class="k-summe"><span>Versand</span><b>${chf(K.versand_chf)}</b></div>
         <div class="k-summe total"><span>Total</span><b>${chf(waren + K.versand_chf)}</b></div>`
    : '<p class="gedaempft">Der Warenkorb ist leer.</p>';
  $("#k-liste").querySelectorAll("input").forEach((x) => x.onchange = () => {
    korb[x.dataset.i].anzahl = Math.max(1, Math.min(10, parseInt(x.value, 10) || 1)); merken(); korbZeigen();
  });
  $("#k-liste").querySelectorAll("[data-weg]").forEach((x) => x.onclick = () => { korb.splice(+x.dataset.weg, 1); merken(); korbZeigen(); });
  $("#k-form").hidden = !korb.length;
  if (!$("#korb").open) $("#korb").showModal();
}
$("#korb-knopf").onclick = korbZeigen;
document.querySelectorAll("[data-zu]").forEach((b) => b.onclick = () => b.closest("dialog").close());

$("#k-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), kunde = Object.fromEntries([...f.entries()].filter(([k]) => k !== "agb"));
  const knopf = $("#k-zahlen"), fehl = $("#k-fehler");
  knopf.disabled = true; knopf.textContent = "Einen Moment …"; fehl.hidden = true;
  try {
    const r = await fetch("/api/bestellung", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posten: korb, kunde, agb: f.get("agb") === "on" }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.fehler || "Fehler");
    korb = []; merken();
    location.href = d.link;
  } catch (err) {
    fehl.textContent = err.message; fehl.hidden = false;
    knopf.disabled = false; knopf.textContent = "Weiter zur Bezahlung";
  }
};
start();
