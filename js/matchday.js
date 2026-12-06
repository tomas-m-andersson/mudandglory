// Match day: preparation, the live match and the report.

import { rng, overall } from './gen.js';
import { Stage, pitchFor, faceHTML, crestHTML, iconHTML } from './art.js';

// Small pixel icons for match events. n = how many (goals).
const evIcon = (key, n = 1) => Array.from({ length: Math.max(1, n) }, () => iconHTML('match', key, 20, key)).join('');
import { trainClub, trainAiClub, DEFAULT_TRAINING } from './training.js';
import { attendance, weeklyFinances, checkConstruction, seasonPrize, weeklyOffers } from './club.js';
import { lineupChem, chemistry, chemLabel, addBonds } from './chem.js';
import { createMatch, pickLineup, summary, matchStats, STAT_ROWS, FORMATIONS, MENTALITIES, AGGRESSIONS, TEMPOS } from './match.js';
import { addTeamStats, club, userFixture, applySquad, playOtherMatches, advanceRound, position, hasPlayed, awayKit, rounds, ordinal, fixtureDate, dayLabel } from './league.js';

// Reading time per line: a base plus time per character, so long lines stay longer.
const LINE_BASE = { slow: 3500, normal: 1800, fast: 900 };
const LINE_PER_CHAR = { slow: 40, normal: 20, fast: 8 };
const SUSPENSE_MS = { slow: 1500, normal: 1000, fast: 400 };
const HIGHLIGHT_MS = { slow: 6000, normal: 4000, fast: 1800 };
const HIGHLIGHT_TITLES = { goal: 'GOAL', red: 'RED CARD', injury: 'INJURY', death: 'DEATH ON THE PITCH', save: 'SAVE', abandoned: 'MATCH ABANDONED' };

let ctx;
let live = null;

export function initMatchday(c) { ctx = c; }

export const DEFAULT_TACTICS = { formation: '4-4-2', mentality: 'Balanced', aggression: 'Hard', tempo: 'Mixed' };

const avgRating = players => Math.round(players.reduce((s, p) => s + overall(p), 0) / players.length);

// ---------- preparation ----------

function select(name, options, value) {
  return `<label>${name.replace(/^\w/, c => c.toUpperCase())}
    <select data-tac="${name}">${options.map(o => `<option ${o === value ? 'selected' : ''}>${o}</option>`).join('')}</select></label>`;
}

// This week's training happens when the squad gets ready for the match.
export function trainingKey(game) { return `${game.season}-${game.league.round}`; }
export function runWeeklyTraining() {
  const { game, data } = ctx;
  if (game.seasonOver || game.trainedFor === trainingKey(game)) return null;
  const plan = game.training || DEFAULT_TRAINING;
  const rep = trainClub({ players: game.players }, data, plan, (game.seed + game.season * 7001 + game.league.round * 37) >>> 0);
  game.trainedFor = trainingKey(game);
  game.lastTraining = { ...rep, date: game.date, round: game.league.round };
  const gains = rep.gains.map(g => `${g.name} +1 ${g.stat}`);
  game.news.push({ week: game.week, text: `Training (${rep.focus}, ${rep.intensity}): ${gains.length ? gains.join(', ') + '.' : 'no stat went up yet, but the squad made progress.'}` });
  for (const i of rep.injuries) game.news.push({ week: game.week, text: `${i.name} got hurt in training: ${i.injury.toLowerCase()}, out for ${i.weeks} ${i.weeks === 1 ? 'week' : 'weeks'}.` });
  ctx.persist();
  return rep;
}

export function trainingSummary(rep) {
  const { esc } = ctx;
  if (!rep) return '';
  return `<section class="panel training-done">
    <h2>This week's training</h2>
    <p class="muted small">${esc(rep.focus)}, ${esc(rep.intensity)}</p>
    ${rep.gains.length ? `<ul class="gains">${rep.gains.map(g => `<li><span class="kbadge goal">+1</span>${esc(g.name)} <span class="muted">${g.stat} ${g.value}</span></li>`).join('')}</ul>` : '<p class="muted">No stat went up this time, but everyone who trained moved closer to the next +1. You can see the progress on each player card.</p>'}
    ${rep.injuries.map(i => `<p class="injured small">${esc(i.name)}: ${esc(i.injury.toLowerCase())}, ${i.weeks} ${i.weeks === 1 ? 'week' : 'weeks'}</p>`).join('')}
  </section>`;
}

export function screenPrematch() {
  const { game, esc, shirt, kitColor, raceName } = ctx;
  if (game.pendingMatch) { setTimeout(() => ctx.go('match'), 0); return ''; }
  const info = userFixture(game);
  if (!info) { setTimeout(() => ctx.go('hub'), 0); return ''; }
  runWeeklyTraining();
  const thisWeek = game.lastTraining && game.trainedFor === trainingKey(game) ? game.lastTraining : null;
  const { opp, userSide, home } = info;
  const t = game.tactics;
  const lineup = pickLineup(game.players, t.formation);
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const injured = game.players.filter(p => p.injury);
  const suspended = game.players.filter(p => p.suspended);
  const row = (p, role) => `<div class="lrow"><span class="role">${role}</span>${faceHTML(p, 32)}<span class="ovr sm">${overall(p)}</span>
    <span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="muted small">${raceName(p.race)}${p.pos !== role ? ` · plays ${p.pos}` : ''} · Condition ${p.condition}%</span></span></div>`;
  return ctx.layout(`
    <h1>Match Day</h1>
    ${versus(info)}
    <p class="muted small center">${dayLabel(fixtureDate(game.season, game.league.round))} · ${esc(game.league.name)}, round ${game.league.round + 1} of ${rounds(game)}. ${userSide === 'home' ? 'Home' : 'Away'} at the ${esc(home.arena.name)}.</p>
    ${trainingSummary(thisWeek)}
    <div class="prematch-grid">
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
    ${chemPanel(lineup)}
    <section class="panel">
      <h2>Starting eleven</h2>
      ${lineup.xi.map(({ id, role }) => row(byId[id], role)).join('')}
      <h2 class="mt">Bench</h2>
      ${lineup.bench.length ? lineup.bench.map(id => row(byId[id], byId[id].pos)).join('') : '<p class="muted">Nobody.</p>'}
      ${suspended.length ? `<h2 class="mt">Suspended</h2>${suspended.map(p => `<div class="lrow"><span class="role">${p.pos}</span><span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="small injured">${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'}</span></span></div>`).join('')}` : ''}
      ${injured.length ? `<h2 class="mt">Injured</h2>${injured.map(p => `<div class="lrow"><span class="role">${p.pos}</span><span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="small injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span></span></div>`).join('')}` : ''}
    </section>
    </div>
    <div class="row-buttons sticky-cta">
      <button class="btn" data-go="hub">Back</button>
      <button class="btn primary" data-act="kickoff">Kick off</button>
    </div>`, 'hub');
}

function chemPanel(lineup) {
  const { game, esc } = ctx;
  const c = lineupChem(game.players, lineup, game.bonds);
  const pair = x => `<li><span class="${x.v > 0 ? 'good' : 'injured'}">${x.v > 0 ? '+' : ''}${x.v.toFixed(2)}</span> ${esc(x.a.name)} and ${esc(x.b.name)}${x.wins ? ` <span class="muted small">(${x.wins} ${x.wins === 1 ? 'win' : 'wins'} together)</span>` : ''}</li>`;
  return `<section class="panel chem">
    <h2>Team chemistry</h2>
    <p class="chem-value"><b class="${c.value > 0.3 ? 'good' : c.value < -0.3 ? 'injured' : ''}">${c.value > 0 ? '+' : ''}${c.value.toFixed(1)}</b> ${chemLabel(c.value)} <span class="muted small">on every roll in the match</span></p>
    ${c.best.length ? `<h3>Get on well</h3><ul class="chem-list">${c.best.map(pair).join('')}</ul>` : ''}
    ${c.worst.length ? `<h3>Cannot stand each other</h3><ul class="chem-list">${c.worst.map(pair).join('')}</ul>` : ''}
    <p class="small muted">Dwarves, elves and orcs do not mix. Gnolls only trust gnolls. Goblins and hobgoblins, dwarves and gnomes, and kobolds together get on well. Every win together brings two players closer.</p>
  </section>`;
}

function versus({ opp, userSide }) {
  const { game, esc, shirt, kitColor } = ctx;
  const me = club(game, 'user');
  const played = hasPlayed(game);
  const [h, a] = userSide === 'home' ? [me, opp] : [opp, me];
  const team = c => `<div class="vs-team">${crestHTML(c.name, 96)}<strong>${esc(c.name)}</strong>
    <span class="muted small">${played ? `${ordinal(position(game, c.id))} · ` : ''}Rating ${avgRating(c.players)}</span></div>`;
  return `<section class="panel versus">${team(h)}<div class="vs">vs</div>${team(a)}</section>`;
}

export function setTactic(name, value) {
  ctx.game.tactics[name] = value;
  ctx.persist();
  if (live && !live.match.done && !live.applied) {
    live.match.setTactics(live.userSide, { [name]: value });
    // Remember when the change was made, so a resumed match plays out the same way.
    ctx.game.pendingMatch.changes.push({ step: live.steps, patch: { [name]: value } });
    ctx.persist();
  }
}

// ---------- live match ----------

export function kickoff() {
  const { game, settings } = ctx;
  if (game.pendingMatch) { ctx.go('match'); return; }
  const info = userFixture(game);
  if (!info) return;
  runWeeklyTraining();
  game.date = fixtureDate(game.season, game.league.round); // match day
  game.pendingMatch = {
    season: game.season,
    round: game.league.round,
    userSide: info.userSide,
    oppId: info.opp.id,
    seed: (game.seed + game.season * 100003 + game.league.round * 101 + 1) >>> 0,
    tactics: { ...game.tactics },
    chem: lineupChem(game.players, pickLineup(game.players, game.tactics.formation), game.bonds).value,
    settings: { gore: settings.gore, deaths: settings.deaths },
    steps: 0,
    shown: 0,
    changes: []
  };
  // Your own home matches: how many people actually turn up.
  if (info.userSide === 'home') game.pendingMatch.crowd = attendance(game, game.pendingMatch.seed);
  ctx.persist();
  live = null;
  ctx.go('match');
}

// Build the match from the saved state and replay every step taken so far.
// The same seed and the same tactics changes at the same steps give exactly the same match.
function buildLive() {
  const { game, data } = ctx;
  const pm = game.pendingMatch;
  const me = club(game, 'user');
  const opp = club(game, pm.oppId);
  const clone = ps => ps.map(p => ({ ...p, stats: { ...p.stats } }));
  const mine = clone(me.players), theirs = clone(opp.players);
  const myTeam = { name: me.name, kit: me.kit, players: mine, tactics: { ...pm.tactics }, lineup: pickLineup(mine, pm.tactics.formation) };
  const oppTeam = { name: opp.name, kit: opp.kit, players: theirs, tactics: { ...opp.tactics }, lineup: pickLineup(theirs, opp.tactics.formation) };
  myTeam.chem = pm.chem ?? lineupChem(mine, myTeam.lineup, game.bonds).value;
  oppTeam.chem = lineupChem(theirs, oppTeam.lineup).value;
  const [home, away] = pm.userSide === 'home' ? [myTeam, oppTeam] : [oppTeam, myTeam];
  away.kit = awayKit(home.kit, away.kit);
  const homeClub = pm.userSide === 'home' ? me : opp;
  const match = createMatch({ home, away, seed: pm.seed, settings: pm.settings, text: data.commentary, crowd: pm.crowd ?? homeClub.arena.capacity });
  const applyChanges = step => pm.changes.filter(c => c.step === step).forEach(c => match.setTactics(pm.userSide, c.patch));
  for (let i = 0; i < pm.steps; i++) { applyChanges(i); match.next(); }
  applyChanges(pm.steps);
  live = {
    arena: homeClub.arena.name, crowd: pm.crowd ?? homeClub.arena.capacity,
    match, userSide: pm.userSide, steps: pm.steps, shown: 0, restoreTo: pm.shown,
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
  const t = m[live.userSide].tactics;
  const seg = (name, list, value) => `<div class="seg" data-seg="${name}">${list.map(v => `<button class="${v === value ? 'on' : ''}" data-segval="${v}">${v === 'Slow build-up' ? 'Slow' : v}</button>`).join('')}</div>`;
  setTimeout(startLoop, 0);
  return `
    <div class="match-screen">
      <header class="scoreboard">
        <div class="sb-team">${crestHTML(m.home.name, 48)}<span>${esc(m.home.name)}</span></div>
        <div class="sb-mid"><div class="sb-score" id="sb-score">${m.home.score} - ${m.away.score}</div><div class="sb-min" id="sb-min">0'</div></div>
        <div class="sb-team">${crestHTML(m.away.name, 48)}<span>${esc(m.away.name)}</span></div>
      </header>
      <div class="match-body">
        <aside class="lineup" id="lineup-home"></aside>
        <div class="match-center">
          <div class="stage-wrap">
            <canvas id="stage" width="344" height="192"></canvas>
            <div class="highlight" id="highlight"></div>
          </div>
          <div class="live-stats" id="live-stats" hidden></div>
          <ol class="feed" id="feed"></ol>
        </div>
        <aside class="lineup" id="lineup-away"></aside>
      </div>
      <footer class="match-controls" id="controls">
        ${seg('mentality', MENTALITIES, t.mentality)}
        ${seg('aggression', AGGRESSIONS, t.aggression)}
        <div class="row-buttons">
          <button class="btn small-btn ${live.paused ? 'paused' : ''}" data-act="match-pause" id="pause-btn">${live.paused ? 'Resume' : 'Pause'}</button>
          <button class="btn small-btn" data-act="match-speed" id="speed-btn">Speed: ${ctx.settings.speed}</button>
          <button class="btn small-btn" data-act="match-stats">Stats</button>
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
  trackLineup(e);
  drawLiveStats();
  document.getElementById('sb-score').textContent = `${e.score[0]} - ${e.score[1]}`;
  document.getElementById('sb-min').textContent = `${e.min}'`;
  return true;
}

function showHighlight(e) {
  const box = document.getElementById('highlight');
  if (!box) return;
  box.innerHTML = `<div class="hl ${e.kind}" data-act="match-continue" style="--kit:${e.team ? kitFor(e.team) : '#d9a441'}">
    <div class="hl-title">${HIGHLIGHT_TITLES[e.kind] || ''}</div>
    ${e.team ? `<div class="hl-team">${teamChip(e.team)}</div>` : ''}
    <div class="hl-hint muted small">Tap to continue</div></div>`;
  box.classList.add('show');
}

// Home vs away statistics, with a bar showing who is ahead.
export function statTable(st, home, away, keys = null) {
  const { esc } = ctx;
  const rows = STAT_ROWS.filter(([k]) => !keys || keys.includes(k));
  return `<div class="stat-table">
    <div class="st-head"><span>${esc(home)}</span><span></span><span>${esc(away)}</span></div>
    ${rows.map(([k, label, unit = '']) => {
      const h = st.home[k] || 0, a = st.away[k] || 0;
      const share = h + a ? Math.round(100 * h / (h + a)) : 50;
      return `<div class="st-row"><span class="st-h">${h}${unit}</span><span class="st-label">${label}</span><span class="st-a">${a}${unit}</span>
        <span class="st-bar"><span style="width:${share}%"></span></span></div>`;
    }).join('')}
  </div>`;
}

const HALF_KEYS = ['possession', 'shots', 'onTarget', 'corners', 'fouls', 'yellow', 'red'];

function showHalftime() {
  const box = document.getElementById('highlight');
  if (!box) return;
  const m = live.match;
  box.innerHTML = `<div class="hl break interactive">
    <div class="hl-title">HALF-TIME</div>
    <div class="hl-text">${ctx.esc(m.home.name)} ${m.home.score} - ${m.away.score} ${ctx.esc(m.away.name)}</div>
    ${statTable(matchStats(m.events, live.shown), m.home.name, m.away.name, HALF_KEYS)}
    <p class="small muted">Change mentality or aggression below if you want, then send them back out.</p>
    <button class="btn primary" data-act="match-continue">Start second half</button></div>`;
  box.classList.add('show');
}

// The Stats button: live statistics, counted only from what has been shown.
export function toggleLiveStats() {
  const box = document.getElementById('live-stats');
  if (!box || !live) return;
  box.hidden = !box.hidden;
  if (!box.hidden) drawLiveStats();
}
function drawLiveStats() {
  const box = document.getElementById('live-stats');
  if (!box || box.hidden) return;
  box.innerHTML = `<div class="panel">${statTable(matchStats(live.match.events, live.shown), live.match.home.name, live.match.away.name)}</div>`;
}

function hideHighlight() {
  const box = document.getElementById('highlight');
  if (!box) return;
  box.classList.remove('show');
  box.innerHTML = '';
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
  live.stage?.show(e);
  if (e.type === 'halftime') {
    live.waiting = true;
    showHalftime();
    return;
  }
  if (e.highlight) showHighlight(e);
  schedule(delayFor(e));
}

// ---------- line-ups beside the feed (wide screens) ----------

function resetLineups() {
  const m = live.match;
  live.lineups = {};
  for (const side of ['home', 'away']) {
    const t = m[side];
    const byId = Object.fromEntries(t.players.map(p => [p.id, p]));
    live.lineups[side] = t.lineup.xi.map(({ id, role }) => ({ id, role, name: byId[id].name, goals: 0, yellow: 0 }));
    live.lineups[side].byId = byId;
  }
  drawLineups();
}

// Only events already shown change the line-ups, so nothing is given away early.
function trackLineup(e) {
  if (!live.lineups || !e.team) return;
  const list = live.lineups[e.team];
  const row = id => list.find(x => x.id === id);
  if (e.type === 'sub') {
    const out = row(e.pout);
    if (out) out.off = true;
    list.push({ id: e.pin, role: e.role, name: list.byId[e.pin]?.name || '', goals: 0, yellow: 0, on: true });
  } else if (e.pid) {
    const r = row(e.pid);
    if (!r) return;
    if (e.kind === 'goal') r.goals++;
    if (e.type === 'yellow') r.yellow = 1;
    if (e.kind === 'red') r.red = true;
    if (e.kind === 'injury') r.injured = true;
    if (e.kind === 'death') r.dead = true;
  }
  drawLineups();
}

function drawLineups() {
  const m = live.match;
  for (const side of ['home', 'away']) {
    const box = document.getElementById(`lineup-${side}`);
    if (!box) continue;
    const t = m[side];
    const rows = live.lineups[side].map(r => `<li class="${r.off || r.red || r.dead ? 'gone' : ''}">
      <span class="role">${r.role}</span>${live.lineups[side].byId[r.id] ? faceHTML(live.lineups[side].byId[r.id], 32) : ''}<span class="lname">${ctx.esc(r.name)}</span>
      <span class="lmarks">${r.on ? evIcon('in') : ''}${r.goals ? evIcon('goal', r.goals) : ''}${r.yellow && !r.red ? evIcon('yellow') : ''}${r.red ? evIcon('red') : ''}${r.dead ? evIcon('death') : r.injured ? evIcon('injury') : ''}${r.off && !r.red ? evIcon('out') : ''}</span></li>`).join('');
    box.style.setProperty('--kit', kitFor(side));
    box.innerHTML = `<h3>${teamChip(side)}</h3><p class="muted small">${t.tactics.formation} · ${t.tactics.mentality} · ${t.tactics.aggression}</p><ul>${rows}</ul>`;
  }
}

// Draw what has already happened (when coming back to the match), then carry on.
function startStage() {
  live.stage?.stop();
  const cv = document.getElementById('stage');
  if (!cv) return;
  const m = live.match;
  live.stage = new Stage(cv, {
    home: { kit: kitFor('home'), players: m.home.players },
    away: { kit: kitFor('away'), players: m.away.players },
    pitch: pitchFor(live.arena),
    crowd: live.crowd,
    gore: ctx.settings.gore,
    seed: ctx.game.pendingMatch?.seed || 1
  });
}

function startLoop() {
  if (!live || live.applied) return;
  startStage();
  resetLineups();
  const shown = live.restoreTo ?? live.shown;
  live.restoreTo = null;
  const seen = live.match.events.slice(0, shown);
  for (const e of seen) renderEvent(e);
  live.shown = shown;
  if (seen.length) live.stage?.show(seen[seen.length - 1]);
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
  if (b) { b.textContent = live.paused ? 'Resume' : 'Pause'; b.classList.toggle('paused', live.paused); }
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
  const evs = live.match.events;
  live.stage?.show(evs[evs.length - 1]);
  hideHighlight();
  finishUi();
}

export function setSegment(name, value) {
  setTactic(name, value);
  if (live?.lineups) drawLineups();
  document.querySelectorAll(`[data-seg="${name}"] button`).forEach(b => b.classList.toggle('on', b.dataset.segval === value));
}

function finishUi() {
  applyResult();
  const c = document.getElementById('controls');
  if (c) c.innerHTML = '<div class="row-buttons"><button class="btn primary" data-go="report">Match report</button></div>';
}

// Leaving the match screen: stop the clock. The match waits for you.
export function leaveMatch() {
  if (live) { clearTimeout(live.timer); live.timer = null; live.stage?.stop(); }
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
  const { game, data, settings } = ctx;
  const pm = game.pendingMatch;
  delete game.pendingMatch;
  const m = live.match;
  const sum = summary(m);
  const us = live.userSide, them = us === 'home' ? 'away' : 'home';
  const me = club(game, 'user'), opp = club(game, pm.oppId);
  const r = rng((pm.seed ^ 0x2545f491) >>> 0);
  const withPotm = side => sum.players.filter(s => s.side === side).map(s => ({ ...s, potm: s.id === sum.potm }));

  const mg = sum.score[us === 'home' ? 0 : 1], tg = sum.score[us === 'home' ? 1 : 0];
  const news = applySquad(game, data, me, withPotm(us), opp.name, r, mg > tg ? 'W' : mg < tg ? 'L' : 'D', tg);
  // Winning together brings players closer.
  if (mg > tg) addBonds(game, sum.players.filter(s => s.side === us && s.minutes >= 45 && !s.dead).map(s => s.id));
  applySquad(game, data, opp, withPotm(them), me.name, r, tg > mg ? 'W' : tg < mg ? 'L' : 'D', mg);
  const ms = matchStats(m.events);
  addTeamStats(game, us === 'home' ? 'user' : opp.id, ms.home);
  addTeamStats(game, us === 'home' ? opp.id : 'user', ms.away);

  const l = game.league;
  const fx = l.fixtures[l.round].find(f => f.h === 'user' || f.a === 'user');
  l.results.push({ round: l.round, h: fx.h, a: fx.a, hs: sum.score[0], as: sum.score[1] });
  const others = playOtherMatches(game, data, settings);

  const myGoals = sum.score[us === 'home' ? 0 : 1], theirGoals = sum.score[us === 'home' ? 1 : 0];
  const resultWord = myGoals > theirGoals ? 'won' : myGoals < theirGoals ? 'lost' : 'drew';
  const playerName = id => sum.players.find(x => x.id === id)?.name;
  game.lastReport = {
    week: game.week, round: l.round + 1, userSide: us,
    home: m.home.name, away: m.away.name, homeKit: m.home.kit, awayKit: m.away.kit,
    score: sum.score,
    potm: playerName(sum.potm),
    potmSide: sum.players.find(x => x.id === sum.potm)?.side,
    mine: sum.players.filter(s => s.side === us && (s.minutes > 0 || s.dead)).map(s => ({ name: s.name, role: s.role, rating: s.rating, goals: s.goals, yellow: s.yellow, sentOff: s.sentOff, injury: s.injury, dead: s.dead, minutes: s.minutes, shots: s.shots, onTarget: s.onTarget, tackles: s.tackles, fouls: s.fouls, saves: s.saves })),
    stats: matchStats(m.events),
    htStats: matchStats(m.events, m.events.findIndex(e => e.type === 'halftime') + 1),
    abandoned: sum.abandoned,
    key: m.events.filter(e => ['goal', 'red', 'injury', 'death', 'abandoned'].includes(e.kind) || e.type === 'yellow').map(e => ({ min: e.min, text: e.text, kind: e.kind || e.type, team: e.team })),
    others: others.map(x => ({ h: club(game, x.h).name, a: club(game, x.a).name, hs: x.hs, as: x.as }))
  };
  game.news.push({ week: game.week, text: `Round ${l.round + 1}: ${m.home.name} ${sum.score[0]} - ${sum.score[1]} ${m.away.name}. You ${resultWord}.${sum.abandoned ? ` The match was abandoned: ${sum.abandoned === 'home' ? m.home.name : m.away.name} had fewer than seven players left.` : ''}` });
  for (const t of news) game.news.push({ week: game.week, text: t });
  const moneyNews = weeklyFinances(game, { home: us === 'home', crowd: pm.crowd || 0, abandoned: sum.abandoned === us });
  for (const t of moneyNews) game.news.push({ week: game.week, text: t });
  game.lastReport.crowd = us === 'home' ? pm.crowd : null;
  game.matchCount = (game.matchCount || 0) + 1;
  // The computer clubs train for the coming week.
  l.clubs.forEach((c, i) => trainAiClub(c, data, pm.seed + 977 * (i + 1)));
  advanceRound(game);
  // Clubs make offers for listed players.
  for (const o of weeklyOffers(game, data)) game.news.push({ week: game.week, text: `${o.clubName} offer ${o.fee.toLocaleString('en-US')} gold for ${o.name}. See Recruit, Transfer market.` });
  const built = checkConstruction(game);
  if (built) game.news.push({ week: game.week, text: `The ${built.name} is finished! Room for ${built.capacity} spectators now.` });
  if (game.seasonOver && game.lastSeason) {
    const prize = seasonPrize(game, game.lastSeason.position);
    if (prize) game.news.push({ week: game.week, text: `The league pays ${prize} gold in prize money.` });
  }
  game.news.push({ week: game.week, text: `You are ${ordinal(position(game, 'user'))} in the ${l.name}.` });
  game.news = game.news.slice(-40);
  ctx.persist();
}

// ---------- report ----------

let reportHalf = false;
export function setReportHalf(v) { reportHalf = v; }

export function screenReport() {
  const { game, esc, shirt, kitColor } = ctx;
  const rep = game.lastReport;
  if (!rep) return ctx.layout('<p>No match played yet.</p>', 'hub');
  const icon = k => ({ goal: 'G', red: 'R', yellow: 'Y', injury: '+', death: 'X', abandoned: '!' }[k] || '');
  return ctx.layout(`
    <h1>Match Report</h1>
    <p class="muted small">${esc(game.league?.name || '')}, round ${rep.round || '-'}${rep.crowd ? ` · ${rep.crowd} spectators` : ''}</p>
    <section class="panel versus">
      <div class="vs-team">${crestHTML(rep.home, 96)}<strong>${esc(rep.home)}</strong></div>
      <div class="vs big">${rep.score[0]} - ${rep.score[1]}</div>
      <div class="vs-team">${crestHTML(rep.away, 96)}<strong>${esc(rep.away)}</strong></div>
    </section>
    ${rep.abandoned ? `<p class="center injured">Match abandoned. ${rep.abandoned === 'home' ? esc(rep.home) : esc(rep.away)} had fewer than seven players left.</p>` : ''}
    <section class="panel">
      <h2>Player of the Match</h2>
      <p>${esc(rep.potm)} <span class="muted small">(${rep.potmSide === 'home' ? esc(rep.home) : esc(rep.away)})</span></p>
    </section>
    ${rep.stats ? `<section class="panel">
      <div class="cal-top"><h2>Match statistics</h2>
        <div class="seg tabs small-seg"><button class="${reportHalf ? '' : 'on'}" data-act="report-half" data-v="0">Full time</button><button class="${reportHalf ? 'on' : ''}" data-act="report-half" data-v="1">Half-time</button></div></div>
      ${statTable(reportHalf ? rep.htStats : rep.stats, rep.home, rep.away)}
    </section>` : ''}
    <div class="report-grid">
    <section class="panel">
      <h2>Key moments</h2>
      ${rep.key.length ? `<ul class="key">${rep.key.map(e => `<li>${evIcon(e.kind === 'abandoned' ? 'abandoned' : e.kind)}<span class="ev-min">${e.min}'</span><span class="ev-body">${e.team ? `<span class="ev-team" style="background:${kitColor(e.team === 'home' ? rep.homeKit : rep.awayKit)};color:${inkOn(kitColor(e.team === 'home' ? rep.homeKit : rep.awayKit))}">${esc(e.team === 'home' ? rep.home : rep.away)}</span>` : ''}<span>${esc(e.text)}</span></span></li>`).join('')}</ul>` : '<p class="muted">A dull affair. Nothing worth singing about.</p>'}
    </section>
    <section class="panel">
      <h2>Your players</h2>
      <table class="ratings">
        <thead><tr><th>Pos</th><th>Name</th><th></th><th title="Minutes">Min</th><th title="Shots (on target)">Sh</th><th title="Tackles won">Tk</th><th title="Fouls">Fl</th><th>Rating</th></tr></thead>
        <tbody>${rep.mine.sort((a, b) => b.rating - a.rating).map(s => `<tr>
          <td class="muted">${s.role}</td><td>${esc(s.name)}</td>
          <td class="small marks">${s.goals ? evIcon('goal', s.goals) : ''}${s.yellow && !s.sentOff ? evIcon('yellow') : ''}${s.sentOff ? evIcon('red') : ''}${s.dead ? evIcon('death') : s.injury ? evIcon('injury') : ''}</td>
          <td class="num">${s.minutes ?? ''}</td><td class="num">${s.shots ?? ''}${s.shots ? ` (${s.onTarget})` : ''}</td><td class="num">${s.tackles ?? ''}</td><td class="num">${s.fouls ?? ''}</td>
          <td class="rating ${s.rating >= 7 ? 'hi' : s.rating < 5.5 ? 'lo' : ''}">${s.rating.toFixed(1)}</td></tr>`).join('')}</tbody>
      </table>
      <p class="small muted legend">${evIcon('goal')} goal ${evIcon('yellow')} yellow card ${evIcon('red')} red card ${evIcon('injury')} injury ${evIcon('death')} dead</p>
    </section>
    </div>
    ${rep.others?.length ? `<section class="panel">
      <h2>Other results</h2>
      ${rep.others.map(x => `<div class="res-row"><span class="rh">${esc(x.h)}</span><span class="rs">${x.hs} - ${x.as}</span><span class="ra">${esc(x.a)}</span></div>`).join('')}
    </section>` : ''}
    <div class="row-buttons"><button class="btn" data-go="league">League table</button><button class="btn primary" data-go="hub">Continue</button></div>`, 'hub');
}
