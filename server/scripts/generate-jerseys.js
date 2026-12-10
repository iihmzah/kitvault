'use strict';

// Usage: node server/scripts/generate-jerseys.js
// Writes one SVG per seed product to server/uploads/seed/<slug>.svg.
// Generic garment silhouettes in the club's two colours with a simple pattern and the season
// as small text. Deliberately NO crests, logos, sponsor marks or brand stripes (trademarks).
// Only plain shapes are emitted - no <script>, <image>, links or event attributes.

const fs = require('fs');
const path = require('path');
const { items } = require('./catalogue');

const OUT_DIR = path.resolve(__dirname, '../uploads/seed');
const OUTLINE = 'rgba(0,0,0,0.28)';

/** Escapes text for SVG (the season is ours, but never trust string interpolation into markup). */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Colours come from catalogue.js; accept only #RRGGBB so nothing else reaches the markup. */
const col = (c) => {
  if (!/^#[0-9A-Fa-f]{6}$/.test(c)) throw new Error(`Bad colour ${c}`);
  return c;
};

const SHIRT = 'M140 58 L104 70 L52 104 L76 168 L112 154 L112 344 L288 344 L288 154 L324 168 L348 104 L296 70 L260 58 Q200 100 140 58 Z';
const TANK = 'M146 48 Q200 104 254 48 L278 54 Q282 124 312 154 L312 348 L88 348 L88 154 Q118 124 122 54 Z';

function patternFill(pattern, a, b) {
  switch (pattern) {
    case 'stripes': {
      let r = '';
      for (let x = 100; x < 300; x += 40) r += `<rect x="${x + 20}" y="40" width="20" height="320" fill="${b}"/>`;
      return r;
    }
    case 'halves':
      return `<rect x="200" y="40" width="160" height="320" fill="${b}"/>`;
    case 'centre':
      return `<rect x="172" y="40" width="56" height="320" fill="${b}"/>`;
    case 'sash':
      return `<polygon points="110,120 150,120 300,330 260,330" fill="${b}"/>`;
    case 'hoops': {
      let r = '';
      for (let y = 110; y < 350; y += 48) r += `<rect x="40" y="${y}" width="320" height="24" fill="${b}"/>`;
      return r;
    }
    default:
      return '';
  }
}

function seasonText(season, color, y) {
  return season
    ? `<text x="200" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="700" letter-spacing="2" fill="${color}">${esc(season)}</text>`
    : '';
}

function garment(shape, { colors: [a, b], pattern, season }, trim) {
  const id = shape === SHIRT ? 'shirt' : 'tank';
  return `<defs><clipPath id="${id}"><path d="${shape}"/></clipPath></defs>
<path d="${shape}" fill="${a}"/>
<g clip-path="url(#${id})">${patternFill(pattern, a, b)}</g>
${trim}
<path d="${shape}" fill="none" stroke="${OUTLINE}" stroke-width="3" stroke-linejoin="round"/>
${seasonText(season, pattern === 'plain' ? b : a === '#FFFFFF' ? b : '#FFFFFF', 318)}`;
}

const DRAW = {
  shirt: (art) => garment(SHIRT, art, `<path d="M140 58 Q200 100 260 58" fill="none" stroke="${art.colors[1]}" stroke-width="9"/>
<path d="M52 104 L76 168" stroke="${art.colors[1]}" stroke-width="11"/><path d="M348 104 L324 168" stroke="${art.colors[1]}" stroke-width="11"/>`),
  tank: (art) => garment(TANK, art, `<path d="M146 48 Q200 104 254 48" fill="none" stroke="${art.colors[1]}" stroke-width="9"/>
<path d="M122 54 Q118 124 88 154" fill="none" stroke="${art.colors[1]}" stroke-width="9"/><path d="M278 54 Q282 124 312 154" fill="none" stroke="${art.colors[1]}" stroke-width="9"/>`),
  shorts: ({ colors: [a, b], season }) => `<path d="M112 104 L288 104 L310 300 L214 300 L200 196 L186 300 L90 300 Z" fill="${a}" stroke="${OUTLINE}" stroke-width="3" stroke-linejoin="round"/>
<rect x="112" y="104" width="176" height="22" fill="${b}"/>
<path d="M101 200 L94 296" stroke="${b}" stroke-width="10"/><path d="M299 200 L306 296" stroke="${b}" stroke-width="10"/>
${seasonText(season, b, 340)}`,
  socks: ({ colors: [a, b], season }) => [130, 230].map((x) => `<path d="M${x - 30} 70 L${x + 20} 70 L${x + 20} 250 Q${x + 20} 300 ${x - 30} 300 L${x - 60} 300 Q${x - 80} 280 ${x - 60} 262 L${x - 30} 250 Z" fill="${a}" stroke="${OUTLINE}" stroke-width="3"/>
<rect x="${x - 30}" y="70" width="50" height="30" fill="${b}"/>`).join('\n') + seasonText(season, b, 345),
  football: ({ colors: [a, b] }) => `<circle cx="200" cy="200" r="130" fill="${a}" stroke="${OUTLINE}" stroke-width="4"/>
<polygon points="200,150 248,185 230,240 170,240 152,185" fill="${b}"/>
<path d="M200 150 L200 72 M248 185 L320 160 M230 240 L276 300 M170 240 L124 300 M152 185 L80 160" stroke="${b}" stroke-width="6"/>`,
  basketball: ({ colors: [a, b] }) => `<circle cx="200" cy="200" r="130" fill="${a}" stroke="${b}" stroke-width="6"/>
<path d="M70 200 L330 200 M200 70 L200 330" stroke="${b}" stroke-width="6"/>
<path d="M110 105 Q160 200 110 295 M290 105 Q240 200 290 295" fill="none" stroke="${b}" stroke-width="6"/>`,
  scarf: ({ colors: [a, b] }) => {
    let bars = '';
    for (let i = 0; i < 8; i += 1) bars += `<rect x="${60 + i * 35}" y="160" width="35" height="80" fill="${i % 2 ? b : a}"/>`;
    let fringe = '';
    for (let y = 166; y < 240; y += 12) fringe += `<path d="M60 ${y} L40 ${y + 4} M340 ${y} L360 ${y + 4}" stroke="${a}" stroke-width="4"/>`;
    return `<g transform="rotate(-12 200 200)">${bars}<rect x="60" y="160" width="280" height="80" fill="none" stroke="${OUTLINE}" stroke-width="3"/>${fringe}</g>`;
  },
};

function svgFor(item) {
  const art = { ...item.art, colors: item.art.colors.map(col) };
  const body = DRAW[art.kind](art);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400" role="img" aria-label="${esc(item.name)}">
${body}
</svg>
`;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const item of items) fs.writeFileSync(path.join(OUT_DIR, `${item.slug}.svg`), svgFor(item));
  console.log(`Wrote ${items.length} SVGs to ${OUT_DIR}`);
}

if (require.main === module) main();

module.exports = { svgFor };
