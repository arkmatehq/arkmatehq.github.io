// Page code: which screen is showing, and switching between them.

const GAME_NAMES = { ase: 'ARK: Survival Evolved', asa: 'ARK: Survival Ascended' };

// What the app is currently showing. Saved in the browser so it's remembered next time.
const state = {
  game: localStorage.getItem('arkmate.game'),        // 'ase', 'asa' or null (not picked yet)
  page: localStorage.getItem('arkmate.page') || 'taming',
};

function chooseGame(game) {
  state.game = game;
  localStorage.setItem('arkmate.game', game);
  resetView();
  render();
}

function goHome() {
  state.game = null;
  localStorage.removeItem('arkmate.game');
  render();
}

function showPage(page) {
  state.page = page;
  localStorage.setItem('arkmate.page', page);
  render();
}

// ---------- Multipliers ----------

// Every multiplier the app uses. `key` matches DEFAULT_SETTINGS in calc.js,
// `ini` is the setting's name in the server's Game.ini / GameUserSettings.ini.
const MULTIPLIERS = [
  { group: 'Taming', key: 'tamingSpeed', label: 'Taming speed', ini: 'TamingSpeedMultiplier',
    help: 'Higher = less food needed to tame.' },
  { group: 'Taming', key: 'foodDrain', label: 'Creature food drain', ini: 'DinoCharacterFoodDrainMultiplier',
    help: 'Higher = creatures get hungry faster, so they eat sooner and tames go quicker.' },
  { group: 'Taming', key: 'wildFoodDrain', label: 'Wild creature food drain', ini: 'WildDinoCharacterFoodDrainMultiplier',
    help: 'Same as above, but only for wild (untamed) creatures.' },
  { group: 'Taming', key: 'torporDrain', label: 'Wild torpor drain', ini: 'WildDinoTorporDrainMultiplier',
    help: 'Higher = knocked-out creatures wake up faster, so you need more narcotics.' },
  { group: 'Breeding', key: 'hatchSpeed', label: 'Egg hatch speed', ini: 'EggHatchSpeedMultiplier',
    help: 'Higher = eggs hatch (and pregnancies finish) faster.' },
  { group: 'Breeding', key: 'matureSpeed', label: 'Baby mature speed', ini: 'BabyMatureSpeedMultiplier',
    help: 'Higher = babies grow up faster.' },
  { group: 'Breeding', key: 'matingInterval', label: 'Mating interval', ini: 'MatingIntervalMultiplier',
    help: 'Lower = females can mate again sooner.' },
  { group: 'Breeding', key: 'cuddleInterval', label: 'Imprint (cuddle) interval', ini: 'BabyCuddleIntervalMultiplier',
    help: 'Lower = babies ask for care more often.' },
  { group: 'Breeding', key: 'imprintAmount', label: 'Imprint amount', ini: 'BabyImprintAmountMultiplier',
    help: 'Higher = each care gives more imprint %.' },
];

// The values for an official 2x event (taming and breeding faster, intervals halved).
const EVENT_2X = { tamingSpeed: 2, hatchSpeed: 2, matureSpeed: 2, matingInterval: 0.5, cuddleInterval: 0.5 };

// Loads the saved multipliers for a game, filling in 1x for anything not saved yet.
function getSettings(game = state.game) {
  const saved = JSON.parse(localStorage.getItem('arkmate.settings.' + game) || '{}');
  return { ...DEFAULT_SETTINGS, ...saved };
}

function saveSettings(settings) {
  localStorage.setItem('arkmate.settings.' + state.game, JSON.stringify(settings));
  const server = activeServer();
  if (server) { server.settings = { ...settings }; queueServerSave(server); }
  const note = document.getElementById('mult-saved');
  note.textContent = server ? `Saved to ${server.name} ✓` : 'Saved ✓';
  note.hidden = false;
  clearTimeout(saveSettings.timer);
  saveSettings.timer = setTimeout(() => (note.hidden = true), 1500);
}

// ---------- Servers: named sets of multipliers (logged in only, saved in Supabase) ----------
// Picking a server copies its multipliers into the page; changes then save back to that server.

const myServers = { loaded: false, list: [], error: null };
const activeServerKey = () => 'arkmate.server.' + state.game;

function activeServer() {
  if (!account.user) return null;
  const id = +localStorage.getItem(activeServerKey());
  return myServers.list.find(s => s.id === id && s.game === state.game) || null;
}
function setActiveServer(server) {
  if (server) {
    localStorage.setItem(activeServerKey(), server.id);
    localStorage.setItem('arkmate.settings.' + state.game, JSON.stringify({ ...DEFAULT_SETTINGS, ...server.settings }));
  } else {
    localStorage.removeItem(activeServerKey());
  }
}

async function loadServers() {
  if (!account.user) { Object.assign(myServers, { loaded: false, list: [], error: null }); return; }
  const { data, error } = await account.client.from('servers')
    .select('id, game, name, settings').eq('user_id', account.user.id).order('name');
  myServers.list = data || [];
  myServers.error = error ? "Couldn't load your servers. Try refreshing the page." : null;
  myServers.loaded = true;
  const s = activeServer();
  if (s) setActiveServer(s);   // use the saved numbers (they may have been changed on another device)
  if (state.game) render();
}

// Saves a server's settings a moment after the last change (so typing doesn't send every keystroke).
function queueServerSave(server) {
  clearTimeout(queueServerSave.timers?.[server.id]);
  queueServerSave.timers = queueServerSave.timers || {};
  queueServerSave.timers[server.id] = setTimeout(async () => {
    const { error } = await account.client.from('servers').update({ settings: server.settings }).eq('id', server.id);
    if (error) { myServers.error = `Couldn't save to ${server.name}. Check your connection.`; renderServerBox(); }
  }, 800);
}

async function createServer(name) {
  const { data, error } = await account.client.from('servers')
    .insert({ game: state.game, name, settings: getSettings() })
    .select('id, game, name, settings').single();
  if (error) throw new Error(/at most/.test(error.message) ? error.message : "Couldn't save the server. Check your connection.");
  myServers.list.push(data);
  myServers.list.sort((a, b) => a.name.localeCompare(b.name));
  setActiveServer(data);
}

async function renameServer(server, name) {
  const { error } = await account.client.from('servers').update({ name }).eq('id', server.id);
  if (error) throw new Error("Couldn't rename it. Check your connection.");
  server.name = name;
}

async function deleteServer(server) {
  const { data, error } = await account.client.from('servers').delete().eq('id', server.id).select('id');
  if (error || !data || !data.length) throw new Error("Couldn't delete it. Check your connection.");
  myServers.list = myServers.list.filter(s => s.id !== server.id);
  setActiveServer(null);
}

// The servers box at the top of the Multipliers page.
function renderServerBox() {
  const box = $('server-box');
  if (!account.enabled) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  if (!account.user) {
    box.innerHTML = `<p class="hint" style="margin:0">Play on more than one server? <b>Log in</b> to save these settings for each server
      and switch between them, on any device.</p><button id="server-login" class="small">Log in</button>`;
    $('server-login').addEventListener('click', () => openAccountDialog('login'));
    return;
  }
  const servers = myServers.list.filter(s => s.game === state.game);
  const active = activeServer();
  box.innerHTML = `
    <div class="server-row">
      <label>Server
        <select id="server-select">
          <option value="">${servers.length ? '— None (not saved to a server) —' : '— No servers saved yet —'}</option>
          ${servers.map(s => `<option value="${s.id}" ${s === active ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        </select>
      </label>
      <button id="server-new" class="small">+ New server</button>
      ${active ? '<button id="server-rename" class="small">Rename</button><button id="server-delete" class="small">Delete</button>' : ''}
    </div>
    <form id="server-form" class="server-row" hidden>
      <input id="server-name" maxlength="60" placeholder="Server name, e.g. My PvE cluster" required>
      <button type="submit" class="small primary">Save</button>
      <button type="button" id="server-form-cancel" class="small">Cancel</button>
    </form>
    <p class="hint" style="margin:8px 0 0">${active
      ? `Showing <b>${esc(active.name)}</b>. Changes below save to it automatically.`
      : 'Set the numbers below, then press "New server" to save them under a name.'}</p>
    ${myServers.error ? `<p class="warn">${esc(myServers.error)}</p>` : ''}
    <p id="server-error" class="warn" hidden></p>`;

  const showError = err => { $('server-error').textContent = err.message; $('server-error').hidden = false; };
  let formMode = 'new';
  const openForm = (mode, value) => {
    formMode = mode;
    $('server-form').hidden = false;
    $('server-name').value = value;
    $('server-name').focus();
  };
  $('server-select').addEventListener('change', e => {
    setActiveServer(servers.find(s => s.id === +e.target.value) || null);
    renderMultipliers();
  });
  $('server-new').addEventListener('click', () => openForm('new', ''));
  if (active) {
    $('server-rename').addEventListener('click', () => openForm('rename', active.name));
    $('server-delete').addEventListener('click', async () => {
      if (!confirm(`Delete the server "${active.name}"? Its saved multipliers will be gone (the numbers below stay).`)) return;
      try { await deleteServer(active); renderMultipliers(); } catch (err) { showError(err); }
    });
  }
  $('server-form-cancel').addEventListener('click', () => { $('server-form').hidden = true; });
  $('server-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('server-name').value.trim();
    if (!name) return;
    try {
      if (formMode === 'rename') await renameServer(active, name); else await createServer(name);
      renderMultipliers();
    } catch (err) { showError(err); }
  });
}

account.onChange(() => {
  myServers.error = null;
  loadServers();
  if (state.game) render();
});

// Builds the multipliers form, one group box per group.
function renderMultipliers() {
  const settings = getSettings();
  document.getElementById('mult-game').textContent = '· ' + (state.game === 'ase' ? 'Evolved' : 'Ascended');
  renderServerBox();
  const form = document.getElementById('mult-form');
  form.innerHTML = '';
  const groups = [...new Set(MULTIPLIERS.map(m => m.group))];
  for (const group of groups) {
    const box = document.createElement('div');
    box.className = 'mult-group';
    box.innerHTML = `<h3>${group}</h3>`;
    for (const m of MULTIPLIERS.filter(x => x.group === group)) {
      const row = document.createElement('label');
      row.className = 'mult-row';
      row.classList.toggle('changed', settings[m.key] !== DEFAULT_SETTINGS[m.key]);
      row.innerHTML = `
        <div class="info">
          <div class="label">${m.label}</div>
          <div class="ini">${m.ini}</div>
          <div class="help">${m.help}</div>
        </div>
        <input type="number" min="0.01" step="0.1" value="${settings[m.key]}">`;
      const input = row.querySelector('input');
      input.addEventListener('input', () => {
        const value = parseFloat(input.value);
        if (!(value > 0)) return;              // ignore empty / zero / negative while typing
        const s = getSettings();
        s[m.key] = value;
        saveSettings(s);
        row.classList.toggle('changed', value !== DEFAULT_SETTINGS[m.key]);
      });
      box.appendChild(row);
    }
    form.appendChild(box);
  }
}

document.getElementById('preset-official').addEventListener('click', () => {
  saveSettings({ ...DEFAULT_SETTINGS });
  renderMultipliers();
});
document.getElementById('preset-event').addEventListener('click', () => {
  saveSettings({ ...getSettings(), ...EVENT_2X });
  renderMultipliers();
});

// ---------- Taming ----------

const MAX_LEVEL = 5000;

// Small helpers used by the pages
const $ = id => document.getElementById(id);
const esc = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Math.round(n).toLocaleString();

// ---------- "Step 1: check your multipliers" box, shared by Taming and Breeding ----------
// Uses the elements <prefix>-mults-card, -mults, -mults-ok, -mults-summary, -mults-text,
// -mults-change and -step2 (the calculator, hidden until the multipliers are confirmed).

function multStepConfirmed(prefix) {
  return localStorage.getItem(`arkmate.${prefix}Confirmed.${state.game}`) === '1';
}

// Builds the multiplier inputs for one group (linked to the Multipliers menu).
function setupMultStep(prefix, group) {
  const settings = getSettings();
  const box = $(prefix + '-mults');
  box.innerHTML = '';
  for (const m of MULTIPLIERS.filter(x => x.group === group)) {
    const label = document.createElement('label');
    label.title = m.help;
    label.innerHTML = `${m.label}<input type="number" min="0.01" step="0.1" value="${settings[m.key]}">`;
    const input = label.querySelector('input');
    input.addEventListener('input', () => {
      const value = parseFloat(input.value);
      if (!(value > 0)) return;
      const s = getSettings();
      s[m.key] = value;
      saveSettings(s);
    });
    box.appendChild(label);
  }
  updateMultStep(prefix, group);
}

// Shows the multipliers until confirmed, then a short summary + the calculator.
function updateMultStep(prefix, group) {
  const ok = multStepConfirmed(prefix);
  $(prefix + '-mults-card').hidden = ok;
  $(prefix + '-mults-summary').hidden = !ok;
  $(prefix + '-step2').hidden = !ok;
  const s = getSettings();
  const server = activeServer();
  $(prefix + '-mults-text').innerHTML = (server ? `Server <b>${esc(server.name)}</b>: ` : 'Your multipliers: ') +
    MULTIPLIERS.filter(m => m.group === group).map(m => `${m.label} <b>${s[m.key]}x</b>`).join(' · ');
}

function wireMultStep(prefix, group, onConfirm) {
  $(prefix + '-mults-ok').addEventListener('click', () => {
    localStorage.setItem(`arkmate.${prefix}Confirmed.${state.game}`, '1');
    updateMultStep(prefix, group);
    onConfirm();
  });
  $(prefix + '-mults-change').addEventListener('click', () => {
    localStorage.setItem(`arkmate.${prefix}Confirmed.${state.game}`, '0');
    updateMultStep(prefix, group);
  });
}

// What was last typed on the Taming page, saved per game.
function getTamingInputs() {
  return JSON.parse(localStorage.getItem('arkmate.taming.' + state.game) || '{}');
}
function saveTamingInputs() {
  localStorage.setItem('arkmate.taming.' + state.game, JSON.stringify({
    species: $('tame-species').value, level: $('tame-level').value, food: $('tame-food').value,
    have: $('tame-have').value, sanguine: $('tame-sanguine').checked, ko: koState,
  }));
}

// Knockout options: weapon damage % per weapon, and where you're hitting it.
let koState = { damage: {}, spot: 'Body' };

// Finds a creature by name in the current game's data (ignores upper/lower case).
function findSpecies(name) {
  const n = name.trim().toLowerCase();
  return ARK_DATA[state.game].find(s => s.n.toLowerCase() === n);
}

// Called whenever the Taming page is opened.
function setupTaming() {
  // Creature suggestions: only ones that can be tamed in this game
  $('tame-species-list').innerHTML = ARK_DATA[state.game].filter(s => s.t)
    .map(s => `<option value="${esc(s.n)}">`).join('');

  const saved = getTamingInputs();
  $('tame-species').value = saved.species || '';
  $('tame-level').value = saved.level || 150;
  $('tame-have').value = saved.have || '';
  $('tame-sanguine').checked = !!saved.sanguine;
  fillFoodList(saved.food);

  koState = saved.ko || { damage: {}, spot: 'Body' };

  setupMultStep('tame', 'Taming');
  renderTaming();
}

wireMultStep('tame', 'Taming', () => renderTaming());

// Fills the Food dropdown with what the chosen creature eats.
function fillFoodList(wanted) {
  const species = findSpecies($('tame-species').value);
  const foods = (species && species.f) || [];
  const select = $('tame-food');
  const previous = wanted || select.value;
  select.innerHTML = foods.length
    ? foods.map(f => `<option>${esc(f[0])}</option>`).join('')
    : '<option value="">— pick a creature first —</option>';
  if (foods.some(f => f[0] === previous)) select.value = previous;
}

// Works out the results and shows them.
// A card with the creature's picture (from js/dinos.js), or nothing if we don't have one.
function dinoCard(species) {
  const pic = (window.ARK_DINO_IMAGES || {})[species.n];
  if (!pic) return '';
  return `
    <div class="card dino-card">
      <img src="${esc(pic.src)}" alt="${esc(species.n)}" loading="lazy">
      <div>
        <h2>${esc(species.n)}</h2>
        ${pic.base ? `<p class="hint">No picture of the ${esc(species.n)} yet, so this is the ${esc(pic.base)}.</p>` : ''}
        <p class="hint credit">Picture: <a href="https://ark.wiki.gg" target="_blank" rel="noopener">ARK wiki</a></p>
      </div>
    </div>`;
}

function renderTaming() {
  const out = $('tame-result');
  const species = findSpecies($('tame-species').value);
  if (!species) {
    out.innerHTML = $('tame-species').value
      ? '<p class="hint">No creature with that name. Pick one from the suggestions.</p>'
      : '<p class="hint">Type a creature name to get started.</p>';
    return;
  }
  if (!species.t) {
    out.innerHTML = dinoCard(species) + `<p class="hint">${esc(species.n)} can't be tamed by feeding.</p>`;
    return;
  }
  if (!species.f || !species.f.length) {
    out.innerHTML = dinoCard(species) + `<p class="hint">Sorry, we don't have food data for ${esc(species.n)} yet (it may be tamed a special way).</p>`;
    return;
  }

  // Keep the level between 1 and 5000
  let level = Math.round(+$('tame-level').value || 1);
  level = Math.min(MAX_LEVEL, Math.max(1, level));

  const settings = getSettings();
  const sanguine = $('tame-sanguine').checked;
  const all = tamingTable(species, level, settings, sanguine);
  const chosen = all.find(r => r.food === $('tame-food').value) || all[0];
  const have = $('tame-have').value === '' ? null : Math.max(0, +$('tame-have').value);

  const method = species.t.nv
    ? '<span class="tag passive">Passive tame: feed it while awake</span>'
    : '<span class="tag ko">Knock out first, then feed</span>';

  let haveTile = '';
  if (have !== null) {
    const short = chosen.pieces - have;
    haveTile = short > 0
      ? `<div class="tile"><div class="k">Your food</div><div class="v bad">${num(short)} short</div></div>`
      : `<div class="tile"><div class="k">Your food</div><div class="v good">Enough ✓ <small>${num(-short)} spare</small></div></div>`;
  }

  let torporCard = '';
  const t = chosen.torpor;
  if (t) {
    const every = t.every
      ? `<p class="hint">To stop it waking up, give it about <b>1 narcotic every ${Math.round(t.every.narcotic)}s</b>
           (or 1 bio toxin every ${Math.round(t.every.bioToxin)}s, 1 narcoberry every ${Math.round(t.every.narcoberry)}s).</p>`
      : '';
    torporCard = `
      <div class="card">
        <h3>Keeping it asleep</h3>
        ${every}
        <div class="tiles">
          <div class="tile"><div class="k">Torpor when knocked out</div><div class="v">${num(t.total)}</div></div>
          <div class="tile"><div class="k">Wakes up after (if left alone)</div><div class="v">${formatDuration(t.secondsUntilWake)}</div></div>
          <div class="tile"><div class="k">Narcoberries</div><div class="v">${num(t.narcoberries)}</div></div>
          <div class="tile"><div class="k">Narcotics</div><div class="v">${num(t.narcotics)}</div></div>
          <div class="tile"><div class="k">Ascerbic Mushrooms</div><div class="v">${num(t.ascerbic)}</div></div>
          <div class="tile"><div class="k">Bio Toxin</div><div class="v">${num(t.bioToxins)}</div></div>
        </div>
        <p class="hint">You only need one type. These are the totals for the whole tame.</p>
      </div>`;
  }
  const koCard = species.t.nv ? '' : knockoutCard(species, level);

  const rows = all.map(r => `
    <tr data-food="${esc(r.food)}" class="${r.food === chosen.food ? 'selected' : ''}">
      <td>${esc(r.food)}</td>
      <td class="num">${num(r.pieces)}</td>
      <td class="num">${formatDuration(r.seconds)}</td>
      <td class="num">${(r.effectiveness * 100).toFixed(1)}%</td>
      <td class="num">${num(r.finalLevel)}</td>
    </tr>`).join('');

  out.innerHTML = dinoCard(species) + `
    <div class="card">
      <h2 class="result-title">Level ${num(level)} ${esc(species.n)} with ${esc(chosen.food)} ${method}</h2>
      <div class="tiles">
        <div class="tile"><div class="k">Food needed</div><div class="v">${num(chosen.pieces)}</div></div>
        <div class="tile"><div class="k">Time to tame</div><div class="v">${formatDuration(chosen.seconds)}</div></div>
        <div class="tile"><div class="k">Taming effectiveness</div><div class="v">${(chosen.effectiveness * 100).toFixed(1)}%</div></div>
        <div class="tile"><div class="k">Level after taming</div><div class="v">${num(chosen.finalLevel)} <small>+${num(chosen.bonusLevels)}</small></div></div>
        ${haveTile}
      </div>
    </div>
    ${koCard}
    ${torporCard}
    <div class="card">
      <h3>All foods (fastest first). Click one to use it.</h3>
      <table class="clickable">
        <thead><tr><th>Food</th><th class="num">Amount</th><th class="num">Time</th><th class="num">Effectiveness</th><th class="num">Level after</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  if (koCard) wireKnockout(species, level);

  out.querySelectorAll('tbody tr[data-food]').forEach(tr => tr.addEventListener('click', () => {
    $('tame-food').value = tr.dataset.food;
    saveTamingInputs();
    renderTaming();
  }));
}

// Body parts you can aim for: plain body, plus any with extra torpor (e.g. Head 3x).
function hitSpots(species) {
  return [['Body', 1], ...(species.bd || [])];
}

function knockoutCard(species, level) {
  const spots = hitSpots(species);
  const spot = spots.find(s => s[0] === koState.spot) || spots[0];
  const rows = knockoutHits(species, level, koState.damage, spot[1]).map(r => `
    <tr>
      <td>${esc(r.name)}</td>
      <td class="num"><input class="dmg" type="number" min="1" step="1" data-weapon="${r.id}" value="${r.damage}"></td>
      <td class="num big" id="ko-${r.id}">${num(r.hits)}</td>
    </tr>`).join('');
  const options = spots.map(s =>
    `<option value="${esc(s[0])}" ${s === spot ? 'selected' : ''}>${esc(s[0])}${s[1] !== 1 ? ` (${s[1]}x torpor)` : ''}</option>`).join('');
  return `
    <div class="card">
      <h3>Knocking it out</h3>
      <div class="form-grid ko-options">
        <label>Where you hit it <select id="ko-spot">${options}</select></label>
      </div>
      <table>
        <thead><tr><th>Weapon</th><th class="num">Weapon damage %</th><th class="num">Hits needed</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="hint">It needs ${num(totalTorpor(species, level))} torpor to go down. Weapon damage % is on the weapon's
        item info (a plain crafted one is 100%). Torpor wears off between hits, so take a few extra.</p>
    </div>`;
}

// Updates just the "hits needed" numbers, so typing in a damage box doesn't lose your place.
function wireKnockout(species, level) {
  const update = () => {
    const spot = hitSpots(species).find(s => s[0] === koState.spot) || ['Body', 1];
    for (const r of knockoutHits(species, level, koState.damage, spot[1])) $('ko-' + r.id).textContent = num(r.hits);
    saveTamingInputs();
  };
  $('ko-spot').addEventListener('change', e => { koState.spot = e.target.value; update(); });
  document.querySelectorAll('input.dmg').forEach(input => input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    if (v > 0) { koState.damage[input.dataset.weapon] = v; update(); }
  }));
}

// Re-calculate whenever an input changes
$('tame-species').addEventListener('input', () => { fillFoodList(); saveTamingInputs(); renderTaming(); });
['tame-level', 'tame-food', 'tame-have', 'tame-sanguine'].forEach(id =>
  $(id).addEventListener('input', () => { saveTamingInputs(); renderTaming(); }));
// When you leave the level box, snap it into the 1–5000 range
$('tame-level').addEventListener('change', () => {
  const el = $('tame-level');
  el.value = Math.min(MAX_LEVEL, Math.max(1, Math.round(+el.value || 1)));
  saveTamingInputs();
  renderTaming();
});

// ---------- Breeding ----------

const pct = p => (p * 100).toFixed(p > 0 && p < 0.01 ? 2 : 1) + '%';

// Saved per game: the last creature, and the parents' stats you typed for each creature.
function getBreedingSaved() {
  const saved = JSON.parse(localStorage.getItem('arkmate.breeding.' + state.game) || '{}');
  saved.parents = saved.parents || {};
  return saved;
}
function saveBreeding(saved) {
  localStorage.setItem('arkmate.breeding.' + state.game, JSON.stringify(saved));
}

// The parents for one creature: f = mum, m = dad, wanted = stats you're breeding for.
function getParents(species) {
  const saved = getBreedingSaved();
  return saved.parents[species.n] || {
    f: { levels: {}, mutations: 0 }, m: { levels: {}, mutations: 0 }, wanted: species.st.slice(),
  };
}
function saveParents(species, parents) {
  const saved = getBreedingSaved();
  saved.parents[species.n] = parents;
  saveBreeding(saved);
}

// Called whenever the Breeding page is opened.
function setupBreeding() {
  $('breed-species-list').innerHTML = ARK_DATA[state.game].filter(s => s.b)
    .map(s => `<option value="${esc(s.n)}">`).join('');
  $('breed-species').value = getBreedingSaved().species || '';
  setupMultStep('breed', 'Breeding');
  renderBreeding();
}

wireMultStep('breed', 'Breeding', () => renderBreeding());

$('breed-species').addEventListener('input', () => {
  const saved = getBreedingSaved();
  saved.species = $('breed-species').value;
  saveBreeding(saved);
  renderBreeding();
});

function renderBreeding() {
  const species = findSpecies($('breed-species').value);
  const times = $('breed-times'), parentsBox = $('breed-parents'), odds = $('breed-odds');
  parentsBox.innerHTML = odds.innerHTML = '';
  if (!species) {
    times.innerHTML = $('breed-species').value
      ? '<p class="hint">No creature with that name. Pick one from the suggestions.</p>'
      : '<p class="hint">Type a creature name to get started.</p>';
    return;
  }
  if (!species.b) {
    times.innerHTML = dinoCard(species) + `<p class="hint">${esc(species.n)} can't be bred.</p>`;
    return;
  }

  // --- Timers ---
  const b = breedingTimes(species, getSettings());
  const tile = (k, v) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div></div>`;
  const imprint = b.cares > 0
    ? `${b.cares} <small>≈ ${b.imprintPerCare.toFixed(1)}% each</small>`
    : '0 <small>grows up before the first care</small>';
  times.innerHTML = dinoCard(species) + `
    <div class="card">
      <h3>${esc(species.n)} timers</h3>
      <div class="tiles">
        ${tile(b.liveBirth ? 'Pregnancy (live birth)' : 'Egg hatches in', formatDuration(b.hatch))}
        ${b.eggTemp ? tile('Egg temperature', `${b.eggTemp[0]}–${b.eggTemp[1]} °C`) : ''}
        ${tile('Baby (hand-feed it) for', formatDuration(b.baby))}
        ${tile('Juvenile until', formatDuration(b.juvenile))}
        ${tile('Fully grown after', formatDuration(b.mature))}
        ${tile('Imprint care every', formatDuration(b.cuddle))}
        ${tile('Imprint cares', imprint)}
        ${tile('Mum can mate again after', `${formatDuration(b.cooldown[0])} <small>to ${formatDuration(b.cooldown[1])}</small>`)}
      </div>
      <p class="hint">Times start from when the egg is laid / the mum gets pregnant, and from birth for growing up.
        Imprint numbers are estimates.</p>
    </div>`;

  // --- Parents' stats ---
  const parents = getParents(species);
  const rows = species.st.map(i => `
    <tr id="brow-${i}">
      <td><input type="checkbox" data-want="${i}" ${parents.wanted.includes(i) ? 'checked' : ''}></td>
      <td>${STAT_NAMES[i]}</td>
      <td class="num"><input type="number" min="0" max="255" data-who="f" data-stat="${i}" value="${parents.f.levels[i] ?? ''}" placeholder="0"></td>
      <td class="num"><input type="number" min="0" max="255" data-who="m" data-stat="${i}" value="${parents.m.levels[i] ?? ''}" placeholder="0"></td>
      <td class="num best" id="bbest-${i}"></td>
      <td class="num" id="bchance-${i}"></td>
    </tr>`).join('');
  parentsBox.innerHTML = `
    <div class="card">
      <h3>Parents' stat points</h3>
      <p class="hint">Enter each parent's <b>wild level points</b> per stat (the points it was born or tamed with, not
        points you added). Untick stats you don't care about.</p>
      <table class="parents-table">
        <thead><tr><th>Want?</th><th>Stat</th><th class="num mum">Mum ♀</th><th class="num dad">Dad ♂</th>
          <th class="num">Best baby</th><th class="num">Chance of best</th></tr></thead>
        <tbody>
          ${rows}
          <tr>
            <td></td><td>Mutations (total)</td>
            <td class="num"><input type="number" min="0" data-who="f" data-mut="1" value="${parents.f.mutations || 0}"></td>
            <td class="num"><input type="number" min="0" data-who="m" data-mut="1" value="${parents.m.mutations || 0}"></td>
            <td colspan="2" class="hint">Shown in the creature's ancestry</td>
          </tr>
        </tbody>
      </table>
      ${species.ng ? '<p class="warn">This creature has no male/female, so it may not breed the normal way.</p>' : ''}
    </div>`;

  parentsBox.querySelectorAll('input').forEach(input => input.addEventListener('input', () => {
    const p = getParents(species);
    if (input.dataset.want) {
      const i = +input.dataset.want;
      p.wanted = input.checked ? [...new Set([...p.wanted, i])] : p.wanted.filter(x => x !== i);
    } else if (input.dataset.mut) {
      p[input.dataset.who].mutations = Math.max(0, +input.value || 0);
    } else {
      p[input.dataset.who].levels[input.dataset.stat] = Math.max(0, +input.value || 0);
    }
    saveParents(species, p);
    updateBreedingOdds(species);
  }));
  updateBreedingOdds(species);
}

// Updates the "best baby" columns and the odds box without rebuilding the inputs.
function updateBreedingOdds(species) {
  const p = getParents(species);
  const o = offspringOdds(p.m, p.f, species.st, p.wanted);
  for (const s of o.perStat) {
    $('bbest-' + s.stat).textContent = s.best;
    $('bchance-' + s.stat).textContent = pct(s.pBest);
    $('brow-' + s.stat).classList.toggle('off', !p.wanted.includes(s.stat));
  }
  const bestTotal = o.perStat.filter(s => p.wanted.includes(s.stat)).reduce((a, s) => a + s.best, 0);
  const oneIn = o.pAllWanted > 0 ? Math.round(1 / o.pAllWanted) : Infinity;

  let warning = '';
  if (o.openSides === 0) warning = 'Both parents have 20+ mutations, so the baby can\'t get a new mutation.';
  else if (o.openSides === 1) warning = 'One parent has 20+ mutations, so mutation chances are halved.';

  $('breed-odds').innerHTML = `
    <div class="card">
      <h3>The baby</h3>
      <div class="tiles">
        <div class="tile"><div class="k">Best baby (ticked stats)</div><div class="v">${bestTotal} <small>points</small></div></div>
        <div class="tile"><div class="k">Chance of best in every ticked stat</div><div class="v">${pct(o.pAllWanted)}
          <small>${oneIn === 1 ? 'every baby' : `about 1 in ${oneIn.toLocaleString()} babies`}</small></div></div>
        <div class="tile"><div class="k">Chance of a mutation</div><div class="v">${pct(o.pAnyMutation)}</div></div>
        <div class="tile"><div class="k">Chance a mutation lands on one stat</div><div class="v">${pct(o.pStatMutation)}</div></div>
      </div>
      ${warning ? `<p class="warn">${warning}</p>` : ''}
      <p class="hint">Each stat comes from mum or dad, with a 55% chance of the higher one. A mutation adds +2 points to a
        random stat (and can change a colour). Mutation chances are estimates.</p>
    </div>`;
}

// ---------- Maps ----------
// Coordinates are ARK's in-game GPS: lat = up/down (0 at the top), lon = left/right, both 0–100.

const view = { zoom: null, cx: 50, cy: 50, selected: null };   // where the map is looking (zoom null = fit)
const MAX_ZOOM = 12;
const MAX_LIST = 300;                                          // rows shown in the list below the map

// Saved per game: which map + area, which filters are ticked, hide-found.
function getMapPrefs() {
  return JSON.parse(localStorage.getItem('arkmate.maps.' + state.game) || '{}');
}
function saveMapPrefs(p) {
  localStorage.setItem('arkmate.maps.' + state.game, JSON.stringify(p));
}
function currentMap(p = getMapPrefs()) {
  const maps = ARK_MAPS[state.game];
  return maps.find(m => m.id === p.map) || maps[0];
}
function currentArea(p = getMapPrefs()) {
  const map = currentMap(p);
  return map.areas.find(a => a.name === p.area) || map.areas[0];
}
// Which map picture to show (some maps have both a Drawn and a Topographic one).
function currentBackground(p = getMapPrefs()) {
  const list = currentArea(p).backgrounds || [];
  return list.find(b => b.name === p.bg) || list[0] || null;
}
function filterOn(p, cat) {
  return p.filters && cat in p.filters ? p.filters[cat] : ARK_MAPS.categories[cat].on;
}

// Things you've ticked off as found (explorer notes, runes...), saved per game.
function getFound() {
  return new Set(JSON.parse(localStorage.getItem('arkmate.found.' + state.game) || '[]'));
}
function foundKey(m) {
  return [currentMap().id, currentArea().name, m[1], m[2], m[3]].join('|');
}
function toggleFound(m) {
  const found = getFound();
  const k = foundKey(m);
  found.has(k) ? found.delete(k) : found.add(k);
  localStorage.setItem('arkmate.found.' + state.game, JSON.stringify([...found]));
}

// zoom: null = "fit to the map picture" on the next draw.
function resetView() {
  Object.assign(view, { zoom: null, selected: null, pin: null, draft: null, adding: false });
}

// ---------- Your own locations (logged in only; saved in Supabase, private to each account) ----------
// The database only ever returns or removes the logged-in person's own rows (supabase/setup.sql).

// Colours you can give your pins: bright enough to stand out on every map picture.
const PIN_COLORS = [
  { hex: '#ff5fa2', name: 'Pink' }, { hex: '#ff4d4d', name: 'Red' }, { hex: '#ff9f1c', name: 'Orange' },
  { hex: '#ffe14d', name: 'Yellow' }, { hex: '#5cdb5c', name: 'Green' }, { hex: '#3de0e0', name: 'Cyan' },
  { hex: '#4d8dff', name: 'Blue' }, { hex: '#b36bff', name: 'Purple' },
];
const pinColor = pin => (PIN_COLORS.some(c => c.hex === pin.color) ? pin.color : PIN_COLORS[0].hex);
let newPinColor = PIN_COLORS[0].hex;   // colour picked in the "new location" form
const myPins = { key: null, list: [], error: null };
const pinKey = () => [state.game, currentMap().id, currentArea().name].join('|');

// Loads your pins for the map and area on screen (only when that changed, unless `force`).
async function loadPins(force) {
  if (!account.user) { Object.assign(myPins, { key: null, list: [], error: null }); return; }
  const key = pinKey();
  if (!force && myPins.key === key) return;
  Object.assign(myPins, { key, list: [], error: null });
  const { data, error } = await account.client.from('custom_locations')
    .select('id, lat, lon, name, note, color')
    .eq('user_id', account.user.id).eq('game', state.game).eq('map_id', currentMap().id).eq('area', currentArea().name)
    .order('created_at');
  if (pinKey() !== key) return;   // the map changed while loading
  myPins.list = data || [];
  myPins.error = error ? "Couldn't load your locations. Try refreshing the page." : null;
  if (state.page === 'maps') { renderMapSidebar(); drawMap(); }
}

async function savePin(name, note) {
  const { data, error } = await account.client.from('custom_locations')
    .insert({ game: state.game, map_id: currentMap().id, area: currentArea().name,
      lat: view.draft.lat, lon: view.draft.lon, name, note, color: newPinColor })
    .select('id, lat, lon, name, note, color').single();
  if (error) throw new Error(/at most/.test(error.message) ? error.message : "Couldn't save it. Check your connection and try again.");
  myPins.list.push(data);
  Object.assign(view, { draft: null, adding: false, pin: data.id, selected: null });
}

async function removePin(id) {
  // .select() returns what was actually removed; the database refuses anything that isn't yours.
  const { data, error } = await account.client.from('custom_locations').delete().eq('id', id).select('id');
  if (error || !data || !data.length) throw new Error("Couldn't remove it. You can only remove locations you added.");
  myPins.list = myPins.list.filter(p => p.id !== id);
  view.pin = null;
}

// Your pins that pass the "show" tick box and the search box.
function visiblePins() {
  const p = getMapPrefs();
  if (!account.user || p.showMine === false) return [];
  const hidden = p.hiddenPinColors || [];
  const q = ($('map-search').value || '').trim().toLowerCase();
  return myPins.list.filter(pin => !hidden.includes(pinColor(pin)) && (!q || (pin.name + ' ' + pin.note).toLowerCase().includes(q)));
}

// Diamond shape for your own pins (so they don't look like the wiki's dots).
const diamond = (x, y, r) => `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`;

// When someone logs in or out, reload their pins.
account.onChange(() => {
  Object.assign(view, { pin: null, draft: null, adding: false });
  myPins.key = null;
  if (state.game && state.page === 'maps') { renderMapSidebar(); drawMap(); loadPins(); }
});

// Zooms so the map picture fills the view (matters for small areas like the Fjordur realms).
function fitView() {
  const bg = currentBackground();
  const [[top, left], [bottom, right]] = bg ? bg.at : [[0, 0], [100, 100]];
  const span = Math.max(bottom - top, right - left);
  if (span >= 80) { Object.assign(view, { zoom: 1, cx: 50, cy: 50 }); return; }
  Object.assign(view, { zoom: Math.min(MAX_ZOOM, 100 / span), cx: (left + right) / 2, cy: (top + bottom) / 2 });
}

// Called whenever the Maps page is opened.
function setupMaps() {
  $('map-search').value = getMapPrefs().search || '';
  renderMapSidebar();
  drawMap();
  loadPins();
}

// The sidebar part: map picker, area buttons (e.g. Fjordur realms) and filters.
function renderMapSidebar() {
  const p = getMapPrefs();
  const map = currentMap(p), area = currentArea(p);
  const found = getFound();
  const counts = {};
  for (const m of area.markers) counts[m[0]] = (counts[m[0]] || 0) + 1;

  const mapOptions = ARK_MAPS[state.game]
    .map(m => `<option value="${m.id}" ${m === map ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const areaButtons = map.areas.length > 1 ? `
    <div class="side-section">
      <div class="side-title">Area</div>
      <div class="area-buttons">
        ${map.areas.map(a => `<button data-area="${esc(a.name)}" class="${a === area ? 'active' : ''}">${esc(a.name)}</button>`).join('')}
      </div>
    </div>` : '';
  const filters = Object.entries(ARK_MAPS.categories).filter(([id]) => counts[id]).map(([id, c]) => `
    <label class="filter">
      <input type="checkbox" data-cat="${id}" ${filterOn(p, id) ? 'checked' : ''}>
      <span class="dot" style="background:${c.color}"></span>${esc(c.name)}
      <span class="count">${counts[id]}</span>
    </label>`).join('');
  const foundHere = area.markers.filter(m => found.has(foundKey(m))).length;
  const bgs = area.backgrounds || [], bg = currentBackground(p);
  const styleButtons = bgs.length > 1 ? `
    <div class="side-section">
      <div class="side-title">Map style</div>
      <div class="area-buttons">
        ${bgs.map(b => `<button data-bg="${esc(b.name)}" class="${b === bg ? 'active' : ''}">${esc(b.name)}</button>`).join('')}
      </div>
    </div>` : '';

  $('sidebar-extra').innerHTML = `
    <div class="side-section">
      <div class="side-title">Map</div>
      <select id="map-select">${mapOptions}</select>
    </div>
    ${areaButtons}
    ${styleButtons}
    <div class="side-section">
      <div class="side-title">Show</div>
      ${filters || '<p class="hint">Nothing on this map yet.</p>'}
      <label class="filter"><input type="checkbox" id="map-hide-found" ${p.hideFound ? 'checked' : ''}>
        Hide ones I've found <span class="count">${foundHere}</span></label>
    </div>
    ${myLocationsSection(p)}`;

  $('map-select').addEventListener('change', e => {
    saveMapPrefs({ ...getMapPrefs(), map: e.target.value, area: null });
    resetView(); renderMapSidebar(); drawMap(); loadPins();
  });
  document.querySelectorAll('[data-area]').forEach(b => b.addEventListener('click', () => {
    saveMapPrefs({ ...getMapPrefs(), area: b.dataset.area });
    resetView(); renderMapSidebar(); drawMap(); loadPins();
  }));
  if ($('mine-login')) $('mine-login').addEventListener('click', () => openAccountDialog('login'));
  if ($('map-show-mine')) $('map-show-mine').addEventListener('change', e => {
    saveMapPrefs({ ...getMapPrefs(), showMine: e.target.checked });
    drawMap();
  });
  document.querySelectorAll('[data-pincolor]').forEach(b => b.addEventListener('click', () => {
    const prefs = getMapPrefs(), hidden = new Set(prefs.hiddenPinColors || []);
    hidden.has(b.dataset.pincolor) ? hidden.delete(b.dataset.pincolor) : hidden.add(b.dataset.pincolor);
    saveMapPrefs({ ...prefs, hiddenPinColors: [...hidden] });
    renderMapSidebar(); drawMap();
  }));
  if ($('map-add')) $('map-add').addEventListener('click', () => {
    Object.assign(view, { adding: !view.adding, draft: null, pin: null, selected: null });
    if (view.adding && getMapPrefs().showMine === false) saveMapPrefs({ ...getMapPrefs(), showMine: true });
    renderMapSidebar(); drawMap();
  });
  document.querySelectorAll('[data-bg]').forEach(b => b.addEventListener('click', () => {
    saveMapPrefs({ ...getMapPrefs(), bg: b.dataset.bg });
    renderMapSidebar(); drawMap();
  }));
  document.querySelectorAll('[data-cat]').forEach(cb => cb.addEventListener('change', () => {
    const prefs = getMapPrefs();
    prefs.filters = { ...prefs.filters, [cb.dataset.cat]: cb.checked };
    saveMapPrefs(prefs);
    drawMap();
  }));
  $('map-hide-found').addEventListener('change', e => {
    saveMapPrefs({ ...getMapPrefs(), hideFound: e.target.checked });
    drawMap();
  });
}

// Sidebar box for your own locations: a log-in prompt, or the show tick box and "add" button.
function myLocationsSection(p) {
  if (!account.enabled) return '';
  if (!account.user) return `
    <div class="side-section">
      <div class="side-title">My locations</div>
      <p class="hint">Log in to add your own pins, like your base or a good metal spot. Only you can see them.</p>
      <button id="mine-login" class="small">Log in</button>
    </div>`;
  return `
    <div class="side-section">
      <div class="side-title">My locations</div>
      <label class="filter"><input type="checkbox" id="map-show-mine" ${p.showMine !== false ? 'checked' : ''}>
        <span class="mine-dot"></span>Show mine <span class="count">${myPins.list.length}</span></label>
      ${pinColorFilter(p)}
      ${myPins.error ? `<p class="warn">${esc(myPins.error)}</p>` : ''}
      <button id="map-add" class="small ${view.adding ? 'active' : ''}">${view.adding ? 'Cancel adding' : '+ Add a location'}</button>
    </div>`;
}

// One button per colour your pins use here; click to hide/show that colour.
function pinColorFilter(p) {
  const used = PIN_COLORS.filter(c => myPins.list.some(pin => pinColor(pin) === c.hex));
  if (used.length < 2) return '';
  const hidden = p.hiddenPinColors || [];
  return `<div class="pin-color-filter">${used.map(c => {
    const n = myPins.list.filter(pin => pinColor(pin) === c.hex).length;
    const off = hidden.includes(c.hex);
    return `<button class="small ${off ? 'off' : ''}" data-pincolor="${c.hex}" title="${off ? 'Show' : 'Hide'} ${c.name.toLowerCase()} pins">
      <span class="mine-dot" style="background:${c.hex}"></span>${n}</button>`;
  }).join('')}</div>`;
}

// Which markers pass the filters and search box. Returns their positions in area.markers.
function visibleMarkers() {
  const p = getMapPrefs(), area = currentArea(p), found = getFound();
  const q = ($('map-search').value || '').trim().toLowerCase();
  const out = [];
  area.markers.forEach((m, i) => {
    if (!filterOn(p, m[0])) return;
    if (p.hideFound && found.has(foundKey(m))) return;
    if (q && !(m[3] + ' ' + m[4]).toLowerCase().includes(q)) return;
    out.push(i);
  });
  return out;
}

// Draws the grid, the markers, the details box and the list.
function drawMap() {
  const p = getMapPrefs(), map = currentMap(p), area = currentArea(p);
  const found = getFound();
  const cats = ARK_MAPS.categories;
  const shown = visibleMarkers();

  $('map-title').textContent = map.areas.length > 1 ? `${map.name}: ${area.name}` : map.name;
  const notes = [];
  if (map.borrowed) notes.push(`The wiki doesn't have separate ${state.game === 'asa' ? 'Ascended' : 'Evolved'} locations for this map yet,
    so these are from ${map.borrowed === 'ase' ? 'Evolved' : 'Ascended'}. Most should be the same.`);
  if (area.filled) {
    const names = Object.keys(area.filled).map(c => cats[c].name).join(', ');
    const from = Object.values(area.filled)[0] === 'ase' ? 'Evolved' : 'Ascended';
    notes.push(`The wiki has no ${state.game === 'asa' ? 'Ascended' : 'Evolved'} ${names} for this map yet,
      so those are from ${from}. The maps are the same, so they should match.`);
  }
  if (area.markers.length < 30) notes.push('The wiki only has a few locations for this map so far.');
  $('map-notes').innerHTML = notes.map(n => `<p class="warn">${n}</p>`).join('');

  // Visible part of the map (viewBox), from zoom + centre
  if (view.zoom === null) fitView();
  const size = 100 / view.zoom;
  // Keep the view inside 0–100, or inside the map picture where it reaches past that (Fjordur realms).
  const [[bTop, bLeft], [bBottom, bRight]] = currentBackground(p)?.at || [[0, 0], [100, 100]];
  const minX = Math.min(0, bLeft), maxX = Math.max(100, bRight), minY = Math.min(0, bTop), maxY = Math.max(100, bBottom);
  view.cx = Math.min(maxX - size / 2, Math.max(minX + size / 2, view.cx));
  view.cy = Math.min(maxY - size / 2, Math.max(minY + size / 2, view.cy));
  const x0 = view.cx - size / 2, y0 = view.cy - size / 2;
  const r = 0.75 / view.zoom, font = 2.2 / view.zoom, stroke = 0.15 / view.zoom;

  // Grid every 10 (every 5 when zoomed in)
  const step = view.zoom >= 3 ? 5 : 10;
  let grid = '';
  for (let v = 0; v <= 100; v += step) {
    grid += `<line x1="${v}" y1="0" x2="${v}" y2="100" stroke-width="${stroke}"/>` +
            `<line x1="0" y1="${v}" x2="100" y2="${v}" stroke-width="${stroke}"/>`;
    if (v > 0 && v < 100) {
      grid += `<text x="${v + 0.4 / view.zoom}" y="${y0 + font * 1.1}" font-size="${font}" stroke-width="${font * 0.18}">${v}</text>` +
              `<text x="${x0 + 0.4 / view.zoom}" y="${v - 0.4 / view.zoom}" font-size="${font}" stroke-width="${font * 0.18}">${v}</text>`;
    }
  }

  const dots = shown.map(i => {
    const m = area.markers[i];
    const cls = (found.has(foundKey(m)) ? 'found ' : '') + (view.selected === i ? 'selected' : '');
    const rr = view.selected === i ? r * 1.8 : r;
    return `<circle data-i="${i}" cx="${m[2]}" cy="${m[1]}" r="${rr}" fill="${cats[m[0]].color}" class="${cls}"
      stroke-width="${view.selected === i ? stroke * 2.5 : stroke}"><title>${esc(m[3])} (${m[1]}, ${m[2]})</title></circle>`;
  }).join('');

  // Your own pins (diamonds), plus the one you're placing (hollow, dashed)
  const pins = visiblePins();
  let mine = pins.map(pin => {
    const sel = view.pin === pin.id;
    return `<path data-pin="${pin.id}" d="${diamond(pin.lon, pin.lat, (sel ? 1.8 : 1.25) * r)}" fill="${pinColor(pin)}"
      class="mine ${sel ? 'selected' : ''}" stroke-width="${sel ? stroke * 2.5 : stroke}"><title>${esc(pin.name)} (${pin.lat}, ${pin.lon})</title></path>`;
  }).join('');
  if (view.draft) mine += `<path d="${diamond(view.draft.lon, view.draft.lat, 1.8 * r)}" class="draft"
    stroke="${newPinColor}" fill="${newPinColor}55" stroke-width="${stroke * 2.5}" stroke-dasharray="${r * 0.6}"/>`;

  // The SVG and its map picture are made once and kept, so dragging and zooming don't reload the picture.
  let svg = $('map-wrap').querySelector('svg');
  if (!svg) {
    $('map-wrap').innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg">
        <rect x="-50" y="-50" width="200" height="200" fill="#0f212b"/>
        <g class="bg"></g><g class="grid"></g><g class="dots"></g><g class="mine"></g>
      </svg>`;
    svg = $('map-wrap').querySelector('svg');
  }
  // Picture placed at its GPS position: at = [[top lat, left lon], [bottom lat, right lon]]
  const bg = currentBackground(p);
  const bgKey = bg ? bg.src + JSON.stringify(bg.at) : '';
  if (svg.dataset.bg !== bgKey) {
    svg.dataset.bg = bgKey;
    svg.querySelector('.bg').innerHTML = bg ? (() => {
      const [[top, left], [bottom, right]] = bg.at;
      return `<image href="${esc(bg.src)}" x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"
        preserveAspectRatio="none"/>`;
    })() : '';
  }
  svg.classList.toggle('has-bg', !!bg);
  svg.setAttribute('viewBox', `${x0} ${y0} ${size} ${size}`);
  svg.querySelector('.grid').innerHTML = grid;
  svg.querySelector('.dots').innerHTML = dots;
  svg.querySelector('.mine').innerHTML = mine;
  $('map-wrap').classList.toggle('adding', view.adding);
  $('map-wrap').querySelectorAll('circle').forEach(c => c.addEventListener('click', e => {
    e.stopPropagation();
    selectMarker(+c.dataset.i, false);
  }));
  $('map-wrap').querySelectorAll('path[data-pin]').forEach(el => el.addEventListener('click', e => {
    e.stopPropagation();
    selectPin(+el.dataset.pin, false);
  }));

  renderMarkerDetails();

  // List below the map (your pins first)
  $('map-list-title').textContent = `Locations (${shown.length + pins.length})`;
  const pinRows = pins.map(pin => `<tr data-pin="${pin.id}" class="${view.pin === pin.id ? 'selected' : ''}">
      <td><span class="mine-dot" style="background:${pinColor(pin)}"></span></td>
      <td>${esc(pin.name)} <span class="tag">mine</span></td>
      <td class="num">${pin.lat}</td><td class="num">${pin.lon}</td><td></td></tr>`).join('');
  const rows = pinRows + shown.slice(0, MAX_LIST).map(i => {
    const m = area.markers[i];
    return `<tr data-i="${i}" class="${view.selected === i ? 'selected' : ''}">
      <td><span class="dot" style="background:${cats[m[0]].color}"></span></td>
      <td>${esc(m[3])}${m[5] ? ' <span class="tag">in a cave</span>' : ''}</td>
      <td class="num">${m[1]}</td><td class="num">${m[2]}</td>
      <td class="num">${found.has(foundKey(m)) ? '✓' : ''}</td></tr>`;
  }).join('');
  $('map-list').innerHTML = shown.length + pins.length ? `
    <table class="clickable map-list-table">
      <thead><tr><th></th><th>Name</th><th class="num">Lat</th><th class="num">Lon</th><th class="num">Found</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${shown.length > MAX_LIST ? `<p class="hint">Showing the first ${MAX_LIST}. Use the search box or filters to narrow it down.</p>` : ''}`
    : '<p class="hint">Nothing matches. Try ticking more filters or clearing the search.</p>';
  $('map-list').querySelectorAll('tr[data-i]').forEach(tr =>
    tr.addEventListener('click', () => selectMarker(+tr.dataset.i, true)));
  $('map-list').querySelectorAll('tr[data-pin]').forEach(tr =>
    tr.addEventListener('click', () => selectPin(+tr.dataset.pin, true)));
}

// Selects one of your pins. `centre` = also zoom the map to it.
function selectPin(id, centre) {
  Object.assign(view, { pin: id, selected: null, draft: null, adding: false });
  const pin = myPins.list.find(p => p.id === id);
  if (centre && pin) { view.cx = pin.lon; view.cy = pin.lat; view.zoom = Math.max(view.zoom, 4); }
  renderMapSidebar();
  drawMap();
}

// Selects a marker. `centre` = also zoom the map to it (used when clicking in the list).
function selectMarker(i, centre) {
  Object.assign(view, { pin: null, draft: null });
  view.selected = i;
  if (centre) {
    const m = currentArea().markers[i];
    view.cx = m[2]; view.cy = m[1]; view.zoom = Math.max(view.zoom, 4);
  }
  drawMap();
}

function renderMarkerDetails() {
  const box = $('map-details');
  if (view.adding) return renderDraftForm(box);
  const pin = view.pin !== null ? myPins.list.find(p => p.id === view.pin) : null;
  if (pin) return renderPinDetails(box, pin);
  const area = currentArea();
  const m = view.selected !== null ? area.markers[view.selected] : null;
  if (!m) {
    box.innerHTML = '<p class="hint">Click a dot on the map, or a row in the list, to see what it is.</p>';
    return;
  }
  const cat = ARK_MAPS.categories[m[0]];
  const isFound = getFound().has(foundKey(m));
  box.innerHTML = `
    <div><span class="dot" style="background:${cat.color}"></span> <span class="hint">${esc(cat.name)}</span></div>
    <h3 style="margin-top:8px">${esc(m[3])}</h3>
    <div class="coords">Lat ${m[1]}, Lon ${m[2]}</div>
    ${m[5] ? '<p><span class="tag">Inside a cave</span></p>' : ''}
    ${m[4] ? `<p class="desc">${esc(m[4])}</p>` : ''}
    <button id="map-found-btn" class="${isFound ? '' : 'primary'}">${isFound ? 'Found ✓ (click to undo)' : 'Mark as found'}</button>`;
  $('map-found-btn').addEventListener('click', () => {
    toggleFound(m);
    renderMapSidebar();
    drawMap();
  });
}

// Lowest and highest coordinates allowed on this map (0–100, or wider where the picture is, e.g. Fjordur realms).
function coordRange() {
  const [[top, left], [bottom, right]] = currentBackground()?.at || [[0, 0], [100, 100]];
  return { lat: [Math.min(0, top), Math.max(100, bottom)], lon: [Math.min(0, left), Math.max(100, right)] };
}

// The "new location" form: type the coordinates (as shown in-game), a name and a note.
// While both coordinates are valid, a dashed preview pin shows where it'll go.
function renderDraftForm(box) {
  if ($('pin-form')) return;   // already showing: keep what's been typed (the map redraws a lot)
  const range = coordRange();
  box.innerHTML = `
    <div><span class="mine-dot"></span> <span class="hint">New location (only you can see it)</span></div>
    <form id="pin-form" class="pin-form">
      <div class="pin-coords">
        <label>Lat <input id="pin-lat" type="number" step="any" min="${range.lat[0]}" max="${range.lat[1]}" required placeholder="e.g. 50.3"></label>
        <label>Lon <input id="pin-lon" type="number" step="any" min="${range.lon[0]}" max="${range.lon[1]}" required placeholder="e.g. 41.7"></label>
      </div>
      <label>Name <input id="pin-name" maxlength="80" required placeholder="e.g. My base"></label>
      <div class="pin-swatches" role="radiogroup" aria-label="Colour">
        ${PIN_COLORS.map(c => `<button type="button" role="radio" aria-checked="${c.hex === newPinColor}" title="${c.name}"
          data-swatch="${c.hex}" class="${c.hex === newPinColor ? 'chosen' : ''}" style="background:${c.hex}"></button>`).join('')}
      </div>
      <label>Note <span class="hint">(optional)</span> <textarea id="pin-note" maxlength="500" rows="3"></textarea></label>
      <p id="pin-error" class="warn" hidden></p>
      <button type="submit" class="primary">Save</button>
      <button type="button" id="pin-cancel">Cancel</button>
    </form>
    <p class="hint"><b>Click the map</b> to drop the pin there, or type the coordinates from your in-game map.</p>`;
  $('pin-lat').focus();
  box.querySelectorAll('[data-swatch]').forEach(b => b.addEventListener('click', () => {
    newPinColor = b.dataset.swatch;
    box.querySelectorAll('[data-swatch]').forEach(x => {
      x.classList.toggle('chosen', x === b); x.setAttribute('aria-checked', x === b);
    });
    drawMap();
  }));

  // Reads the two boxes; returns { lat, lon } if both are valid numbers on this map, else null.
  const readCoords = () => {
    const lat = parseFloat($('pin-lat').value), lon = parseFloat($('pin-lon').value);
    const okLat = lat >= range.lat[0] && lat <= range.lat[1], okLon = lon >= range.lon[0] && lon <= range.lon[1];
    return okLat && okLon ? { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 } : null;
  };
  // Preview pin while typing; when a box is finished, also move the map so the pin is in view.
  const preview = moveTo => {
    view.draft = readCoords();
    if (view.draft && moveTo) { view.cx = view.draft.lon; view.cy = view.draft.lat; }
    drawMap();
  };
  ['pin-lat', 'pin-lon'].forEach(id => {
    $(id).addEventListener('input', () => preview(false));
    $(id).addEventListener('change', () => preview(true));
  });
  // Clicking the map (see the pointerup handler below) fills in both boxes.
  dropPinAt = ({ lat, lon }) => {
    $('pin-lat').value = lat; $('pin-lon').value = lon;
    $('pin-error').hidden = true;
    preview(false);
    if (!$('pin-name').value) $('pin-name').focus();
  };

  $('pin-cancel').addEventListener('click', () => { Object.assign(view, { draft: null, adding: false }); renderMapSidebar(); drawMap(); });
  $('pin-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('pin-name').value.trim(), note = $('pin-note').value.trim();
    view.draft = readCoords();
    if (!view.draft) {
      $('pin-error').textContent = `Lat must be ${range.lat[0]}–${range.lat[1]} and Lon ${range.lon[0]}–${range.lon[1]} on this map.`;
      $('pin-error').hidden = false;
      return;
    }
    if (!name) return;
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await savePin(name, note);
      renderMapSidebar(); drawMap();
    } catch (err) {
      $('pin-error').textContent = err.message; $('pin-error').hidden = false;
      btn.disabled = false; btn.textContent = 'Save';
    }
  });
}

// Details of one of your own pins, with a Remove button.
function renderPinDetails(box, pin) {
  box.innerHTML = `
    <div><span class="mine-dot" style="background:${pinColor(pin)}"></span> <span class="hint">My location (only you can see it)</span></div>
    <h3 style="margin-top:8px">${esc(pin.name)}</h3>
    <div class="coords">Lat ${pin.lat}, Lon ${pin.lon}</div>
    ${pin.note ? `<p class="desc">${esc(pin.note)}</p>` : ''}
    <p id="pin-error" class="warn" hidden></p>
    <button id="pin-remove">Remove</button>`;
  $('pin-remove').addEventListener('click', async () => {
    if (!confirm(`Remove "${pin.name}" from your map?`)) return;
    try {
      await removePin(pin.id);
      renderMapSidebar(); drawMap();
    } catch (err) {
      $('pin-error').textContent = err.message; $('pin-error').hidden = false;
    }
  });
}

// Zooming and dragging
function zoomBy(factor) {
  view.zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor));
  drawMap();
}
$('map-zoom-in').addEventListener('click', () => zoomBy(1.5));
$('map-zoom-out').addEventListener('click', () => zoomBy(1 / 1.5));
$('map-zoom-reset').addEventListener('click', () => { fitView(); drawMap(); });
$('map-wrap').addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });

let drag = null;
let dropPinAt = null;   // set by the "new location" form; called with { lat, lon } when the map is clicked
$('map-wrap').addEventListener('pointerdown', e => {
  if (e.target.closest('circle, path[data-pin]')) return;
  drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy };
  $('map-wrap').classList.add('dragging');
});
// A click (not a drag) while adding a location drops the pin there.
$('map-wrap').addEventListener('pointerup', e => {
  if (!drag || !view.adding || !dropPinAt || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) return;
  const svg = $('map-wrap').querySelector('svg');
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  dropPinAt({ lat: Math.round(p.y * 10) / 10, lon: Math.round(p.x * 10) / 10 });
});
window.addEventListener('pointermove', e => {
  if (!drag) return;
  const unitsPerPixel = (100 / view.zoom) / ($('map-wrap').clientWidth || 1);
  view.cx = drag.cx - (e.clientX - drag.x) * unitsPerPixel;
  view.cy = drag.cy - (e.clientY - drag.y) * unitsPerPixel;
  drawMap();
});
window.addEventListener('pointerup', () => { drag = null; $('map-wrap').classList.remove('dragging'); });

$('map-search').addEventListener('input', () => {
  saveMapPrefs({ ...getMapPrefs(), search: $('map-search').value });
  view.selected = null;
  drawMap();
});

// ---------- Screen switching ----------

// Updates the screen to match `state`.
function render() {
  const inApp = state.game !== null;
  document.getElementById('home').hidden = inApp;
  document.getElementById('app').hidden = !inApp;
  if (!inApp) return;

  // Community is only for logged-in people: hide its button, and leave the page if logged out
  // (once we've finished checking for a saved login, so logged-in people aren't bounced on page load).
  // (Accounts banned from Community don't get the tab either.)
  const canUseForum = account.user && !account.forumBanned;
  $('nav-community').hidden = !canUseForum;
  if (state.page === 'community' && !canUseForum && (account.ready || !account.enabled)) {
    showPage('taming');
    return;
  }

  document.getElementById('game-name').textContent = GAME_NAMES[state.game];
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + state.page));
  document.querySelectorAll('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === state.page));

  if (state.page === 'multipliers') renderMultipliers();
  if (state.page === 'taming') setupTaming();
  if (state.page === 'breeding') setupBreeding();
  if (state.page === 'community' && window.setupForum) setupForum();   // js/forum.js
  // The map picker + filters only appear in the sidebar on the Maps page
  if (state.page === 'maps') setupMaps(); else $('sidebar-extra').innerHTML = '';
}

// Hook up the buttons
document.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => chooseGame(b.dataset.game)));
document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => showPage(b.dataset.page)));
document.getElementById('go-home').addEventListener('click', goHome);

render();
