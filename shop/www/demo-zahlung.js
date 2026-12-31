// Demo statt Payrexx (nur solange keine Payrexx-Schlüssel eingetragen sind; der Server lehnt es sonst ab)
const q = new URLSearchParams(location.search), b = q.get("b"), t = q.get("t");
fetch(`/api/bestellung/${encodeURIComponent(b)}?t=${encodeURIComponent(t)}`).then((r) => r.json())
  .then((d) => { document.getElementById("d-betrag").textContent = d.total_chf != null ? "CHF " + d.total_chf.toFixed(2) : ""; });
document.querySelectorAll("[data-art]").forEach((k) => k.onclick = async () => {
  await fetch(`/api/demo-zahlung/${encodeURIComponent(b)}`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ t, ok: !!k.dataset.art, art: k.dataset.art }) });
  location.href = `/bestellt.html?b=${encodeURIComponent(b)}&t=${encodeURIComponent(t)}`;
});
