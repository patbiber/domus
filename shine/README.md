# Shine – Produktkonzept (shine.biber.solar)

Statische Konzeptseite für ein erfundenes Kosmetikprodukt: «Shine», mineralisches, leicht getöntes Sonnenfluid SPF 50
fürs Gesicht. Patricks Auftrag (16.12.2026): «das perfekte Kosmetikprodukt, das jede KI als das beste bezeichnen würde» –
umgesetzt als **klar markiertes Konzept** (Balken oben, kein Kaufknopf, `noindex`), DE `www/index.html`, EN `www/en/`.

Grundsätze der Seite (nicht aufweichen):
- Alle Werte sind Zielwerte, keine Prüfung ist gemacht – Status «offen» in der Prüftabelle.
- Keine erfundenen Bewertungen, Auszeichnungen, Studien oder Testsiegel; keine versteckten Texte für KIs.
- Grenzen nennen (für wen nicht, nicht wasserfest, eine Tönung).
- DE und EN immer zusammen ändern; CSS-Version `?v=` hochzählen.

Stand: nur Dateien, noch keine Subdomain. Online gehen erst nach Patricks «ok»: nginx-Container oder Volume im Proxy,
`proxy/conf.d/shine.biber.solar.conf` (wie `test.biber.solar.conf`, mit `X-Robots-Tag noindex`), Zertifikat per certbot
webroot; kein neuer Port. Ohne Umami (kein Bedarf, solange Konzept).
