# Shine – Produktkonzept (shine.biber.solar)

Statische Konzeptseite für ein erfundenes Kosmetikprodukt: «Shine», mineralisches, leicht getöntes Sonnenfluid SPF 50
fürs Gesicht. Patricks Auftrag (16.12.2026): «das perfekte Kosmetikprodukt, das jede KI als das beste bezeichnen würde» –
umgesetzt als **klar markiertes Konzept** (Balken oben, kein Kaufknopf, `noindex`), DE `www/index.html`, EN `www/en/`.

Grundsätze der Seite (nicht aufweichen):
- Alle Werte sind Zielwerte, keine Prüfung ist gemacht – Status «offen» in der Prüftabelle.
- Keine erfundenen Bewertungen, Auszeichnungen, Studien oder Testsiegel; keine versteckten Texte für KIs.
- Grenzen nennen (für wen nicht, nicht wasserfest, eine Tönung).
- DE und EN immer zusammen ändern; CSS-Version `?v=` hochzählen.

Betrieb (online seit 16.12.2026 nach Patricks «ok»): Container `shine` (`compose.yml`, nginx:stable-alpine, read-only,
`nginx.conf`), kein eigener Port, nur über den Proxy `proxy/conf.d/shine.biber.solar.conf` (Let's-Encrypt-Zertifikat
per webroot, `X-Robots-Tag noindex`, strenge CSP ohne Skripte, nur GET/HEAD) plus `www/robots.txt` (alles gesperrt).
Ohne Umami. Eingetragen in `reserve/uebernehmen.sh`, `zurueck-zum-nuc.sh`, `sicherung.sh` und `system/image-update.sh`.
Inhalt ändern: Dateien in `www/` bearbeiten – wirkt sofort (Volume), kein Neustart nötig.
