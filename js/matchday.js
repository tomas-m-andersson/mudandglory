// Match day: preparation, the live match and the report.

import { rng, overall } from './gen.js';
import { Stage, pitchFor, faceHTML, crestHTML, iconHTML, hydrate } from './art.js';

// Small pixel icons for match events. n = how many (goals).
const evIcon = (key, n = 1) => Array.from({ length: Math.max(1, n) }, () => iconHTML('match', key, 20, key)).join('');
import { trainClub, trainAiClub, DEFAULT_TRAINING, sessionsOf, SESSION_DAYS } from './training.js';
import { attendance, weeklyFinances, checkConstruction, seasonPrize, weeklyOffers } from './club.js';
import { lineupChem, chemistry, chemLabel, addBonds } from './chem.js';
import { createMatch, pickLineup, userLineup, summary, matchStats, STAT_ROWS, FORMATIONS, MENTALITIES, AGGRESSIONS, TEMPOS } from './match.js';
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

const ovrClass = v => (v >= 13 ? 'hi' : v >= 8 ? 'mid' : 'lo');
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
  const sessions = sessionsOf(plan);
  // Two sessions, each half a week of training.
  const rep = { sessions: sessions.map(x => ({ ...x })), gains: [], injuries: [] };
  sessions.forEach((x, i) => {
    const one = trainClub({ players: game.players }, data, { ...x, individual: plan.individual }, (game.seed + game.season * 7001 + game.league.round * 37 + i * 101) >>> 0, 0.5);
    rep.gains.push(...one.gains);
    rep.injuries.push(...one.injuries);
  });
  rep.focus = sessions.map(x => x.focus).join(' / ');
  rep.intensity = sessions.map(x => x.intensity).join(' / ');
  game.trainedFor = trainingKey(game);
  game.lastTraining = { ...rep, date: game.date, round: game.league.round };
  const gains = rep.gains.map(g => `${g.name} +1 ${g.stat}`);
  game.news.push({ week: game.week, text: `Training (${sessionText(sessions)}): ${gains.length ? gains.join(', ') + '.' : 'no stat went up yet, but the squad made progress.'}` });
  for (const i of rep.injuries) game.news.push({ week: game.week, text: `${i.name} got hurt in training: ${i.injury.toLowerCase()}, out for ${i.weeks} ${i.weeks === 1 ? 'week' : 'weeks'}.` });
  ctx.persist();
  return rep;
}

// "Tuesday: Fitness, Normal · Thursday: Rest"
export function sessionText(sessions) {
  return sessions.map((x, i) => `${SESSION_DAYS[i].slice(0, 3)}: ${x.intensity === 'Rest' ? 'Rest' : `${x.focus}, ${x.intensity}`}`).join(' · ');
}

export function trainingSummary(rep) {
  const { esc } = ctx;
  if (!rep) return '';
  return `<section class="panel training-done">
    <h2>This week's training</h2>
    <p class="muted small">${esc(rep.sessions ? sessionText(rep.sessions) : `${rep.focus}, ${rep.intensity}`)}</p>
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
  const lineup = userLineup(game);
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const injured = game.players.filter(p => p.injury);
  const suspended = game.players.filter(p => p.suspended);
  const row = (p, role) => `<div class="lrow"><span class="role">${role}</span>${faceHTML(p, 32)}<span class="ovr sm">${overall(p)}</span>
    <span class="pinfo"><span class="pname">${esc(p.name)}${p.id === (game.setPieces || {}).captain ? ' <span class="capt">C</span>' : ''}</span><span class="muted small">${raceName(p.race)}${p.pos !== role ? ` · plays ${p.pos}` : ''} · Condition ${p.condition}%</span></span></div>`;
  return ctx.layout(`
    <h1>Match Day</h1>
    ${versus(info)}
    <p class="muted small center">${dayLabel(fixtureDate(game.season, game.league.round))} · ${esc(game.league.name)}, round ${game.league.round + 1} of ${rounds(game)}. ${userSide === 'home' ? 'Home' : 'Away'} at the ${esc(home.arena.name)}.</p>
    <div class="kickoff-hero"><button class="btn primary kickoff-big" data-act="kickoff">Kick off</button></div>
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
      <p class="small muted">Hard and Dirty win more tackles but bring cards and broken bones, for both sides. Pick your starting eleven on the Squad page.</p>
    </section>
    ${chemPanel(lineup)}
    ${setPiecesPanel()}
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
      <button class="btn primary kickoff-low" data-act="kickoff">Kick off</button>
    </div>`, 'hub');
}

// Captain and set-piece takers. One rule for the squad page, match day and the match itself:
// your choice if he is in the eleven, otherwise the best player in the eleven for the job.
export const JOBS = [
  ['captain', 'Captain', 'DIS', 'Keeps heads cool: fewer fouls and cards. Rallies the team when it is behind.'],
  ['penalty', 'Penalties', 'SHO', 'Takes the penalties.'],
  ['freeKick', 'Free kicks', 'SHO', 'Shoots from free kicks.'],
  ['corner', 'Corners', 'TEC', 'Takes the corners. A good one means more headers.']
];
export function jobTakers(game, lu = userLineup(game)) {
  const sp = game.setPieces || {};
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const xi = lu.xi.map(x => ({ p: byId[x.id], role: x.role })).filter(x => x.p);
  const inXI = new Set(xi.map(x => x.p.id));
  return JOBS.map(([k, label, stat, note]) => {
    const chosen = byId[sp[k]] || null;
    let doer = chosen && inXI.has(chosen.id) ? chosen : null;
    if (!doer) {
      doer = k === 'captain'
        ? [...xi].sort((a, b) => b.p.stats.DIS + b.p.level - a.p.stats.DIS - a.p.level)[0]?.p
        : [...xi.filter(x => x.role !== 'GK')].sort((a, b) => b.p.stats[stat] - a.p.stats[stat])[0]?.p;
    }
    return { k, label, stat, note, chosen, doer, out: chosen && !inXI.has(chosen.id) };
  });
}

export function setPiecesPanel() {
  const { game, esc } = ctx;
  return `<section class="panel set-pieces-sum">
    <h2>Captain and set pieces</h2>
    ${jobTakers(game).map(j => `<div class="sp-line">
      <span class="sp-job">${j.label}</span>
      ${j.doer ? faceHTML(j.doer, 32) : ''}
      <span class="pinfo"><span class="pname">${j.doer ? esc(j.doer.name) : 'Nobody'}</span>
        <span class="small ${j.out ? 'injured' : 'muted'}">${j.out ? `${esc(j.chosen.name)} is not playing, so he takes over` : j.chosen ? 'Your choice' : 'Automatic'} · ${j.stat} ${j.doer?.stats[j.stat] ?? ''}</span></span>
    </div>`).join('')}
    <div class="row-buttons"><button class="btn" data-act="go-roles">Change</button></div>
  </section>`;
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
    chem: lineupChem(game.players, userLineup(game), game.bonds).value,
    lineup: userLineup(game),
    setPieces: { ...(game.setPieces || {}) },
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
  const myTeam = { name: me.name, kit: me.kit, players: mine, tactics: { ...pm.tactics }, lineup: pm.lineup || pickLineup(mine, pm.tactics.formation) };
  const oppTeam = { name: opp.name, kit: opp.kit, players: theirs, tactics: { ...opp.tactics }, lineup: pickLineup(theirs, opp.tactics.formation) };
  myTeam.chem = pm.chem ?? lineupChem(mine, myTeam.lineup, game.bonds).value;
  myTeam.setPieces = { ...(pm.setPieces || {}) };
  oppTeam.chem = lineupChem(theirs, oppTeam.lineup).value;
  const [home, away] = pm.userSide === 'home' ? [myTeam, oppTeam] : [oppTeam, myTeam];
  away.kit = awayKit(home.kit, away.kit);
  const homeClub = pm.userSide === 'home' ? me : opp;
  const match = createMatch({ home, away, seed: pm.seed, settings: pm.settings, text: data.commentary, crowd: pm.crowd ?? homeClub.arena.capacity, manual: pm.userSide });
  // Everything the manager did, at the step it was done.
  const applyChanges = step => pm.changes.filter(c => c.step === step).forEach(c => {
    if (c.patch) match.setTactics(pm.userSide, c.patch);
    if (c.sub) match.substitute(pm.userSide, ...c.sub);
    if (c.short) match.playShort(pm.userSide, c.short);
    if (c.roles) match.setRoles(pm.userSide, c.roles);
  });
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
        <div class="coach-wrap" id="coach" hidden></div>
        <aside class="lineup" id="lineup-away"></aside>
      </div>
      <footer class="match-controls" id="controls">
        ${seg('mentality', MENTALITIES, t.mentality)}
        ${seg('aggression', AGGRESSIONS, t.aggression)}
        <div class="row-buttons">
          <button class="btn small-btn ${live.paused ? 'paused' : ''}" data-act="match-pause" id="pause-btn">${live.paused ? 'Resume' : 'Pause'}</button>
          <button class="btn small-btn primary" data-act="coach-open">Team</button>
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
    <p class="small muted">Make changes with Team, or change mentality and aggression below, then send them back out.</p>
    <div class="row-buttons"><button class="btn" data-act="coach-open">Team</button><button class="btn primary" data-act="match-continue">Start second half</button></div></div>`;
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
  if (live.paused || live.waiting || live.coach) return;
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
  // One of yours is carried off: you pick who comes on.
  if (e.team === live.userSide && e.pid && live.match.pendingSubs(live.userSide).some(n => n.out === e.pid)) {
    openCoach(e.pid);
    return;
  }
  schedule(delayFor(e));
}

// ---------- the manager's decisions during a match ----------

function record(change) {
  const pm = ctx.game.pendingMatch;
  if (!pm) return;
  pm.changes.push({ step: live.steps, ...change });
  ctx.persist();
}

// injured: the id of a player who has just been carried off and needs replacing.
export function openCoach(injured = null) {
  if (!live || live.applied || live.match.done) return;
  clearTimeout(live.timer);
  live.timer = null;
  live.coach = { off: injured || live.coach?.off || null, on: null, injured, done: [] };
  drawCoach();
  const box = document.getElementById('coach');
  if (box) box.scrollTop = 0;
}

// The Team panel during a match looks like the Squad page: the pitch with the players in their
// positions on the left, the bench on the right. Tap a player on the pitch, then one on the bench,
// and make the change. On a computer you can also drag a bench player onto a player on the pitch,
// or drag one player on the pitch onto another to swap their positions.
function drawCoach() {
  const box = document.getElementById('coach');
  if (!box || !live.coach) return;
  const { esc } = ctx;
  const m = live.match, side = live.userSide, c = live.coach;
  const team = m[side];
  const byId = Object.fromEntries(team.players.map(p => [p.id, p]));
  const pending = m.pendingSubs(side);
  const on = m.onPitch(side);
  const bench = m.bench(side);
  const left = m.subsLeft(side);
  const cap = m.captain(side);
  const short = n => { const w = n.split(' '); return w.length > 1 && w[1] !== 'the' ? w[0] : n.length > 12 ? w[0] : n; };
  const ROW_Y = { GK: 88, DEF: 69, MID: 47, FWD: 24 };
  const rows = { GK: [], DEF: [], MID: [], FWD: [] };
  for (const x of on) if (byId[x.id]) (rows[x.role] || rows.MID).push(byId[x.id]);
  const tokens = Object.entries(rows).flatMap(([role, list]) => list.map((p, i) => {
    const span = { 1: 0, 2: 36, 3: 56, 4: 76, 5: 80 }[list.length] ?? 84;
    const x = list.length === 1 ? 50 : 50 - span / 2 + (span * i) / (list.length - 1);
    const tired = (p.condition ?? 100) < 60;
    return `<button class="ptoken ${c.off === p.id ? 'picked' : ''}" style="left:${x}%;top:${ROW_Y[role]}%" data-act="coach-pick" data-kind="off" data-id="${p.id}" data-drag="${p.id}" data-coach-off="${p.id}" title="${esc(p.name)} (${role}) · Condition ${p.condition ?? 100}%">
      ${faceHTML(p, 40)}<span class="ptoken-ovr ${ovrClass(overall(p))}">${overall(p)}</span>
      <span class="ptoken-name">${p.id === cap ? '<span class="capt">C</span> ' : ''}${esc(short(p.name))}</span>
      <span class="ptoken-cond ${tired ? 'low' : ''}"><span style="width:${p.condition ?? 100}%"></span></span></button>`;
  })).join('');
  const card = (p, kind, extra = '') => `<button class="prow panel coach-card ${c[kind] === p.id ? 'picked' : ''}" data-act="coach-pick" data-kind="${kind}" data-id="${p.id}" ${kind === 'on' ? `data-drag="${p.id}"` : ''}>
      ${faceHTML(p, 48)}<span class="ovr ${ovrClass(overall(p))}">${overall(p)}</span>
      <span class="pinfo"><span class="pname">${esc(p.name)}</span><span class="muted small">${ctx.raceName(p.race)} · ${p.pos}</span>${extra}</span>
      <span class="cond" title="Condition"><span style="width:${p.condition ?? 100}%"></span></span></button>`;
  const offP = c.off && byId[c.off];
  const offRole = offP && on.find(x => x.id === offP.id)?.role;
  const blockClose = c.injured && pending.some(n => n.out === c.injured);
  const step = !c.off ? 'Tap a player on the pitch to take him off or move him.'
    : !c.on ? `Now tap a player on the bench to bring on for ${esc(offP.name)}.`
    : `${esc(byId[c.on].name)} comes on for ${esc(offP.name)}. Make the change?`;
  box.innerHTML = `<div class="panel coach coach-team">
    <div class="coach-head">
      <h2>${c.injured ? 'Injury: pick a replacement' : 'Team'}</h2>
      <p class="small muted">${m.minute}' · ${left} ${left === 1 ? 'substitution' : 'substitutions'} left · The match is paused while you decide.</p>
      ${c.done.map(t => `<p class="small good">${esc(t)}</p>`).join('')}
    </div>
    <div class="coach-grid">
      <div class="coach-pitch">
        <div class="pitch-v">${tokens}</div>
        <div class="coach-form">
          <label>Formation <select data-coach-formation="1">${Object.keys(FORMATIONS).map(f => `<option ${f === team.tactics.formation ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
          <label>Tempo <select data-coach-tempo="1">${TEMPOS.map(t => `<option ${t === team.tactics.tempo ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        </div>
      </div>
      <div class="coach-side">
        <p class="pick-hint">${step}</p>
        ${offP && !pending.some(n => n.out === offP.id) ? `<div class="coach-move"><span class="small muted">Move ${esc(short(offP.name))} to</span>
          ${['GK', 'DEF', 'MID', 'FWD'].map(r => `<button class="btn small-btn ${r === offRole ? 'on' : ''}" data-act="coach-move" data-role="${r}" ${r === offRole ? 'disabled' : ''}>${r}</button>`).join('')}</div>` : ''}
        ${pending.length ? `<h3>Carried off</h3><div class="coach-list">${pending.map(n => card(byId[n.out], 'off', `<span class="small injured">Injured · played ${n.role}</span>`)).join('')}</div>` : ''}
        <h3>Bench <span class="muted small">${bench.length}</span></h3>
        <div class="coach-list">${bench.length ? bench.map(id => card(byId[id], 'on')).join('') : '<p class="muted small">Nobody left on the bench.</p>'}</div>
        <div class="row-buttons">
          ${blockClose ? '<button class="btn danger" data-act="coach-short">Play on a man short</button>' : ''}
          <button class="btn" data-act="coach-sub" ${c.off && c.on && left > 0 ? '' : 'disabled'}>Make the change</button>
          <button class="btn primary" data-act="coach-close" ${blockClose ? 'disabled' : ''}>Back to the match</button>
        </div>
        <p class="small muted">On a computer you can also drag a bench player onto the pitch, or drag one player on the pitch onto another to swap their places. A new formation moves everyone to the best places for it.</p>
      </div>
    </div>
  </div>`;
  box.hidden = false;
  hydrate(box);
}

// Dropped on a player on the pitch: a bench player comes on for him, a pitch player swaps places with him.
export function coachDrop(dragId, offId) {
  const c = live?.coach;
  if (!c || dragId === offId) return;
  const m = live.match, side = live.userSide;
  if (m.bench(side).includes(dragId)) {
    if (m.subsLeft(side) <= 0) return;
    c.off = offId; c.on = dragId;
    coachSub();
    return;
  }
  const on = m.onPitch(side);
  const a = on.find(x => x.id === dragId), b = on.find(x => x.id === offId);
  if (!a || !b || a.role === b.role) return;
  const roles = [[a.id, b.role], [b.id, a.role]];
  m.setRoles(side, roles);
  record({ roles });
  c.off = null;
  drawCoach();
  drawLineups();
}

export function coachMove(role) {
  const c = live?.coach;
  if (!c?.off) return;
  const id = c.off;
  c.off = null;
  coachRole(id, role);
}

export function coachPick(kind, id) {
  if (!live?.coach) return;
  live.coach[kind] = live.coach[kind] === id ? null : id;
  drawCoach();
}

export function coachSub() {
  const c = live?.coach;
  if (!c?.off || !c.on) return;
  const m = live.match, side = live.userSide;
  const pending = m.pendingSubs(side).find(n => n.out === c.off);
  const role = pending?.role || m.onPitch(side).find(x => x.id === c.off)?.role;
  const evs = m.substitute(side, c.off, c.on, role);
  if (!evs.length) return;
  record({ sub: [c.off, c.on, role] });
  live.queue.push(...evs);
  const byId = Object.fromEntries(m[side].players.map(p => [p.id, p]));
  c.done.push(`${byId[c.on].name} comes on for ${byId[c.off].name}.`);
  c.off = null; c.on = null;
  drawCoach();
}

export function coachShort() {
  const c = live?.coach;
  if (!c?.injured) return;
  live.match.playShort(live.userSide, c.injured);
  record({ short: c.injured });
  c.done.push('You play on a man short.');
  c.injured = null; c.off = null;
  drawCoach();
}

export function coachRole(id, role) {
  if (!live?.coach) return;
  live.match.setRoles(live.userSide, [[id, role]]);
  record({ roles: [[id, role]] });
  drawCoach();
  drawLineups();
}

export function coachFormation(formation) {
  if (!live?.coach) return;
  const m = live.match, side = live.userSide;
  setTactic('formation', formation);
  const byId = Object.fromEntries(m[side].players.map(p => [p.id, p]));
  const players = m.onPitch(side).map(x => byId[x.id]).map(p => ({ ...p, injury: null, suspended: false }));
  const roles = pickLineup(players, formation).xi.map(x => [x.id, x.role]);
  m.setRoles(side, roles);
  record({ roles });
  drawCoach();
  drawLineups();
}

export function coachTempo(tempo) { setTactic('tempo', tempo); drawLineups(); }

export function closeCoach() {
  if (!live?.coach) return;
  if (live.coach.injured && live.match.pendingSubs(live.userSide).some(n => n.out === live.coach.injured)) return;
  live.coach = null;
  const box = document.getElementById('coach');
  if (box) { box.hidden = true; box.innerHTML = ''; }
  // Players moved: refresh the line-up beside the feed.
  if (live.lineups) {
    for (const x of live.match.onPitch(live.userSide)) {
      const row = live.lineups[live.userSide].find(r => r.id === x.id && !r.off);
      if (row) row.role = x.role;
    }
    drawLineups();
  }
  if (!live.paused && !live.waiting) schedule(400);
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
      <span class="role">${r.role}</span>${live.lineups[side].byId[r.id] ? faceHTML(live.lineups[side].byId[r.id], 32) : ''}<span class="lname">${ctx.esc(r.name)}${r.id === m.captain(side) ? ' <span class="capt" title="Captain">C</span>' : ''}</span>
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
  // Left while a player waited to be replaced: ask again.
  const waitingSub = live.match.pendingSubs(live.userSide)[0];
  if (waitingSub) { openCoach(waitingSub.out); return; }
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
  live.coach = null;
  const cb = document.getElementById('coach');
  if (cb) { cb.hidden = true; cb.innerHTML = ''; }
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
  // Full time: one big button in the middle, right under the picture. The bottom bar goes away.
  const c = document.getElementById('controls');
  if (c) c.hidden = true;
  const center = document.querySelector('.match-center');
  if (center && !document.getElementById('final-cta')) {
    const m = live.match;
    const div = document.createElement('div');
    div.className = 'final-cta';
    div.id = 'final-cta';
    div.innerHTML = `<span class="final-label">Full time · ${ctx.esc(m.home.name)} ${m.home.score} - ${m.away.score} ${ctx.esc(m.away.name)}</span>
      <button class="btn primary kickoff-big" data-go="report">Match report</button>`;
    center.querySelector('.stage-wrap')?.after(div);
  }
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
