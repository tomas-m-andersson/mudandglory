// Match day: preparation, the live match and the report.

import { rng, overall, makeSquad, makePlayer, villageName, clubName, int, pick, POSITIONS } from './gen.js';
import { createMatch, pickLineup, summary, FORMATIONS, MENTALITIES, AGGRESSIONS, TEMPOS } from './match.js';

// Reading time per line: a base plus time per character, so long lines stay longer.
const LINE_BASE = { slow: 3500, normal: 1800, fast: 900 };
const LINE_PER_CHAR = { slow: 40, normal: 20, fast: 8 };
const SUSPENSE_MS = { slow: 1500, normal: 1000, fast: 400 };
const HIGHLIGHT_MS = { slow: 6000, normal: 4000, fast: 1800 };
const KEY_STATS = { GK: ['GK', 'DIS'], DEF: ['DEF', 'STR'], MID: ['TEC', 'STA'], FWD: ['SHO', 'PAC'] };
const HIGHLIGHT_TITLES = { goal: 'GOAL', red: 'RED CARD', injury: 'INJURY', death: 'DEATH ON THE PITCH', save: 'SAVE', abandoned: 'MATCH ABANDONED' };

let ctx;
let live = null;

export function initMatchday(c) { ctx = c; }

export const DEFAULT_TACTICS = { formation: '4-4-2', mentality: 'Balanced', aggression: 'Hard', tempo: 'Mixed' };

// ---------- opponent ----------

export function ensureOpponent() {
  const g = ctx.game;
  if (g.opponent) return g.opponent;
  const r = rng((g.seed + (g.matchCount || 0) * 7919 + 17) >>> 0);
  const v = villageName(r);
  let name = clubName(r, v);
  if (name === g.club.name) name = `${v} Athletic`;
  const players = makeSquad(r, ctx.data).map(p => ({ ...p, id: `o-${p.id}` }));
  g.opponent = {
    name,
    kit: pick(r, ctx.KITS.filter(k => k.id !== g.club.kit)).id,
    players,
    tactics: {
      formation: pick(r, Object.keys(FORMATIONS)),
      mentality: pick(r, MENTALITIES),
      aggression: pick(r, ['Clean', 'Hard', 'Hard', 'Dirty']),
      tempo: pick(r, TEMPOS)
    }
  };
  ctx.persist();
  return g.opponent;
}

const avgRating = players => Math.round(players.reduce((s, p) => s + overall(p), 0) / players.length);

// ---------- preparation ----------

function select(name, options, value) {
  return `<label>${name.replace(/^\w/, c => c.toUpperCase())}
    <select data-tac="${name}">${options.map(o => `<option ${o === value ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
}

export function screenPrematch() {
  const { game, esc, shirt, kitColor, raceName } = ctx;
  if (game.pendingMatch) { setTimeout(() => ctx.go('match'), 0); return ''; }
  const opp = ensureOpponent();
  const t = game.tactics;
  const lineup = pickLineup(game.players, t.formation);
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const injured = game.players.filter(p => p.injury);
  const suspended = game.players.filter(p => p.suspended);
  const row = (p, role) => `<div class="lrow"><span class="role">${role}</span><span class="ovr sm">${overall(p)}</span>
    <span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="muted small">${raceName(p.race)}${p.pos !== role ? ` · plays ${p.pos}` : ''} · Condition ${p.condition}%</span></span></div>`;
  return ctx.layout(`
    <h1>Match Day</h1>
    <section class="panel versus">
      <div class="vs-team">${shirt(kitColor(game.club.kit))}<strong>${esc(game.club.name)}</strong><span class="muted small">Rating ${avgRating(game.players)}</span></div>
      <div class="vs">vs</div>
      <div class="vs-team">${shirt(kitColor(opp.kit))}<strong>${esc(opp.name)}</strong><span class="muted small">Rating ${avgRating(opp.players)}</span></div>
    </section>
    <p class="muted small center">Friendly at the ${esc(game.club.arena.name)}. No points, but injuries are real.</p>
    <section class="panel form">
      <h2>Tactics</h2>
      <div class="grid2 tight">
        ${select('formation', Object.keys(FORMATIONS), t.formation)}
        ${select('mentality', MENTALITIES, t.mentality)}
        ${select('aggression', AGGRESSIONS, t.aggression)}
        ${select('tempo', TEMPOS, t.tempo)}
      </div>
      <p class="small muted">Hard and Dirty win more tackles but bring cards and broken bones, for both sides. Your best players are picked automatically.</p>
    </section>
    <section class="panel">
      <h2>Starting eleven</h2>
      ${lineup.xi.map(({ id, role }) => row(byId[id], role)).join('')}
      <h2 class="mt">Bench</h2>
      ${lineup.bench.length ? lineup.bench.map(id => row(byId[id], byId[id].pos)).join('') : '<p class="muted">Nobody.</p>'}
      ${suspended.length ? `<h2 class="mt">Suspended</h2>${suspended.map(p => `<div class="lrow"><span class="role">${p.pos}</span><span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="small injured">${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'}</span></span></div>`).join('')}` : ''}
      ${injured.length ? `<h2 class="mt">Injured</h2>${injured.map(p => `<div class="lrow"><span class="role">${p.pos}</span><span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="small injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span></span></div>`).join('')}` : ''}
    </section>
    <div class="row-buttons sticky-cta">
      <button class="btn" data-go="hub">Back</button>
      <button class="btn primary" data-act="kickoff">Kick off</button>
    </div>`, 'hub');
}

export function setTactic(name, value) {
  ctx.game.tactics[name] = value;
  ctx.persist();
  if (live && !live.match.done && !live.applied) {
    live.match.setTactics('home', { [name]: value });
    // Remember when the change was made, so a resumed match plays out the same way.
    ctx.game.pendingMatch.changes.push({ step: live.steps, patch: { [name]: value } });
    ctx.persist();
  }
}

// ---------- live match ----------

export function kickoff() {
  const { game, settings } = ctx;
  if (game.pendingMatch) { ctx.go('match'); return; }
  ensureOpponent();
  game.pendingMatch = {
    seed: (game.seed + (game.matchCount || 0) * 104729 + 1) >>> 0,
    tactics: { ...game.tactics },
    settings: { gore: settings.gore, deaths: settings.deaths },
    steps: 0,
    shown: 0,
    changes: []
  };
  ctx.persist();
  live = null;
  ctx.go('match');
}

// Build the match from the saved state and replay every step taken so far.
// The same seed and the same tactics changes at the same steps give exactly the same match.
function buildLive() {
  const { game, data } = ctx;
  const pm = game.pendingMatch;
  const opp = game.opponent;
  const clone = ps => ps.map(p => ({ ...p, stats: { ...p.stats } }));
  const homePlayers = clone(game.players);
  const awayPlayers = clone(opp.players);
  const match = createMatch({
    home: { name: game.club.name, kit: game.club.kit, players: homePlayers, tactics: { ...pm.tactics }, lineup: pickLineup(homePlayers, pm.tactics.formation) },
    away: { name: opp.name, kit: opp.kit, players: awayPlayers, tactics: { ...opp.tactics }, lineup: pickLineup(awayPlayers, opp.tactics.formation) },
    seed: pm.seed, settings: pm.settings, text: data.commentary, crowd: game.club.arena.capacity
  });
  const applyChanges = step => pm.changes.filter(c => c.step === step).forEach(c => match.setTactics('home', c.patch));
  for (let i = 0; i < pm.steps; i++) { applyChanges(i); match.next(); }
  applyChanges(pm.steps);
  live = {
    match, steps: pm.steps, shown: 0, restoreTo: pm.shown,
    queue: match.events.slice(pm.shown), timer: null, applied: false,
    paused: false, waiting: false
  };
}

export function hasPending() { return !!ctx.game?.pendingMatch; }

// A different save was loaded: forget the match in memory.
export function resetLive() { if (live) clearTimeout(live.timer); live = null; }

export function screenMatch() {
  if (!live && ctx.game.pendingMatch) buildLive();
  if (!live) { setTimeout(() => ctx.go('hub'), 0); return ''; }
  const { esc, shirt, kitColor } = ctx;
  const m = live.match;
  const t = { ...ctx.game.pendingMatch?.tactics, ...m.home.tactics };
  const seg = (name, list, value) => `<div class="seg" data-seg="${name}">${list.map(v => `<button class="${v === value ? 'on' : ''}" data-segval="${v}">${v === 'Slow build-up' ? 'Slow' : v}</button>`).join('')}</div>`;
  setTimeout(startLoop, 0);
  return `
    <div class="match-screen">
      <header class="scoreboard">
        <div class="sb-team">${shirt(kitColor(m.home.kit))}<span>${esc(m.home.name)}</span></div>
        <div class="sb-mid"><div class="sb-score" id="sb-score">${m.home.score} - ${m.away.score}</div><div class="sb-min" id="sb-min">0'</div></div>
        <div class="sb-team">${shirt(kitColor(m.away.kit))}<span>${esc(m.away.name)}</span></div>
      </header>
      <div class="highlight" id="highlight"></div>
      <ol class="feed" id="feed"></ol>
      <footer class="match-controls" id="controls">
        ${seg('mentality', MENTALITIES, t.mentality)}
        ${seg('aggression', AGGRESSIONS, t.aggression)}
        <div class="row-buttons">
          <button class="btn small-btn" data-act="match-pause" id="pause-btn">${live.paused ? 'Resume' : 'Pause'}</button>
          <button class="btn small-btn" data-act="match-speed" id="speed-btn">Speed: ${ctx.settings.speed}</button>
          <button class="btn small-btn" data-act="match-skip">Skip to end</button>
        </div>
      </footer>
    </div>`;
}

function kitFor(side) { return ctx.kitColor(side === 'home' ? live.match.home.kit : live.match.away.kit); }
function teamName(side) { return side === 'home' ? live.match.home.name : live.match.away.name; }

// Dark or light text, whichever reads best on the kit colour.
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.55 ? '#1c1610' : '#eadfc8';
}

function teamChip(side) {
  const c = kitFor(side);
  return `<span class="ev-team" style="background:${c};color:${inkOn(c)}">${ctx.esc(teamName(side))}</span>`;
}

function showEvent(e) {
  if (!renderEvent(e)) return;
  live.shown++;
  const pm = ctx.game.pendingMatch;
  if (pm) { pm.steps = live.steps; pm.shown = live.shown; ctx.persist(); }
}

function renderEvent(e) {
  const feed = document.getElementById('feed');
  if (!feed) return false;
  const li = document.createElement('li');
  li.className = `ev ${e.kind || ''} ${e.team || 'neutral'}`;
  if (e.team) li.style.setProperty('--kit', kitFor(e.team));
  li.innerHTML = `<span class="ev-min">${e.min}'</span><span class="ev-body">${e.team ? teamChip(e.team) : ''}<span>${ctx.esc(e.text)}</span></span>`;
  feed.prepend(li);
  document.getElementById('sb-score').textContent = `${e.score[0]} - ${e.score[1]}`;
  document.getElementById('sb-min').textContent = `${e.min}'`;
  return true;
}

function showHighlight(e) {
  const box = document.getElementById('highlight');
  if (!box) return;
  const gore = ctx.settings.gore && (e.kind === 'injury' || e.kind === 'death');
  box.innerHTML = `<div class="hl ${e.kind}" data-act="match-continue" style="--kit:${e.team ? kitFor(e.team) : '#d9a441'}">
    ${gore ? '<div class="blood"></div>' : ''}
    <div class="hl-title">${HIGHLIGHT_TITLES[e.kind] || ''}</div>
    ${e.team ? `<div class="hl-team">${teamChip(e.team)}</div>` : ''}
    <div class="hl-text">${ctx.esc(e.text)}</div>
    <div class="hl-hint muted small">Tap to continue</div></div>`;
  box.classList.add('show');
}

function showHalftime() {
  const box = document.getElementById('highlight');
  if (!box) return;
  const m = live.match;
  box.innerHTML = `<div class="hl break interactive">
    <div class="hl-title">HALF-TIME</div>
    <div class="hl-text">${ctx.esc(m.home.name)} ${m.home.score} - ${m.away.score} ${ctx.esc(m.away.name)}</div>
    <p class="small muted">Change mentality or aggression below if you want, then send them back out.</p>
    <button class="btn primary" data-act="match-continue">Start second half</button></div>`;
  box.classList.add('show');
}

function hideHighlight() {
  document.getElementById('highlight')?.classList.remove('show');
}

function delayFor(e) {
  const speed = ctx.settings.speed;
  if (e.highlight) return HIGHLIGHT_MS[speed];
  let ms = LINE_BASE[speed] + e.text.length * LINE_PER_CHAR[speed];
  if (['chance', 'free_kick', 'penalty'].includes(e.type)) ms += SUSPENSE_MS[speed];
  return ms;
}

function schedule(ms) {
  clearTimeout(live.timer);
  live.timer = setTimeout(step, ms);
}

function step() {
  if (!live || live.applied) return;
  live.timer = null;
  if (live.paused || live.waiting) return;
  if (!document.getElementById('feed')) return; // left the screen
  if (!live.queue.length) {
    if (live.match.done) { hideHighlight(); finishUi(); return; }
    live.queue.push(...live.match.next());
    live.steps++;
  }
  const e = live.queue.shift();
  if (!e) { schedule(50); return; }
  hideHighlight();
  showEvent(e);
  if (e.type === 'halftime') {
    live.waiting = true;
    showHalftime();
    return;
  }
  if (e.highlight) showHighlight(e);
  schedule(delayFor(e));
}

// Draw what has already happened (when coming back to the match), then carry on.
function startLoop() {
  if (!live || live.applied) return;
  const shown = live.restoreTo ?? live.shown;
  live.restoreTo = null;
  const seen = live.match.events.slice(0, shown);
  for (const e of seen) renderEvent(e);
  live.shown = shown;
  if (seen.length && seen[seen.length - 1].type === 'halftime' && !live.queue.length) {
    live.waiting = true;
  }
  if (live.waiting) { showHalftime(); return; }
  if (!live.paused) schedule(seen.length ? 1200 : 600);
}

// Tap on a highlight, or the half-time button.
export function continueMatch() {
  if (!live || live.applied) return;
  live.waiting = false;
  hideHighlight();
  if (!live.paused) schedule(400);
}

export function togglePause() {
  if (!live || live.applied) return;
  live.paused = !live.paused;
  const b = document.getElementById('pause-btn');
  if (b) b.textContent = live.paused ? 'Resume' : 'Pause';
  if (live.paused) { clearTimeout(live.timer); live.timer = null; }
  else if (!live.waiting) schedule(300);
}

export function cycleSpeed() {
  const order = ['slow', 'normal', 'fast'];
  ctx.settings.speed = order[(order.indexOf(ctx.settings.speed) + 1) % 3];
  ctx.saveSettings(ctx.settings);
  const b = document.getElementById('speed-btn');
  if (b) b.textContent = `Speed: ${ctx.settings.speed}`;
}

export function skipMatch() {
  if (!live || live.applied) return;
  clearTimeout(live.timer);
  live.timer = null;
  live.match.finish();
  live.queue = [];
  for (const e of live.match.events.slice(live.shown)) renderEvent(e);
  live.shown = live.match.events.length;
  hideHighlight();
  finishUi();
}

export function setSegment(name, value) {
  setTactic(name, value);
  document.querySelectorAll(`[data-seg="${name}"] button`).forEach(b => b.classList.toggle('on', b.dataset.segval === value));
}

function finishUi() {
  applyResult();
  const c = document.getElementById('controls');
  if (c) c.innerHTML = '<div class="row-buttons"><button class="btn primary" data-go="report">Match report</button></div>';
}

// Leaving the match screen: stop the clock. The match waits for you.
export function leaveMatch() {
  if (live) { clearTimeout(live.timer); live.timer = null; }
}

export function finishInBackground() {
  if (!live || live.applied) return;
  clearTimeout(live.timer);
  live.match.finish();
  applyResult();
}

// ---------- result ----------

function applyResult() {
  if (live.applied) return;
  live.applied = true;
  delete ctx.game.pendingMatch;
  const { game, data } = ctx;
  const m = live.match;
  const sum = summary(m);
  const r = rng((game.seed + (game.matchCount || 0) * 31 + 5) >>> 0);
  const news = [];
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const mine = sum.players.filter(s => s.side === 'home');

  // Suspended players have now served one match.
  for (const p of game.players) {
    if (p.suspended) { p.suspended--; if (p.suspended <= 0) delete p.suspended; }
  }

  for (const s of mine) {
    const p = byId[s.id];
    if (!p) continue;
    if (s.dead) {
      game.graveyard = game.graveyard || [];
      game.graveyard.push({ name: p.name, race: p.race, season: game.season, week: game.week, opponent: m.away.name });
      game.players = game.players.filter(x => x.id !== p.id);
      news.push(`${p.name} died on the pitch against ${m.away.name}. The village will hold a wake. The ale is on the club.`);
      continue;
    }
    p.condition = Math.max(30, p.condition - Math.round(12 + s.minutes / 3));
    p.xp += 10 + s.goals * 10 + (sum.potm === s.id ? 15 : 0);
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
      p.suspended = ban;
      news.push(`${p.name} was sent off against ${m.away.name} and is suspended for ${ban} ${ban === 1 ? 'match' : 'matches'}.`);
    }
  }

  // A week passes: everyone recovers a little and injuries heal.
  for (const p of game.players) {
    p.condition = Math.min(100, p.condition + 30);
    if (p.injury) {
      p.injury.weeks--;
      if (p.injury.weeks <= 0) p.injury = null;
    }
  }

  // Too few fit players: the village sends someone.
  while (game.players.filter(p => !p.injury && !p.suspended).length < 14) {
    const pos = pick(r, POSITIONS.filter(x => x !== 'GK'));
    const np = makePlayer(r, data, pos, `p${game.nextId++}`, -2);
    game.players.push(np);
    news.push(`The village sends ${np.name}, a ${ctx.raceName(np.race).toLowerCase()}, to fill the gap. He has never played football before.`);
  }

  const [hs, as] = sum.score;
  const resultWord = hs > as ? 'won' : hs < as ? 'lost' : 'drew';
  const playerName = id => sum.players.find(x => x.id === id)?.name;
  game.lastReport = {
    week: game.week,
    home: m.home.name, away: m.away.name, homeKit: m.home.kit, awayKit: m.away.kit,
    score: sum.score,
    potm: playerName(sum.potm),
    potmSide: sum.players.find(x => x.id === sum.potm)?.side,
    mine: mine.filter(s => s.minutes > 0 || s.dead).map(s => ({ name: s.name, role: s.role, rating: s.rating, goals: s.goals, yellow: s.yellow, sentOff: s.sentOff, injury: s.injury, dead: s.dead })),
    abandoned: sum.abandoned,
    key: m.events.filter(e => ['goal', 'red', 'injury', 'death', 'abandoned'].includes(e.kind) || e.type === 'yellow').map(e => ({ min: e.min, text: e.text, kind: e.kind || e.type, team: e.team }))
  };
  game.news.push({ week: game.week, text: `Friendly: ${m.home.name} ${hs} - ${as} ${m.away.name}. You ${resultWord}.${sum.abandoned ? ` The match was abandoned: ${sum.abandoned === 'home' ? m.home.name : m.away.name} had fewer than seven players left.` : ''}` });
  for (const t of news) game.news.push({ week: game.week, text: t });
  game.news = game.news.slice(-30);
  game.week++;
  game.matchCount = (game.matchCount || 0) + 1;
  game.opponent = null;
  ctx.persist();
}

// ---------- report ----------

export function screenReport() {
  const { game, esc, shirt, kitColor } = ctx;
  const rep = game.lastReport;
  if (!rep) return ctx.layout('<p>No match played yet.</p>', 'hub');
  const icon = k => ({ goal: 'G', red: 'R', yellow: 'Y', injury: '+', death: 'X', abandoned: '!' }[k] || '');
  return ctx.layout(`
    <h1>Match Report</h1>
    <section class="panel versus">
      <div class="vs-team">${shirt(kitColor(rep.homeKit))}<strong>${esc(rep.home)}</strong></div>
      <div class="vs big">${rep.score[0]} - ${rep.score[1]}</div>
      <div class="vs-team">${shirt(kitColor(rep.awayKit))}<strong>${esc(rep.away)}</strong></div>
    </section>
    ${rep.abandoned ? `<p class="center injured">Match abandoned. ${rep.abandoned === 'home' ? esc(rep.home) : esc(rep.away)} had fewer than seven players left.</p>` : ''}
    <section class="panel">
      <h2>Player of the Match</h2>
      <p>${esc(rep.potm)} <span class="muted small">(${rep.potmSide === 'home' ? esc(rep.home) : esc(rep.away)})</span></p>
    </section>
    <section class="panel">
      <h2>Key moments</h2>
      ${rep.key.length ? `<ul class="key">${rep.key.map(e => `<li><span class="kbadge ${e.kind}">${icon(e.kind)}</span><span class="ev-min">${e.min}'</span><span class="ev-body">${e.team ? `<span class="ev-team" style="background:${kitColor(e.team === 'home' ? rep.homeKit : rep.awayKit)};color:${inkOn(kitColor(e.team === 'home' ? rep.homeKit : rep.awayKit))}">${esc(e.team === 'home' ? rep.home : rep.away)}</span>` : ''}<span>${esc(e.text)}</span></span></li>`).join('')}</ul>` : '<p class="muted">A dull affair. Nothing worth singing about.</p>'}
    </section>
    <section class="panel">
      <h2>Your players</h2>
      <table class="ratings">
        <thead><tr><th>Pos</th><th>Name</th><th></th><th>Rating</th></tr></thead>
        <tbody>${rep.mine.sort((a, b) => b.rating - a.rating).map(s => `<tr>
          <td class="muted">${s.role}</td><td>${esc(s.name)}</td>
          <td class="small">${s.goals ? `<span class="kbadge goal">G${s.goals > 1 ? s.goals : ''}</span>` : ''}${s.yellow && !s.sentOff ? '<span class="kbadge yellow">Y</span>' : ''}${s.sentOff ? '<span class="kbadge red">R</span>' : ''}${s.dead ? '<span class="kbadge death">X</span>' : s.injury ? '<span class="kbadge injury">+</span>' : ''}</td>
          <td class="rating ${s.rating >= 7 ? 'hi' : s.rating < 5.5 ? 'lo' : ''}">${s.rating.toFixed(1)}</td></tr>`).join('')}</tbody>
      </table>
      <p class="small muted">G goal, Y yellow card, R red card, + injury, X dead.</p>
    </section>
    <div class="row-buttons"><button class="btn primary" data-go="hub">Continue</button></div>`, 'hub');
}
