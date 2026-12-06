// The club's money, arena, contracts and recruitment.

import { rng, makePlayer, pick, int, STATS, overall, wageFor } from './gen.js';
import { table, fixtureDate, addDays, rounds, leagueInfo, weekday } from './league.js';

export const SQUAD_MAX = 22;
export const SQUAD_MIN = 14;
export const TICKET = 2;           // gold per spectator
export const ALE = 1;              // gold per spectator, food and ale
export const SPONSOR = { name: 'The Pig & Plough', weekly: 80 };
export const TAVERN_COST = 20;     // a round of drinks
export const ABANDON_FINE = 300;
export const PRIZES = [2000, 1500, 1100, 800, 600, 450, 300, 200];
// Prize money for a place in the user's current league: bigger leagues pay more, down to a tenth for last.
export function prizeFor(game, position) {
  const L = leagueInfo(game), n = game.league.clubs.length + 1;
  const base = n === PRIZES.length ? PRIZES[position - 1] : Math.round((2000 - 1800 * (position - 1) / (n - 1)) / 50) * 50;
  return Math.round(base * L.prize / 50) * 50;
}
export const sponsorFor = game => ({ name: ['The Pig & Plough', 'The Merchants\' Guild', 'The Order of the Silver Quill'][leagueInfo(game).level - 1], weekly: leagueInfo(game).sponsor });
export const DEBT_LIMIT = 4;       // weeks in a row with negative gold before the board sacks you

export const ARENAS = [
  { level: 1, name: 'Mud Field', capacity: 50, cost: 0, upkeep: 0, weeks: 0 },
  { level: 2, name: 'Fenced Meadow', capacity: 300, cost: 3000, upkeep: 25, weeks: 2 },
  { level: 3, name: 'Timber Stands', capacity: 1500, cost: 10000, upkeep: 80, weeks: 4 },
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
  return Math.round(base * leagueInfo(game).crowd * (0.85 + r() * 0.3));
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
  const sp = sponsorFor(game);
  money(game, sp.weekly, `Sponsor: ${sp.name}`);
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
  const prize = prizeFor(game, position);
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
  game.construction = { level: next.level, season: game.season, round: Math.min(rounds(game), l.round + next.weeks) };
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
  return c.round >= rounds(game) ? addDays(fixtureDate(c.season, rounds(game) - 1), 2) : addDays(fixtureDate(c.season, c.round), -5);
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

function prospect(r, data, game, kind, n, quality) {
  const pos = pick(r, ['GK', 'DEF', 'DEF', 'MID', 'MID', 'FWD', 'FWD']);
  const p = makePlayer(r, data, pos, `r-${kind}-${n}`, quality ?? (kind === 'tavern' ? int(r, -2, 1) : int(r, -1, 1)));
  const race = data.raceById[p.race];
  const out = { p, kind, wage: p.contract.wage, fee: kind === 'tavern' ? p.contract.wage * 4 : kind === 'tryout' ? p.contract.wage * 2 : 0, seasons: 2 };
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
    // At tryouts you watch them play, so the numbers are close.
    const w = kind === 'tryout' ? [0, 1] : [1, 3];
    out.ranges = {};
    for (const k of STATS) {
      out.ranges[k] = [Math.max(1, p.stats[k] - int(r, w[0], w[1])), Math.min(20, p.stats[k] + int(r, w[0], w[1]))];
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
  const lift = leagueInfo(game).quality + 1; // better leagues attract better players
  game.recruit = {
    key,
    tavernOpen: false,
    tavern: [0, 1, 2].map(i => prospect(r, data, game, 'tavern', i, int(r, -2, 1) + lift)),
    free: [0, 1, 2, 3, 4, 5].map(i => prospect(r, data, game, 'free', i, int(r, -1, 1) + lift))
  };
  return game.recruit;
}

export function signPlayer(game, kind, index) {
  const pool = game.recruit;
  const list = kind === 'tavern' ? pool.tavern : kind === 'tryout' ? game.tryouts?.pool || [] : pool.free;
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

// ---------- open tryouts ----------
// Book a day of tryouts. Next week a crowd of hopefuls turns up, and you see them play:
// the numbers are much closer to the truth than the tavern talk.

export const TRYOUT_COST = 60;

export function tryoutDate(game) {
  let d = addDays(game.date, 1);
  while (weekday(d) !== 2) d = addDays(d, 1); // the next Wednesday
  return d;
}

export function bookTryouts(game) {
  if (game.tryouts && !game.tryouts.pool) return { ok: false, msg: 'Tryouts are already booked.' };
  if (game.gold < TRYOUT_COST) return { ok: false, msg: 'Not enough gold to hire the field.' };
  money(game, -TRYOUT_COST, 'Open tryouts');
  game.tryouts = { booked: recruitKey(game), date: tryoutDate(game) };
  return { ok: true };
}

// Tryouts booked last week have now happened. Returns the pool, or null.
export function tryoutPool(game, data) {
  const t = game.tryouts;
  if (!t) return null;
  if (!t.pool) {
    if (t.booked === recruitKey(game)) return null; // not yet
    const r = rng((game.seed + game.season * 4409 + game.league.round * 83 + 5) >>> 0);
    const q = (leagueInfo(game).quality || 0);
    t.pool = Array.from({ length: 8 }, (_, i) => {
      const pr = prospect(r, data, game, 'tryout', i, q + int(r, -2, 1));
      return pr;
    });
    t.key = recruitKey(game);
  } else if (t.key !== recruitKey(game)) {
    delete game.tryouts; // the hopefuls have gone home
    return null;
  }
  return t.pool;
}

// ---------- transfer market ----------

export function transferValue(game, data, p) {
  const race = data.raceById[p.race];
  const ovr = overall(p);
  const [lo, hi] = race.age;
  const old = p.age > lo + (hi - lo) * 0.75 ? 0.6 : 1;
  return Math.max(100, Math.round((ovr * ovr * 10 * race.wage * old * (1 + p.level * 0.1)) / 50) * 50);
}

function marketClubs(game) {
  const lv = game.league.level;
  return [game.league, ...(game.others || [])].filter(l => Math.abs(l.level - lv) <= 1).flatMap(l => l.clubs.map(c => ({ c, league: l.name })));
}

export function marketPool(game, data) {
  const key = recruitKey(game);
  if (game.market?.key === key) return game.market;
  const r = rng((game.seed + game.season * 6007 + game.league.round * 59 + 13) >>> 0);
  const clubs = marketClubs(game).filter(x => x.c.players.length >= 17);
  const list = [];
  const seen = new Set();
  for (let i = 0; i < 40 && list.length < 10; i++) {
    const { c, league } = pick(r, clubs);
    const p = pick(r, c.players);
    if (!p || seen.has(p.id) || p.injury) continue;
    seen.add(p.id);
    const ranges = {};
    for (const k of STATS) ranges[k] = [Math.max(1, p.stats[k] - int(r, 0, 2)), Math.min(20, p.stats[k] + int(r, 0, 2))];
    const fee = Math.round(transferValue(game, data, p) * (1 + r() * 0.5) / 50) * 50;
    const wage = Math.max(p.contract.wage, wageFor(overall(p), data.raceById[p.race])) + int(r, 2, 8);
    list.push({ clubId: c.id, clubName: c.name, league, pid: p.id, fee, wage, seasons: int(r, 2, 3), ranges });
  }
  game.market = { key, list };
  return game.market;
}

export function marketPlayer(game, item) {
  const c = marketClubs(game).find(x => x.c.id === item.clubId)?.c;
  return c?.players.find(p => p.id === item.pid) || null;
}

export function buyPlayer(game, data, index) {
  const item = game.market?.list[index];
  if (!item || item.sold) return { ok: false, msg: 'That player is no longer for sale.' };
  if (game.players.length >= SQUAD_MAX) return { ok: false, msg: `The squad is full (${SQUAD_MAX} players). Release or sell someone first.` };
  if (game.gold < item.fee) return { ok: false, msg: 'Not enough gold for the transfer fee.' };
  const c = marketClubs(game).find(x => x.c.id === item.clubId)?.c;
  const p = c?.players.find(x => x.id === item.pid);
  if (!p) return { ok: false, msg: 'That player is no longer for sale.' };
  c.players.splice(c.players.indexOf(p), 1);
  money(game, -item.fee, `Transfer: ${p.name} from ${c.name}`);
  const np = { ...p, id: `p${game.nextId++}`, contract: { wage: item.wage, seasons: item.seasons }, morale: Math.min(100, (p.morale ?? 60) + 10), listed: false };
  game.players.push(np);
  item.sold = true;
  return { ok: true, player: np, from: c.name };
}

// Each week, listed players may get offers from computer clubs.
export function weeklyOffers(game, data) {
  const r = rng((game.seed + game.season * 3301 + game.league.round * 131 + 29) >>> 0);
  const clubs = marketClubs(game);
  game.offers = [];
  if (!clubs.length) return [];
  for (const p of game.players.filter(x => x.listed)) {
    if (r() > 0.55) continue;
    const { c } = pick(r, clubs);
    const fee = Math.round(transferValue(game, data, p) * (0.7 + r() * 0.45) / 50) * 50;
    game.offers.push({ pid: p.id, name: p.name, clubId: c.id, clubName: c.name, fee });
  }
  return game.offers;
}

export function acceptOffer(game, index) {
  const o = game.offers?.[index];
  const p = o && game.players.find(x => x.id === o.pid);
  if (!p) return { ok: false, msg: 'That offer has gone.' };
  if (game.players.length <= SQUAD_MIN) return { ok: false, msg: `You need at least ${SQUAD_MIN} players.` };
  const c = marketClubs(game).find(x => x.c.id === o.clubId)?.c;
  if (!c) return { ok: false, msg: 'That club is not interested any more.' };
  game.players = game.players.filter(x => x !== p);
  if (game.training?.individual) delete game.training.individual[p.id];
  delete p.listed;
  c.players.push({ ...p, id: `${c.id}-p${c.nextId++}` });
  money(game, o.fee, `Transfer: ${p.name} to ${c.name}`);
  game.offers = game.offers.filter(x => x.pid !== p.id);
  return { ok: true, player: p, club: c.name, fee: o.fee };
}
