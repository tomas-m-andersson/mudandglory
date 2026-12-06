// Team chemistry: some folk like each other, some do not. Pairs who win together get on better.

import { clamp } from './gen.js';

const BAD = [['dwarf', 'elf'], ['dwarf', 'orc'], ['elf', 'orc']];
const GOOD = [['goblin', 'hobgoblin'], ['dwarf', 'gnome'], ['kobold', 'kobold']];
const BOND_STEP = 0.25;  // per win together
const BOND_MAX = 1.5;

const has = (list, a, b) => list.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

// How two folk get on, before any shared wins.
export function raceBond(a, b) {
  if (has(GOOD, a, b)) return 1;
  if (has(BAD, a, b)) return -1;
  if ((a === 'gnoll') !== (b === 'gnoll')) return -0.5; // gnolls only trust gnolls
  return 0;
}

export const pairKey = (x, y) => (x < y ? `${x}|${y}` : `${y}|${x}`);

export function pairValue(pa, pb, bonds = {}) {
  return raceBond(pa.race, pb.race) + Math.min(BOND_MAX, (bonds[pairKey(pa.id, pb.id)] || 0) * BOND_STEP);
}

// Chemistry of a starting eleven: a bonus from -2 to +2 on every roll, plus the best and worst pairs.
export function chemistry(players, bonds = {}) {
  const pairs = [];
  let sum = 0;
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const v = pairValue(players[i], players[j], bonds);
      sum += v;
      if (v) pairs.push({ a: players[i], b: players[j], v, wins: bonds[pairKey(players[i].id, players[j].id)] || 0 });
    }
  }
  const value = players.length ? clamp(Math.round((sum / players.length) * 10) / 10, -2, 2) : 0;
  pairs.sort((x, y) => y.v - x.v);
  return { value, best: pairs.filter(p => p.v > 0).slice(0, 3), worst: pairs.filter(p => p.v < 0).slice(-3).reverse() };
}

export function chemLabel(v) {
  return v >= 1 ? 'Excellent' : v >= 0.4 ? 'Good' : v > -0.4 ? 'Neutral' : v > -1 ? 'Poor' : 'Toxic';
}

// After a win: everyone who played at least half the match gets on a little better.
export function addBonds(game, ids) {
  game.bonds = game.bonds || {};
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const k = pairKey(ids[i], ids[j]);
      game.bonds[k] = Math.min(BOND_MAX / BOND_STEP, (game.bonds[k] || 0) + 1);
    }
  }
}

// Players who left the club take their friendships with them.
export function pruneBonds(game) {
  if (!game.bonds) return;
  const ids = new Set(game.players.map(p => p.id));
  for (const k of Object.keys(game.bonds)) {
    const [a, b] = k.split('|');
    if (!ids.has(a) || !ids.has(b)) delete game.bonds[k];
  }
}

// Chemistry of the eleven that a lineup puts on the pitch.
export function lineupChem(players, lineup, bonds) {
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  return chemistry(lineup.xi.map(x => byId[x.id]).filter(Boolean), bonds);
}
