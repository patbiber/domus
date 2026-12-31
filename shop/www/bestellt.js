// Statusseite nach der Bezahlung: fragt den Server (der bei Payrexx nachprüft), wiederholt solange «offen»
const q = new URLSearchParams(location.search), b = q.get("b"), t = q.get("t");
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const chf = (x) => "CHF " + x.toFixed(2);
const TEXT = {
  offen: ["Zahlung wird geprüft …", "Sobald der Zahlungsanbieter die Zahlung bestätigt, geht es weiter. Das dauert meist nur Sekunden."],
  bezahlt: ["Danke! Bezahlt.", "Wir lassen dein Shirt jetzt drucken. Eine Bestätigung kommt per E-Mail."],
  bestellt: ["In Produktion", "Dein Shirt wird gerade für dich gedruckt."],
  versendet: ["Unterwegs", "Dein Paket ist auf dem Weg zu dir."],
  abgebrochen: ["Nicht bezahlt", "Die Zahlung wurde abgebrochen oder abgelehnt. Es wurde nichts belastet."],
  storniert: ["Storniert", "Diese Bestellung wurde storniert."],
};
let versuche = 0;
async function laden() {
  const r = await fetch(`/api/bestellung/${encodeURIComponent(b)}?t=${encodeURIComponent(t)}`);
  if (!r.ok) { document.getElementById("b-box").innerHTML = "<p>Diese Bestellung gibt es nicht (Link unvollständig?).</p>"; return; }
  const d = await r.json(), [titel, text] = TEXT[d.status] || [d.status, ""];
  document.getElementById("b-titel").textContent = d.status === "bezahlt" ? `Danke, ${d.vorname}!` : titel;
  document.getElementById("b-box").innerHTML = `<p><span class="status s-${d.status}">${esc(titel)}</span></p><p>${esc(text)}</p>
    ${d.sendung ? `<p>Sendungsnummer: <b>${esc(d.sendung)}</b></p>` : ""}
    <table>${d.posten.map((p) => `<tr><td>${p.anzahl} ×</td><td>${esc(p.titel)}</td><td style="text-align:right">${chf(p.preis_chf * p.anzahl)}</td></tr>`).join("")}
    <tr><td></td><td>Versand</td><td style="text-align:right">${chf(d.versand_chf)}</td></tr>
    <tr><td></td><td><b>Total</b></td><td style="text-align:right"><b>${chf(d.total_chf)}</b></td></tr></table>
    <p class="gedaempft klein">Bestellnummer ${esc(d.id)}${d.demo ? " · Demo-Bestellung, nichts wurde belastet" : ""}</p>`;
  if (d.status === "offen" && versuche++ < 40) setTimeout(laden, 3000);
}
laden();
