// The club's money, arena, contracts and recruitment.

import { rng, makePlayer, pick, int, STATS } from './gen.js';
import { table, fixtureDate, addDays, ROUNDS } from './league.js';

export const SQUAD_MAX = 22;
export const SQUAD_MIN = 14;
export const TICKET = 2;           // gold per spectator
export const ALE = 1;              // gold per spectator, food and ale
export const SPONSOR = { name: 'The Pig & Plough', weekly: 80 };
export const TAVERN_COST = 20;     // a round of drinks
export const ABANDON_FINE = 300;
export const PRIZES = [2000, 1500, 1100, 800, 600, 450, 300, 200];
export const DEBT_LIMIT = 4;       // weeks in a row with negative gold before the board sacks you

export const ARENAS = [
  { level: 1, name: 'Mud Field', capacity: 50, cost: 0, upkeep: 0, weeks: 0 },
  { level: 2, name: 'Fenced Meadow', capacity: 300, cost: 3000, upkeep: 25, weeks: 2 },
  { level: 3, name: 'Timber Stands', capacity: 1500, cost: 10000, upkeep: 80, weeks: 4, later: true },
  { level: 4, name: 'Stone Arena', capacity: 6000, cost: 50000, upkeep: 300, weeks: 6, later: true },
  { level: 5, name: 'Arcane Colosseum', capacity: 25000, cost: 250000, upkeep: 1200, weeks: 8, later: true }
];

// ---------- money ----------

export function money(game, amount, text) {
  game.gold += amount;
  game.ledger = game.ledger || [];
  game.ledger.push({ date: game.date, text, amount });
  game.ledger = game.ledger.slice(-80);
}

export const wageBill = game => game.players.reduce((s, p) => s + p.contract.wage, 0);
export const upkeep = game => ARENAS[game.club.arena.level - 1].upkeep;

// How many people want to see a home match: more when the team does well.
export function demand(game, seed) {
  const t = table(game);
  const i = t.findIndex(r => r.id === 'user');
  const row = t[i];
  const played = row.p > 0;
  const r = rng(seed >>> 0);
  const base = 30 + row.pts * 4 + (played ? (t.length - i) * 5 : 15);
  return Math.round(base * (0.85 + r() * 0.3));
}

export function attendance(game, seed) {
  return Math.min(game.club.arena.capacity, demand(game, seed));
}

// Once a week, after the user's match.
export function weeklyFinances(game, { home, crowd, abandoned }) {
  const lines = [];
  if (home) {
    const gate = crowd * (TICKET + ALE);
    money(game, gate, `Home match: ${crowd} spectators, tickets and ale`);
    lines.push(`${crowd} spectators paid ${gate} gold for tickets and ale.`);
  }
  money(game, SPONSOR.weekly, `Sponsor: ${SPONSOR.name}`);
  money(game, -wageBill(game), 'Wages');
  if (upkeep(game)) money(game, -upkeep(game), `Upkeep: ${game.club.arena.name}`);
  if (abandoned) {
    money(game, -ABANDON_FINE, 'Fine: match abandoned');
    lines.push(`The league fined the club ${ABANDON_FINE} gold for the abandoned match.`);
  }
  game.debtWeeks = game.gold < 0 ? (game.debtWeeks || 0) + 1 : 0;
  if (game.debtWeeks === 1) lines.push(`The club is in debt. The board gives you ${DEBT_LIMIT} weeks to fix it.`);
  else if (game.debtWeeks > 1 && game.debtWeeks < DEBT_LIMIT) lines.push(`Still in debt. ${DEBT_LIMIT - game.debtWeeks} ${DEBT_LIMIT - game.debtWeeks === 1 ? 'week' : 'weeks'} left before the board loses patience.`);
  if (game.debtWeeks >= DEBT_LIMIT) {
    game.gameOver = { date: game.date, reason: `The club was in debt for ${DEBT_LIMIT} weeks in a row. The board has sacked you and changed the locks.` };
  }
  return lines;
}

export function seasonPrize(game, position) {
  const prize = PRIZES[position - 1] || 0;
  if (prize) money(game, prize, `Prize money: ${ordinalWord(position)} place`);
  return prize;
}
const ordinalWord = n => ['1st', '2nd', '3rd'][n - 1] || `${n}th`;

// ---------- arena ----------

export function startBuilding(game) {
  const next = ARENAS[game.club.arena.level];
  if (!next || next.later || game.construction || game.gold < next.cost) return false;
  money(game, -next.cost, `Building: ${next.name}`);
  const l = game.league;
  game.construction = { level: next.level, season: game.season, round: Math.min(ROUNDS, l.round + next.weeks) };
  return true;
}

// When the work is done, the arena changes. Called every week and at the start of a season.
export function checkConstruction(game) {
  const c = game.construction;
  if (!c) return null;
  const done = game.season > c.season || game.league.round >= c.round;
  if (!done) return null;
  const a = ARENAS[c.level - 1];
  game.club.arena = { level: a.level, name: a.name, capacity: a.capacity };
  delete game.construction;
  return a;
}

export function constructionDate(game) {
  const c = game.construction;
  if (!c) return null;
  return c.round >= ROUNDS ? addDays(fixtureDate(c.season, ROUNDS - 1), 2) : addDays(fixtureDate(c.season, c.round), -5);
}

// ---------- contracts ----------

export function releaseCost(p) { return p.contract.wage * 4; }

export function extendOffer(p) {
  return { seasons: 2, wage: Math.round(p.contract.wage * 1.15 + p.level * 2) };
}

// At the start of a new season: contracts run down, and expired players leave.
export function seasonContracts(game) {
  const left = [];
  for (const p of game.players) {
    p.contract.seasons--;
    if (p.contract.seasons <= 0) left.push(p);
  }
  game.players = game.players.filter(p => p.contract.seasons > 0);
  for (const p of left) if (game.training?.individual) delete game.training.individual[p.id];
  return left;
}

// ---------- recruitment ----------

export const recruitKey = game => `${game.season}-${game.league.round}`;

function prospect(r, data, game, kind, n) {
  const pos = pick(r, ['GK', 'DEF', 'DEF', 'MID', 'MID', 'FWD', 'FWD']);
  const p = makePlayer(r, data, pos, `r-${kind}-${n}`, kind === 'tavern' ? int(r, -2, 1) : int(r, -1, 1));
  const race = data.raceById[p.race];
  const out = { p, kind, wage: p.contract.wage, fee: kind === 'tavern' ? p.contract.wage * 4 : 0, seasons: 2 };
  if (kind === 'free') {
    // Free agents are often old, or carry a knock.
    const [lo, hi] = race.age;
    p.age = Math.round(lo + (hi - lo) * (0.7 + r() * 0.3));
    for (const k of ['PAC', 'STA']) p.stats[k] = Math.max(1, p.stats[k] - int(r, 0, 2));
    if (r() < 0.3) p.injury = { name: pick(r, ['Bad knee', 'Sore back', 'Twisted ankle']), level: 'light', weeks: int(r, 1, 2) };
    out.wage = Math.max(3, Math.round(out.wage * 0.8));
    out.seasons = 1;
  } else {
    // The scout is a drunk in the corner: you only get a rough idea of the stats.
    out.ranges = {};
    for (const k of STATS) {
      out.ranges[k] = [Math.max(1, p.stats[k] - int(r, 1, 3)), Math.min(20, p.stats[k] + int(r, 1, 3))];
    }
  }
  if (p.race === 'elf' && game.club.arena.level < 2) {
    out.wage *= 2;
    out.note = 'Turns up his nose at your mud field. Wants double wage to play there.';
  }
  if (p.race === 'goblin') out.note = out.note || 'Will play for food and ale. Cheap, but keep an eye on your purse.';
  p.contract.wage = out.wage;
  p.contract.seasons = out.seasons;
  return out;
}

export function recruitPool(game, data) {
  const key = recruitKey(game);
  if (game.recruit?.key === key) return game.recruit;
  const r = rng((game.seed + game.season * 5003 + game.league.round * 71 + 9) >>> 0);
  game.recruit = {
    key,
    tavernOpen: false,
    tavern: [0, 1, 2].map(i => prospect(r, data, game, 'tavern', i)),
    free: [0, 1, 2, 3, 4, 5].map(i => prospect(r, data, game, 'free', i))
  };
  return game.recruit;
}

export function signPlayer(game, kind, index) {
  const pool = game.recruit;
  const list = kind === 'tavern' ? pool.tavern : pool.free;
  const pr = list[index];
  if (!pr || pr.signed) return { ok: false, msg: 'That player is gone.' };
  if (game.players.length >= SQUAD_MAX) return { ok: false, msg: `The squad is full (${SQUAD_MAX} players). Release someone first.` };
  if (game.gold < pr.fee) return { ok: false, msg: 'Not enough gold for the signing fee.' };
  const p = { ...pr.p, stats: { ...pr.p.stats }, contract: { ...pr.p.contract }, id: `p${game.nextId++}` };
  if (pr.fee) money(game, -pr.fee, `Signing fee: ${p.name}`);
  game.players.push(p);
  pr.signed = true;
  return { ok: true, player: p };
}
