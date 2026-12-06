// Random generation: seeded RNG, players, squads, club names.

export const STATS = ['PAC', 'STR', 'TEC', 'SHO', 'DEF', 'GK', 'STA', 'BRU', 'DIS', 'ARC'];
export const STAT_NAMES = {
  PAC: 'Pace', STR: 'Strength', TEC: 'Technique', SHO: 'Shooting', DEF: 'Defence',
  GK: 'Goalkeeping', STA: 'Stamina', BRU: 'Brutality', DIS: 'Discipline', ARC: 'Arcana'
};
export const POSITIONS = ['GK', 'DEF', 'MID', 'FWD'];
export const POS_NAMES = { GK: 'Goalkeepers', DEF: 'Defenders', MID: 'Midfielders', FWD: 'Forwards' };

// Mulberry32: small, fast, seedable. Same seed = same results.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function pickWeighted(r, pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [item, w] of pairs) { if ((x -= w) < 0) return item; }
  return pairs[pairs.length - 1][0];
}

const POS_BONUS = {
  GK: { GK: 5, DIS: 1 },
  DEF: { DEF: 3, STR: 1 },
  MID: { TEC: 3, STA: 1 },
  FWD: { SHO: 3, PAC: 1 }
};

const OVR_WEIGHTS = {
  GK: { GK: 6, STR: 1, DIS: 1, STA: 1 },
  DEF: { DEF: 4, STR: 2, PAC: 1, STA: 1, DIS: 1 },
  MID: { TEC: 4, STA: 2, PAC: 1, SHO: 1, DEF: 1 },
  FWD: { SHO: 4, PAC: 2, TEC: 2, STR: 1 }
};

export function overall(p) {
  const w = OVR_WEIGHTS[p.pos];
  let s = 0, t = 0;
  for (const k in w) { s += p.stats[k] * w[k]; t += w[k]; }
  return Math.round(s / t);
}

export const wageFor = (ovr, race) => Math.max(3, Math.round((ovr * ovr / 12) * race.wage));

export function makePlayer(r, data, pos, id, quality = 0) {
  const race = pickWeighted(r, data.races.filter(x => x.positions[pos] > 0).map(x => [x, x.positions[pos] * (x.rarity ?? 1)]));
  const names = data.names[race.id];
  const stats = {};
  for (const k of STATS) {
    const bonus = (POS_BONUS[pos][k] || 0);
    stats[k] = clamp(race.base[k] + bonus + int(r, -3, 3) + quality, 1, 20);
  }
  const p = {
    id,
    name: `${pick(r, names.first)} ${pick(r, names.last)}`,
    race: race.id,
    pos,
    age: int(r, race.age[0], race.age[1]),
    level: 1,
    xp: 0,
    stats,
    traits: [race.trait],
    condition: 100,
    morale: int(r, 55, 80),
    injury: null,
    contract: { seasons: int(r, 1, 3) }
  };
  const ovr = overall(p);
  p.contract.wage = wageFor(ovr, race);
  return p;
}

// 18 players: 2 GK, 6 DEF, 6 MID, 4 FWD.
export function makeSquad(r, data, quality = -1) {
  const slots = [...Array(2).fill('GK'), ...Array(6).fill('DEF'), ...Array(6).fill('MID'), ...Array(4).fill('FWD')];
  return slots.map((pos, i) => {
    const p = makePlayer(r, data, pos, `p${i + 1}`, quality);
    p.contract.seasons = int(r, 2, 4);
    return p;
  });
}

const CLUB_A = ['Mud', 'Bog', 'Oak', 'Ash', 'Grim', 'Rot', 'Thorn', 'Crow', 'Mill', 'Stone', 'Muck', 'Gallows', 'Ditch', 'Pig'];
const CLUB_B = ['bury', 'wick', 'ford', 'holm', 'stead', 'moor', 'ton', 'dale', 'hollow', 'field'];
const CLUB_C = ['Rovers', 'Wanderers', 'United', 'Athletic', 'Diggers', 'Butchers', 'Ploughmen', 'Rats', 'Boars', 'Crows'];

export function villageName(r) { return pick(r, CLUB_A) + pick(r, CLUB_B); }
export function clubName(r, village) { return `${village} ${pick(r, CLUB_C)}`; }
