// Verwaltung: Bestellungen ansehen, Status setzen (nur nach Anmeldung, nginx auth_request → X-Homi-Email)
const esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const chf = (x) => "CHF " + x.toFixed(2);
const NAME = { offen: "offen (nicht bezahlt)", bezahlt: "bezahlt – jetzt drucken lassen", bestellt: "bei Druckerei bestellt", versendet: "versendet", storniert: "storniert", abgebrochen: "abgebrochen" };
async function laden() {
  const r = await fetch("/api/admin/bestellungen");
  if (r.status === 401) { location.href = "/login/?ziel=/admin"; return; }
  const d = await r.json(), B = d.bestellungen;
  const bezahlt = B.filter((b) => ["bezahlt", "bestellt", "versendet"].includes(b.status));
  document.getElementById("a-info").textContent = `${B.length} Bestellungen · ${bezahlt.length} bezahlt · Umsatz ${chf(bezahlt.reduce((s, b) => s + b.total_chf, 0))}`
    + (d.demo ? " · Demo-Modus (Payrexx nicht verbunden)" : "") + (d.modus !== "live" ? " · Testbetrieb" : "");
  document.getElementById("a-liste").innerHTML = B.length ? `<table><tr><th>Datum</th><th>Status</th><th>Artikel</th><th>Lieferadresse</th><th>Total</th><th></th></tr>`
    + B.map((b) => { const k = b.kunde; return `<tr data-id="${b.id}">
      <td>${new Date(b.erstellt * 1000).toLocaleString("de-CH", { dateStyle: "short", timeStyle: "short" })}<br><small class="gedaempft">${b.id}${b.zahlung?.modus ? " · " + esc(b.zahlung.modus) : ""}</small></td>
      <td><span class="status s-${b.status}">${esc(NAME[b.status] || b.status)}</span>${b.sendung ? `<br><small>${esc(b.sendung)}</small>` : ""}</td>
      <td>${b.posten.map((p) => `${p.anzahl} × ${esc(p.titel)}`).join("<br>")}</td>
      <td>${esc(k.vorname)} ${esc(k.nachname)}<br>${esc(k.strasse)}<br>${esc(k.plz)} ${esc(k.ort)} (${esc(k.land)})<br><small>${esc(k.email)}${k.telefon ? " · " + esc(k.telefon) : ""}</small>${k.bemerkung ? `<br><small>«${esc(k.bemerkung)}»</small>` : ""}</td>
      <td>${chf(b.total_chf)}</td>
      <td style="min-width:200px">${b.status === "bezahlt" ? '<button data-s="bestellt">Bei Druckerei bestellt</button>' : ""}
        ${["bezahlt", "bestellt"].includes(b.status) ? '<input placeholder="Sendungsnummer" data-sendung><button data-s="versendet">Versendet</button>' : ""}
        ${["offen", "bezahlt", "bestellt"].includes(b.status) ? '<button data-s="storniert">Stornieren</button>' : ""}
        <input placeholder="Notiz" data-notiz value="${esc(b.notiz)}"></td></tr>`; }).join("") + "</table>"
    : "<p>Noch keine Bestellungen.</p>";
  document.querySelectorAll("[data-s]").forEach((k) => k.onclick = async () => {
    const tr = k.closest("tr"), s = k.dataset.s;
    if (s === "storniert" && !confirm("Bestellung stornieren? (Geld bei Bedarf in Payrexx zurückzahlen)")) return;
    const body = { status: s }, sn = tr.querySelector("[data-sendung]");
    if (s === "versendet" && sn) body.sendung = sn.value;
    await fetch(`/api/admin/bestellung/${tr.dataset.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    laden();
  });
  document.querySelectorAll("[data-notiz]").forEach((x) => x.onchange = () =>
    fetch(`/api/admin/bestellung/${x.closest("tr").dataset.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notiz: x.value }) }));
}
laden();
