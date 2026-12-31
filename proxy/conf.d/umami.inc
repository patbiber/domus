# Umami-Zählskript vor </head> einsetzen (Website-ID je Host aus 02-umami.conf). Accept-Encoding leer, damit die
# Antwort unkomprimiert kommt (sub_filter kann nicht in gzip ersetzen). Do Not Track wird respektiert. Ohne Abfrageteil
# und «#» (exclude-search/-hash): der Solarcheck schreibt die Adresse in den Hash, das gehört nicht in die Statistik.
# Ohne Seitentitel (before-send leert ihn): Titel enthalten z. B. den homi-Kundennamen oder Aufgaben in Vikunja.
# Ändert sich das Inline-Script, den sha256-Hash in der CSP von shine.biber.solar.conf anpassen.
proxy_set_header Accept-Encoding "";
sub_filter '</head>' '<script>window.umamiOhneTitel=function(t,p){if(p)p.title="";return p}</script><script defer data-before-send="umamiOhneTitel" src="https://stats.biber.solar/s.js" data-website-id="$umami_id" data-do-not-track="true" data-exclude-search="true" data-exclude-hash="true"></script></head>';
sub_filter_once on;
