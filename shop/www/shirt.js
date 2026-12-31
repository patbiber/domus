// T-Shirt-Vorschau: Shirt-Umriss in der gewählten Farbe, Design auf der Brust (SVG, ohne Fotos)
function shirtSVG(farbe, bild) {
  const hell = parseInt(farbe.slice(1, 3), 16) > 160;
  const naht = hell ? "rgba(0,0,0,.12)" : "rgba(255,255,255,.12)";
  return `<svg viewBox="0 0 500 520" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="T-Shirt-Vorschau">
    <defs><linearGradient id="sch" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity=".10"/><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient></defs>
    <path d="M170 30 Q250 70 330 30 L470 95 L430 200 L380 180 L380 500 Q250 515 120 500 L120 180 L70 200 L30 95 Z"
      fill="${farbe}" stroke="${naht}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M170 30 Q250 70 330 30 L470 95 L430 200 L380 180 L380 500 Q250 515 120 500 L120 180 L70 200 L30 95 Z" fill="url(#sch)"/>
    <path d="M170 30 Q250 92 330 30" fill="none" stroke="${naht}" stroke-width="6"/>
    <image href="${bild}" x="160" y="110" width="180" height="180"/>
  </svg>`;
}
