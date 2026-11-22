#!/bin/sh
# Erzeugt energie/www/familie-*.png aus familie-gen.js (Chromium im Puppeteer-Container, nichts wird installiert).
set -e
cd "$(dirname "$0")/.."
AUS=$(mktemp -d); chmod 777 "$AUS"
cat > "$AUS/gen.js" <<'JS'
const puppeteer = require('puppeteer'); const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const p = await b.newPage(); p.on('pageerror', e => { console.log('FEHLER', e.message); process.exit(1); });
  await p.goto('file:///src/figuren/familie-gen.html'); await p.waitForFunction('window.FERTIG', { timeout: 15000 });
  for (const [n, u] of Object.entries(await p.evaluate(() => window.STREIFEN))) fs.writeFileSync('/out/familie-' + n + '.png', Buffer.from(u.split(',')[1], 'base64'));
  await b.close();
})();
JS
docker run --rm -v "$PWD":/src:ro -v "$AUS":/out -v "$AUS/gen.js":/home/pptruser/gen.js ghcr.io/puppeteer/puppeteer:latest node /home/pptruser/gen.js
cp "$AUS"/familie-*.png www/ && rm -rf "$AUS"
echo "fertig: $(ls www/familie-*.png | tr '\n' ' ')"
