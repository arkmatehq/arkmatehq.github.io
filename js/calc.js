// All the game maths lives here, separate from the page code, so it can be tested on its own.
// Taming formulas match ARK Smart Breeding (github.com/cadon/ARKStatsExtractor, Taming.cs).

const STAT_NAMES = ['Health', 'Stamina', 'Torpidity', 'Oxygen', 'Food', 'Water',
  'Temperature', 'Weight', 'Melee', 'Speed', 'Fortitude', 'Crafting'];

const DEFAULT_SETTINGS = {
  tamingSpeed: 1,      // TamingSpeedMultiplier
  foodDrain: 1,        // DinoCharacterFoodDrainMultiplier
  wildFoodDrain: 1,    // WildDinoCharacterFoodDrainMultiplier
  torporDrain: 1,      // WildDinoTorporDrainMultiplier
  hatchSpeed: 1,       // EggHatchSpeedMultiplier
  matureSpeed: 1,      // BabyMatureSpeedMultiplier
  matingInterval: 1,   // MatingIntervalMultiplier
  cuddleInterval: 1,   // BabyCuddleIntervalMultiplier
  imprintAmount: 1,    // BabyImprintAmountMultiplier
};

const HARDCODED_TAMING_MULT = 4; // ARK's built-in taming bonus (patches 253.0 and 313.5)

// Torpor lost per second by a sleeping wild creature of a given level.
function torporDepletionPerSecond(td0, level, mult) {
  if (!(td0 > 0)) return 0;
  return (td0 + Math.pow(level - 1, 0.800403041) / (22.39671632 / td0)) * mult;
}

// How long one food takes to tame a creature. food = [name, foodValue, affinity]
function tameWithFood(species, level, food, s, sanguine = false) {
  const t = species.t;
  const affinityNeeded = (t.a0 + t.apl * level) * (sanguine ? 0.7 : 1);
  let affinity = food[2];
  let foodValue = food[1];
  if (t.nv) {                       // passive (non-violent) tames use "wake" multipliers
    affinity *= t.wa || 1;
    foodValue *= t.wf || 1;
  }
  affinity *= s.tamingSpeed * HARDCODED_TAMING_MULT;

  const pieces = Math.ceil(affinityNeeded / affinity);
  const drainPerSecond = t.fb * t.fm * s.foodDrain * s.wildFoodDrain;
  const seconds = species.n === 'Mantis' ? pieces * 180 : Math.ceil(pieces * foodValue / drainPerSecond);
  const effectiveness = Math.max(0, 1 / (1 + t.ie * pieces / affinity));
  const bonusLevels = Math.floor(level * effectiveness / 2);

  let torpor = null;
  if (!t.nv && species.tp) {
    const total = totalTorpor(species, level);
    const dps = torporDepletionPerSecond(t.td, level, s.torporDrain);
    const extra = Math.max(0, dps * seconds - total);   // torpor you must add to keep it asleep
    torpor = {
      total, dps,
      secondsUntilWake: dps > 0 ? total / dps : Infinity,
      narcoberries: Math.ceil(extra / (7.5 + 3 * dps)),
      ascerbic: Math.ceil(extra / (25 + 3 * dps)),
      narcotics: Math.ceil(extra / (40 + 8 * dps)),
      bioToxins: Math.ceil(extra / (80 + 16 * dps)),
      // how often to give one so it never wakes up (seconds)
      every: dps > 0 ? { narcoberry: 7.5 / dps + 3, ascerbic: 25 / dps + 3, narcotic: 40 / dps + 8, bioToxin: 80 / dps + 16 } : null,
    };
  }
  return { food: food[0], pieces, seconds, effectiveness, bonusLevels, finalLevel: level + bonusLevels, torpor };
}

// Torpor a wild creature has when fully knocked out.
function totalTorpor(species, level) {
  return species.tp ? species.tp[0] * (1 + species.tp[1] * (level - 1)) : 0;
}

// Torpor each weapon adds per hit at 100% weapon damage (same numbers as ARK Smart Breeding).
const KO_WEAPONS = [
  { id: 'club', name: 'Wooden Club', torpor: 10 },
  { id: 'slingshot', name: 'Slingshot', torpor: 24.5 },
  { id: 'bow', name: 'Bow (Tranq Arrows)', torpor: 90 },
  { id: 'crossbow', name: 'Crossbow (Tranq Arrows)', torpor: 157.5 },
  { id: 'longneck', name: 'Longneck Rifle (Tranq Darts)', torpor: 221 },
  { id: 'prod', name: 'Electric Prod', torpor: 226 },
  { id: 'harpoon', name: 'Harpoon Launcher (Tranq Spear Bolts)', torpor: 306 },
  { id: 'shock', name: 'Longneck Rifle (Shocking Tranq Darts)', torpor: 442 },
];

// Hits needed to knock out. damage = {weaponId: percent}, spot = body-part multiplier (1 = body).
function knockoutHits(species, level, damage, spot = 1) {
  const torpor = totalTorpor(species, level);
  return KO_WEAPONS.map(w => {
    const pct = damage[w.id] > 0 ? damage[w.id] : 100;
    return { ...w, damage: pct, hits: Math.ceil(torpor / (w.torpor * spot * pct / 100)) };
  });
}

// Every food the creature eats, fastest first.
function tamingTable(species, level, s, sanguine) {
  return (species.f || []).map(f => tameWithFood(species, level, f, s, sanguine))
    .sort((a, b) => a.seconds - b.seconds);
}

// Breeding timers for a species, with server multipliers applied.
function breedingTimes(species, s) {
  const b = species.b;
  const liveBirth = b.g > 0;
  const hatch = (liveBirth ? b.g : b.i) / s.hatchSpeed;
  const mature = b.m / s.matureSpeed;
  const cuddle = 28800 * s.cuddleInterval;               // a care is requested every 8h at 1x
  const cares = Math.floor(mature / cuddle);
  return {
    liveBirth, hatch, mature,
    baby: mature * 0.1,                                  // baby phase: needs hand-feeding
    juvenile: mature * 0.5,
    cooldown: [b.c0 * s.matingInterval, b.c1 * s.matingInterval],
    eggTemp: liveBirth ? null : [b.e0, b.e1],
    cuddle, cares,
    imprintPerCare: Math.min(100, (cares > 0 ? 100 / cares : 100) * s.imprintAmount), // approximate
  };
}

// Offspring odds. Each parent: { levels: {statIndex: points}, mutations: total count }.
// Rules: each stat comes from either parent, 55% from the higher one.
// 3 mutation rolls: each picks a random parent (blocked if that parent has 20+ mutations),
// then has a 2.5% chance to add +2 points to a random stat.
function offspringOdds(male, female, statIdx, wanted) {
  const perStat = statIdx.map(i => {
    const m = +male.levels[i] || 0, f = +female.levels[i] || 0;
    return { stat: i, best: Math.max(m, f), worst: Math.min(m, f), pBest: m === f ? 1 : 0.55 };
  });
  const pAllWanted = perStat.filter(p => wanted.includes(p.stat)).reduce((p, x) => p * x.pBest, 1);
  const openSides = (male.mutations < 20 ? 1 : 0) + (female.mutations < 20 ? 1 : 0);
  const pRoll = 0.025 * openSides / 2;
  const pAnyMutation = 1 - Math.pow(1 - pRoll, 3);
  const pStatMutation = 1 - Math.pow(1 - pRoll / Math.max(1, statIdx.length), 3);
  return { perStat, pAllWanted, pAnyMutation, pStatMutation, openSides };
}

// Rank every male+female pair by the best baby they can make (sum of best wanted stats).
function bestPairs(dinos, statIdx, wanted, limit = 5) {
  const males = dinos.filter(d => d.sex === 'M'), females = dinos.filter(d => d.sex === 'F');
  const pairs = [];
  for (const m of males) for (const f of females) {
    const odds = offspringOdds(m, f, statIdx, wanted);
    const score = odds.perStat.filter(p => wanted.includes(p.stat)).reduce((a, p) => a + p.best, 0);
    pairs.push({ male: m, female: f, score, odds });
  }
  return pairs.sort((a, b) => b.score - a.score || b.odds.pAllWanted - a.odds.pAllWanted).slice(0, limit);
}

function formatDuration(sec) {
  if (!isFinite(sec)) return '∞';
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600),
    m = Math.floor(sec % 3600 / 60), s = sec % 60;
  if (d) return `${d}d ${h}h ${m}m`;
  if (h) return `${h}h ${m}m ${s}s`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

if (typeof module !== 'undefined') {
  module.exports = { STAT_NAMES, DEFAULT_SETTINGS, KO_WEAPONS, totalTorpor, knockoutHits, torporDepletionPerSecond, tameWithFood, tamingTable,
    breedingTimes, offspringOdds, bestPairs, formatDuration };
}
