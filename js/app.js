import { STATS, STAT_NAMES, POSITIONS, POS_NAMES, rng, overall, makeSquad, villageName, clubName } from './gen.js';
import { loadSettings, saveSettings, loadGame, saveGame, deleteGame, fmtDateTime, isValidSave } from './state.js';
import { ghLoad, ghSave } from './github.js';
import { createLeague, startNewSeason, userFixture, table, ROUNDS, ordinal, hasPlayed, awayKit, club as getClub } from './league.js';
import { initMatchday, DEFAULT_TACTICS, screenPrematch, screenMatch, screenReport, kickoff, setTactic, setSegment, cycleSpeed, skipMatch, leaveMatch, hasPending, resetLive, continueMatch, togglePause } from './matchday.js';

const VERSION = '0.3.1';
const data = {};
let game = loadGame();
let settings = loadSettings();
const $app = document.getElementById('app');

const KITS = [
  { id: 'mud', name: 'Mud Brown', color: '#7a5a3a' },
  { id: 'blood', name: 'Blood Red', color: '#a8261e' },
  { id: 'moss', name: 'Moss Green', color: '#4f6b2f' },
  { id: 'ash', name: 'Ash Grey', color: '#8a8a80' },
  { id: 'night', name: 'Night Blue', color: '#2e3f66' },
  { id: 'bone', name: 'Bone White', color: '#d9cfb4' }
];

// ---------- helpers ----------

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kitColor = id => (KITS.find(k => k.id === id) || KITS[0]).color;
const raceName = id => data.raceById[id]?.name || id;
const go = path => { location.hash = '#/' + path; };
const persist = () => { if (game) saveGame(game); };

// Older saves get any fields added in later versions.
function migrate(g) {
  if (!g) return g;
  g.tactics = { ...DEFAULT_TACTICS, ...(g.tactics || {}) };
  g.matchCount = g.matchCount || 0;
  if (!g.league) {
    // Saves from before the league: drop any friendly in progress and start the league.
    delete g.opponent;
    delete g.pendingMatch;
    createLeague(g, data, KITS);
    g.news.push({ week: 1, text: `The ${g.league.name} is finally ready. Friendlies are over. From now on, every point counts.` });
  }
  return g;
}

async function loadData() {
  const [races, traits, names, commentary] = await Promise.all(
    ['races', 'traits', 'names', 'commentary'].map(n => fetch(`data/${n}.json`).then(r => r.json()))
  );
  Object.assign(data, { races, traits, names, commentary, raceById: Object.fromEntries(races.map(r => [r.id, r])) });
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3200);
}

function confirmBox(title, text, okLabel = 'Yes', danger = false) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `
      <div class="modal panel">
        <h2>${esc(title)}</h2>
        <p>${esc(text)}</p>
        <div class="row-buttons">
          <button class="btn" data-x="no">Cancel</button>
          <button class="btn ${danger ? 'danger' : 'primary'}" data-x="yes">${esc(okLabel)}</button>
        </div>
      </div>`;
    wrap.addEventListener('click', e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (!x) return;
      wrap.remove();
      resolve(x === 'yes');
    });
    document.body.appendChild(wrap);
  });
}

// Small pixel icons drawn with rects (no emojis).
const ICONS = {
  hub: '<svg viewBox="0 0 16 16" class="ico"><rect x="7" y="1" width="2" height="2"/><rect x="5" y="3" width="6" height="2"/><rect x="3" y="5" width="10" height="2"/><rect x="3" y="7" width="10" height="8"/><rect x="7" y="10" width="2" height="5" class="cut"/></svg>',
  squad: '<svg viewBox="0 0 16 16" class="ico"><rect x="2" y="2" width="4" height="2"/><rect x="10" y="2" width="4" height="2"/><rect x="1" y="4" width="14" height="3"/><rect x="4" y="7" width="8" height="8"/></svg>',
  settings: '<svg viewBox="0 0 16 16" class="ico"><rect x="7" y="1" width="2" height="3"/><rect x="7" y="12" width="2" height="3"/><rect x="1" y="7" width="3" height="2"/><rect x="12" y="7" width="3" height="2"/><rect x="4" y="4" width="8" height="8"/><rect x="7" y="7" width="2" height="2" class="cut"/></svg>',
  league: '<svg viewBox="0 0 16 16" class="ico"><rect x="3" y="2" width="10" height="6"/><rect x="1" y="3" width="2" height="3"/><rect x="13" y="3" width="2" height="3"/><rect x="5" y="8" width="6" height="2"/><rect x="7" y="10" width="2" height="2"/><rect x="4" y="12" width="8" height="3"/></svg>',
  calendar: '<svg viewBox="0 0 16 16" class="ico"><rect x="4" y="1" width="2" height="3"/><rect x="10" y="1" width="2" height="3"/><rect x="1" y="3" width="14" height="12"/><rect x="3" y="7" width="10" height="6" class="cut"/><rect x="4" y="8" width="2" height="2"/><rect x="7" y="8" width="2" height="2"/><rect x="10" y="8" width="2" height="2"/><rect x="4" y="11" width="2" height="1"/></svg>',
  menu: '<svg viewBox="0 0 16 16" class="ico"><rect x="3" y="1" width="9" height="14"/><rect x="5" y="3" width="5" height="10" class="cut"/><rect x="8" y="8" width="1" height="1"/></svg>'
};

const shirt = color => `<svg viewBox="0 0 16 16" class="shirt"><rect x="2" y="2" width="4" height="2" fill="${color}"/><rect x="10" y="2" width="4" height="2" fill="${color}"/><rect x="1" y="4" width="14" height="3" fill="${color}"/><rect x="4" y="7" width="8" height="8" fill="${color}"/><rect x="6" y="2" width="4" height="1" fill="#1c1610"/></svg>`;

function layout(content, active) {
  const c = game.club;
  return `
    <header class="topbar">
      <div class="club">${shirt(kitColor(c.kit))}<div><div class="club-name">${esc(c.name)}</div>
      <div class="muted small">Season ${game.season} · Week ${game.week}</div></div></div>
      <div class="gold"><span class="coin"></span>${game.gold.toLocaleString('en-US')}</div>
    </header>
    <main class="screen">${content}</main>
    <nav class="bottomnav">
      ${[['hub', 'Hub'], ['squad', 'Squad'], ['league', 'League'], ['calendar', 'Calendar'], ['settings', 'Settings'], ['', 'Menu']].map(([p, l]) =>
        `<button data-go="${p}" class="${active === p ? 'active' : ''}">${ICONS[p || 'menu']}<span>${l}</span></button>`).join('')}
    </nav>`;
}

// ---------- screens ----------

function screenTitle() {
  return `
    <div class="title-screen">
      <div class="logo">
        <div class="logo-small">A Tale of</div>
        <div class="logo-big">Mud and Glory</div>
        <div class="logo-sub">A fantasy football manager</div>
      </div>
      <div class="menu">
        ${game ? `<button class="btn primary" data-go="${game.pendingMatch ? 'match' : 'hub'}">${game.pendingMatch ? 'Resume match' : 'Continue'}</button>
          <div class="muted small center">${esc(game.club.name)} · Season ${game.season}, Week ${game.week}<br>Saved ${fmtDateTime(game.savedAt)}</div>` : ''}
        <button class="btn ${game ? '' : 'primary'}" data-go="new">New Game</button>
        <button class="btn" data-act="gh-load">Load from GitHub</button>
        <button class="btn" data-go="settings">Settings</button>
      </div>
      <div class="muted small version">v${VERSION}</div>
    </div>`;
}

let draft = null;
function newDraft() {
  const r = rng(Date.now() >>> 0);
  const v = villageName(r);
  return { manager: draft?.manager || '', village: v, club: clubName(r, v), kit: draft?.kit || 'mud' };
}

function screenNew() {
  draft = draft || newDraft();
  return `
    <div class="narrow">
      <h1>New Game</h1>
      <p class="muted">A village club with no money, no pitch worth the name and no hope. It is yours now.</p>
      <form id="new-form" class="panel form">
        <label>Your name<input name="manager" maxlength="30" required value="${esc(draft.manager)}" placeholder="Manager name"></label>
        <label>Village<input name="village" maxlength="24" required value="${esc(draft.village)}"></label>
        <label>Club name<input name="club" maxlength="32" required value="${esc(draft.club)}"></label>
        <button type="button" class="btn small-btn" data-act="reroll">Roll new names</button>
        <fieldset class="kits"><legend>Kit colour</legend>
          ${KITS.map(k => `<label class="kit"><input type="radio" name="kit" value="${k.id}" ${draft.kit === k.id ? 'checked' : ''}>
            ${shirt(k.color)}<span>${k.name}</span></label>`).join('')}
        </fieldset>
        <div class="row-buttons">
          <button type="button" class="btn" data-go="">Back</button>
          <button type="submit" class="btn primary">Take the job</button>
        </div>
      </form>
    </div>`;
}

function readDraft() {
  const f = document.getElementById('new-form');
  if (!f) return;
  const fd = new FormData(f);
  draft = { manager: fd.get('manager'), village: fd.get('village'), club: fd.get('club'), kit: fd.get('kit') || 'mud' };
}

async function createGame() {
  readDraft();
  if (game && !(await confirmBox('Start over?', 'Your current save in this browser will be replaced. A save on GitHub stays until you save over it.', 'Start new game', true))) return;
  const seed = Date.now() >>> 0;
  const r = rng(seed);
  const players = makeSquad(r, data);
  const today = new Date().toISOString();
  game = {
    version: 1,
    seed,
    createdAt: today,
    manager: draft.manager.trim(),
    club: { name: draft.club.trim(), village: draft.village.trim(), kit: draft.kit, arena: { level: 1, name: 'Mud Field', capacity: 50 } },
    season: 1,
    week: 1,
    gold: 2000,
    nextId: players.length + 1,
    players,
    tactics: { ...DEFAULT_TACTICS },
    matchCount: 0,
    news: [
      { week: 1, text: `The board of ${draft.club.trim()} has handed you the keys to the Mud Field. They also handed you a shovel.` },
      { week: 1, text: `Welcome, ${draft.manager.trim()}. Your predecessor was trampled by a cow during training. The cow has not been punished.` },
      { week: 1, text: 'The squad is small, cheap and mostly sober. Mostly.' }
    ]
  };
  createLeague(game, data, KITS);
  game.news.push({ week: 1, text: `${game.club.name} have been entered into the ${game.league.name}. Seven other clubs, fourteen rounds, no mercy.` });
  draft = null;
  resetLive();
  persist();
  go('hub');
}

function squadStats() {
  const ps = game.players;
  const avg = Math.round(ps.reduce((s, p) => s + overall(p), 0) / ps.length);
  const wages = ps.reduce((s, p) => s + p.contract.wage, 0);
  const races = {};
  ps.forEach(p => { races[p.race] = (races[p.race] || 0) + 1; });
  return { avg, wages, races };
}

function nextMatchCard() {
  const reportBtn = game.lastReport ? '<button class="btn small-btn" data-go="report">Last match report</button>' : '';
  if (game.seasonOver) {
    const ls = game.lastSeason || {};
    return `<h2>Season ${game.season} is over</h2>
      <p>You finished <strong>${ordinal(ls.position)}</strong> with ${ls.points} points. ${ls.position === 1 ? 'Champions!' : `Champions: ${esc(ls.champion)}.`}</p>
      <div class="row-buttons">${reportBtn}<button class="btn" data-go="league">Final table</button>
      <button class="btn primary" data-act="new-season">Start season ${game.season + 1}</button></div>`;
  }
  const info = userFixture(game);
  if (!info) return '<p class="muted">No match scheduled.</p>';
  const { opp, userSide } = info;
  return `<h2>Next match</h2>
    <div class="next-match">${shirt(kitColor(userSide === 'home' ? awayKit(game.club.kit, opp.kit) : opp.kit))}<div><strong>${userSide === 'home' ? 'Home' : 'Away'} vs ${esc(opp.name)}</strong>
      <div class="muted small">${esc(game.league.name)}, round ${game.league.round + 1} of ${ROUNDS}.${hasPlayed(game) ? ` They are ${ordinal(table(game).findIndex(r => r.id === opp.id) + 1)}.` : ''}</div></div></div>
    <div class="row-buttons">${reportBtn}
      ${game.pendingMatch
        ? '<button class="btn primary" data-go="match">Resume match</button>'
        : '<button class="btn primary" data-go="prematch">Prepare match</button>'}
    </div>`;
}

let leagueTab = 'table';
function screenLeague() {
  const l = game.league;
  const t = table(game);
  const name = id => esc(getClub(game, id).name);
  const tableHtml = `
    <table class="ltable">
      <thead><tr><th>#</th><th class="lclub">Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th class="wide">GF</th><th class="wide">GA</th><th>GD</th><th>Pts</th></tr></thead>
      <tbody>${t.map((r, i) => `<tr class="${r.id === 'user' ? 'me' : ''} ${i < 2 ? 'promo' : ''}">
        <td>${i + 1}</td><td class="lclub">${shirt(kitColor(r.kit))}<span>${esc(r.name)}</span></td>
        <td>${r.p}</td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td class="wide">${r.gf}</td><td class="wide">${r.ga}</td>
        <td>${r.gd > 0 ? '+' : ''}${r.gd}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody>
    </table>
    <p class="small muted">The top two will be promoted once the Shire League exists.</p>`;
  const fixturesHtml = l.fixtures.map((round, i) => `
    <div class="round ${i === l.round && !game.seasonOver ? 'current' : ''}">
      <h3>Round ${i + 1}${i === l.round && !game.seasonOver ? ' <span class="muted small">next</span>' : ''}</h3>
      ${round.map(f => {
        const res = l.results.find(x => x.round === i && x.h === f.h && x.a === f.a);
        const mine = f.h === 'user' || f.a === 'user';
        return `<div class="res-row ${mine ? 'me' : ''}"><span class="rh">${name(f.h)}</span><span class="rs">${res ? `${res.hs} - ${res.as}` : 'vs'}</span><span class="ra">${name(f.a)}</span></div>`;
      }).join('')}
    </div>`).join('');
  return layout(`
    <h1>${esc(l.name)}</h1>
    <p class="muted small">Season ${game.season} · ${game.seasonOver ? 'Finished' : `Round ${l.round + 1} of ${ROUNDS}`}</p>
    <div class="seg tabs mobile-only">
      <button class="${leagueTab === 'table' ? 'on' : ''}" data-act="league-tab" data-tab="table">Table</button>
      <button class="${leagueTab === 'fixtures' ? 'on' : ''}" data-act="league-tab" data-tab="fixtures">Fixtures</button>
    </div>
    <div class="league-panels">
      <section class="panel ${leagueTab === 'table' ? 'tab-on' : 'tab-off'}"><h2 class="desk-only">Table</h2>${tableHtml}</section>
      <section class="panel ${leagueTab === 'fixtures' ? 'tab-on' : 'tab-off'}"><h2 class="desk-only">Fixtures</h2><div class="fixtures-scroll">${fixturesHtml}</div></section>
    </div>`, 'league');
}

// ---------- calendar ----------

function calendarWeeks() {
  const l = game.league;
  const weeks = [];
  for (let i = 0; i < ROUNDS; i++) {
    const fx = l.fixtures[i].find(f => f.h === 'user' || f.a === 'user');
    const side = fx.h === 'user' ? 'home' : 'away';
    const opp = getClub(game, side === 'home' ? fx.a : fx.h);
    const res = l.results.find(x => x.round === i && x.h === fx.h && x.a === fx.a);
    weeks.push({ week: i + 1, side, opp, res, events: [] });
  }
  const end = { week: ROUNDS + 1, end: true, events: [] };
  weeks.push(end);
  weeks[0].events.push({ text: `Season ${game.season} kicks off` });
  weeks[ROUNDS / 2].events.push({ text: 'Second half of the season: return fixtures begin' });
  end.events.push({ text: 'Season ends. Final table and champions.' });
  if (!game.seasonOver) {
    for (const p of game.players) {
      const back = (n, what) => {
        const w = game.week + n;
        if (w <= ROUNDS) weeks[w - 1].events.push({ text: `${p.name} back from ${what}`, kind: 'back' });
        else end.events.push({ text: `${p.name} misses the rest of the season (${what})`, kind: 'out' });
      };
      if (p.injury) back(p.injury.weeks, p.injury.name.toLowerCase());
      if (p.suspended) back(p.suspended, 'suspension');
    }
  }
  return weeks;
}

function weekCard(w, compact = false) {
  const current = !game.seasonOver && w.week === game.week;
  const past = game.seasonOver ? !w.end : w.week < game.week;
  let match = '';
  if (w.opp) {
    let result = '';
    if (w.res) {
      const [mine, theirs] = w.side === 'home' ? [w.res.hs, w.res.as] : [w.res.as, w.res.hs];
      const wdl = mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
      result = `<span class="wdl ${wdl}">${wdl}</span><span class="cal-score">${mine} - ${theirs}</span>`;
    }
    const kit = w.side === 'home' ? awayKit(game.club.kit, w.opp.kit) : w.opp.kit;
    match = `<div class="cal-match">${shirt(kitColor(kit))}<div class="cal-opp"><span class="muted small">${w.side === 'home' ? 'Home vs' : 'Away at'}</span><span>${esc(w.opp.name)}</span></div>${result}</div>`;
  }
  const events = w.events.map(e => `<li class="${e.kind || ''}">${esc(e.text)}</li>`).join('');
  return `<div class="cal-week ${current ? 'current' : ''} ${past ? 'past' : ''} ${w.end ? 'end' : ''}">
    <div class="cal-head"><span>${w.end ? 'End of season' : `Week ${w.week}`}</span>${current ? '<span class="cal-now">This week</span>' : ''}${!w.end && !compact ? `<span class="muted small">Round ${w.week}</span>` : ''}</div>
    ${match}
    ${events ? `<ul class="cal-events">${events}</ul>` : ''}
  </div>`;
}

function screenCalendar() {
  return layout(`
    <h1>Calendar</h1>
    <p class="muted small">Season ${game.season} · ${esc(game.league.name)}</p>
    <div class="cal-grid">${calendarWeeks().map(w => weekCard(w)).join('')}</div>`, 'calendar');
}

function screenHub() {
  const s = squadStats();
  const a = game.club.arena;
  const raceList = Object.entries(s.races).sort((x, y) => y[1] - x[1])
    .map(([id, n]) => `${n} ${n === 1 ? raceName(id) : data.raceById[id].plural}`).join(', ');
  const upcoming = calendarWeeks().filter(w => game.seasonOver ? w.end : w.week >= game.week).slice(0, 3);
  const t = table(game);
  return layout(`
    <div class="dash">
      <section class="panel d-next">${nextMatchCard()}</section>
      <section class="panel d-cal">
        <h2>Coming up</h2>
        <div class="cal-mini">${upcoming.map(w => weekCard(w, true)).join('')}</div>
        <button class="btn small-btn" data-go="calendar">Full calendar</button>
      </section>
      <section class="panel d-club">
        <h2>Club</h2>
        <dl class="facts">
          <dt>Manager</dt><dd>${esc(game.manager)}</dd>
          <dt>Village</dt><dd>${esc(game.club.village)}</dd>
          <dt>Arena</dt><dd>${esc(a.name)} (${a.capacity} spectators)</dd>
          <dt>League</dt><dd>${esc(game.league.name)}${hasPlayed(game) ? `, ${ordinal(t.findIndex(r => r.id === 'user') + 1)}` : ''}</dd>
        </dl>
      </section>
      <section class="panel d-squad">
        <h2>Squad</h2>
        <dl class="facts">
          <dt>Players</dt><dd>${game.players.length}</dd>
          <dt>Average rating</dt><dd>${s.avg}</dd>
          <dt>Injured</dt><dd>${game.players.filter(p => p.injury).length}</dd>
          <dt>Suspended</dt><dd>${game.players.filter(p => p.suspended).length}</dd>
          <dt>Wages</dt><dd>${s.wages} gold / week</dd>
        </dl>
        <p class="small muted">${esc(raceList)}</p>
        <button class="btn small-btn" data-go="squad">View squad</button>
      </section>
      <section class="panel d-table">
        <h2>${esc(game.league.name)}</h2>
        <table class="ltable mini"><tbody>${t.map((r, i) => `<tr class="${r.id === 'user' ? 'me' : ''}"><td>${i + 1}</td><td class="lclub">${shirt(kitColor(r.kit))}<span>${esc(r.name)}</span></td><td>${r.p}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody></table>
        <button class="btn small-btn" data-go="league">Full table</button>
      </section>
      <section class="panel d-news">
        <h2>News</h2>
        <ul class="news">${game.news.slice(-12).reverse().map(n => `<li><span class="muted small">Week ${n.week}</span> ${esc(n.text)}</li>`).join('')}</ul>
      </section>
    </div>`, 'hub');
}

const ovrClass = v => v >= 13 ? 'hi' : v >= 8 ? 'mid' : 'lo';

function screenSquad() {
  const groups = POSITIONS.map(pos => {
    const list = game.players.filter(p => p.pos === pos).sort((a, b) => overall(b) - overall(a));
    return `<div class="squad-group">
      <h2 class="group-title">${POS_NAMES[pos]} <span class="muted small">${list.length}</span></h2>
      <div class="plist">
        ${list.map(p => `
          <button class="prow panel" data-go="player/${p.id}">
            <span class="ovr ${ovrClass(overall(p))}">${overall(p)}</span>
            <span class="pinfo"><span class="pname">${esc(p.name)}</span>
              <span class="muted small">${raceName(p.race)} · ${p.pos} · Age ${p.age}</span>
              ${p.injury ? `<span class="small injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span>` : ''}
              ${p.suspended ? `<span class="small injured">Suspended, ${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'}</span>` : ''}</span>
            <span class="cond" title="Condition"><span style="width:${p.condition}%"></span></span>
          </button>`).join('')}
      </div></div>`;
  }).join('');
  return layout(`<h1>Squad</h1><div class="squad-groups">${groups}</div>`, 'squad');
}

function statBar(k, v) {
  return `<div class="stat"><span class="stat-key" title="${STAT_NAMES[k]}">${k}</span>
    <span class="bar"><span class="fill ${ovrClass(v)}" style="width:${v * 5}%"></span></span>
    <span class="stat-val">${v}</span></div>`;
}

function screenPlayer(id) {
  const p = game.players.find(x => x.id === id);
  if (!p) return layout('<p>Player not found.</p>', 'squad');
  const race = data.raceById[p.race];
  return layout(`
    <button class="btn small-btn" data-go="squad">Back to squad</button>
    <section class="panel player-head">
      <span class="ovr big ${ovrClass(overall(p))}">${overall(p)}</span>
      <div>
        <h1>${esc(p.name)}</h1>
        <div class="muted">${race.name} · ${p.pos} · Age ${p.age} · Level ${p.level}</div>
      </div>
    </section>
    <section class="grid2">
      <div class="panel">
        <h2>Stats</h2>
        ${STATS.map(k => statBar(k, p.stats[k])).join('')}
      </div>
      <div>
        <div class="panel">
          <h2>Traits</h2>
          ${p.traits.map(t => `<div class="trait"><strong>${esc(data.traits[t].name)}</strong><div class="small muted">${esc(data.traits[t].desc)}</div></div>`).join('')}
        </div>
        <div class="panel">
          <h2>Status</h2>
          <dl class="facts">
            <dt>Condition</dt><dd>${p.condition}%</dd>
            <dt>Morale</dt><dd>${p.morale}%</dd>
            <dt>Injury</dt><dd>${p.injury ? `<span class="injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span>` : 'None'}</dd>
            <dt>Suspension</dt><dd>${p.suspended ? `<span class="injured">${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'}</span>` : 'None'}</dd>
            <dt>Yellow cards</dt><dd>${p.seasonYellows || 0} this season</dd>
            <dt>XP</dt><dd>${p.xp}</dd>
          </dl>
        </div>
        <div class="panel">
          <h2>Contract</h2>
          <dl class="facts">
            <dt>Wage</dt><dd>${p.contract.wage} gold / week</dd>
            <dt>Length</dt><dd>${p.contract.seasons} ${p.contract.seasons === 1 ? 'season' : 'seasons'}</dd>
          </dl>
        </div>
      </div>
    </section>`, 'squad');
}

function screenSettings() {
  const g = settings.gh;
  const body = `
    <h1>Settings</h1>
    <div class="settings-grid">
    <section class="panel form">
      <h2>Gameplay</h2>
      <label class="toggle"><input type="checkbox" data-set="gore" ${settings.gore ? 'checked' : ''}><span></span>Blood and gore</label>
      <label class="toggle"><input type="checkbox" data-set="deaths" ${settings.deaths ? 'checked' : ''}><span></span>Players can die on the pitch</label>
      <label>Match speed
        <select data-set="speed">
          ${['slow', 'normal', 'fast'].map(s => `<option value="${s}" ${settings.speed === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}
        </select>
      </label>
    </section>
    <section class="panel form">
      <h2>GitHub save</h2>
      <p class="small muted">The game is always saved in this browser. With a GitHub token it can also be saved to a file in your repo, so you can continue on another device.</p>
      <label>Owner<input data-gh="owner" value="${esc(g.owner)}"></label>
      <label>Repo<input data-gh="repo" value="${esc(g.repo)}"></label>
      <label>File path<input data-gh="path" value="${esc(g.path)}"></label>
      <label>Token<input data-gh="token" type="password" value="${esc(g.token)}" placeholder="github_pat_..." autocomplete="off"></label>
      <div class="row-buttons">
        <button class="btn" data-act="gh-load">Load from GitHub</button>
        <button class="btn primary" data-act="gh-save" ${game ? '' : 'disabled'}>Save to GitHub</button>
      </div>
      ${game ? `<p class="small muted">Last saved in this browser: ${fmtDateTime(game.savedAt)}</p>` : ''}
    </section>
    <section class="panel form">
      <h2>Backup</h2>
      <div class="row-buttons">
        <button class="btn" data-act="export" ${game ? '' : 'disabled'}>Export save file</button>
        <label class="btn file-btn">Import save file<input type="file" accept=".json,application/json" data-act-change="import"></label>
      </div>
    </section>
    ${game ? `<section class="panel form">
      <h2>Danger zone</h2>
      <button class="btn danger" data-act="delete">Delete save in this browser</button>
    </section>` : ''}
    </div>
    <p class="muted small center">A Tale of Mud and Glory v${VERSION}</p>`;
  return game ? layout(body, 'settings') : `<div class="narrow"><button class="btn small-btn" data-go="">Back</button>${body}</div>`;
}

// ---------- actions ----------

function needToken() {
  if (settings.gh.token) return false;
  toast('Add your GitHub token in Settings first.', 'bad');
  if (!location.hash.startsWith('#/settings')) go('settings');
  return true;
}

const actions = {
  kickoff() { kickoff(); },
  'league-tab'(btn) { leagueTab = btn.dataset.tab; render(); },
  'new-season'() {
    if (!game.seasonOver) return;
    startNewSeason(game, data, KITS);
    persist();
    render();
  },
  'match-speed'() { cycleSpeed(); },
  'match-skip'() { skipMatch(); },
  'match-continue'() { continueMatch(); },
  'match-pause'() { togglePause(); },
  reroll() {
    readDraft();
    const r = rng(Date.now() >>> 0);
    draft.village = villageName(r);
    draft.club = clubName(r, draft.village);
    render();
  },
  async 'gh-save'(btn) {
    if (!game || needToken()) return;
    btn.disabled = true;
    try { await ghSave(settings.gh, game); toast('Saved to GitHub.', 'good'); }
    catch (e) { toast(e.message, 'bad'); }
    btn.disabled = false;
  },
  async 'gh-load'(btn) {
    if (needToken()) return;
    btn.disabled = true;
    try {
      const g = await ghLoad(settings.gh);
      if (!g) { toast('No save file found on GitHub yet.', 'bad'); }
      else if (!isValidSave(g)) { toast('The file on GitHub is not a valid save.', 'bad'); }
      else if (!game || await confirmBox('Load from GitHub?', `This replaces the save in this browser with ${g.club.name}, season ${g.season}, week ${g.week}.`, 'Load')) {
        resetLive(); game = migrate(g); saveGame(game); toast('Loaded from GitHub.', 'good'); go('hub');
      }
    } catch (e) { toast(e.message, 'bad'); }
    btn.disabled = false;
  },
  export() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const name = `mud-and-glory-save-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(game, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  async delete() {
    if (await confirmBox('Delete save?', 'This removes the game from this browser. It cannot be undone. A save on GitHub is not affected.', 'Delete', true)) {
      resetLive(); deleteGame(); game = null; toast('Save deleted.'); go('');
    }
  }
};

async function importFile(input) {
  const file = input.files[0];
  if (!file) return;
  try {
    const g = JSON.parse(await file.text());
    if (!isValidSave(g)) throw new Error();
    if (!game || await confirmBox('Import save?', `This replaces the save in this browser with ${g.club.name}, season ${g.season}, week ${g.week}.`, 'Import')) {
      resetLive(); game = migrate(g); saveGame(game); toast('Save imported.', 'good'); go('hub');
    }
  } catch { toast('That file is not a valid save.', 'bad'); }
  input.value = '';
}

document.addEventListener('click', e => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) { if (location.hash.startsWith('#/new')) readDraft(); go(goEl.dataset.go); return; }
  const seg = e.target.closest('[data-segval]');
  if (seg) { setSegment(seg.closest('[data-seg]').dataset.seg, seg.dataset.segval); return; }
  const act = e.target.closest('[data-act]');
  if (act && actions[act.dataset.act]) actions[act.dataset.act](act);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.tac) {
    setTactic(t.dataset.tac, t.value);
    render();
  } else if (t.dataset.set) {
    settings[t.dataset.set] = t.type === 'checkbox' ? t.checked : t.value;
    saveSettings(settings);
  } else if (t.dataset.gh) {
    settings.gh[t.dataset.gh] = t.value.trim();
    saveSettings(settings);
    toast('Saved.');
  } else if (t.dataset.actChange === 'import') {
    importFile(t);
  }
});

document.addEventListener('submit', e => {
  if (e.target.id === 'new-form') { e.preventDefault(); createGame(); }
});

// ---------- router ----------

function render() {
  const [path, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const needsGame = ['hub', 'squad', 'player', 'prematch', 'match', 'report', 'league', 'calendar'].includes(path);
  if (needsGame && !game) { go(''); return; }
  if (path !== 'match') leaveMatch();
  const screens = {
    '': screenTitle, new: screenNew, hub: screenHub, squad: screenSquad,
    player: () => screenPlayer(arg), settings: screenSettings,
    prematch: screenPrematch, match: screenMatch, report: screenReport, league: screenLeague, calendar: screenCalendar
  };
  $app.innerHTML = (screens[path] || screenTitle)();
  $app.className = path === '' ? 'is-title' : path === 'match' ? 'is-match' : $app.innerHTML.includes('class="bottomnav"') ? 'shell' : '';
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);

initMatchday({
  get game() { return game; },
  get settings() { return settings; },
  data, KITS, esc, shirt, kitColor, raceName, go, persist, layout, saveSettings
});

loadData().then(() => { game = migrate(game); if (game) persist(); render(); }).catch(e => {
  console.error(e);
  $app.innerHTML = '<div class="narrow panel"><h1>Something broke</h1><p>The game data could not be loaded. Try reloading the page.</p></div>';
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
