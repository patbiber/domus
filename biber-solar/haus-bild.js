// Screenshot des Pixel-Hauses aus Retro-homi für den Domus-Beitrag auf biber.solar (haus-bild.sh, Puppeteer-Container).
// Nur die Szene (Canvas #scene), Handy-Breite, dreifache Auflösung (Bild über die ganze Textbreite), WebP. Aufruf: node haus-bild.js /w/domus-haus-1.webp
const puppeteer = require('puppeteer'), http = require('http');
const ziel = process.argv[2];
// Die Figuren der Bewohner brauchen /api/netzwerk; das liefert homi nur für home.biber.solar → mit diesem Host holen
const holen = pfad => new Promise((ok, f) => http.get({host: '192.168.1.23', port: 8099, path: pfad, headers: {Host: 'home.biber.solar'}},
  r => { let d = ''; r.on('data', c => d += c); r.on('end', () => ok({s: r.statusCode, d})); }).on('error', f));
(async () => {
  const b = await puppeteer.launch({args: ['--no-sandbox']});
  const p = await b.newPage();
  await p.setViewport({width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true});
  await p.evaluateOnNewDocument(() => { try { localStorage.setItem('homi-reiter', 'jetzt'); } catch {} });
  await p.setRequestInterception(true);
  p.on('request', async r => {
    const u = new URL(r.url());
    if (u.pathname === '/api/netzwerk') {
      try { const x = await holen(u.pathname + u.search); return r.respond({status: x.s, contentType: 'application/json', body: x.d}); } catch { return r.abort(); }
    }
    r.continue();
  });
  await p.goto('http://192.168.1.23:8099/', {waitUntil: 'domcontentloaded', timeout: 30000});
  await new Promise(r => setTimeout(r, 12000));          // Daten, Wetter und Figuren laufen ein
  const el = await p.$('#scene');
  await el.screenshot({path: ziel, type: 'webp', quality: 85});
  console.log('gespeichert', ziel);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
