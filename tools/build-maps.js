// Builds js/maps.js from the interactive-map data on the ARK wiki (ark.wiki.gg, CC BY-NC-SA 3.0).
// Run it again to pick up wiki updates:
//
//   node tools/build-maps.js            (downloads, then builds)
//   node tools/build-maps.js --offline  (rebuilds from data-src/maps without downloading)
//   add --refresh-images to download the map pictures again even if img/maps already has them

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data-src', 'maps');
const OUT = path.join(ROOT, 'js', 'maps.js');
const IMG = path.join(ROOT, 'img', 'maps');                  // map pictures, served with the site
const OFFLINE = process.argv.includes('--offline');
const REFRESH_IMAGES = process.argv.includes('--refresh-images');   // re-download pictures already saved
const HEADERS = { 'User-Agent': 'ArkMate-personal-project/0.1' };

// Which wiki pages make up each map. Pages are under "Data:Maps/".
// `borrow` = this game has no page of its own on the wiki, so use the other game's locations.
// `extra` = more pages to add for that game, even when borrowing (nests from the creature spawn maps).
// `bgFrom` = take that game's map picture from this page instead (same coordinates).
// `areas` = a map split into separate parts with their own picture; the keys above also work per area.
const both = pages => ({ ase: pages, asa: pages });
const MAPS = [
  { id: 'island', name: 'The Island', ase: ['Exploration/The Island/ASE'], asa: ['Exploration/The Island/ASA'] },
  { id: 'center', name: 'The Center', ase: ['Exploration/The Center'], asa: ['Exploration/The Center/ASA'] },
  { id: 'scorched', name: 'Scorched Earth', ase: ['Exploration/Scorched Earth'], asa: ['Exploration/Scorched Earth/ASA'],
    extra: { ase: ['Scorched Earth obelisks', 'Creature Spawns/Scorched Earth/ASE'] } },
  { id: 'aberration', name: 'Aberration', ase: ['Exploration/Aberration'], asa: ['Exploration/Aberration/ASA'],
    extra: { ase: ['Creature Spawns/Aberration/ASE'] } },
  { id: 'extinction', name: 'Extinction', ase: ['Extinction obelisks'], asa: ['Exploration/Extinction/ASA'], bgFrom: { ase: 'Resources/Extinction' } },
  { id: 'ragnarok', name: 'Ragnarok', ase: ['Ragnarok caves', 'Ragnarok obelisks'], asa: ['Exploration/Ragnarok/ASA'],
    extra: { ase: ['Creature Spawns/Ragnarok/ASE'] }, bgFrom: { ase: 'Resources/Ragnarok' } },
  { id: 'valguero', name: 'Valguero', asa: ['Exploration/Valguero/ASA'], borrow: 'ase',
    extra: { ase: ['Creature Spawns/Valguero/ASE'] }, bgFrom: { ase: 'Creature Spawns/Valguero/ASE' } },
  {
    id: 'genesis1', name: 'Genesis: Part 1', borrow: 'ase',
    areas: [
      { name: 'Main map', asa: ['Exploration/Genesis: Part 1/ASA'],
        extra: { ase: ['Creature Spawns/Genesis: Part 1'], asa: ['Creature Spawns/Genesis: Part 1/ASA'] },
        bgFrom: { ase: 'Creature Spawns/Genesis: Part 1' } },
      { name: 'Ocean', asa: ['Exploration/Genesis: Part 1 Ocean/ASA'] },
    ],
  },
  { id: 'crystal', name: 'Crystal Isles', ase: ['Crystal Isles obelisks'], extra: { ase: ['Creature Spawns/Crystal Isles'] },
    bgFrom: { ase: 'Resources/Crystal Isles' } },
  { id: 'lostisland', name: 'Lost Island', ase: ['Exploration/Lost Island'], borrow: 'asa',
    extra: both(['Lost Island obelisks', 'Creature Spawns/Lost Island']) },
  {
    id: 'fjordur', name: 'Fjordur', borrow: 'asa',
    areas: [
      { name: 'Midgard (main map)', ase: ['Exploration/Fjordur'], extra: both(['Creature Spawns/Fjordur']) },
      { name: 'Asgard', ase: ['Exploration/Fjordur (Asgard)'], extra: both(['Creature Spawns/Fjordur (Asgard)']) },
      { name: 'Jotunheim', ase: ['Exploration/Fjordur (Jotunheim)'], extra: both(['Creature Spawns/Fjordur (Jotunheim)']) },
      { name: 'Vanaheim', ase: ['Exploration/Fjordur (Vanaheim)'], extra: both(['Creature Spawns/Fjordur (Vanaheim)']) },
    ],
  },
  { id: 'lostcolony', name: 'Lost Colony', asa: ['Exploration/Lost Colony/ASA'] },
  { id: 'astraeos', name: 'Astraeos', asa: ['Exploration/Astraeos/ASA'] },
  { id: 'forglar', name: 'Forglar (mod)', asa: ['Exploration/Forglar'] },
];

// The filters shown in the sidebar. `on` = ticked by default.
const CATEGORIES = {
  'explorer-note': { name: 'Explorer Notes', color: '#f6e05e', on: true },
  rune: { name: 'Runes', color: '#b794f4', on: true },
  dossier: { name: 'Dossiers', color: '#fbd38d', on: true },
  glitch: { name: 'Glitches', color: '#76e4f7', on: true },
  cave: { name: 'Caves', color: '#cbd5e0', on: true },
  artifact: { name: 'Artifacts', color: '#fc8181', on: true },
  obelisk: { name: 'Obelisks & Boss Terminals', color: '#4fd1c5', on: true },
  nest: { name: 'Nests', color: '#f687b3', on: false },
  shipwreck: { name: 'Shipwrecks', color: '#90cdf4', on: false },
  crate: { name: 'Loot Crates', color: '#68d391', on: false },
  teleport: { name: 'Teleport Points', color: '#9f7aea', on: false },
  spawn: { name: 'Player Spawn Points', color: '#ed8936', on: false },
};

// Wiki marker group -> one of our categories (or null to leave it out).
function categoryFor(group) {
  if (group === 'explorer-note') return 'explorer-note';
  if (group === 'rune') return 'rune';
  if (group === 'dossier') return 'dossier';
  if (group === 'glitch') return 'glitch';
  if (group === 'cave-entrance') return 'cave';
  if (group === 'artifact') return 'artifact';
  if (/^obelisk-|-terminal$/.test(group)) return 'obelisk';
  if (/-nest$/.test(group)) return 'nest';
  if (/^shipwrecks?$/i.test(group)) return 'shipwreck';
  if (/crate|^marker-c\d|supply-drop/.test(group)) return 'crate';
  if (/teleport/i.test(group)) return 'teleport';
  if (/^playerSpawns-/.test(group)) return 'spawn';
  return null;
}

// Turns wiki markup into plain text.
function plain(text) {
  if (!text) return '';
  return String(text)
    .replace(/\{\{ItemLink\|([^}|]+)[^}]*\}\}/g, '$1')
    .replace(/\{\{[^}|]+\|([^}|]+)[^}]*\}\}/g, '$1')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+ ([^\]]+)\]/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/'''?/g, '')
    .replace(/^\s*\*\s*/gm, '• ')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const fileFor = page => path.join(SRC, page.replace(/[\\/:*?"<>|]/g, '_') + '.json');

// Fetches politely: waits a moment between requests and backs off if the wiki says "too many requests".
const wait = ms => new Promise(r => setTimeout(r, ms));
async function politeFetch(url) {
  for (let attempt = 0; ; attempt++) {
    await wait(300);
    const res = await fetch(url, { headers: HEADERS });
    if (res.status !== 429 || attempt >= 5) return res;
    const delay = (+res.headers.get('retry-after') || 5 * 2 ** attempt) * 1000;
    console.log(`  wiki asked us to slow down, waiting ${delay / 1000}s...`);
    await wait(delay);
  }
}

const pageCache = new Map();   // so each wiki page is downloaded once per run
async function getPage(page) {
  if (pageCache.has(page)) return pageCache.get(page);
  const file = fileFor(page);
  if (!OFFLINE) {
    const url = 'https://ark.wiki.gg/wiki/Data:Maps/' + encodeURIComponent(page.replace(/ /g, '_')).replace(/%2F/g, '/') + '?action=raw';
    const res = await politeFetch(url);
    if (!res.ok) throw new Error(`${page}: HTTP ${res.status}`);
    fs.writeFileSync(file, await res.text());
  }
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  pageCache.set(page, json);
  return json;
}

// ---------- Map pictures ----------
// A wiki page lists its picture(s) as `background` (one) or `backgrounds` (e.g. Drawn + Topographic).
// `at` = where the picture sits in GPS coordinates, [[top lat, left lon], [bottom lat, right lon]];
// without it the picture covers exactly 0–100 both ways, the same space the locations use.

const slug = name => name.replace(/\.[a-z]+$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Finds the pictures for a page, looking through the pages it includes if it has none itself.
async function findBackgrounds(page, seen = new Set()) {
  if (seen.has(page)) return [];
  seen.add(page);
  const json = await getPage(page);
  const list = json.backgrounds || (json.background ? [json.background] : []);
  // Pictures with `overlays` need extra pieces drawn on top to match (Fjordur realms) - skip those.
  const usable = list.filter(b => b.image && !b.overlays);
  if (usable.length) return usable;
  for (const inc of json.include || []) {
    const name = inc.replace(/^Data:Maps\//, '');
    if (/group definitions|Loot crate icons/i.test(name)) continue;
    const found = await findBackgrounds(name, seen);
    if (found.length) return found;
  }
  return [];
}

// Downloads a picture into img/maps (once) and returns the path the site loads it from.
async function getImage(file) {
  const name = slug(file) + '.jpg';
  const out = path.join(IMG, name);
  if (!OFFLINE && (REFRESH_IMAGES || !fs.existsSync(out))) {
    const url = 'https://ark.wiki.gg/wiki/Special:FilePath/' + encodeURIComponent(file.replace(/ /g, '_'));
    const res = await politeFetch(url);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    console.log(`  downloaded ${file} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
  }
  if (!fs.existsSync(out)) { console.warn(`  missing picture ${file} (run without --offline)`); return null; }
  return 'img/maps/' + name;
}

async function backgroundsFor(pages) {
  let list = [];
  for (const p of pages) { list = await findBackgrounds(p); if (list.length) break; }
  const out = [];
  for (const b of list) {
    const src = await getImage(b.image);
    if (!src) continue;
    const at = b.at || [[0, 0], [100, 100]];
    out.push({ name: b.name || 'Map', src, at });
  }
  return out;
}

// Proper names for marker groups ("Blue Obelisk", "Dragon Terminal"...), filled in from the wiki.
const GROUP_NAMES = {};
function learnGroups(json) {
  for (const [id, g] of Object.entries(json.groups || {})) if (g.name && g.name.trim()) GROUP_NAMES[id] = g.name.trim();
}

// Collects the markers from a page and everything it includes.
async function collect(page, seen = new Set()) {
  if (seen.has(page)) return [];
  seen.add(page);
  const json = await getPage(page);
  learnGroups(json);
  let markers = [];
  for (const inc of json.include || []) {
    const name = inc.replace(/^Data:Maps\//, '');
    if (/group definitions|Loot crate icons/i.test(name)) continue;   // only icons/names, no locations
    markers = markers.concat(await collect(name, seen));
  }
  for (const [key, list] of Object.entries(json.markers || {})) {
    const [group, ...tags] = key.split(' ');
    const cat = categoryFor(group);
    if (!cat) continue;
    const groupName = GROUP_NAMES[group] || CATEGORIES[cat].name.replace(/s$/, '');
    for (const m of list) {
      if (typeof m.lat !== 'number' || typeof m.lon !== 'number') continue;
      let name = plain(m.name) || (cat === 'artifact' || cat === 'cave' ? plain(m.article) : '') || groupName;
      if (name === 'Runes') name = 'Rune';
      markers.push([cat, +m.lat.toFixed(2), +m.lon.toFixed(2), name, plain(m.description), tags.includes('cave') ? 1 : 0]);
    }
  }
  return markers;
}

// Removes duplicates: the same thing listed twice through includes.
// Obelisks are also merged when two pages put the same one a hair apart (under 0.3);
// other kinds aren't, because real nests and crates can sit that close together.
function dedupe(markers) {
  const seen = new Set(), kept = [];
  for (const m of markers) {
    const k = m.slice(0, 4).join('|');
    if (seen.has(k)) continue;
    if (m[0] === 'obelisk' && kept.some(o => o[0] === 'obelisk' && o[3] === m[3] && Math.hypot(o[1] - m[1], o[2] - m[2]) < 0.3)) continue;
    seen.add(k); kept.push(m);
  }
  return kept;
}

// Maps where both games use the same positions, checked by eye against the map pictures.
// (Ascended's Ragnarok and Extinction were reshaped, so copying between versions puts pins in the wrong places.)
const SAME_LAYOUT = ['island', 'center', 'scorched', 'aberration'];

// Kinds of location that are the same in both games, so a gap in one can be filled from the other.
// (Player spawn points and teleporters changed between the games, so those aren't copied.)
const FILLABLE = ['explorer-note', 'rune', 'dossier', 'glitch', 'cave', 'artifact', 'obelisk', 'nest', 'shipwreck', 'crate'];

// Where the wiki has nothing of a kind for one game's version of a map, copy that kind from the other game.
// Records which kinds were copied in `area.filled` so the site can say so.
function fillGaps(out) {
  for (const game of ['ase', 'asa']) {
    const other = game === 'ase' ? 'asa' : 'ase';
    for (const map of out[game]) {
      if (map.borrowed) continue;   // already entirely from the other game
      if (!SAME_LAYOUT.includes(map.id)) continue;
      const twin = out[other].find(m => m.id === map.id);
      if (!twin) continue;
      for (const area of map.areas) {
        const twinArea = twin.areas.find(a => a.name === area.name);
        if (!twinArea) continue;
        const have = new Set(area.markers.map(m => m[0]));
        for (const cat of FILLABLE) {
          if (have.has(cat)) continue;
          if (cat === 'glitch' && game === 'asa') continue;   // Evolved-only glitches aren't in Ascended's versions
          const copy = twinArea.markers.filter(m => m[0] === cat);
          if (!copy.length) continue;
          area.markers.push(...copy);
          (area.filled = area.filled || {})[cat] = other;
          console.log(`  ${game.toUpperCase()} ${map.name}${map.areas.length > 1 ? ' / ' + area.name : ''}: ${copy.length} ${cat} copied from ${other.toUpperCase()}`);
        }
      }
    }
  }
}

(async () => {
  fs.mkdirSync(SRC, { recursive: true });
  fs.mkdirSync(IMG, { recursive: true });
  learnGroups(await getPage('Standard group definitions'));
  const out = { categories: CATEGORIES, ase: [], asa: [] };
  for (const map of MAPS) {
    const areas = map.areas || [{ name: null, ase: map.ase, asa: map.asa, extra: map.extra, bgFrom: map.bgFrom }];
    for (const game of ['ase', 'asa']) {
      const other = game === 'ase' ? 'asa' : 'ase';
      const built = [];
      let borrowed = false;
      for (const area of areas) {
        let pages = area[game];
        if (!pages && map.borrow === game) { pages = area[other]; borrowed = true; }
        if (!pages) continue;
        const bgPages = area.bgFrom && area.bgFrom[game] ? [area.bgFrom[game]] : pages;
        pages = pages.concat((area.extra && area.extra[game]) || []);
        const backgrounds = await backgroundsFor(bgPages);
        if (!backgrounds.length) console.warn(`  no map picture for ${map.name}${area.name ? ' / ' + area.name : ''}`);
        let markers = [];
        for (const p of pages) {
          process.stdout.write(`${game.toUpperCase()} ${map.name}${area.name ? ' / ' + area.name : ''}: ${p} ... `);
          const found = await collect(p);
          console.log(found.length + ' markers');
          markers = markers.concat(found);
        }
        built.push({ name: area.name || map.name, backgrounds, markers: dedupe(markers) });
      }
      if (built.length) out[game].push({ id: map.id, name: map.name, borrowed: borrowed ? other : undefined, areas: built });
    }
  }
  fillGaps(out);
  const header = `// GENERATED by tools/build-maps.js on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n` +
    '// Locations from the ARK wiki interactive maps (ark.wiki.gg), licensed CC BY-NC-SA 3.0.\n' +
    '// Map pictures (img/maps) are from the ARK wiki; the game art belongs to Studio Wildcard.\n';
  fs.writeFileSync(OUT, header + 'window.ARK_MAPS = ' + JSON.stringify(out) + ';\n');
  console.log(`Wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
})().catch(e => { console.error(e.message); process.exit(1); });
