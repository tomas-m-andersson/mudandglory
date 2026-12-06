// The league: clubs, fixtures, table, other matches, and what happens to a squad after a match.

import { rng, makeSquad, makePlayer, villageName, clubName, pick, int, POSITIONS } from './gen.js';
import { createMatch, pickLineup, summary, matchStats, FORMATIONS, MENTALITIES, TEMPOS } from './match.js';

export const LEAGUE_NAME = 'Village League';
export const LEAGUE_SIZE = 8;
export const ROUNDS = (LEAGUE_SIZE - 1) * 2;
const KEY_STATS = { GK: ['GK', 'DIS'], DEF: ['DEF', 'STR'], MID: ['TEC', 'STA'], FWD: ['SHO', 'PAC'] };
const ARENA_WORDS = ['Meadow', 'Field', 'Paddock', 'Green', 'Common', 'Pasture'];
const YELLOW_LIMIT = 5;

// ---------- dates ----------
// The game has its own years. Season 1 is played in 1247. Dates are YYYY-MM-DD strings.
export const FIRST_YEAR = 1247;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const toDate = iso => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(2000, m - 1, d)); t.setUTCFullYear(y); return t; };
const toIso = t => `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
export const addDays = (iso, n) => { const t = toDate(iso); t.setUTCDate(t.getUTCDate() + n); return toIso(t); };
// 0 = Monday ... 6 = Sunday
export const weekday = iso => (toDate(iso).getUTCDay() + 6) % 7;
export const dayLabel = iso => `${WEEKDAYS[weekday(iso)]} ${iso}`;

// League matches are played on Saturdays, starting with the first Saturday from 2 August.
export function fixtureDate(season, round) {
  let d = `${FIRST_YEAR + season - 1}-08-02`;
  while (weekday(d) !== 5) d = addDays(d, 1);
  return addDays(d, round * 7);
}
export const seasonStart = season => addDays(fixtureDate(season, 0), -5);
export const seasonEnd = season => addDays(fixtureDate(season, ROUNDS - 1), 1);

// ---------- setup ----------

export function createLeague(game, data, kits) {
  const r = rng((game.seed + game.season * 7907 + 3) >>> 0);
  const used = new Set([game.club.name]);
  const clubs = [];
  for (let i = 1; i < LEAGUE_SIZE; i++) {
    let v, name;
    do { v = villageName(r); name = clubName(r, v); } while (used.has(name));
    used.add(name);
    const id = `c${i}`;
    clubs.push({
      id, name, village: v,
      kit: pick(r, kits.filter(k => k.id !== game.club.kit)).id,
      arena: { name: `${v} ${pick(r, ARENA_WORDS)}`, capacity: int(r, 3, 12) * 10 },
      players: makeSquad(r, data).map(p => ({ ...p, id: `${id}-${p.id}` })),
      nextId: 19,
      tactics: {
        formation: pick(r, Object.keys(FORMATIONS)),
        mentality: pick(r, MENTALITIES),
        aggression: pick(r, ['Clean', 'Hard', 'Hard', 'Hard', 'Dirty']),
        tempo: pick(r, TEMPOS)
      }
    });
  }
  game.league = { name: LEAGUE_NAME, clubs, round: 0, results: [], fixtures: makeFixtures(r, ['user', ...clubs.map(c => c.id)]) };
  game.week = 1;
  game.date = seasonStart(game.season);
  game.seasonOver = false;
}

// Several tries, keep the schedule with the shortest run of home or away matches in a row.
function makeFixtures(r, ids) {
  let best = null, bestRun = Infinity;
  for (let i = 0; i < 300 && bestRun > 2; i++) {
    const f = makeFixturesOnce(r, ids);
    const run = longestRun(f, ids);
    if (run < bestRun) { best = f; bestRun = run; }
  }
  return best;
}

function longestRun(fixtures, ids) {
  let worst = 0;
  for (const id of ids) {
    let run = 0, last = null;
    for (const round of fixtures) {
      const home = round.find(f => f.h === id || f.a === id).h === id;
      run = home === last ? run + 1 : 1;
      last = home;
      worst = Math.max(worst, run);
    }
  }
  return worst;
}

// Round robin (circle method), then the same rounds again with home and away swapped.
function makeFixturesOnce(r, ids) {
  let t = ids.slice().sort(() => r() - 0.5);
  const n = t.length;
  const first = [];
  const homes = {}, lastHome = {};
  // Home goes to the team that was away last time (then the one with fewer home games),
  // so nobody plays a long run of home or away matches.
  const wantsHome = x => (lastHome[x] === false ? 2 : lastHome[x] === true ? 0 : 1) * 100 - (homes[x] || 0);
  for (let k = 0; k < n - 1; k++) {
    const round = [];
    for (let i = 0; i < n / 2; i++) {
      const a = t[i], b = t[n - 1 - i];
      const aHome = wantsHome(a) > wantsHome(b) || (wantsHome(a) === wantsHome(b) && r() < 0.5);
      const f = aHome ? { h: a, a: b } : { h: b, a: a };
      homes[f.h] = (homes[f.h] || 0) + 1;
      lastHome[f.h] = true; lastHome[f.a] = false;
      round.push(f);
    }
    first.push(round);
    t = [t[0], t[n - 1], ...t.slice(1, n - 1)];
  }
  const second = first.map(round => round.map(f => ({ h: f.a, a: f.h })));
  return [...first, ...second];
}

// The user's club looks like any other club to the rest of the code.
export function club(game, id) {
  if (id === 'user') {
    return { id: 'user', name: game.club.name, kit: game.club.kit, arena: game.club.arena, players: game.players, tactics: game.tactics, isUser: true };
  }
  return game.league.clubs.find(c => c.id === id);
}

export function userFixture(game) {
  const l = game.league;
  if (!l || game.seasonOver) return null;
  const fx = l.fixtures[l.round]?.find(f => f.h === 'user' || f.a === 'user');
  if (!fx) return null;
  const userSide = fx.h === 'user' ? 'home' : 'away';
  return { fx, userSide, opp: club(game, userSide === 'home' ? fx.a : fx.h), home: club(game, fx.h) };
}

// ---------- table ----------

export function table(game) {
  const l = game.league;
  const rows = {};
  for (const id of ['user', ...l.clubs.map(c => c.id)]) {
    const c = club(game, id);
    rows[id] = { id, name: c.name, kit: c.kit, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 };
  }
  for (const res of l.results) {
    const h = rows[res.h], a = rows[res.a];
    h.p++; a.p++;
    h.gf += res.hs; h.ga += res.as; a.gf += res.as; a.ga += res.hs;
    if (res.hs > res.as) { h.w++; a.l++; h.pts += 3; }
    else if (res.hs < res.as) { a.w++; h.l++; a.pts += 3; }
    else { h.d++; a.d++; h.pts++; a.pts++; }
  }
  return Object.values(rows)
    .map(x => ({ ...x, gd: x.gf - x.ga }))
    .sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.name.localeCompare(y.name));
}

// When both teams wear the same colour, the away team changes shirts.
const KIT_ORDER = ['mud', 'blood', 'moss', 'ash', 'night', 'bone'];
export function awayKit(homeKit, kit) {
  if (homeKit !== kit) return kit;
  return KIT_ORDER[(KIT_ORDER.indexOf(kit) + 3) % KIT_ORDER.length];
}

export function hasPlayed(game) { return game.league.results.length > 0; }

export function position(game, id) {
  return table(game).findIndex(r => r.id === id) + 1;
}

// ---------- after a match ----------

// Apply one club's match to its squad. Returns news lines (only used for the user's club).
// states: that club's players from summary(); club: from club().
// ---------- statistics ----------

export const blankStats = () => ({ apps: 0, minutes: 0, goals: 0, shots: 0, onTarget: 0, tackles: 0, fouls: 0, saves: 0, cleanSheets: 0, yellow: 0, red: 0, potm: 0, ratingSum: 0 });

function addPlayerStats(p, s, conceded) {
  for (const key of ['season', 'career']) {
    const t = p[key] = p[key] || blankStats();
    t.apps++;
    t.minutes += s.minutes;
    t.goals += s.goals; t.shots += s.shots || 0; t.onTarget += s.onTarget || 0;
    t.tackles += s.tackles || 0; t.fouls += s.fouls || 0; t.saves += s.saves || 0;
    t.yellow += s.yellow ? 1 : 0;
    t.red += s.sentOff ? 1 : 0;
    t.potm += s.potm ? 1 : 0;
    t.ratingSum += s.rating;
    if (s.role === 'GK' && conceded === 0 && s.minutes >= 60) t.cleanSheets++;
  }
}

// Team totals for the season, from the match events.
const TEAM_KEYS = ['goals', 'shots', 'onTarget', 'corners', 'freeKicks', 'fouls', 'tackles', 'yellow', 'red', 'injuries', 'possession'];
export function addTeamStats(game, id, ms) {
  const l = game.league;
  l.teamStats = l.teamStats || {};
  const t = l.teamStats[id] = l.teamStats[id] || { played: 0 };
  t.played++;
  for (const k of TEAM_KEYS) t[k] = (t[k] || 0) + (ms[k] || 0);
}

export function applySquad(game, data, clubObj, states, oppName, r, result, conceded) {
  const news = [];
  const players = clubObj.players;
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  const dead = new Set();

  // Suspended players have now served one match.
  for (const p of players) {
    if (p.suspended) { p.suspended--; if (p.suspended <= 0) delete p.suspended; }
  }

  for (const s of states) {
    const p = byId[s.id];
    if (!p) continue;
    if (s.minutes > 0 || s.dead) addPlayerStats(p, s, conceded);
    if (s.dead) {
      dead.add(p.id);
      if (clubObj.isUser) {
        game.graveyard = game.graveyard || [];
        game.graveyard.push({ name: p.name, race: p.race, season: game.season, week: game.week, opponent: oppName });
        news.push(`${p.name} died on the pitch against ${oppName}. The village will hold a wake. The ale is on the club.`);
      }
      continue;
    }
    p.condition = Math.max(30, p.condition - Math.round(12 + s.minutes / 3));
    p.xp += 10 + s.goals * 10 + (s.potm ? 15 : 0);
    while (p.level < 5 && p.xp >= p.level * 80) {
      p.level++;
      for (const k of KEY_STATS[p.pos]) p.stats[k] = Math.min(20, p.stats[k] + 1);
      news.push(`${p.name} has reached level ${p.level}.`);
    }
    if (s.injury && !(s.injury.level === 'light' && s.injury.weeks === 0)) {
      p.injury = { name: s.injury.name, level: s.injury.level, weeks: s.injury.weeks + 1 };
      if (s.injury.level === 'permanent') {
        const k = pick(r, ['PAC', 'STR', 'TEC']);
        p.stats[k] = Math.max(1, p.stats[k] - 2);
        news.push(`${p.name} suffered a ${s.injury.name.toLowerCase()} injury. He will never be quite the same (-2 ${k}).`);
      } else if (s.injury.level === 'serious') {
        news.push(`${p.name} is out for ${s.injury.weeks} weeks with a ${s.injury.name.toLowerCase()}.`);
      }
    }
    if (s.sentOff) {
      const ban = s.yellow === 2 ? 1 : 2 + Math.floor(r() * 2);
      p.suspended = Math.max(p.suspended || 0, ban);
      news.push(`${p.name} was sent off against ${oppName} and is suspended for ${ban} ${ban === 1 ? 'match' : 'matches'}.`);
    } else if (s.yellow) {
      // Yellow cards add up over the season.
      p.seasonYellows = (p.seasonYellows || 0) + 1;
      if (p.seasonYellows % YELLOW_LIMIT === 0) {
        p.suspended = Math.max(p.suspended || 0, 1);
        news.push(`${p.name} has collected ${p.seasonYellows} yellow cards this season and is suspended for 1 match.`);
      }
    }
  }

  // Morale: results and playing time.
  const played = new Set(states.filter(s => s.minutes > 0).map(s => s.id));
  const swing = result === 'W' ? 5 : result === 'L' ? -5 : 0;
  for (const p of players) {
    if (dead.has(p.id)) continue;
    const m = (p.morale ?? 60) + swing + (played.has(p.id) ? 2 : p.injury ? 0 : -2);
    p.morale = Math.max(10, Math.min(100, m));
  }

  const remaining = players.filter(p => !dead.has(p.id));
  players.length = 0;
  players.push(...remaining);

  // A week passes: everyone recovers a little and injuries heal.
  for (const p of players) {
    p.condition = Math.min(100, p.condition + 30);
    if (p.injury) {
      p.injury.weeks--;
      if (p.injury.weeks <= 0) p.injury = null;
    }
  }

  news.push(...topUpSquad(game, data, clubObj, r));
  return news;
}

// Too few fit players: the village sends someone.
export function topUpSquad(game, data, clubObj, r) {
  const news = [];
  const players = clubObj.players;
  while (players.filter(p => !p.injury && !p.suspended).length < 14) {
    const pos = pick(r, POSITIONS.filter(x => x !== 'GK'));
    const id = clubObj.isUser ? `p${game.nextId++}` : `${clubObj.id}-p${clubObj.nextId++}`;
    const np = makePlayer(r, data, pos, id, -2);
    np.contract.seasons = 1;
    players.push(np);
    const race = data.raceById[np.race].name.toLowerCase();
    news.push(`The village sends ${np.name}, ${/^[aeiou]/.test(race) ? 'an' : 'a'} ${race}, to fill the gap. He has never played football before.`);
  }
  return news;
}

// Play every other match of the round in the background.
export function playOtherMatches(game, data, settings) {
  const l = game.league;
  const out = [];
  l.fixtures[l.round].forEach((fx, i) => {
    if (fx.h === 'user' || fx.a === 'user') return;
    const h = club(game, fx.h), a = club(game, fx.a);
    const clone = ps => ps.map(p => ({ ...p, stats: { ...p.stats } }));
    const hp = clone(h.players), ap = clone(a.players);
    const seed = (game.seed + game.season * 100003 + l.round * 101 + i * 7 + 11) >>> 0;
    const m = createMatch({
      home: { name: h.name, kit: h.kit, players: hp, tactics: { ...h.tactics }, lineup: pickLineup(hp, h.tactics.formation) },
      away: { name: a.name, kit: awayKit(h.kit, a.kit), players: ap, tactics: { ...a.tactics }, lineup: pickLineup(ap, a.tactics.formation) },
      seed, settings, text: data.commentary, crowd: h.arena.capacity
    });
    m.finish();
    const sum = summary(m);
    const r = rng(seed ^ 0x5bd1e995);
    const [hs, as] = sum.score;
    for (const [c, side, opp, res, conceded] of [[h, 'home', a.name, hs > as ? 'W' : hs < as ? 'L' : 'D', as], [a, 'away', h.name, as > hs ? 'W' : as < hs ? 'L' : 'D', hs]]) {
      const states = sum.players.filter(s => s.side === side).map(s => ({ ...s, potm: s.id === sum.potm }));
      applySquad(game, data, c, states, opp, r, res, conceded);
    }
    const ms = matchStats(m.events);
    addTeamStats(game, fx.h, ms.home);
    addTeamStats(game, fx.a, ms.away);
    const res = { round: l.round, h: fx.h, a: fx.a, hs: sum.score[0], as: sum.score[1] };
    l.results.push(res);
    out.push(res);
  });
  return out;
}

// After the user's match: move to the next round, or end the season.
export function advanceRound(game) {
  const l = game.league;
  l.round++;
  game.week++;
  game.date = addDays(fixtureDate(game.season, l.round - 1), 2);
  if (l.round >= ROUNDS) {
    game.seasonOver = true;
    const t = table(game);
    const pos = t.findIndex(x => x.id === 'user') + 1;
    const champ = t[0];
    game.news.push({ week: game.week, text: `The season is over. ${champ.id === 'user' ? `${game.club.name} are champions of the ${l.name}!` : `${champ.name} are champions of the ${l.name}.`}` });
    game.news.push({ week: game.week, text: `${game.club.name} finished ${ordinal(pos)} with ${t[pos - 1].pts} points.` });
    if (pos <= 2) {
      game.news.push({ week: game.week, text: 'That is a promotion place, but the Shire League is still being built by drunk dwarves. You stay in the Village League for now.' });
    }
    game.lastSeason = { season: game.season, position: pos, points: t[pos - 1].pts, champion: champ.name };
  }
}

export function startNewSeason(game, data, kits) {
  game.season++;
  const age = c => c.players.forEach(p => {
    p.age++; p.seasonYellows = 0; delete p.suspended;
    if (p.season) { p.history = p.history || []; p.history.push({ season: game.season - 1, club: c.name, ...p.season }); }
    p.season = blankStats();
  });
  age(club(game, 'user'));
  const l = game.league;
  for (const c of l.clubs) age(c);
  const r = rng((game.seed + game.season * 7907 + 3) >>> 0);
  l.history = l.history || [];
  l.history.push({ season: game.season - 1, table: table(game).map(r => ({ id: r.id, name: r.name, pts: r.pts, gd: r.gd })) });
  l.round = 0;
  l.results = [];
  l.teamStats = {};
  l.fixtures = makeFixtures(r, ['user', ...l.clubs.map(c => c.id)]);
  game.week = 1;
  game.date = seasonStart(game.season);
  game.seasonOver = false;
  game.news.push({ week: 1, text: `Season ${game.season} of the ${l.name} begins. Everyone is a year older, and some of them even a year wiser.` });
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
