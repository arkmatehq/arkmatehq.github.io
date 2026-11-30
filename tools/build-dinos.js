// Downloads a picture of every creature in js/data.js from the ARK wiki (ark.wiki.gg) into img/dinos,
// and writes js/dinos.js, which tells the site which picture belongs to which creature.
// Run it again after rebuilding js/data.js, so new creatures get a picture:
//
//   node tools/build-dinos.js                    (only downloads pictures it doesn't have yet)
//   node tools/build-dinos.js --refresh-images   (downloads them all again)
//
// Which picture is used, in order:
//   1. a hand-picked one from OVERRIDES below
//   2. the creature's dossier ("Dossier Rex.png")
//   3. the dossier of the creature it's a variant of (Tek Rex -> Rex), marked as such on the site
//   4. the main picture on the creature's wiki page

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IMG = path.join(ROOT, 'img', 'dinos');
const OUT = path.join(ROOT, 'js', 'dinos.js');
const REFRESH = process.argv.includes('--refresh-images');
const WIDTH = 400;   // pixels wide; plenty for the site and keeps files small
const HEADERS = { 'User-Agent': 'ArkMate-personal-project/0.1' };

// Hand-picked pictures where the automatic choice is wrong or missing.
// `base` = the picture shows this creature instead (the site says so).
const OVERRIDES = {
  'Astral Mosasaur': { file: 'Dossier Mosasaurus.png', base: 'Mosasaurus' },   // page picture is the Alpha Mosasaur
  'Blood Crystal Wyvern': { file: 'Crystal Wyvern Image.jpg', base: 'Crystal Wyvern' },
  'Ember Crystal Wyvern': { file: 'Crystal Wyvern Image.jpg', base: 'Crystal Wyvern' },
  'Tropical Crystal Wyvern': { file: 'Crystal Wyvern Image.jpg', base: 'Crystal Wyvern' },
  'Titanomyrma Drone': { file: 'Dossier Titanomyrma.png' },
  'Titanomyrma Soldier': { file: 'Dossier Titanomyrma.png' },
  'Rhyniognatha Drone': { file: 'Dossier Rhyniognatha.png', base: 'Rhyniognatha' },
  'Unicorn': { file: 'Dossier Equus.png', base: 'Equus' },
  'GachaClaus': { file: 'Dossier Gacha.png', base: 'Gacha' },
  'Murder Turkey': { file: 'Super Turkey NoBG ASA.png', base: 'Super Turkey' },
};

// Variant prefixes: "Tek Rex" falls back to the Rex dossier, and so on.
function baseName(n) {
  return n
    .replace(/^(Astral|Tek|Zombie|Polar|Bunny|Party|Diseased|Giant Queen|Dire Polar)\s+/, m => (m.trim() === 'Dire Polar' ? 'Dire ' : ''))
    .replace(/^(Fire|Lightning|Poison|Ice) Wyvern$/, 'Wyvern')
    .replace(/^T-Rex$/, 'Rex')
    .replace(/^Bear$/, 'Dire Bear')
    .replace(/^Bee$/, 'Giant Bee');
}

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
// Asks the wiki about some page titles. Returns a function giving the page for each title we asked about
// (following renames and redirects; several titles can lead to the same page, e.g. Scorpion -> Pulmonoscorpius).
async function api(params, titles) {
  const res = await politeFetch('https://ark.wiki.gg/api.php?' + new URLSearchParams({ format: 'json', redirects: '1', ...params, titles: titles.join('|') }));
  if (!res.ok) throw new Error('wiki API: HTTP ' + res.status);
  const j = await res.json();
  const norm = {}, redir = {}, byTitle = {};
  for (const n of j.query.normalized || []) norm[n.from] = n.to;
  for (const r of j.query.redirects || []) redir[r.from] = r.to;
  for (const p of Object.values(j.query.pages || {})) byTitle[p.title] = p;
  return t => { const a = norm[t] || t; return byTitle[redir[a] || a]; };
}

// Looks up files on the wiki: returns { "File:X.png": thumbnail url } for those that exist.
async function fileInfo(files) {
  const found = {};
  const list = [...new Set(files)];
  for (let i = 0; i < list.length; i += 50) {
    const batch = list.slice(i, i + 50);
    const page = await api({ action: 'query', prop: 'imageinfo', iiprop: 'url', iiurlwidth: WIDTH }, batch);
    for (const t of batch) { const p = page(t); if (p && p.imageinfo) found[t] = p.imageinfo[0].thumburl || p.imageinfo[0].url; }
  }
  return found;
}

// The main picture named in each creature page's info box.
async function pagePictures(names) {
  const out = {};
  for (let i = 0; i < names.length; i += 50) {
    const batch = names.slice(i, i + 50);
    const page = await api({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main' }, batch);
    for (const t of batch) {
      const p = page(t);
      const text = p && p.revisions ? p.revisions[0].slots.main['*'] : '';
      const m = text.match(/\|\s*image\s*=\s*([^\n|}]+)/i);
      if (m && m[1].trim()) out[t] = 'File:' + m[1].trim().replace(/^(File|Image):/i, '');
    }
  }
  return out;
}

const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

(async () => {
  global.window = {};
  require(path.join(ROOT, 'js', 'data.js'));
  const names = [...new Set([...window.ARK_DATA.ase, ...window.ARK_DATA.asa].map(s => s.n))].sort();
  fs.mkdirSync(IMG, { recursive: true });

  // Work out which wiki file to use for each creature.
  const choice = {};   // name -> { file, base }
  for (const [n, o] of Object.entries(OVERRIDES)) if (names.includes(n)) choice[n] = { file: 'File:' + o.file, base: o.base };
  const todo = () => names.filter(n => !choice[n]);

  let info = await fileInfo(todo().map(n => `File:Dossier ${n}.png`));
  for (const n of todo()) if (info[`File:Dossier ${n}.png`]) choice[n] = { file: `File:Dossier ${n}.png` };

  const variants = todo().filter(n => baseName(n) !== n);
  info = await fileInfo(variants.map(n => `File:Dossier ${baseName(n)}.png`));
  for (const n of variants) if (info[`File:Dossier ${baseName(n)}.png`]) choice[n] = { file: `File:Dossier ${baseName(n)}.png`, base: baseName(n) };

  const pics = await pagePictures(todo());
  for (const [n, f] of Object.entries(pics)) if (!choice[n]) choice[n] = { file: f };

  // Find the download address of every chosen file (drops any that don't exist).
  const urls = await fileInfo(Object.values(choice).map(c => c.file));

  // Download and write the list.
  const out = {};
  const missing = [];
  for (const n of names) {
    const c = choice[n];
    const url = c && urls[c.file];
    if (!url) { missing.push(n); continue; }
    const ext = (url.match(/\.(png|jpe?g|webp)(\?|$)/i) || [, 'png'])[1].toLowerCase().replace('jpeg', 'jpg');
    const file = slug(n) + '.' + ext;
    const dest = path.join(IMG, file);
    if (REFRESH || !fs.existsSync(dest)) {
      const res = await politeFetch(url);
      if (!res.ok) { console.warn(`  ${n}: HTTP ${res.status}`); missing.push(n); continue; }
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      console.log(`  downloaded ${n} (${c.file.replace('File:', '')})`);
    }
    out[n] = c.base ? { src: 'img/dinos/' + file, base: c.base } : { src: 'img/dinos/' + file };
  }

  // Remove pictures no creature uses any more.
  const used = new Set(Object.values(out).map(o => path.basename(o.src)));
  for (const f of fs.readdirSync(IMG)) if (!used.has(f)) fs.unlinkSync(path.join(IMG, f));

  const header = `// GENERATED by tools/build-dinos.js on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.\n` +
    '// Creature pictures (img/dinos) are from the ARK wiki (ark.wiki.gg); the game art belongs to Studio Wildcard.\n';
  fs.writeFileSync(OUT, header + 'window.ARK_DINO_IMAGES = ' + JSON.stringify(out) + ';\n');
  const size = [...used].reduce((s, f) => s + fs.statSync(path.join(IMG, f)).size, 0);
  console.log(`Wrote ${OUT}: ${Object.keys(out).length} of ${names.length} creatures have a picture (${(size / 1048576).toFixed(1)} MB).`);
  if (missing.length) console.log('No picture found for: ' + missing.join(', '));
})().catch(e => { console.error(e.message); process.exit(1); });
