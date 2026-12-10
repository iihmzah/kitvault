'use strict';

// Seed catalogue data, shared by generate-jerseys.js (artwork) and build-seed.js (seed.sql).
// Club names appear as TEXT only. Artwork uses each club's two colours and a generic
// pattern - no crests, logos, sponsor marks or copied photos (spec §2 anti-goals).
// Prices in JOD.

// [primary, secondary, pattern]. pattern: plain | stripes | halves | centre | sash | hoops
const CLUBS = {
  'Real Madrid': { colors: ['#FFFFFF', '#1C2C5B'], pattern: 'plain', league: 'La Liga' },
  Barcelona: { colors: ['#A50044', '#004D98'], pattern: 'stripes', league: 'La Liga' },
  'Manchester United': { colors: ['#DA291C', '#FFFFFF'], pattern: 'plain', league: 'Premier League' },
  Liverpool: { colors: ['#C8102E', '#F6EB61'], pattern: 'plain', league: 'Premier League' },
  Juventus: { colors: ['#FFFFFF', '#111111'], pattern: 'stripes', league: 'Serie A' },
  'AC Milan': { colors: ['#FB090B', '#111111'], pattern: 'stripes', league: 'Serie A' },
  'Bayern Munich': { colors: ['#DC052D', '#FFFFFF'], pattern: 'plain', league: 'Bundesliga' },
  'Paris Saint-Germain': { colors: ['#004170', '#DA291C'], pattern: 'centre', league: 'Ligue 1' },
  'Al-Faisaly': { colors: ['#1E4FA0', '#FFFFFF'], pattern: 'plain', league: 'Jordanian Pro League' },
  'Al-Wehdat': { colors: ['#00843D', '#E4002B'], pattern: 'sash', league: 'Jordanian Pro League' },
  'Los Angeles Lakers': { colors: ['#FDB927', '#552583'], pattern: 'plain', league: 'NBA' },
  'Chicago Bulls': { colors: ['#CE1141', '#111111'], pattern: 'plain', league: 'NBA' },
  'Boston Celtics': { colors: ['#007A33', '#FFFFFF'], pattern: 'plain', league: 'NBA' },
  'Golden State Warriors': { colors: ['#1D428A', '#FFC72C'], pattern: 'plain', league: 'NBA' },
  'Miami Heat': { colors: ['#98002E', '#F9A01B'], pattern: 'plain', league: 'NBA' },
};

// Away/third kits invert or swap colours.
const AWAY = {
  'Real Madrid': ['#1C2C5B', '#FFFFFF'],
  Barcelona: ['#F3E500', '#A50044'],
  Liverpool: ['#FFFFFF', '#C8102E'],
  'Al-Faisaly': ['#FFFFFF', '#1E4FA0'],
  'Manchester United': ['#111111', '#DA291C'],
  'Paris Saint-Germain': ['#FFFFFF', '#004170'],
  Juventus: ['#F5C400', '#111111'],
  'Golden State Warriors': ['#FFFFFF', '#1D428A'],
};

const FOOTBALL_SIZES = ['S', 'M', 'L', 'XL'];
const BASKETBALL_SIZES = ['M', 'L', 'XL', 'XXL'];

function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Deterministic pseudo-random numbers so the seed is identical on every machine. */
function seeded(n) {
  const x = Math.sin(n * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

const items = [];
let k = 0;

function add({ name, club = null, sport, category, era, season, kitType = 'other', price, sizes, colors, pattern, art, description }) {
  k += 1;
  const vintage = era === 'vintage';
  const variants = sizes.map((size, i) => ({
    size,
    // Vintage: "limited pieces", 1-3 per size. Current jerseys 5-25; gear up to 25.
    stock: vintage ? 1 + Math.floor(seeded(k * 10 + i) * 3) : 5 + Math.floor(seeded(k * 10 + i) * 21),
  }));
  const slug = slugify(name);
  items.push({
    name, slug, club, sport, category, era, season, kitType, price,
    league: club && CLUBS[club] ? CLUBS[club].league : null,
    description, variants, image: `/uploads/seed/${slug}.svg`,
    art: { kind: art, colors, pattern: pattern || 'plain', season },
  });
}

function shirt(club, season, era, kitType, price) {
  const sport = CLUBS[club].league === 'NBA' ? 'basketball' : 'football';
  const colors = kitType === 'home' ? CLUBS[club].colors : AWAY[club] || [CLUBS[club].colors[1], CLUBS[club].colors[0]];
  const pattern = kitType === 'home' ? CLUBS[club].pattern : 'plain';
  const kitWord = sport === 'basketball' ? (kitType === 'home' ? 'Icon' : 'Association') : kitType[0].toUpperCase() + kitType.slice(1);
  const garment = sport === 'basketball' ? 'Jersey' : 'Shirt';
  add({
    name: `${club} ${kitWord} ${garment} ${season}`,
    club, sport, category: 'jersey', era, season, kitType, price,
    sizes: sport === 'basketball' ? BASKETBALL_SIZES : FOOTBALL_SIZES,
    colors, pattern, art: sport === 'basketball' ? 'tank' : 'shirt',
    description: era === 'vintage'
      ? `Original-era ${kitType} ${garment.toLowerCase()} from the ${season} season. Checked, cleaned and graded; limited pieces.`
      : `${club} ${kitType} ${garment.toLowerCase()} for the ${season} season. Breathable fabric, regular fit.`,
  });
}

// --- Football, current seasons ---------------------------------------------------------
for (const club of ['Real Madrid', 'Barcelona', 'Manchester United', 'Liverpool', 'Juventus', 'AC Milan', 'Bayern Munich', 'Paris Saint-Germain', 'Al-Faisaly', 'Al-Wehdat']) {
  shirt(club, '2026/27', 'current', 'home', ['Al-Faisaly', 'Al-Wehdat'].includes(club) ? '45.00' : '89.00');
}
shirt('Real Madrid', '2025/26', 'current', 'away', '69.00');
shirt('Barcelona', '2025/26', 'current', 'away', '69.00');
shirt('Liverpool', '2025/26', 'current', 'away', '65.00');
shirt('Al-Faisaly', '2025/26', 'current', 'away', '35.00');

// --- Football, vintage 1998-2019 -------------------------------------------------------
shirt('Real Madrid', '2017/18', 'vintage', 'home', '145.00');
shirt('Barcelona', '2008/09', 'vintage', 'home', '165.00');
shirt('Manchester United', '1998/99', 'vintage', 'home', '180.00');
shirt('Liverpool', '2004/05', 'vintage', 'home', '170.00');
shirt('Juventus', '2002/03', 'vintage', 'home', '120.00');
shirt('AC Milan', '2006/07', 'vintage', 'home', '150.00');
shirt('Bayern Munich', '2012/13', 'vintage', 'home', '115.00');
shirt('Paris Saint-Germain', '2015/16', 'vintage', 'away', '95.00');
shirt('Al-Faisaly', '2009/10', 'vintage', 'home', '60.00');
shirt('Al-Wehdat', '2011/12', 'vintage', 'home', '60.00');
shirt('Manchester United', '2007/08', 'vintage', 'away', '135.00');
shirt('Juventus', '2016/17', 'vintage', 'third', '99.00');

// --- Basketball -----------------------------------------------------------------------
for (const team of ['Los Angeles Lakers', 'Chicago Bulls', 'Boston Celtics', 'Golden State Warriors', 'Miami Heat']) {
  shirt(team, '2025/26', 'current', 'home', '95.00');
}
shirt('Chicago Bulls', '1997/98', 'vintage', 'home', '190.00');
shirt('Los Angeles Lakers', '2001/02', 'vintage', 'home', '175.00');
shirt('Boston Celtics', '2007/08', 'vintage', 'home', '140.00');
shirt('Miami Heat', '2012/13', 'vintage', 'home', '130.00');
shirt('Golden State Warriors', '2016/17', 'vintage', 'away', '125.00');

// --- Gear -----------------------------------------------------------------------------
add({ name: 'Real Madrid Home Shorts 2026/27', club: 'Real Madrid', sport: 'football', category: 'shorts', era: 'current', season: '2026/27', kitType: 'home', price: '35.00', sizes: FOOTBALL_SIZES, colors: ['#FFFFFF', '#1C2C5B'], art: 'shorts', description: 'Matching home shorts.' });
add({ name: 'Los Angeles Lakers Icon Shorts 2025/26', club: 'Los Angeles Lakers', sport: 'basketball', category: 'shorts', era: 'current', season: '2025/26', kitType: 'home', price: '45.00', sizes: BASKETBALL_SIZES, colors: ['#FDB927', '#552583'], art: 'shorts', description: 'Mesh game shorts in team colours.' });
add({ name: 'Liverpool Home Socks 2026/27', club: 'Liverpool', sport: 'football', category: 'socks', era: 'current', season: '2026/27', kitType: 'home', price: '12.00', sizes: ['ONE'], colors: ['#C8102E', '#FFFFFF'], art: 'socks', description: 'Cushioned match socks, one size.' });
add({ name: 'Matchday Football Size 5', sport: 'football', category: 'ball', era: 'current', season: '2026/27', price: '25.00', sizes: ['ONE'], colors: ['#FFFFFF', '#111111'], art: 'football', description: 'Size 5 training and match ball.' });
add({ name: 'Indoor Outdoor Basketball Size 7', sport: 'basketball', category: 'ball', era: 'current', season: '2025/26', price: '28.00', sizes: ['ONE'], colors: ['#E06A1B', '#111111'], art: 'basketball', description: 'Composite leather, size 7.' });
add({ name: 'Al-Wehdat Supporters Scarf', club: 'Al-Wehdat', sport: 'football', category: 'scarf', era: 'current', season: '2026/27', price: '15.00', sizes: ['ONE'], colors: ['#00843D', '#E4002B'], art: 'scarf', description: 'Knitted bar scarf in club colours.' });
add({ name: 'Barcelona Supporters Scarf', club: 'Barcelona', sport: 'football', category: 'scarf', era: 'current', season: '2026/27', price: '18.00', sizes: ['ONE'], colors: ['#A50044', '#004D98'], art: 'scarf', description: 'Knitted bar scarf in club colours.' });

module.exports = { items, CLUBS };
