// Builds js/maps.js from the interactive-map data on the ARK wiki (ark.wiki.gg, CC BY-NC-SA 3.0).
// Run it again to pick up wiki updates:
//
//   node tools/build-maps.js            (downloads, then builds)
//   node tools/build-maps.js --offline  (rebuilds from data-src/maps without downloading)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data-src', 'maps');
const OUT = path.join(ROOT, 'js', 'maps.js');
const OFFLINE = process.argv.includes('--offline');

// Which wiki pages make up each map. Pages are under "Data:Maps/".
// `borrow` = this game has no page of its own on the wiki, so use the other game's locations.
const MAPS = [
  { id: 'island', name: 'The Island', ase: ['Exploration/The Island/ASE'], asa: ['Exploration/The Island/ASA'] },
  { id: 'center', name: 'The Center', ase: ['Exploration/The Center'], asa: ['Exploration/The Center/ASA'] },
  { id: 'scorched', name: 'Scorched Earth', ase: ['Exploration/Scorched Earth'], asa: ['Exploration/Scorched Earth/ASA'] },
  { id: 'aberration', name: 'Aberration', ase: ['Exploration/Aberration'], asa: ['Exploration/Aberration/ASA'] },
  { id: 'extinction', name: 'Extinction', ase: ['Extinction obelisks'], asa: ['Exploration/Extinction/ASA'] },
  { id: 'ragnarok', name: 'Ragnarok', ase: ['Ragnarok caves', 'Ragnarok obelisks'], asa: ['Exploration/Ragnarok/ASA'] },
  { id: 'valguero', name: 'Valguero', asa: ['Exploration/Valguero/ASA'], borrow: 'ase' },
  { id: 'genesis1', name: 'Genesis: Part 1', asa: ['Exploration/Genesis: Part 1/ASA'], borrow: 'ase' },
  { id: 'crystal', name: 'Crystal Isles', ase: ['Crystal Isles obelisks'] },
  { id: 'lostisland', name: 'Lost Island', ase: ['Exploration/Lost Island'], borrow: 'asa' },
  {
    id: 'fjordur', name: 'Fjordur', borrow: 'asa',
    areas: [
      { name: 'Midgard (main map)', ase: ['Exploration/Fjordur'] },
      { name: 'Asgard', ase: ['Exploration/Fjordur (Asgard)'] },
      { name: 'Jotunheim', ase: ['Exploration/Fjordur (Jotunheim)'] },
      { name: 'Vanaheim', ase: ['Exploration/Fjordur (Vanaheim)'] },
    ],
  },
  { id: 'lostcolony', name: 'Lost Colony', asa: ['Exploration/Lost Colony/ASA'] },
  { id: 'astraeos', name: 'Astraeos', asa: ['Exploration/Astraeos/ASA'] },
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

async function getPage(page) {
  const file = fileFor(page);
  if (!OFFLINE) {
    const url = 'https://ark.wiki.gg/wiki/Data:Maps/' + encodeURIComponent(page.replace(/ /g, '_')).replace(/%2F/g, '/') + '?action=raw';
    const res = await fetch(url, { headers: { 'User-Agent': 'Arkify-personal-project/0.1' } });
    if (!res.ok) throw new Error(`${page}: HTTP ${res.status}`);
    fs.writeFileSync(file, await res.text());
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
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

// Removes exact duplicates (the same thing listed twice through includes).
function dedupe(markers) {
  const seen = new Set();
  return markers.filter(m => {
    const k = m.slice(0, 4).join('|');
    return !seen.has(k) && seen.add(k);
  });
}

(async () => {
  fs.mkdirSync(SRC, { recursive: true });
  learnGroups(await getPage('Standard group definitions'));
  const out = { categories: CATEGORIES, ase: [], asa: [] };
  for (const map of MAPS) {
    const areas = map.areas || [{ name: null, ase: map.ase, asa: map.asa }];
    for (const game of ['ase', 'asa']) {
      const other = game === 'ase' ? 'asa' : 'ase';
      const built = [];
      let borrowed = false;
      for (const area of areas) {
        let pages = area[game];
        if (!pages && map.borrow === game) { pages = area[other]; borrowed = true; }
        if (!pages) continue;
        let markers = [];
        for (const p of pages) {
          process.stdout.write(`${game.toUpperCase()} ${map.name}${area.name ? ' / ' + area.name : ''}: ${p} ... `);
          const found = await collect(p);
          console.log(found.length + ' markers');
          markers = markers.concat(found);
        }
        built.push({ name: area.name || map.name, markers: dedupe(markers) });
      }
      if (built.length) out[game].push({ id: map.id, name: map.name, borrowed: borrowed ? other : undefined, areas: built });
    }
  }
  const header = `// GENERATED by tools/build-maps.js on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n` +
    '// Locations from the ARK wiki interactive maps (ark.wiki.gg), licensed CC BY-NC-SA 3.0.\n';
  fs.writeFileSync(OUT, header + 'window.ARK_MAPS = ' + JSON.stringify(out) + ';\n');
  console.log(`Wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
})().catch(e => { console.error(e.message); process.exit(1); });
