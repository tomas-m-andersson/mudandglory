import { STATS, STAT_NAMES, POSITIONS, POS_NAMES, rng, overall, makeSquad, villageName, clubName, wageFor } from './gen.js';
import { loadSettings, saveSettings, loadGame, saveGame, deleteGame, deleteSave, loadSave, setActiveSave, listSaves, newSlotId, storageUsedKB, fmtDateTime, isValidSave } from './state.js';
import { ghList, ghGet, ghPut, ghDelete } from './github.js';
import { pruneBonds } from './chem.js';
import { ASSISTANT, briefing, needsBriefing } from './assistant.js';
import { pickLineup, userLineup, placeInXI, FORMATIONS } from './match.js';
import { initArt, preload, PLAYER_SHEETS, faceHTML, crestHTML, spriteHTML, hydrate, iconHTML, trophyHTML, chairmanHTML, assistantHTML, emblemHTML, pitchFor } from './art.js';
import { FOCUS, INTENSITY, DEFAULT_TRAINING, needFor, capFor, sessionsOf, SESSION_DAYS } from './training.js';
import { ARENAS, SQUAD_MAX, SQUAD_MIN, TICKET, ALE, sponsorFor, prizeFor, TAVERN_COST, DEBT_LIMIT, money, wageBill, upkeep, demand, startBuilding, checkConstruction, constructionDate, releaseCost, extendOffer, seasonContracts, recruitPool, tryoutPool, bookTryouts, TRYOUT_COST, marketPool, marketPlayer, buyPlayer, acceptOffer, transferValue, signPlayer } from './club.js';
import { ensurePyramid, leagueTable, zone, LEAGUES, topUpSquad, createLeague, startNewSeason, userFixture, table, rounds, ordinal, hasPlayed, awayKit, club as getClub, fixtureDate, seasonStart, seasonEnd, addDays, weekday, dayLabel, MONTHS, WEEKDAYS } from './league.js';
import { setPiecesPanel, jobTakers, openCoach, closeCoach, coachPick, coachSub, coachShort, coachRole, coachFormation, coachTempo, coachDrop, coachMove } from './matchday.js';
import { initMatchday, DEFAULT_TACTICS, screenPrematch, screenMatch, screenReport, kickoff, setTactic, setSegment, cycleSpeed, skipMatch, leaveMatch, hasPending, resetLive, continueMatch, trainingKey, trainingSummary, sessionText, togglePause, toggleLiveStats, setReportHalf, statTable } from './matchday.js';

const VERSION = '0.15.1';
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
let storageWarned = false;
const persist = () => {
  if (!game) return;
  for (const n of game.news) if (!n.date && game.date) n.date = game.date;
  if (saveGame(game)) { storageWarned = false; scheduleSync(); }
  else if (!storageWarned) {
    storageWarned = true;
    toast('The browser storage is full, so the game could not be saved. Delete an old save under Saves, or save to GitHub.', 'bad');
  }
};
const slug = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'club';
const ghFolder = () => (settings.gh.path.includes('/') ? settings.gh.path.slice(0, settings.gh.path.lastIndexOf('/')) : 'save');
const newUid = () => Math.random().toString(36).slice(2, 10);
// The file name holds a code that is the same for this club on every device, so two clubs never share a file.
const defaultGhPath = g => { if (!g.uid) g.uid = newUid(); return `${ghFolder()}/${slug(g.club.name)}-${g.uid}.json`; };

// Older saves get any fields added in later versions.
function migrate(g) {
  if (!g) return g;
  // Each save has its own file on GitHub. The first save keeps the old file name.
  if (!g.uid) g.uid = newUid();
  if (!g.ghPath) g.ghPath = g.slotId === 's1' ? settings.gh.path : defaultGhPath(g);
  g.tactics = { ...DEFAULT_TACTICS, ...(g.tactics || {}) };
  g.matchCount = g.matchCount || 0;
  g.events = g.events || [];
  if (!g.econ) {
    // Version 0.5 brought the economy: wages were rebalanced.
    for (const p of g.players) p.contract.wage = wageFor(overall(p), data.raceById[p.race]);
    g.ledger = g.ledger || [];
    g.econ = 1;
  }
  g.training = { ...DEFAULT_TRAINING, ...(g.training || {}), individual: { ...(g.training?.individual || {}) } };
  // Saves from before the two training days: both days get the old weekly plan.
  g.training.sessions = (g.training.sessions && g.training.sessions !== DEFAULT_TRAINING.sessions)
    ? g.training.sessions.map(x => ({ ...x }))
    : [0, 1].map(() => ({ focus: g.training.focus, intensity: g.training.intensity }));
  if (g.league && !g.date) {
    g.date = g.seasonOver ? addDays(seasonEnd(g.season, g.league.clubs.length * 2), 1) : g.league.round === 0 ? seasonStart(g.season) : addDays(fixtureDate(g.season, g.league.round - 1), 2);
  }
  if (g.league && ensurePyramid(g, data, KITS)) {
    g.news.push({ week: g.week, text: 'The Shire League and the County Division have opened. Finish in the top two to go up.' });
  }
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
  const [races, traits, names, commentary, sprites] = await Promise.all(
    ['races', 'traits', 'names', 'commentary', 'sprites'].map(n => fetch(`data/${n}.json`).then(r => r.json()))
  );
  Object.assign(data, { races, traits, names, commentary, sprites, raceById: Object.fromEntries(races.map(r => [r.id, r])) });
  initArt(sprites);
  preload(PLAYER_SHEETS());
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3200);
}

function confirmBox(title, text, okLabel = 'Yes', danger = false, cancelLabel = 'Cancel') {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `
      <div class="modal panel">
        <h2>${esc(title)}</h2>
        <p>${esc(text)}</p>
        <div class="row-buttons">
          <button class="btn" data-x="no">${esc(cancelLabel)}</button>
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
  training: '<svg viewBox="0 0 16 16" class="ico"><rect x="1" y="5" width="3" height="6"/><rect x="12" y="5" width="3" height="6"/><rect x="0" y="6" width="1" height="4"/><rect x="15" y="6" width="1" height="4"/><rect x="4" y="7" width="8" height="2"/></svg>',
  recruit: '<svg viewBox="0 0 16 16" class="ico"><rect x="2" y="2" width="7" height="2"/><rect x="1" y="4" width="2" height="5"/><rect x="8" y="4" width="2" height="5"/><rect x="2" y="9" width="7" height="2"/><rect x="9" y="10" width="2" height="2"/><rect x="11" y="12" width="2" height="2"/><rect x="13" y="14" width="2" height="2"/></svg>',
  club: '<svg viewBox="0 0 16 16" class="ico"><rect x="6" y="1" width="4" height="2"/><rect x="5" y="3" width="6" height="2"/><rect x="3" y="5" width="10" height="2"/><rect x="2" y="7" width="12" height="8"/><rect x="7" y="9" width="2" height="4" class="cut"/></svg>',
  more: '<svg viewBox="0 0 16 16" class="ico"><rect x="1" y="7" width="3" height="3"/><rect x="6" y="7" width="3" height="3"/><rect x="11" y="7" width="3" height="3"/></svg>',
  calendar: '<svg viewBox="0 0 16 16" class="ico"><rect x="4" y="1" width="2" height="3"/><rect x="10" y="1" width="2" height="3"/><rect x="1" y="3" width="14" height="12"/><rect x="3" y="7" width="10" height="6" class="cut"/><rect x="4" y="8" width="2" height="2"/><rect x="7" y="8" width="2" height="2"/><rect x="10" y="8" width="2" height="2"/><rect x="4" y="11" width="2" height="1"/></svg>',
  menu: '<svg viewBox="0 0 16 16" class="ico"><rect x="3" y="1" width="9" height="14"/><rect x="5" y="3" width="5" height="10" class="cut"/><rect x="8" y="8" width="1" height="1"/></svg>'
};

const shirt = color => `<svg viewBox="0 0 16 16" class="shirt"><rect x="2" y="2" width="4" height="2" fill="${color}"/><rect x="10" y="2" width="4" height="2" fill="${color}"/><rect x="1" y="4" width="14" height="3" fill="${color}"/><rect x="4" y="7" width="8" height="8" fill="${color}"/><rect x="6" y="2" width="4" height="1" fill="#1c1610"/></svg>`;

// [route, label, shown in the mobile bar]. On mobile, the rest sits behind More.
const NAV = [['hub', 'Hub', true], ['squad', 'Squad', true], ['training', 'Training', true], ['recruit', 'Recruit', false],
  ['league', 'League', true], ['calendar', 'Calendar', false], ['club', 'Club', false], ['settings', 'Settings', false], ['', 'Menu', false], ['more', 'More', true]];
const MORE = ['recruit', 'calendar', 'club', 'settings'];

// Menu icons from the pixel icon sheet.
function navIcon(p) {
  if (p === 'squad') return iconHTML('match', 'shirt', 32);
  return iconHTML('menu', p || 'menu', 32);
}

function screenMore() {
  return layout(`<h1>More</h1>
    <div class="more-list">
      ${NAV.filter(([p, , m]) => !m && p !== 'more').map(([p, l]) => `<button class="btn more-btn" data-go="${p}">${navIcon(p)}<span>${l === 'Menu' ? 'Main menu' : l}</span></button>`).join('')}
    </div>`, 'more');
}

function layout(content, active) {
  const c = game.club;
  return `
    <header class="topbar">
      <div class="club">${crestHTML(c.name, 40)}<div><div class="club-name">${esc(c.name)}</div>
      <div class="muted small">Season ${game.season} · ${dayLabel(game.date)}</div></div></div>
      <div class="gold">${iconHTML('menu', 'gold', 24)}${game.gold.toLocaleString('en-US')}</div>
    </header>
    <main class="screen">${content}</main>
    <nav class="bottomnav">
      ${NAV.map(([p, l, mobile]) =>
        `<button data-go="${p}" class="${active === p || (p === 'more' && MORE.includes(active)) ? 'active' : ''} ${mobile ? '' : 'desk-nav'} ${p === 'more' ? 'mobile-nav' : ''}">${navIcon(p)}<span>${l}</span></button>`).join('')}
    </nav>`;
}

// ---------- screens ----------

function screenTitle() {
  return `
    <div class="title-bg"></div>
    <div class="title-screen">
      <div class="logo">
        ${emblemHTML(112)}
        <div class="logo-small">A Tale of</div>
        <div class="logo-big">Mud and Glory</div>
        <div class="logo-sub">A fantasy football manager</div>
      </div>
      <div class="menu">
        ${game ? `<button class="btn primary" data-go="${game.pendingMatch ? 'match' : 'hub'}">${game.pendingMatch ? 'Resume match' : 'Continue'}<span class="btn-sub">${esc(game.club.name)} · Season ${game.season}, ${game.date}</span></button>` : ''}
        <button class="btn ${game ? '' : 'primary'}" data-go="new">New Game</button>
        <button class="btn" data-go="saves">Saves${listSaves().length ? ` (${listSaves().length})` : ''}</button>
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
      ${listSaves().length ? '<p class="small muted">This becomes a new save. Your other saves stay as they are, under Saves on the title screen.</p>' : ''}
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
  const seed = Date.now() >>> 0;
  const r = rng(seed);
  const players = makeSquad(r, data);
  const today = new Date().toISOString();
  game = {
    version: 1,
    slotId: newSlotId(),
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
    training: { ...DEFAULT_TRAINING, individual: {}, sessions: DEFAULT_TRAINING.sessions.map(x => ({ ...x })) },
    matchCount: 0,
    econ: 1,
    ledger: [],
    news: [
      { week: 1, text: `The board of ${draft.club.trim()} has handed you the keys to the Mud Field. They also handed you a shovel.` },
      { week: 1, text: `Welcome, ${draft.manager.trim()}. Your predecessor was trampled by a cow during training. The cow has not been punished.` },
      { week: 1, text: 'The squad is small, cheap and mostly sober. Mostly.' }
    ]
  };
  game.ghPath = defaultGhPath(game);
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
    return `<div class="season-over">${trophyHTML(96)}<div><h2>Season ${game.season} is over</h2>
      <p>You finished <strong>${ordinal(ls.position)}</strong> with ${ls.points} points. ${ls.position === 1 ? 'Champions!' : `Champions: ${esc(ls.champion)}.`}</p>
      ${ls.to && ls.to !== ls.level ? `<p class="${ls.to > ls.level ? 'good' : 'injured'}"><strong>${ls.to > ls.level ? 'Promoted' : 'Relegated'}:</strong> next season you play in the ${esc(LEAGUES[ls.to - 1].name)}.</p>` : ''}
      ${(() => { const exp = game.players.filter(p => p.contract.seasons === 1); return exp.length ? `<p class="small">These contracts end when the new season starts: ${exp.map(p => `<a href="#/player/${p.id}">${esc(p.name)}</a>`).join(', ')}. Open a player to extend his contract.</p>` : ''; })()}
      <div class="row-buttons">${reportBtn}<button class="btn" data-go="league">Final table</button>
      <button class="btn primary" data-act="new-season">Start season ${game.season + 1}</button></div></div></div>`;
  }
  const info = userFixture(game);
  if (!info) return '<p class="muted">No match scheduled.</p>';
  const { opp, userSide } = info;
  return `<h2>Next match</h2>
    <div class="next-match">${crestHTML(opp.name, 64)}<div><strong>${userSide === 'home' ? 'Home' : 'Away'} vs ${esc(opp.name)}</strong>
      <div class="muted small">${esc(game.league.name)}, round ${game.league.round + 1} of ${rounds(game)}.${hasPlayed(game) ? ` They are ${ordinal(table(game).findIndex(r => r.id === opp.id) + 1)}.` : ''}</div></div></div>
    <p class="small muted">Training this week: <strong>${esc(sessionText(sessionsOf(game.training)))}</strong>${game.trainedFor === trainingKey(game) ? ' (done)' : ''} · <a href="#/training">Change</a> · <a href="#" data-act="brief-open">Weekly briefing</a></p>
    <div class="row-buttons">${reportBtn}
      ${game.pendingMatch
        ? '<button class="btn primary" data-go="match">Resume match</button>'
        : '<button class="btn primary" data-go="prematch">Prepare for the next match</button>'}
    </div>`;
}

let leagueTab = 'table';

// A league table with promotion and relegation places marked.
function leagueTableHtml(l, t, full) {
  const L = LEAGUES[l.level - 1];
  const zoneText = [L.up ? `the top ${L.up} go up to the ${LEAGUES[l.level].name}` : '', L.down ? `the bottom ${L.down} go down to the ${LEAGUES[l.level - 2].name}` : ''].filter(Boolean).join(', and ');
  return `<table class="ltable${full ? '' : ' compact'}">
      <thead><tr><th>#</th><th class="lclub">Club</th><th>P</th>${full ? '<th>W</th><th>D</th><th>L</th><th class="wide">GF</th><th class="wide">GA</th>' : ''}<th>GD</th><th>Pts</th></tr></thead>
      <tbody>${t.map((r, i) => `<tr class="${r.id === 'user' ? 'me' : ''} z-${zone(l.level, i + 1, t.length) || 'none'}">
        <td>${i + 1}</td><td class="lclub">${crestHTML(r.name, full ? 32 : 24)}<span>${esc(r.name)}</span></td>
        <td>${r.p}</td>${full ? `<td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td class="wide">${r.gf}</td><td class="wide">${r.ga}</td>` : ''}
        <td>${r.gd > 0 ? '+' : ''}${r.gd}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody>
    </table>
    ${zoneText ? `<p class="small muted">${L.up ? '<span class="zone-key up"></span>' : ''}${L.down ? '<span class="zone-key down"></span>' : ''}At the end of the season ${zoneText}.</p>` : `<p class="small muted">The top league for now. The Kingdom League is still being built.</p>`}`;
}

function pyramidHtml() {
  const all = [game.league, ...(game.others || [])].sort((a, b) => b.level - a.level);
  return `<div class="pyramid">${all.map(l => `<section class="panel ${l === game.league ? 'mine' : ''}">
    <h2>${esc(l.name)}${l === game.league ? ' <span class="muted small">your league</span>' : ''}</h2>
    <p class="muted small">Level ${l.level} · ${l === game.league ? l.clubs.length + 1 : l.clubs.length} clubs · ${l.round} of ${l.fixtures.length} rounds played</p>
    ${leagueTableHtml(l, leagueTable(game, l), false)}</section>`).join('')}</div>`;
}
function screenLeague() {
  const l = game.league;
  const t = table(game);
  const name = id => esc(getClub(game, id).name);
  const tableHtml = leagueTableHtml(l, t, true);
  const fixturesHtml = l.fixtures.map((round, i) => `
    <div class="round ${i === l.round && !game.seasonOver ? 'current' : ''}">
      <h3>Round ${i + 1}${i === l.round && !game.seasonOver ? ' <span class="muted small">next</span>' : ''}</h3>
      ${round.map(f => {
        const res = l.results.find(x => x.round === i && x.h === f.h && x.a === f.a);
        const mine = f.h === 'user' || f.a === 'user';
        return `<div class="res-row ${mine ? 'me' : ''}"><span class="rh">${name(f.h)}</span><span class="rs">${res ? `${res.hs} - ${res.as}` : 'vs'}</span><span class="ra">${name(f.a)}</span></div>`;
      }).join('')}
    </div>`).join('');
  // On a wide screen the table and the fixtures stand side by side, so they share one tab.
  const wide = matchMedia('(min-width: 1000px)').matches;
  if (wide && leagueTab === 'fixtures') leagueTab = 'table';
  return layout(`
    <h1>${esc(l.name)}</h1>
    <p class="muted small">Season ${game.season} · ${game.seasonOver ? 'Finished' : `Round ${l.round + 1} of ${rounds(game)}`}</p>
    <div class="seg tabs league-tabs">
      ${wide ? `<button class="${leagueTab === 'table' ? 'on' : ''}" data-act="league-tab" data-tab="table">Table and fixtures</button>` : `
      <button class="${leagueTab === 'table' ? 'on' : ''}" data-act="league-tab" data-tab="table">Table</button>
      <button class="${leagueTab === 'fixtures' ? 'on' : ''}" data-act="league-tab" data-tab="fixtures">Fixtures</button>`}
      <button class="${leagueTab === 'stats' ? 'on' : ''}" data-act="league-tab" data-tab="stats">Stats</button>
      <button class="${leagueTab === 'pyramid' ? 'on' : ''}" data-act="league-tab" data-tab="pyramid">All leagues</button>
    </div>
    ${leagueTab === 'pyramid' ? pyramidHtml() : leagueTab === 'stats' ? leagueStatsHtml() : `<div class="league-panels">
      <section class="panel ${leagueTab === 'table' ? 'tab-on' : 'tab-off'}"><h2 class="desk-only">Table</h2>${tableHtml}</section>
      <section class="panel ${leagueTab === 'fixtures' ? 'tab-on' : 'tab-off'}"><h2 class="desk-only">Fixtures</h2><div class="fixtures-scroll">${fixturesHtml}</div></section>
    </div>`}`, 'league');
}

// ---------- calendar ----------
// Everything that happens on a given day. Matches and season dates come from the league;
// game.events holds things booked by the player (fan events, sponsor meetings and so on, later).

function calendarItems() {
  const l = game.league, season = game.season;
  const items = {};
  const add = (d, it) => (items[d] = items[d] || []).push(it);
  for (let i = 0; i < rounds(game); i++) {
    const fx = l.fixtures[i].find(f => f.h === 'user' || f.a === 'user');
    const side = fx.h === 'user' ? 'home' : 'away';
    const opp = getClub(game, side === 'home' ? fx.a : fx.h);
    const res = l.results.find(x => x.round === i && x.h === fx.h && x.a === fx.a);
    add(fixtureDate(season, i), { kind: 'match', round: i, side, opp, res, next: !game.seasonOver && i === l.round });
  }
  add(fixtureDate(season, 0), { kind: 'event', text: `Season ${season} kicks off` });
  add(fixtureDate(season, rounds(game) / 2), { kind: 'event', text: 'Return fixtures begin' });
  const end = seasonEnd(season, rounds(game));
  add(end, { kind: 'event', cls: 'season', text: 'Season ends. Final table and champions.' });
  if (game.tryouts?.date) add(game.tryouts.date, { kind: 'event', cls: 'training', text: 'Open tryouts' });
  if (!game.seasonOver) {
    for (const p of game.players) {
      const back = (n, what) => {
        const r = l.round + n;
        if (r < rounds(game)) add(addDays(fixtureDate(season, r), -5), { kind: 'event', cls: 'back', text: `${p.name} back from ${what}` });
        else add(end, { kind: 'event', cls: 'out', text: `${p.name} misses the rest of the season (${what})` });
      };
      if (p.injury) back(p.injury.weeks, p.injury.name.toLowerCase());
      if (p.suspended) back(p.suspended, 'suspension');
    }
  }
  if (!game.seasonOver) {
    const md = fixtureDate(season, l.round);
    const done = game.trainedFor === trainingKey(game);
    const sess = done && game.lastTraining?.sessions ? game.lastTraining.sessions : sessionsOf(game.training);
    [addDays(md, -4), addDays(md, -2)].forEach((d, i) => {
      const x = sess[i];
      if (d >= game.date || done) add(d, { kind: 'event', cls: 'training', text: `Training: ${x.intensity === 'Rest' ? 'Rest day' : `${x.focus}, ${x.intensity}`}${done ? ' (done)' : ''}` });
    });
  }
  if (game.construction) add(constructionDate(game), { kind: 'event', cls: 'season', text: `${ARENAS[game.construction.level - 1].name} is finished` });
  const expiring = game.players.filter(p => p.contract.seasons === 1);
  if (expiring.length) add(end, { kind: 'event', cls: 'out', text: `Contracts end: ${expiring.map(p => p.name).join(', ')}` });
  for (const e of game.events || []) add(e.date, { kind: 'event', cls: e.type || '', text: e.title });
  return items;
}

function matchLine(it, short = false) {
  let result = '';
  if (it.res) {
    const [mine, theirs] = it.side === 'home' ? [it.res.hs, it.res.as] : [it.res.as, it.res.hs];
    const wdl = mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
    result = `<span class="wdl ${wdl}">${wdl}</span><span class="cal-score">${mine} - ${theirs}</span>`;
  }
  const kit = it.side === 'home' ? awayKit(game.club.kit, it.opp.kit) : it.opp.kit;
  return `<span class="cal-match">${crestHTML(it.opp.name, 32)}<span class="cal-opp"><span class="muted small">${it.side === 'home' ? 'Home vs' : 'Away at'}${short ? '' : ` · Round ${it.round + 1}`}</span><span>${esc(it.opp.name)}</span></span>${result}</span>`;
}

let calMonth = null; // 'YYYY-MM' shown in the calendar
let calDay = null;   // selected day

function screenCalendar() {
  const items = calendarItems();
  const today = game.date;
  calMonth = calMonth || today.slice(0, 7);
  calDay = calDay || today;
  const [y, m] = calMonth.split('-').map(Number);
  const first = `${calMonth}-01`;
  const start = addDays(first, -weekday(first));
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    if (i === 35 && d.slice(0, 7) !== calMonth) break; // skip an empty sixth row
    const list = items[d] || [];
    const chips = list.map(it => it.kind === 'match'
      ? `<span class="chip match ${it.res ? 'played' : ''}">${crestHTML(it.opp.name, 16)}<span>${it.side === 'home' ? 'vs' : 'at'} ${esc(it.opp.name)}</span>${it.res ? `<b>${it.side === 'home' ? `${it.res.hs}-${it.res.as}` : `${it.res.as}-${it.res.hs}`}</b>` : ''}</span>`
      : `<span class="chip cev ${it.cls || ''}">${esc(it.text)}</span>`).join('');
    const dots = list.map(it => `<i class="dot ${it.kind === 'match' ? 'match' : it.cls || 'cev'}"></i>`).join('');
    cells.push(`<button class="day ${d.slice(0, 7) !== calMonth ? 'other' : ''} ${d === today ? 'today' : ''} ${d === calDay ? 'sel' : ''} ${d < today ? 'past' : ''}" data-act="cal-day" data-day="${d}">
      <span class="dnum">${Number(d.slice(8))}</span><span class="chips">${chips}</span><span class="dots">${dots}</span></button>`);
  }
  const sel = items[calDay] || [];
  const detail = sel.length ? sel.map(it => it.kind === 'match'
    ? `<div class="detail-item">${matchLine(it)}${it.next ? '<button class="btn primary small-btn" data-go="prematch">Prepare for the next match</button>' : ''}</div>`
    : `<div class="detail-item cev ${it.cls || ''}">${esc(it.text)}</div>`).join('')
    : '<p class="muted">Nothing planned. A quiet day in the village.</p>';
  return layout(`
    <div class="cal-top">
      <h1>${MONTHS[m - 1]} ${y}</h1>
      <div class="cal-nav">
        <button class="btn small-btn" data-act="cal-month" data-dir="-1">Previous</button>
        <button class="btn small-btn" data-act="cal-month" data-dir="0">Today</button>
        <button class="btn small-btn" data-act="cal-month" data-dir="1">Next</button>
      </div>
    </div>
    <p class="muted small">Today is ${dayLabel(today)} · Season ${game.season}</p>
    <div class="cal-layout">
      <div class="month">
        ${WEEKDAYS.map(w => `<div class="wday">${w}</div>`).join('')}
        ${cells.join('')}
      </div>
      <section class="panel day-detail">
        <h2>${dayLabel(calDay)}</h2>
        ${detail}
      </section>
    </div>`, 'calendar');
}

// The next few things that will happen, from today on.
function upcomingItems(n) {
  const items = calendarItems();
  return Object.keys(items).filter(d => d >= game.date).sort()
    .flatMap(d => items[d].map(it => ({ ...it, date: d }))).slice(0, n);
}

function screenHub() {
  const s = squadStats();
  const a = game.club.arena;
  const raceList = Object.entries(s.races).sort((x, y) => y[1] - x[1])
    .map(([id, n]) => `${n} ${n === 1 ? raceName(id) : data.raceById[id].plural}`).join(', ');
  const upcoming = upcomingItems(5);
  const t = table(game);
  return layout(`
    <div class="banner" style="background-image:url(assets/places/hub.png)"><span>${esc(game.club.village)}</span></div>
    <div class="dash">
      <section class="panel d-next">${nextMatchCard()}</section>
      <section class="panel d-cal">
        <h2>Coming up</h2>
        <ul class="upcoming">${upcoming.map(it => `<li><span class="up-date">${dayLabel(it.date)}</span>${it.kind === 'match' ? matchLine(it, true) : `<span class="up-ev ${it.cls || ''}">${esc(it.text)}</span>`}</li>`).join('') || '<li class="muted">Nothing planned.</li>'}</ul>
        <button class="btn small-btn" data-go="calendar">Full calendar</button>
      </section>
      <section class="panel d-club">
        <h2>Club</h2>
        <dl class="facts">
          <dt>Manager</dt><dd>${esc(game.manager)}</dd>
          <dt>Village</dt><dd>${esc(game.club.village)}</dd>
          <dt>Arena</dt><dd>${esc(a.name)} (${a.capacity} spectators)</dd>
          ${game.construction ? `<dt>Building</dt><dd>${esc(ARENAS[game.construction.level - 1].name)}, ready ${constructionDate(game)}</dd>` : ''}
          <dt>League</dt><dd>${esc(game.league.name)}${hasPlayed(game) ? `, ${ordinal(t.findIndex(r => r.id === 'user') + 1)}` : ''}</dd>
          <dt>Gold</dt><dd class="${game.gold < 0 ? 'injured' : ''}">${game.gold.toLocaleString('en-US')}</dd>
        </dl>
        ${game.debtWeeks ? `<p class="injured small">In debt for ${game.debtWeeks} ${game.debtWeeks === 1 ? 'week' : 'weeks'}. After ${DEBT_LIMIT} weeks the board sacks you.</p>` : ''}
        <button class="btn small-btn" data-go="club">Finances and arena</button>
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
        <table class="ltable mini"><tbody>${t.map((r, i) => `<tr class="${r.id === 'user' ? 'me' : ''}"><td>${i + 1}</td><td class="lclub">${crestHTML(r.name, 32)}<span>${esc(r.name)}</span></td><td>${r.p}</td><td class="pts">${r.pts}</td></tr>`).join('')}</tbody></table>
        <button class="btn small-btn" data-go="league">Full table</button>
      </section>
      <section class="panel d-news">
        <div class="news-head">${chairmanHTML(56)}<div><h2>News</h2><p class="small muted">From the desk of the chairman, who is watching you.</p></div></div>
        <ul class="news">${game.news.slice(-8).reverse().map(n => `<li><span class="muted small">${n.date ? dayLabel(n.date) : `Week ${n.week}`}</span> ${esc(n.text)}</li>`).join('')}</ul>
      </section>
    </div>`, 'hub');
}

const ovrClass = v => v >= 13 ? 'hi' : v >= 8 ? 'mid' : 'lo';

// ---------- statistics ----------

const avgRating = t => (t && t.apps ? (t.ratingSum / t.apps).toFixed(1) : '-');
const STAT_COLS = [
  ['apps', 'Apps', 'Matches played'], ['minutes', 'Min', 'Minutes'], ['goals', 'G', 'Goals'], ['shots', 'Sh', 'Shots'],
  ['onTarget', 'OT', 'Shots on target'], ['tackles', 'Tk', 'Tackles won'], ['fouls', 'Fl', 'Fouls'], ['saves', 'Sv', 'Saves'],
  ['cleanSheets', 'CS', 'Clean sheets'], ['yellow', 'Y', 'Yellow cards'], ['red', 'R', 'Red cards'], ['potm', 'PotM', 'Player of the Match'], ['avg', 'Avg', 'Average rating']
];
const statVal = (t, k) => !t ? 0 : k === 'avg' ? (t.apps ? t.ratingSum / t.apps : 0) : (t[k] || 0);

let squadView = 'list', squadScope = 'season', squadSort = 'goals';

function squadStatsHtml() {
  const rows = game.players.slice().sort((a, b) => statVal(b[squadScope], squadSort) - statVal(a[squadScope], squadSort) || a.name.localeCompare(b.name));
  return `<div class="seg tabs small-seg"><button class="${squadScope === 'season' ? 'on' : ''}" data-act="squad-scope" data-v="season">Season ${game.season}</button><button class="${squadScope === 'career' ? 'on' : ''}" data-act="squad-scope" data-v="career">Career</button></div>
    <section class="panel table-scroll"><table class="stats">
      <thead><tr><th class="left">Player</th><th>Pos</th>${STAT_COLS.map(([k, l, t]) => `<th title="${t}" class="${squadSort === k ? 'sorted' : ''}" data-act="squad-sort" data-v="${k}">${l}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(p => { const t = p[squadScope]; return `<tr>
        <td class="left"><a href="#/player/${p.id}" class="pcell">${faceHTML(p, 32)}<span>${esc(p.name)}</span></a></td><td>${p.pos}</td>
        ${STAT_COLS.map(([k]) => `<td class="${squadSort === k ? 'sorted' : ''}">${k === 'avg' ? avgRating(t) : statVal(t, k)}</td>`).join('')}</tr>`; }).join('')}</tbody>
    </table></section>
    <p class="small muted">Click a column to sort. Hover a heading to see what it means.</p>`;
}

function playerStatsPanel(p) {
  const rows = [];
  if (p.season) rows.push([`Season ${game.season}`, esc(game.club.name), p.season]);
  for (const h of (p.history || []).slice().reverse()) rows.push([`Season ${h.season}`, esc(h.club || ''), h]);
  if (p.career) rows.push(['Career', '', p.career]);
  if (!rows.length) return '<div class="panel"><h2>Statistics</h2><p class="muted">No matches played yet.</p></div>';
  const cols = STAT_COLS.filter(([k]) => p.pos === 'GK' || !['saves', 'cleanSheets'].includes(k));
  return `<div class="panel table-scroll"><h2>Statistics</h2><table class="stats">
    <thead><tr><th class="left"></th>${cols.map(([, l, t]) => `<th title="${t}">${l}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label, club, t]) => `<tr class="${label === 'Career' ? 'total' : ''}"><td class="left">${label}${club ? `<span class="muted small"> ${club}</span>` : ''}</td>${cols.map(([k]) => `<td>${k === 'avg' ? avgRating(t) : statVal(t, k)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

function leagueStatsHtml() {
  const l = game.league;
  const clubs = ['user', ...l.clubs.map(c => c.id)].map(id => getClub(game, id));
  const all = clubs.flatMap(c => c.players.map(p => ({ p, c })));
  const minApps = Math.max(1, Math.ceil(l.round / 3));
  const leaders = (title, key, filter = () => true, fmt = v => v) => {
    const list = all.filter(x => x.p.season && filter(x) && statVal(x.p.season, key) > 0)
      .sort((a, b) => statVal(b.p.season, key) - statVal(a.p.season, key)).slice(0, 8);
    return `<section class="panel leaders"><h2>${title}</h2>${list.length ? `<ol>${list.map(x => `<li class="${x.c.isUser ? 'me' : ''}">
      ${faceHTML(x.p, 32)}<span class="pinfo"><span class="pname">${esc(x.p.name)}</span><span class="muted small">${crestHTML(x.c.name, 16)} ${esc(x.c.name)}</span></span>
      <strong>${fmt(statVal(x.p.season, key))}</strong></li>`).join('')}</ol>` : '<p class="muted">Nobody yet.</p>'}</section>`;
  };
  const ts = l.teamStats || {};
  const per = (t, k) => t && t.played ? (t[k] / t.played).toFixed(1) : '-';
  const teamRows = clubs.map(c => ({ c, t: ts[c.id] })).sort((a, b) => (b.t?.goals || 0) - (a.t?.goals || 0));
  return `
    <section class="panel table-scroll"><h2>Teams</h2><table class="stats">
      <thead><tr><th class="left">Club</th><th title="Matches">P</th><th title="Goals">G</th><th title="Average possession">Poss</th><th title="Shots per match">Sh/m</th><th title="On target per match">OT/m</th><th title="Corners per match">Cor/m</th><th title="Tackles won per match">Tk/m</th><th title="Fouls per match">Fl/m</th><th title="Yellow cards">Y</th><th title="Red cards">R</th><th title="Injuries suffered">Inj</th></tr></thead>
      <tbody>${teamRows.map(({ c, t }) => `<tr class="${c.isUser ? 'me' : ''}"><td class="left"><span class="pcell">${crestHTML(c.name, 24)}<span>${esc(c.name)}</span></span></td>
        <td>${t?.played || 0}</td><td>${t?.goals || 0}</td><td>${t?.played ? Math.round(t.possession / t.played) + '%' : '-'}</td><td>${per(t, 'shots')}</td><td>${per(t, 'onTarget')}</td><td>${per(t, 'corners')}</td><td>${per(t, 'tackles')}</td><td>${per(t, 'fouls')}</td><td>${t?.yellow || 0}</td><td>${t?.red || 0}</td><td>${t?.injuries || 0}</td></tr>`).join('')}</tbody>
    </table></section>
    <div class="leaders-grid">
      ${leaders('Top scorers', 'goals')}
      ${leaders(`Best average rating <span class="muted small">(${minApps}+ matches)</span>`, 'avg', x => x.p.season.apps >= minApps, v => v.toFixed(2))}
      ${leaders('Player of the Match awards', 'potm')}
      ${leaders('Most shots', 'shots')}
      ${leaders('Tackles won', 'tackles')}
      ${leaders('Saves', 'saves', x => x.p.pos === 'GK')}
      ${leaders('Clean sheets', 'cleanSheets')}
      ${leaders('Yellow cards', 'yellow')}
      ${leaders('Fouls', 'fouls')}
    </div>
    <p class="small muted">Statistics count from version 0.7. Matches played before that are not included.</p>`;
}

function screenSquad() {
  if (squadView === 'contracts') {
    return layout(`<div class="cal-top"><h1>Squad</h1><span class="muted">${game.players.length} / ${SQUAD_MAX} players · Wages ${wageBill(game)} gold / week</span></div>
      ${squadTabs()}
      ${contractsHtml()}`, 'squad');
  }
  if (squadView === 'stats') {
    return layout(`<div class="cal-top"><h1>Squad</h1><span class="muted">${game.players.length} / ${SQUAD_MAX} players</span></div>
      ${squadTabs()}
      ${squadStatsHtml()}`, 'squad');
  }
  const lu = userLineup(game);
  const groups = squadGroupsHtml(lu);
  const pickedName = esc(game.players.find(p => p.id === pickedForXI)?.name || '');
  if (squadView === 'roles') {
    return layout(`<div class="cal-top"><h1>Squad</h1><span class="muted">${game.players.length} / ${SQUAD_MAX} players</span></div>
      ${squadTabs()}
      ${pickedForXI ? `<p class="pick-hint">Now tap a job on the left to give it to ${pickedName}. <button class="btn small-btn" data-act="xi-cancel">Cancel</button></p>` : ''}
      <div class="squad-layout">
        <div class="squad-left">${rolesHtml(lu)}</div>
        <div class="squad-right"><div class="squad-groups">${groups}</div></div>
      </div>`, 'squad');
  }
  return layout(`<div class="cal-top"><h1>Squad</h1><span class="muted">${game.players.length} / ${SQUAD_MAX} players · Wages ${wageBill(game)} gold / week</span></div>
    ${squadTabs()}
    ${pickedForXI ? `<p class="pick-hint">Now tap a player on the pitch to swap with ${pickedName}. <button class="btn small-btn" data-act="xi-cancel">Cancel</button></p>` : ''}
    <div class="squad-layout">
      <div class="squad-left">
        <section class="panel pitch-panel">
          <div class="pitch-head"><h2>Starting eleven</h2>
            <select data-tac="formation" aria-label="Formation">${Object.keys(FORMATIONS).map(f => `<option ${f === game.tactics.formation ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
          ${pitchHtml(lu)}
          <p class="small muted">${game.manualXI ? 'Your own eleven. ' : 'Picked automatically: the best fit for each position. '}Drag a player card onto a player on the pitch to swap them, or drag players on the pitch to swap places. On a phone: hold a card, then tap a player on the pitch. Injured and suspended players are replaced by the best fit.</p>
          ${game.manualXI ? '<div class="row-buttons"><button class="btn" data-act="xi-auto">Pick automatically</button></div>' : ''}
        </section>
      </div>
      <div class="squad-right">
        <div class="squad-groups">${groups}</div>
      </div>
    </div>`, 'squad');
}

// The player cards, grouped by position. Cards can be dragged onto the pitch or onto a job.
function squadGroupsHtml(lu) {
  const startRole = Object.fromEntries(lu.xi.map(x => [x.id, x.role]));
  const onBench = new Set(lu.bench);
  const doers = Object.fromEntries(jobTakers(game, lu).map(j => [j.k, j.doer?.id]));
  const jobs = id => [['captain', 'C'], ['penalty', 'Pen'], ['freeKick', 'FK'], ['corner', 'Cor']].filter(([k]) => doers[k] === id).map(([, t]) => `<span class="job-tag">${t}</span>`).join('');
  return POSITIONS.map(pos => {
    const list = game.players.filter(p => p.pos === pos).sort((a, b) => overall(b) - overall(a));
    return `<div class="squad-group">
      <h2 class="group-title">${POS_NAMES[pos]} <span class="muted small">${list.length}</span></h2>
      <div class="plist">
        ${list.map(p => `
          <button class="prow panel ${startRole[p.id] ? 'starting' : ''} ${pickedForXI === p.id ? 'picked' : ''}" data-go="player/${p.id}" data-drag="${p.id}">
            ${faceHTML(p, 48)}
            <span class="ovr ${ovrClass(overall(p))}">${overall(p)}</span>
            <span class="pinfo"><span class="pname">${esc(p.name)}</span>
              <span class="muted small">${raceName(p.race)} · ${p.pos} · Age ${p.age}</span>
              ${startRole[p.id] ? `<span class="small start-tag">Starts${startRole[p.id] !== p.pos ? ` as ${startRole[p.id]}` : ''} ${jobs(p.id)}</span>` : onBench.has(p.id) ? `<span class="small muted">Bench ${jobs(p.id)}</span>` : jobs(p.id) ? `<span class="small">${jobs(p.id)}</span>` : ''}
              ${p.injury ? `<span class="small injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span>` : ''}
              ${p.suspended ? `<span class="small injured">Suspended, ${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'}</span>` : ''}</span>
            <span class="cond" title="Condition"><span style="width:${p.condition}%"></span></span>
          </button>`).join('')}
      </div></div>`;
  }).join('');
}

// Captain and set-piece takers: four places to drop a player on.
// jobTakers (matchday.js) decides who does each job, the same way the match does.
function rolesHtml(lu) {
  const slot = j => {
    const shown = j.doer;
    const warn = j.out ? `<span class="small injured">${esc(j.chosen.name)} is not in the starting eleven${j.chosen.injury ? ', injured' : j.chosen.suspended ? ', suspended' : ''}. This player takes over.</span>` : '';
    return `<div class="sp-slot ${j.chosen ? 'set' : ''}" data-sp-slot="${j.k}">
      <div class="sp-label"><strong>${j.label}</strong><span class="small muted">${j.note}</span></div>
      <div class="sp-player">
        ${shown ? `${faceHTML(shown, 48)}<span class="ovr ${ovrClass(shown.stats[j.stat])}" title="${j.stat}">${shown.stats[j.stat]}</span>
          <span class="pinfo"><span class="pname">${esc(shown.name)}</span><span class="small muted">${j.chosen && !j.out ? 'Your choice' : 'Automatic'} · ${j.stat} ${shown.stats[j.stat]}</span>${warn}</span>` : '<span class="muted">Nobody</span>'}
        ${j.chosen ? `<button class="btn small-btn" data-act="sp-auto" data-k="${j.k}">Automatic</button>` : ''}
      </div>
    </div>`;
  };
  return `<section class="panel roles-panel">
    <h2>Captain and set pieces</h2>
    ${jobTakers(game, lu).map(slot).join('')}
    <p class="small muted">Drag a player card onto a job. On a phone: hold a card, then tap a job. The number shows the stat that matters for the job. With Automatic, the best player in the starting eleven does it, and he does it in the match too.</p>
  </section>`;
}

// A pitch seen from above, goals at the top and bottom. Your team attacks upwards.
function pitchHtml(lu) {
  const byId = Object.fromEntries(game.players.map(p => [p.id, p]));
  const ROW_Y = { GK: 88, DEF: 69, MID: 47, FWD: 24 };
  const rows = { GK: [], DEF: [], MID: [], FWD: [] };
  const slotOf = {};
  lu.xi.forEach((x, i) => { slotOf[x.id] = i; if (byId[x.id]) rows[x.role].push(byId[x.id]); });
  const cap = game.setPieces?.captain;
  const short = n => { const w = n.split(' '); return w.length > 1 && w[1] !== 'the' ? w[0] : n.length > 12 ? w[0] : n; };
  const tokens = Object.entries(rows).flatMap(([role, list]) => list.map((p, i) => {
    // Fewer players in a line stand closer together: 2 across the middle, 3 a bit wider, 4-5 across the pitch.
    const span = { 1: 0, 2: 36, 3: 56, 4: 76, 5: 80 }[list.length] ?? 80;
    const x = list.length === 1 ? 50 : 50 - span / 2 + (span * i) / (list.length - 1);
    return `<button class="ptoken ${pickedForXI === p.id ? 'picked' : ''}" style="left:${x}%;top:${ROW_Y[role]}%" data-go="player/${p.id}" data-drag="${p.id}" data-slot="${slotOf[p.id]}" title="${esc(p.name)} (${role})">
      ${faceHTML(p, 40)}<span class="ptoken-ovr ${ovrClass(overall(p))}">${overall(p)}</span>
      <span class="ptoken-name">${p.id === cap ? '<span class="capt">C</span> ' : ''}${esc(short(p.name))}</span></button>`;
  })).join('');
  return `<div class="pitch-v">${tokens}</div>`;
}

// ---------- contracts ----------

let contractSort = 'seasons';
const CONTRACT_COLS = [
  ['name', 'Player', p => p.name],
  ['pos', 'Pos', p => 'GDMF'.indexOf(p.pos[0])],
  ['ovr', 'Rating', p => -overall(p)],
  ['age', 'Age', p => p.age],
  ['morale', 'Morale', p => -(p.morale ?? 60)],
  ['wage', 'Wage / week', p => -p.contract.wage],
  ['seasons', 'Seasons left', p => p.contract.seasons * 1000 - p.contract.wage],
  ['value', 'Worth', p => -transferValue(game, data, p)]
];

function contractsHtml() {
  const col = CONTRACT_COLS.find(c => c[0] === contractSort) || CONTRACT_COLS[6];
  const list = [...game.players].sort((a, b) => { const x = col[2](a), y = col[2](b); return typeof x === 'string' ? x.localeCompare(y) : x - y; });
  const bill = wageBill(game);
  const expiring = game.players.filter(p => p.contract.seasons <= 1);
  const nextBill = game.players.filter(p => p.contract.seasons > 1).reduce((s, p) => s + p.contract.wage, 0);
  const ends = p => game.season + p.contract.seasons - 1;
  const row = p => {
    const o = extendOffer(p);
    const exp = p.contract.seasons <= 1;
    const unhappy = (p.morale ?? 60) < 35;
    return `<tr class="${exp ? 'expiring' : ''}">
      <td class="cname"><a href="#/player/${p.id}">${faceHTML(p, 32)}<span>${esc(p.name)}</span></a>${p.listed ? ' <span class="job-tag">For sale</span>' : ''}</td>
      <td>${p.pos}</td>
      <td><span class="ovr sm ${ovrClass(overall(p))}">${overall(p)}</span></td>
      <td>${p.age}</td>
      <td class="${unhappy ? 'injured' : ''}">${p.morale ?? 60}%</td>
      <td class="num">${p.contract.wage}</td>
      <td class="num ${exp ? 'injured' : ''}">${p.contract.seasons}</td>
      <td>${exp ? '<strong class="injured">This season</strong>' : `Season ${ends(p)}`}</td>
      <td class="num">${transferValue(game, data, p).toLocaleString('en-US')}</td>
      <td class="actions">
        ${p.contract.seasons > 2 ? '<span class="small muted ext-later">Can extend with 2 seasons left</span>' : `<button class="btn small-btn" data-act="extend" data-id="${p.id}" ${unhappy ? 'disabled title="Too unhappy to sign"' : ''}>+${o.seasons} seasons at ${o.wage}</button>`}
        <button class="btn small-btn danger" data-act="release" data-id="${p.id}">Release (${releaseCost(p)})</button>
      </td></tr>`;
  };
  return `<div class="contracts">
    <section class="panel contract-sum">
      <dl class="facts">
        <dt>Wages now</dt><dd>${bill} gold / week</dd>
        <dt>Contracts ending this season</dt><dd class="${expiring.length ? 'injured' : ''}">${expiring.length} ${expiring.length === 1 ? 'player' : 'players'}</dd>
        <dt>Wages next season if nobody is extended</dt><dd>${nextBill} gold / week</dd>
        <dt>Sponsor</dt><dd>+${sponsorFor(game).weekly} gold / week</dd>
      </dl>
      <p class="small muted">Players whose contract ends this season leave when the new season starts, unless you extend. You can extend when 2 seasons or fewer are left, and a new contract costs a bit more each week. Unhappy players (morale under 35%) will not sign. Releasing a player costs 4 weeks' wages.</p>
    </section>
    <section class="panel table-scroll">
      <table class="stats contract-table">
        <thead><tr>${CONTRACT_COLS.map(([k, label]) => `<th data-act="contract-sort" data-k="${k}" class="${k === contractSort ? 'sorted' : ''} ${k === 'name' ? 'cname' : ''}">${label}</th>${k === 'seasons' ? '<th>Ends</th>' : ''}`).join('')}<th></th></tr></thead>
        <tbody>${list.map(row).join('')}</tbody>
      </table>
    </section>
  </div>`;
}

function squadTabs() {
  const tab = (v, label) => `<button class="${squadView === v ? 'on' : ''}" data-act="squad-view" data-v="${v}">${label}</button>`;
  return `<div class="tab-row"><div class="seg tabs small-seg">${tab('list', 'Players')}${tab('stats', 'Statistics')}${tab('roles', 'Captain and set pieces')}${tab('contracts', 'Contracts')}</div>
    <button class="btn" data-go="recruit">Recruit players</button></div>`;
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
      ${faceHTML(p, 128)}
      ${spriteHTML(p, kitColor(game.club.kit), 'idle', 4)}
      <div>
        <h1>${esc(p.name)}</h1>
        <div class="muted">${race.name} · ${p.pos} · Age ${p.age} · Level ${p.level}</div>
        <div class="player-ovr"><span class="ovr big ${ovrClass(overall(p))}">${overall(p)}</span><span class="muted small">Overall</span></div>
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
        <div class="panel form">
          <h2>Training</h2>
          <label>Individual focus
            <select data-ind="${p.id}">${individualOptions(p)}</select>
          </label>
          ${STATS.filter(k => p.stats[k] < capFor(race, k)).map(k => progressRow(p, k)).join('')}
          <p class="small muted">Progress towards the next +1 in each stat. Max for ${/^[aeiou]/i.test(race.name) ? 'an' : 'a'} ${esc(race.name.toLowerCase())}: ${STATS.map(k => `${k} ${capFor(race, k)}`).join(', ')}.</p>
        </div>
        <div class="panel">
          <h2>Contract</h2>
          <dl class="facts">
            <dt>Wage</dt><dd>${p.contract.wage} gold / week</dd>
            <dt>Length</dt><dd>${p.contract.seasons === 1 ? '<span class="injured">Ends after this season</span>' : `${p.contract.seasons} seasons`}</dd>
          </dl>
          <div class="row-buttons left">
            ${p.contract.seasons <= 2 ? `<button class="btn small-btn" data-act="extend" data-id="${p.id}">Extend: 2 seasons at ${extendOffer(p).wage} gold / week</button>` : ''}
            <button class="btn small-btn" data-act="list-player" data-id="${p.id}">${p.listed ? 'Take off the transfer list' : `Transfer list (worth about ${transferValue(game, data, p).toLocaleString('en-US')})`}</button>
            <button class="btn small-btn danger" data-act="release" data-id="${p.id}">Release (${releaseCost(p)} gold)</button>
          </div>
        </div>
      </div>
    </section>
    ${playerStatsPanel(p)}`, 'squad');
}

// ---------- training ----------

function individualOptions(p) {
  const race = data.raceById[p.race];
  const cur = game.training.individual[p.id] || '';
  return `<option value="">None</option>` + STATS.map(k => {
    const max = p.stats[k] >= capFor(race, k);
    return `<option value="${k}" ${cur === k ? 'selected' : ''} ${max ? 'disabled' : ''}>${STAT_NAMES[k]} (${p.stats[k]}${max ? ', max' : ''})</option>`;
  }).join('');
}

function progressRow(p, k) {
  const need = needFor(p.stats[k]);
  const have = Math.min(need, (p.train && p.train[k]) || 0);
  return `<div class="stat"><span class="stat-key" title="${STAT_NAMES[k]}">${k}</span>
    <span class="bar"><span class="fill train" style="width:${Math.round(100 * have / need)}%"></span></span>
    <span class="stat-val small muted">${Math.floor(have)}/${need}</span></div>`;
}

let trainSession = 0;
function screenTraining() {
  const plan = game.training;
  const t = sessionsOf(plan)[trainSession];
  const done = !game.seasonOver && game.trainedFor === trainingKey(game);
  const md = game.seasonOver ? null : fixtureDate(game.season, game.league.round);
  const status = game.seasonOver
    ? 'The season is over. Training starts again next season.'
    : done
      ? `This week's training is done. Changes you make now apply from next week.`
      : `The squad trains this week before the match on ${dayLabel(md)}. Training happens when you press Prepare for the next match.`;
  const players = game.players.slice().sort((a, b) => POSITIONS.indexOf(a.pos) - POSITIONS.indexOf(b.pos) || overall(b) - overall(a));
  return layout(`
    <div class="banner" style="background-image:url(assets/places/training.png)"><span>Training</span></div>
    <p class="muted">${status}</p>
    <div class="tab-row"><div class="seg tabs small-seg">${SESSION_DAYS.map((d, i) => `<button class="${trainSession === i ? 'on' : ''}" data-act="train-session" data-i="${i}">${d}: ${esc(sessionsOf(plan)[i].intensity === 'Rest' ? 'Rest' : sessionsOf(plan)[i].focus)}</button>`).join('')}</div>
      <button class="btn" data-act="brief-open">Weekly briefing with ${ASSISTANT.name.split(' ')[0]}</button></div>
    <div class="training-grid">
      <div>
        <section class="panel">
          <h2>${SESSION_DAYS[trainSession]}: team focus</h2>
          <div class="choice-grid">${Object.entries(FOCUS).map(([k, f]) => `
            <button class="choice ${t.focus === k ? 'on' : ''}" data-act="train-focus" data-v="${k}">
              <strong>${k}</strong><span class="small muted">${esc(f.desc)}</span><span class="small stats-tag">${f.stats.join(' + ')}</span>
            </button>`).join('')}</div>
        </section>
        <section class="panel">
          <h2>${SESSION_DAYS[trainSession]}: intensity</h2>
          <div class="choice-grid four">${Object.entries(INTENSITY).map(([k, f]) => `
            <button class="choice ${t.intensity === k ? 'on' : ''}" data-act="train-intensity" data-v="${k}">
              <strong>${k}</strong><span class="small muted">${esc(f.desc)}</span>
              <span class="small stats-tag">Condition ${f.condition > 0 ? '+' : ''}${Math.round(f.condition / 2)} · Injury risk ${Math.round(f.injury * 500) / 10}%</span>
            </button>`).join('')}</div>
          <p class="small muted">Young players learn faster than old ones, and happy players learn faster than grumpy ones. Injured players do not train.</p>
        </section>
        ${game.lastTraining ? trainingSummary(game.lastTraining).replace("This week's training", game.lastTraining.date ? `Last training (${dayLabel(game.lastTraining.date)})` : 'Last training') : ''}
      </div>
      <section class="panel form">
        <h2>Individual focus</h2>
        <p class="small muted">Each player can also work on one stat of his own, on top of the team focus, on both training days.</p>
        ${players.map(p => {
          const own = plan.individual[p.id];
          return `<div class="ind-row">
            <span class="role">${p.pos}</span>
            <span class="pinfo"><a class="pname" href="#/player/${p.id}">${esc(p.name)}</a><span class="muted small">${raceName(p.race)} · Age ${p.age} · Morale ${p.morale ?? 60}%${p.injury ? ' · <span class="injured">Injured</span>' : ''}</span>
              ${own ? progressRow(p, own) : ''}</span>
            <select data-ind="${p.id}">${individualOptions(p)}</select>
          </div>`;
        }).join('')}
      </section>
    </div>`, 'training');
}

// ---------- recruit ----------

function prospectCard(pr, kind, i) {
  const p = pr.p;
  const race = data.raceById[p.race];
  const ovr = overall(p);
  const ovrText = pr.ranges ? `${Math.max(1, ovr - 2)}-${Math.min(20, ovr + 2)}` : ovr;
  const stats = STATS.map(k => pr.ranges
    ? `<span class="pstat"><b>${k}</b> ${pr.ranges[k][0]}-${pr.ranges[k][1]}</span>`
    : `<span class="pstat"><b>${k}</b> ${p.stats[k]}</span>`).join('');
  return `<div class="panel prospect ${pr.signed ? 'signed' : ''}">
    <div class="prospect-head">${faceHTML(p, 64)}<span class="ovr ${pr.ranges ? 'mid' : ovrClass(ovr)}">${ovrText}</span>
      <div class="pinfo"><strong>${esc(p.name)}</strong><span class="muted small">${race.name} · ${p.pos} · Age ${p.age} · ${esc(data.traits[p.traits[0]].name)}</span>
      ${p.injury ? `<span class="small injured">${esc(p.injury.name)}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'}</span>` : ''}</div></div>
    <div class="pstats">${stats}</div>
    ${pr.note ? `<p class="small muted">${esc(pr.note)}</p>` : ''}
    <div class="prospect-foot"><span>${pr.wage} gold / week${pr.fee ? ` · fee ${pr.fee}` : ''} · ${pr.seasons} ${pr.seasons === 1 ? 'season' : 'seasons'}</span>
      ${pr.signed ? '<span class="kbadge goal">Signed</span>' : `<button class="btn small-btn primary" data-act="sign" data-kind="${kind}" data-i="${i}">Sign</button>`}</div>
  </div>`;
}

let recruitTab = 'local';
function screenRecruit() {
  const pool = recruitPool(game, data);
  const tabs = [['local', 'Tavern and board'], ['tryouts', 'Open tryouts'], ['market', 'Transfer market']];
  let body = '';
  if (recruitTab === 'local') {
    body = `<section class="recruit-sec">
      <div class="banner small-banner" style="background-image:url(assets/places/tavern.png)"><span>The tavern</span></div>
      <p class="small muted">Buy a round and listen to the drunks brag. You only get a rough idea of how good they are. They want a signing fee.</p>
      ${pool.tavernOpen
        ? `<div class="prospects">${pool.tavern.map((pr, i) => prospectCard(pr, 'tavern', i)).join('')}</div>`
        : `<button class="btn primary" data-act="tavern">Buy a round (${TAVERN_COST} gold)</button>`}
    </section>
    <section class="recruit-sec">
      <div class="banner small-banner" style="background-image:url(assets/places/board.png)"><span>The notice board</span></div>
      <p class="small muted">Free agents: no fee, short contracts, honest numbers. Often old, sometimes broken.</p>
      <div class="prospects">${pool.free.map((pr, i) => prospectCard(pr, 'free', i)).join('')}</div>
    </section>`;
  } else if (recruitTab === 'tryouts') {
    const tp = tryoutPool(game, data);
    const t = game.tryouts;
    body = `<section class="recruit-sec">
      <div class="banner small-banner" style="background-image:url(assets/places/tryouts.png)"><span>Open tryouts</span></div>
      <p class="small muted">Hire a field and put up posters. A crowd of hopefuls turns up the week after, and you watch them play: the numbers are close to the truth. A small signing fee.</p>
      ${tp ? `<p class="small">The tryouts were held on ${dayLabel(t.date)}. These hopefuls wait until the next match, then go home.</p>
        <div class="prospects">${tp.map((pr, i) => prospectCard(pr, 'tryout', i)).join('')}</div>`
        : t ? `<p>Tryouts are booked for <strong>${dayLabel(t.date)}</strong>. Come back after the next match to see who turned up.</p>`
        : `<button class="btn primary" data-act="tryouts">Book tryouts (${TRYOUT_COST} gold)</button>`}
    </section>`;
  } else {
    const mk = marketPool(game, data);
    const offers = game.offers || [];
    const listed = game.players.filter(p => p.listed);
    body = `<section class="recruit-sec">
      <div class="banner small-banner" style="background-image:url(assets/places/market.png)"><span>The transfer market</span></div>
      <p class="small muted">Players from other clubs, in your league and the leagues next to it. The selling club knows exactly how good he is. You only get your scout's guess. A transfer fee, and a better wage than he has now.</p>
    </section>
    <section class="panel">
      <h2>Offers for your players</h2>
      ${offers.length ? offers.map((o, i) => `<div class="offer-row"><span><strong>${esc(o.name)}</strong> <span class="muted small">${esc(o.clubName)} offers</span> <b class="gold-text">${o.fee.toLocaleString('en-US')} gold</b></span>
        <span class="offer-btns"><button class="btn small-btn" data-act="decline-offer" data-i="${i}">Decline</button><button class="btn small-btn primary" data-act="accept-offer" data-i="${i}">Accept</button></span></div>`).join('')
        : `<p class="muted small">${listed.length ? 'No offers this week. Clubs make offers after each match.' : 'Put a player on the transfer list from his player card, and clubs will make offers after each match.'}</p>`}
      ${listed.length ? `<p class="small muted">On the transfer list: ${listed.map(p => `<a href="#/player/${p.id}">${esc(p.name)}</a> (worth about ${transferValue(game, data, p).toLocaleString('en-US')})`).join(', ')}.</p>` : ''}
    </section>
    <div class="prospects">${mk.list.map((it, i) => marketCard(it, i)).join('')}</div>`;
  }
  persist();
  return layout(`
    <div class="cal-top"><h1>Recruit</h1><span class="muted">${game.players.length} / ${SQUAD_MAX} players · ${game.gold.toLocaleString('en-US')} gold</span></div>
    <div class="seg tabs">${tabs.map(([k, l]) => `<button class="${recruitTab === k ? 'on' : ''}" data-act="recruit-tab" data-tab="${k}">${l}</button>`).join('')}</div>
    ${body}`, 'recruit');
}

function marketCard(it, i) {
  const p = marketPlayer(game, it);
  if (!p && !it.sold) return '';
  const pp = p || { name: 'Sold', race: 'human', pos: '', age: 0, traits: ['versatile'], stats: {} };
  const race = data.raceById[pp.race];
  const lo = Math.round(STATS.reduce((s, k) => s + it.ranges[k][0], 0) / STATS.length), hi = Math.round(STATS.reduce((s, k) => s + it.ranges[k][1], 0) / STATS.length);
  const ovr = p ? overall(p) : 0;
  return `<div class="panel prospect ${it.sold ? 'signed' : ''}">
    <div class="prospect-head">${p ? faceHTML(p, 64) : ''}<span class="ovr mid">${Math.max(1, ovr - 1)}-${Math.min(20, ovr + 1)}</span>
      <div class="pinfo"><strong>${esc(pp.name)}</strong><span class="muted small">${race.name} · ${pp.pos} · Age ${pp.age} · ${esc(data.traits[pp.traits[0]].name)}</span>
      <span class="small muted">${esc(it.clubName)}, ${esc(it.league)}</span></div></div>
    <div class="pstats">${STATS.map(k => `<span class="pstat"><b>${k}</b> ${it.ranges[k][0]}-${it.ranges[k][1]}</span>`).join('')}</div>
    <div class="prospect-foot"><span>Fee <b class="gold-text">${it.fee.toLocaleString('en-US')}</b> · ${it.wage} gold / week · ${it.seasons} seasons</span>
      ${it.sold ? '<span class="kbadge goal">Signed</span>' : `<button class="btn small-btn primary" data-act="buy" data-i="${i}">Buy</button>`}</div>
  </div>`;
}

// ---------- club: finances and arena ----------

function screenClub() {
  const a = game.club.arena;
  const next = ARENAS[a.level];
  const homeLeft = game.seasonOver ? 0 : game.league.fixtures.slice(game.league.round).filter(r => r.some(f => f.h === 'user')).length;
  const want = demand(game, 1);
  const weekly = sponsorFor(game).weekly - wageBill(game) - upkeep(game);
  const pos = table(game).findIndex(r => r.id === 'user') + 1;
  const ledger = (game.ledger || []).slice(-25).reverse();
  return layout(`
    <div class="banner" style="background-image:url(assets/places/office.png)"><span>${esc(game.club.name)}</span></div>
    <div class="settings-grid">
      <div>
        <section class="panel">
          <h2>Finances</h2>
          <dl class="facts">
            <dt>Gold</dt><dd class="${game.gold < 0 ? 'injured' : ''}">${game.gold.toLocaleString('en-US')}</dd>
            <dt>Wages</dt><dd>-${wageBill(game)} / week</dd>
            <dt>Upkeep</dt><dd>-${upkeep(game)} / week</dd>
            <dt>Sponsor (${esc(sponsorFor(game).name)})</dt><dd>+${sponsorFor(game).weekly} / week</dd>
            <dt>Every week</dt><dd class="${weekly < 0 ? 'injured' : ''}">${weekly > 0 ? '+' : ''}${weekly}</dd>
            <dt>Home match</dt><dd>+${TICKET + ALE} per spectator</dd>
            <dt>Home matches left</dt><dd>${homeLeft}</dd>
            <dt>Prize money</dt><dd>${prizeFor(game, 1)} for 1st, ${prizeFor(game, game.league.clubs.length + 1)} for last${hasPlayed(game) ? ` (now ${ordinal(pos)}: ${prizeFor(game, pos)})` : ''}</dd>
          </dl>
          ${game.debtWeeks ? `<p class="injured">In debt for ${game.debtWeeks} ${game.debtWeeks === 1 ? 'week' : 'weeks'}. After ${DEBT_LIMIT} weeks in a row the board sacks you.</p>` : `<p class="small muted">If the club is in debt for ${DEBT_LIMIT} weeks in a row, the board sacks you.</p>`}
        </section>
        <section class="panel">
          <h2>Arena</h2>
          <div class="arena-pic" style="background-image:url(assets/pitches/${pitchFor(a.name)}_mid.png)"></div>
          <dl class="facts">
            <dt>Now</dt><dd>${esc(a.name)}</dd>
            <dt>Capacity</dt><dd>${a.capacity} spectators</dd>
            <dt>People who want to come</dt><dd>about ${want}</dd>
          </dl>
          <p class="small muted">More people want to come when the team wins. If more want to come than there is room for, you are losing money.</p>
          ${game.construction
            ? `<p>The <strong>${esc(ARENAS[game.construction.level - 1].name)}</strong> is being built. Ready ${constructionDate(game)}.</p>`
            : next && !next.later
              ? `<div class="build"><strong>Next: ${esc(next.name)}</strong><span class="small muted">${next.capacity} spectators · ${next.cost.toLocaleString('en-US')} gold · ${next.weeks} weeks to build · upkeep ${next.upkeep} / week</span>
                 <button class="btn primary small-btn" data-act="build" ${game.gold < next.cost ? 'disabled' : ''}>Build it</button></div>`
              : `<p class="small muted">Bigger arenas come in a later version.${next ? ` Next up: ${esc(next.name)}.` : ''}</p>`}
        </section>
      </div>
      <section class="panel">
        <h2>Ledger</h2>
        ${ledger.length ? `<table class="ledger"><tbody>${ledger.map(e => `<tr><td class="muted small">${e.date || ''}</td><td>${esc(e.text)}</td><td class="${e.amount < 0 ? 'neg' : 'pos'}">${e.amount > 0 ? '+' : ''}${e.amount}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing yet.</p>'}
      </section>
    </div>`, 'club');
}

function screenGameOver() {
  const g = game.gameOver;
  return `<div class="title-screen">
    <div class="logo"><div class="logo-small">Game over</div><div class="logo-big">Sacked</div></div>
    <p>${esc(g.reason)}</p>
    <p class="muted small">${esc(game.club.name)} · Season ${game.season} · ${g.date || ''}</p>
    <div class="menu"><button class="btn primary" data-act="game-over-new">Start a new game</button>
    <button class="btn" data-act="export">Export the save file first</button></div>
  </div>`;
}

// ---------- save manager ----------

let ghFiles = null; // the save files found on GitHub, when listed

let ghListing = false;
function screenSaves() {
  const saves = listSaves();
  const activeId = game?.slotId;
  const full = Object.fromEntries(saves.map(sv => [sv.id, sv.id === activeId ? game : loadSave(sv.id)]));
  // With a token, the saves on GitHub are listed by themselves.
  if (syncOn() && ghFiles === null && !ghListing) {
    ghListing = true;
    ghList(settings.gh).then(f => { ghFiles = f; }).catch(e => { ghFiles = []; toast(e.message, 'bad'); })
      .finally(() => { ghListing = false; if (location.hash.startsWith('#/saves')) render(); });
  }
  const here = new Set(Object.values(full).map(g => g?.ghPath).filter(Boolean));
  const onlyThere = (ghFiles || []).filter(f => !here.has(f.path));
  const syncLine = g => !syncOn() ? '' : g?.sync && !unsent(g)
    ? `<span class="small good">On GitHub · ${esc(g.ghPath)}</span>`
    : '<span class="small muted">Not on GitHub yet. It is sent when you play it.</span>';
  const card = sv => `<div class="panel save-card ${sv.id === activeId ? 'active' : ''}">
      <div class="save-head">${crestHTML(sv.club, 48)}
        <div class="save-info"><span class="save-name"><strong>${esc(sv.club)}</strong>${sv.id === activeId ? ' <span class="kbadge goal">In play</span>' : ''}</span>
          <span class="muted small">${sv.manager ? `Manager ${esc(sv.manager)} · ` : ''}${esc(sv.league)} · Season ${sv.season} · ${esc(sv.date || '')}</span>
          <span class="muted small">${(sv.gold ?? 0).toLocaleString('en-US')} gold · Last played ${fmtDateTime(sv.savedAt)}</span>
          ${syncLine(full[sv.id])}</div></div>
      <div class="row-buttons">
        <button class="btn small-btn primary" data-act="play-save" data-id="${sv.id}">${sv.id === activeId ? 'Continue' : 'Play'}</button>
        <button class="btn small-btn" data-act="export-save" data-id="${sv.id}">Export</button>
        <button class="btn small-btn danger" data-act="delete-save" data-id="${sv.id}">Delete</button>
      </div>
    </div>`;
  const gh = syncOn() ? `<section class="panel">
      <h2>On GitHub, not on this device</h2>
      ${ghFiles === null ? '<p class="muted small">Looking on GitHub...</p>'
        : onlyThere.length ? onlyThere.map(f => `<div class="offer-row"><span><strong>${esc(f.name.replace(/\.json$/, ''))}</strong> <span class="muted small">${Math.round(f.size / 1024)} KB</span></span>
        <span class="row-buttons"><button class="btn small-btn primary" data-act="gh-load-file" data-path="${esc(f.path)}">Get it here</button>
        <button class="btn small-btn danger" data-act="gh-delete-file" data-path="${esc(f.path)}">Delete</button></span></div>`).join('')
        : '<p class="muted small">Every save on GitHub is already on this device.</p>'}
    </section>` : ghFiles ? `<section class="panel">
      <h2>Saves on GitHub</h2>
      ${ghFiles.length ? ghFiles.map(f => `<div class="offer-row"><span><strong>${esc(f.name)}</strong> <span class="muted small">${Math.round(f.size / 1024)} KB</span></span>
        <button class="btn small-btn" data-act="gh-load-file" data-path="${esc(f.path)}">Load</button></div>`).join('')
        : `<p class="muted small">No save files in the folder ${esc(ghFolder())} yet.</p>`}
    </section>` : '';
  return `<div class="narrow saves">
    <button class="btn small-btn" data-go="">Back</button>
    <h1>Saves</h1>
    <p class="small muted">Every club you start is its own save. They are kept in this browser, ${storageUsedKB()} KB in all.${syncOn() ? ' Each save is also kept on GitHub, so you can play it on any device that has your token.' : ' Add a GitHub token in Settings to have the same saves on every device.'}</p>
    <p>${syncBadge()}</p>
    ${gh}
    ${saves.length ? saves.map(card).join('') : '<p class="muted">No saves yet.</p>'}
    <div class="row-buttons">
      <button class="btn primary" data-go="new">New game</button>
      <label class="btn file-btn">Import save file<input type="file" accept=".json,application/json" data-act-change="import"></label>
      ${syncOn() ? '<button class="btn" data-act="gh-refresh">Look on GitHub again</button>' : '<button class="btn" data-act="gh-list">Load from GitHub</button>'}
    </div>
  </div>`;
}

function exportGame(g) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const name = `mud-and-glory-${slug(g.club.name)}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify(g, null, 2)], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A save from a file or from GitHub becomes a save of its own, or replaces the save it came from.
async function addSave(g, where, ghPath, sha = null) {
  const same = listSaves().find(sv => ghPath && loadSave(sv.id)?.ghPath === ghPath);
  if (same) {
    if (!(await confirmBox('Replace this save?', `${same.club} in this browser came from the same file. Loading it replaces that save with ${g.club.name}, season ${g.season}, week ${g.week}.`, 'Replace'))) return;
    g.slotId = same.id;
  } else {
    g.slotId = newSlotId();
  }
  if (ghPath) g.ghPath = ghPath;
  else delete g.ghPath;
  resetLive();
  game = migrate(g);
  delete game.sync;
  persist();
  // A save just fetched from GitHub is already there: nothing to send.
  if (sha) { game.sync = { at: game.savedAt, sha }; saveGame(game, true); }
  toast(`${g.club.name} ${where}.`, 'good');
  go(game.pendingMatch ? 'match' : 'hub');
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
      <p class="small muted">The game is always saved in this browser. With a GitHub token it is also saved to a file in your repo by itself, a few seconds after every change. When you open the game on another device with the same token, it fetches the newest version. Put the token in once on each device.</p>
      <p>${syncBadge()}</p>
      <label>Owner<input data-gh="owner" value="${esc(g.owner)}"></label>
      <label>Repo<input data-gh="repo" value="${esc(g.repo)}"></label>
      ${game ? `<label>File for this save<input data-ghpath="1" value="${esc(game.ghPath)}"></label>` : `<label>Save folder<input data-gh="path" value="${esc(g.path)}"></label>`}
      <label>Token<input data-gh="token" type="password" value="${esc(g.token)}" placeholder="github_pat_..." autocomplete="off"></label>
      <div class="row-buttons">
        <button class="btn" data-go="saves">Saves on GitHub</button>
        <button class="btn primary" data-act="gh-save" ${game ? '' : 'disabled'}>Save to GitHub now</button>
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
      <h2>Saves</h2>
      <p class="small muted">Start another club, switch between clubs, or delete old saves.</p>
      <div class="row-buttons"><button class="btn" data-go="saves">Manage saves</button>
      <button class="btn danger" data-act="delete">Delete this save</button></div>
    </section>` : ''}
    </div>
    <p class="muted small center">A Tale of Mud and Glory v${VERSION}</p>`;
  return game ? layout(body, 'settings') : `<div class="narrow"><button class="btn small-btn" data-go="">Back</button>${body}</div>`;
}

// ---------- GitHub sync ----------
// With a token in Settings, every save lives on GitHub too, so the same clubs are there on every device.
// The game sends its save a few seconds after each change, and when the app is closed or hidden.
// When the app opens or comes back into view it fetches the file, and takes it if it is newer.
// game.sync = { at, sha }: the savedAt time of the version that is on GitHub, and that file's sha.
let syncTimer = null, syncBusy = false;
let syncStatus = { state: 'off', at: null, error: '' };
const syncOn = () => !!settings.gh.token;
const ghAt = path => ({ ...settings.gh, path });
const unsent = g => !g.sync || g.savedAt > g.sync.at;
const sameClub = (a, b) => (a.uid && b.uid ? a.uid === b.uid : a.club?.name === b.club?.name);
const forUpload = g => { const { sync, ...rest } = g; return rest; };
const inMatch = () => location.hash.startsWith('#/match');
function setSync(state, error = '') {
  syncStatus = { state, at: state === 'ok' ? new Date().toISOString() : syncStatus.at, error };
  const el = document.getElementById('sync-status');
  if (el) el.outerHTML = syncBadge();
}
function syncBadge() {
  if (!syncOn()) return '<span id="sync-status" class="sync-badge off">Only on this device. Add a GitHub token in Settings to have your saves everywhere.</span>';
  const t = { saving: 'Saving to GitHub...', checking: 'Checking GitHub...', ok: `Saved on GitHub${syncStatus.at ? ' ' + fmtDateTime(syncStatus.at) : ''}`, error: `GitHub: ${syncStatus.error}`, off: 'GitHub saving is on' }[syncStatus.state] || '';
  return `<span id="sync-status" class="sync-badge ${syncStatus.state}">${esc(t)}</span>`;
}
function scheduleSync(delay = 4000) {
  if (!syncOn() || !game) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
// Take the GitHub version of the save in play.
function useRemote(remote, g) {
  const r = migrate({ ...remote.data, slotId: g.slotId, ghPath: g.ghPath });
  r.sync = { at: r.savedAt, sha: remote.sha };
  resetLive();
  game = r;
  saveGame(game, true);
  render();
}
async function askWhich(remote, g) {
  const d = x => `season ${x.season}, ${x.date || 'week ' + x.week}, saved ${fmtDateTime(x.savedAt)}`;
  return confirmBox('Two versions of this save',
    `${g.club.name} was played both here and on another device. This device: ${d(g)}. GitHub: ${d(remote.data)}. Which one do you want to keep? The other one is replaced.`,
    'Keep this device', false, 'Use the GitHub version');
}
// Send the save in play if it has changes, or take the GitHub version if that is newer.
async function syncNow({ fetchOnly = false } = {}) {
  if (!syncOn() || !game) return;
  if (syncBusy) { scheduleSync(); return; }
  const g = game;
  if (fetchOnly && inMatch()) return;
  if (!fetchOnly && !unsent(g)) return;
  syncBusy = true;
  setSync(fetchOnly ? 'checking' : 'saving');
  try {
    let remote = await ghGet(ghAt(g.ghPath));
    if (remote && !sameClub(remote.data, g)) {
      // Another club already uses this file name (two devices started saves with the same name): use a file of its own.
      const taken = g.ghPath;
      g.ghPath = defaultGhPath(g);
      if (g.ghPath === taken) g.ghPath = `${ghFolder()}/${slug(g.club.name)}-${newUid()}.json`;
      delete g.sync;
      saveGame(g, true);
      remote = await ghGet(ghAt(g.ghPath));
    }
    if (!remote && g.sync?.sha && game === g) {
      // It was on GitHub, and now it is gone: deleted on another device.
      const keep = await confirmBox(`${g.club.name} was deleted on another device`,
        'This save has been deleted from GitHub, probably on another device. Do you want to delete it here too, or keep it and put it back on GitHub?',
        'Keep it and put it back', false, 'Delete it here too');
      if (!keep) { deleteSave(g.slotId); clearTimeout(syncTimer); resetLive(); game = null; setSync('ok'); go(''); return; }
      delete g.sync;
      saveGame(g, true);
    }
    const lastSync = g.sync?.at || '';
    const remoteNewer = remote && remote.data.savedAt > lastSync && remote.sha !== g.sync?.sha;
    if (remoteNewer && game === g) {
      const localChanged = unsent(g) && g.savedAt !== remote.data.savedAt;
      if (!localChanged) {
        if (inMatch()) { syncBusy = false; setSync('ok'); return; }
        useRemote(remote, g);
        toast(`${game.club.name}: brought in newer progress from GitHub.`, 'good');
        setSync('ok');
        return;
      }
      if (!(await askWhich(remote, g))) { useRemote(remote, g); setSync('ok'); return; }
    }
    if (unsent(g) && game === g) {
      const at = g.savedAt;
      const sha = await ghPut(ghAt(g.ghPath), forUpload(g), remote?.sha);
      g.sync = { at, sha };
      saveGame(g, true);
    }
    setSync('ok');
  } catch (e) {
    setSync('error', e.conflict ? 'the file changed on another device. Trying again.' : e.message);
    if (e.conflict) scheduleSync(1500);
  } finally {
    syncBusy = false;
  }
}
// Saves that are not in play but have never been sent (for example saves from before the sync) go up too.
async function syncOthers() {
  if (!syncOn()) return;
  for (const sv of listSaves()) {
    if (sv.id === game?.slotId) continue;
    const g = loadSave(sv.id);
    if (!g || !unsent(g)) continue;
    try {
      migrate(g);
      let remote = await ghGet(ghAt(g.ghPath));
      if (remote && !sameClub(remote.data, g)) { g.ghPath = defaultGhPath(g); delete g.sync; remote = await ghGet(ghAt(g.ghPath)); }
      if (remote && remote.data.savedAt > (g.sync?.at || '')) continue; // newer elsewhere: sorted out when it is played
      if (!remote && g.sync?.sha) continue; // deleted on another device: asked about when it is played
      const at = g.savedAt;
      const sha = await ghPut(ghAt(g.ghPath), forUpload(g), remote?.sha);
      g.sync = { at, sha };
      saveGame(g, true);
    } catch { /* tried again next time */ }
  }
  if (game) setActiveSave(game.slotId);
}

// Send at once when the app is hidden or closed; look for news when it comes back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { clearTimeout(syncTimer); syncNow(); }
  else syncNow({ fetchOnly: true });
});

// ---------- actions ----------

function needToken() {
  if (settings.gh.token) return false;
  toast('Add your GitHub token in Settings first.', 'bad');
  if (!location.hash.startsWith('#/settings')) go('settings');
  return true;
}

const actions = {
  kickoff() { kickoff(); },
  'tavern'() {
    const pool = recruitPool(game, data);
    if (pool.tavernOpen) return;
    if (game.gold < TAVERN_COST) { toast('Not even enough gold for a round of ale.', 'bad'); return; }
    money(game, -TAVERN_COST, 'A round of ale at the tavern');
    pool.tavernOpen = true;
    persist(); render();
  },
  'recruit-tab'(btn) { recruitTab = btn.dataset.tab; render(); },
  tryouts() {
    const res = bookTryouts(game);
    if (!res.ok) { toast(res.msg, 'bad'); return; }
    game.news.push({ week: game.week, text: `Posters are up all over the shire: open tryouts at the ${game.club.arena.name} on ${dayLabel(game.tryouts.date)}.` });
    toast('Tryouts booked.', 'good');
    persist(); render();
  },
  async buy(btn) {
    const it = game.market?.list[Number(btn.dataset.i)];
    const p = it && marketPlayer(game, it);
    if (!p) return;
    if (!(await confirmBox(`Buy ${p.name}?`, `${it.fee.toLocaleString('en-US')} gold to ${it.clubName} now, and ${it.wage} gold every week for ${it.seasons} seasons.`, 'Buy him'))) return;
    const res = buyPlayer(game, data, Number(btn.dataset.i));
    if (!res.ok) { toast(res.msg, 'bad'); return; }
    game.news.push({ week: game.week, text: `${res.player.name} joins from ${res.from} for ${it.fee.toLocaleString('en-US')} gold.` });
    toast(`${res.player.name} signed.`, 'good');
    persist(); render();
  },
  async 'accept-offer'(btn) {
    const o = game.offers?.[Number(btn.dataset.i)];
    if (!o) return;
    if (!(await confirmBox(`Sell ${o.name}?`, `${o.clubName} pays ${o.fee.toLocaleString('en-US')} gold. He leaves at once.`, 'Sell him', true))) return;
    const res = acceptOffer(game, Number(btn.dataset.i));
    if (!res.ok) { toast(res.msg, 'bad'); return; }
    pruneBonds(game);
    game.news.push({ week: game.week, text: `${res.player.name} has been sold to ${res.club} for ${res.fee.toLocaleString('en-US')} gold.` });
    toast(`${res.player.name} sold.`, 'good');
    persist(); render();
  },
  'decline-offer'(btn) {
    game.offers.splice(Number(btn.dataset.i), 1);
    persist(); render();
  },
  'list-player'(btn) {
    const p = game.players.find(x => x.id === btn.dataset.id);
    if (!p) return;
    p.listed = !p.listed;
    toast(p.listed ? `${p.name} is on the transfer list. Offers come after each match.` : `${p.name} is off the transfer list.`, 'good');
    persist(); render();
  },
  async sign(btn) {
    const pool = recruitPool(game, data);
    const pr = (btn.dataset.kind === 'tavern' ? pool.tavern : btn.dataset.kind === 'tryout' ? game.tryouts?.pool || [] : pool.free)[Number(btn.dataset.i)];
    if (!pr) return;
    const cost = pr.fee ? `${pr.fee} gold now and ` : '';
    if (!(await confirmBox(`Sign ${pr.p.name}?`, `${cost}${pr.wage} gold every week for ${pr.seasons} ${pr.seasons === 1 ? 'season' : 'seasons'}.`, 'Sign him'))) return;
    const res = signPlayer(game, btn.dataset.kind, Number(btn.dataset.i));
    if (!res.ok) { toast(res.msg, 'bad'); return; }
    game.news.push({ week: game.week, text: `${res.player.name} has signed for ${game.club.name}.` });
    toast(`${res.player.name} signed.`, 'good');
    persist(); render();
  },
  async release(btn) {
    const p = game.players.find(x => x.id === btn.dataset.id);
    if (!p) return;
    if (game.players.length <= SQUAD_MIN) { toast(`You need at least ${SQUAD_MIN} players.`, 'bad'); return; }
    if (!(await confirmBox(`Release ${p.name}?`, `He gets ${releaseCost(p)} gold to leave (4 weeks' wages). He will not come back.`, 'Release him', true))) return;
    money(game, -releaseCost(p), `Released: ${p.name}`);
    game.players = game.players.filter(x => x.id !== p.id);
    delete game.training.individual[p.id];
    game.news.push({ week: game.week, text: `${p.name} has been released. He spits on the pitch on his way out.` });
    persist(); go('squad');
  },
  extend(btn) {
    const p = game.players.find(x => x.id === btn.dataset.id);
    if (!p) return;
    if ((p.morale ?? 60) < 35) { toast(`${p.name} is too unhappy to sign. Raise his morale first.`, 'bad'); return; }
    if (p.contract.seasons > 2) { toast(`${p.name} still has ${p.contract.seasons} seasons left. Talk again when 2 are left.`, 'bad'); return; }
    const o = extendOffer(p);
    p.contract.seasons += o.seasons;
    p.contract.wage = o.wage;
    game.news.push({ week: game.week, text: `${p.name} has signed a new contract: ${o.seasons} more seasons at ${o.wage} gold a week.` });
    toast('Contract extended.', 'good');
    persist(); render();
  },
  async build() {
    const next = ARENAS[game.club.arena.level];
    if (!next || next.later) return;
    if (!(await confirmBox(`Build the ${next.name}?`, `It costs ${next.cost.toLocaleString('en-US')} gold and takes ${next.weeks} weeks. Upkeep ${next.upkeep} gold a week.`, 'Build it'))) return;
    if (!startBuilding(game)) { toast('Not enough gold.', 'bad'); return; }
    game.news.push({ week: game.week, text: `Work has started on the ${next.name}. The builders want ale in advance.` });
    persist(); render();
  },
  'game-over-new'() { resetLive(); deleteGame(game); game = null; go('new'); },
  'train-focus'(btn) { sessionsOf(game.training)[trainSession].focus = btn.dataset.v; persist(); render(); },
  'train-intensity'(btn) { sessionsOf(game.training)[trainSession].intensity = btn.dataset.v; persist(); render(); },
  'train-session'(btn) { trainSession = Number(btn.dataset.i); render(); },
  'brief-open'(btn, e) { briefingOpen = true; drawBriefing(); },
  'brief-close'() { closeBriefing(); },
  'brief-use'() {
    const b = briefing(game, data);
    if (!b) return;
    game.training.sessions = b.plan.map(x => ({ ...x }));
    persist(); drawBriefing();
    toast(`${ASSISTANT.name.split(' ')[0]}'s plan it is.`, 'good');
  },
  'league-tab'(btn) { leagueTab = btn.dataset.tab; render(); },
  'squad-view'(btn) { squadView = btn.dataset.v; render(); },
  'contract-sort'(btn) { contractSort = btn.dataset.k; render(); },
  'squad-scope'(btn) { squadScope = btn.dataset.v; render(); },
  'squad-sort'(btn) { squadSort = btn.dataset.v; render(); },
  'cal-day'(btn) { calDay = btn.dataset.day; calMonth = calDay.slice(0, 7); render(); },
  'cal-month'(btn) {
    const dir = Number(btn.dataset.dir);
    if (dir === 0) { calMonth = game.date.slice(0, 7); calDay = game.date; }
    else {
      let [y, m] = calMonth.split('-').map(Number);
      m += dir; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
      calMonth = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    }
    render();
  },
  'new-season'() {
    if (!game.seasonOver) return;
    const left = seasonContracts(game);
    startNewSeason(game, data, KITS);
    for (const p of left) game.news.push({ week: 1, text: `${p.name}'s contract has ended. He packs his boots and leaves the village.` });
    const built = checkConstruction(game);
    if (built) game.news.push({ week: 1, text: `The ${built.name} is finished! Room for ${built.capacity} spectators now.` });
    for (const t of topUpSquad(game, data, getClub(game, 'user'), rng(Date.now() >>> 0))) game.news.push({ week: 1, text: t });
    persist();
    render();
  },
  'match-speed'() { cycleSpeed(); },
  'match-skip'() { skipMatch(); },
  'match-stats'() { toggleLiveStats(); },
  'report-half'(btn) { setReportHalf(btn.dataset.v === '1'); render(); },
  'match-continue'() { continueMatch(); },
  'match-pause'() { togglePause(); },
  'coach-open'() { openCoach(); },
  'xi-auto'() { delete game.manualXI; pickedForXI = null; persist(); render(); },
  'xi-cancel'() { pickedForXI = null; render(); },
  'go-roles'() { squadView = 'roles'; go('squad'); },
  'sp-auto'(btn) { if (game.setPieces) delete game.setPieces[btn.dataset.k]; persist(); render(); },
  'coach-close'() { closeCoach(); },
  'coach-pick'(btn) { coachPick(btn.dataset.kind, btn.dataset.id); },
  'coach-sub'() { coachSub(); },
  'coach-move'(btn) { coachMove(btn.dataset.role); },
  'coach-short'() { coachShort(); },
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
    clearTimeout(syncTimer);
    if (!unsent(game)) { toast('This save is already on GitHub.', 'good'); btn.disabled = false; return; }
    await syncNow();
    if (syncStatus.state === 'ok') toast(`Saved to GitHub as ${game.ghPath}.`, 'good');
    else if (syncStatus.state === 'error') toast(syncStatus.error, 'bad');
    btn.disabled = false;
  },
  'gh-refresh'() { ghFiles = null; render(); },
  async 'gh-list'(btn) {
    if (needToken()) return;
    btn.disabled = true;
    try { ghFiles = await ghList(settings.gh); render(); }
    catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  },
  async 'gh-load-file'(btn) {
    btn.disabled = true;
    try {
      const r = await ghGet({ ...settings.gh, path: btn.dataset.path });
      if (!r || !isValidSave(r.data)) toast('That file is not a valid save.', 'bad');
      else await addSave(r.data, 'loaded from GitHub', btn.dataset.path, r.sha);
    } catch (e) { toast(e.message, 'bad'); }
    btn.disabled = false;
  },
  'play-save'(btn) {
    const id = btn.dataset.id;
    if (game?.slotId !== id) {
      const g = loadSave(id);
      if (!g) { toast('That save could not be read.', 'bad'); return; }
      resetLive();
      game = migrate(g);
      setActiveSave(id);
      saveGame(game, true);
      syncNow({ fetchOnly: true });
    }
    go(game.gameOver ? 'hub' : game.pendingMatch ? 'match' : 'hub');
  },
  'export-save'(btn) {
    const g = btn.dataset.id === game?.slotId ? game : loadSave(btn.dataset.id);
    if (g) exportGame(g);
  },
  async 'delete-save'(btn) {
    const sv = listSaves().find(x => x.id === btn.dataset.id);
    if (!sv) return;
    const g = sv.id === game?.slotId ? game : loadSave(sv.id);
    const onGh = syncOn() && g?.ghPath;
    if (!(await confirmBox(`Delete ${sv.club}?`, onGh
      ? `The save is removed from this device and from GitHub, so it is gone on every device. It cannot be undone. Export it first if you want a copy.`
      : `The save is removed from this browser for good. It cannot be undone.`, 'Delete', true))) return;
    if (onGh) {
      btn.disabled = true;
      try { await ghDelete(ghAt(g.ghPath), `Delete save: ${sv.club}`); }
      catch (e) { toast(`Could not delete it on GitHub: ${e.message} Nothing was deleted.`, 'bad'); btn.disabled = false; return; }
    }
    deleteSave(sv.id);
    if (game?.slotId === sv.id) { clearTimeout(syncTimer); resetLive(); game = null; }
    if (ghFiles) ghFiles = ghFiles.filter(f => f.path !== g?.ghPath);
    toast(`${sv.club} deleted${onGh ? ' here and on GitHub' : ''}.`);
    render();
  },
  async 'gh-delete-file'(btn) {
    const path = btn.dataset.path;
    if (!(await confirmBox('Delete this save on GitHub?', `${path} is removed from GitHub for good. It cannot be undone.`, 'Delete', true))) return;
    btn.disabled = true;
    try { await ghDelete(ghAt(path), `Delete save: ${path}`); ghFiles = (ghFiles || []).filter(f => f.path !== path); toast('Deleted on GitHub.'); render(); }
    catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
  },
  export() { if (game) exportGame(game); },
  async delete() {
    const onGh = syncOn() && game.ghPath;
    if (!(await confirmBox(`Delete ${game.club.name}?`, onGh
      ? 'This save is removed from this device and from GitHub, so it is gone on every device. It cannot be undone. Your other saves are not affected.'
      : 'This save is removed from this browser for good. It cannot be undone. Your other saves are not affected.', 'Delete', true))) return;
    if (onGh) {
      try { await ghDelete(ghAt(game.ghPath), `Delete save: ${game.club.name}`); }
      catch (e) { toast(`Could not delete it on GitHub: ${e.message} Nothing was deleted.`, 'bad'); return; }
    }
    clearTimeout(syncTimer); resetLive(); deleteGame(game); game = null; ghFiles = null; toast('Save deleted.'); go('');
  }
};

async function importFile(input) {
  const file = input.files[0];
  if (!file) return;
  let g = null;
  try { g = JSON.parse(await file.text()); } catch { g = null; }
  input.value = '';
  if (!isValidSave(g)) { toast('That file is not a valid save.', 'bad'); return; }
  await addSave(g, 'imported', g.ghPath);
}

// ---------- choosing the eleven: drag a player onto the pitch ----------

let pickedForXI = null; // phone: a player picked with a long press, waiting for a tap on the pitch
let drag = null;
let swallowClick = false;

const DROP = '.ptoken[data-slot], .sp-slot[data-sp-slot], .ptoken[data-coach-off]';
function dropOn(target, playerId) {
  if (target.dataset.coachOff) { coachDrop(playerId, target.dataset.coachOff); return; }
  if (target.dataset.spSlot) {
    const p = game.players.find(x => x.id === playerId);
    if (!p) return;
    game.setPieces = game.setPieces || {};
    game.setPieces[target.dataset.spSlot] = playerId;
    persist(); render();
    return;
  }
  dropOnSlot(playerId, Number(target.dataset.slot));
}

function dropOnSlot(playerId, slot) {
  const p = game.players.find(x => x.id === playerId);
  if (!p) return;
  if (p.injury || p.suspended || p.dead) { toast(`${p.name} cannot play: ${p.injury ? 'injured' : 'suspended'}.`, 'bad'); return; }
  if (placeInXI(game, playerId, slot)) { persist(); render(); }
}

function endDrag() {
  if (!drag) return;
  clearTimeout(drag.timer);
  drag.ghost?.remove();
  document.querySelectorAll('.drop-over').forEach(x => x.classList.remove('drop-over'));
  document.body.classList.remove('dragging');
  drag = null;
}

function startDrag() {
  if (!drag || drag.started) return;
  drag.started = true;
  if (drag.touch) {
    // On a phone: pick the player, then tap a place on the pitch.
    pickedForXI = drag.id;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 800);
    endDrag();
    render();
    if (navigator.vibrate) navigator.vibrate(30);
    return;
  }
  const face = drag.el.querySelector('.face');
  const g = (face || drag.el).cloneNode(true);
  g.classList.add('drag-ghost');
  document.body.appendChild(g);
  drag.ghost = g;
  document.body.classList.add('dragging');
}

document.addEventListener('pointerdown', e => {
  const el = e.target.closest('[data-drag]');
  if (!el || e.button > 0 || !document.querySelector(DROP)) return;
  // In the match Team panel a phone uses taps only (tap on the pitch, then on the bench).
  if (el.closest('#coach') && e.pointerType !== 'mouse') return;
  drag = { id: el.dataset.drag, el, x: e.clientX, y: e.clientY, started: false, touch: e.pointerType !== 'mouse' };
  if (drag.touch) drag.timer = setTimeout(startDrag, 400);
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  const dist = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
  if (!drag.started) {
    if (drag.touch) { if (dist > 10) endDrag(); return; }
    if (dist < 6) return;
    startDrag();
  }
  if (!drag?.ghost) return;
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(DROP);
  document.querySelectorAll('.drop-over').forEach(x => { if (x !== over) x.classList.remove('drop-over'); });
  if (over) over.classList.add('drop-over');
});
document.addEventListener('pointerup', e => {
  if (!drag) return;
  if (drag.started && !drag.touch) {
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 50); // the click that ends a drag, if any, comes right away
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(DROP);
    const id = drag.id;
    endDrag();
    if (over) dropOn(over, id);
    return;
  }
  endDrag();
});
document.addEventListener('pointercancel', endDrag);
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-drag]') && document.querySelector(DROP)) e.preventDefault(); });
// After a drag, or while a player is picked on a phone, a tap does not open the player card.
document.addEventListener('click', e => {
  if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; }
  if (pickedForXI) {
    const slotEl = e.target.closest(DROP);
    if (slotEl && !e.target.closest('[data-act]')) {
      e.preventDefault(); e.stopPropagation();
      const id = pickedForXI; pickedForXI = null;
      dropOn(slotEl, id);
      render();
    } else if (e.target.closest('[data-drag]')) {
      e.preventDefault(); e.stopPropagation();
      pickedForXI = e.target.closest('[data-drag]').dataset.drag;
      render();
    }
  }
}, true);

document.addEventListener('click', e => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) {
    if (location.hash.startsWith('#/new')) readDraft();
    if (goEl.dataset.go === 'calendar') { calMonth = null; calDay = null; }
    go(goEl.dataset.go);
    return;
  }
  const seg = e.target.closest('[data-segval]');
  if (seg) { setSegment(seg.closest('[data-seg]').dataset.seg, seg.dataset.segval); return; }
  const act = e.target.closest('[data-act]');
  if (act && act.tagName === 'A' && act.getAttribute('href') === '#') e.preventDefault();
  if (act && actions[act.dataset.act]) actions[act.dataset.act](act);
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.ind) {
    if (t.value) game.training.individual[t.dataset.ind] = t.value;
    else delete game.training.individual[t.dataset.ind];
    persist();
    render();
  } else if (t.dataset.sess) {
    const x = sessionsOf(game.training)[Number(t.dataset.sess)];
    x[t.dataset.k] = t.value;
    persist();
    drawBriefing();
  } else if (t.dataset.coachRole) {
    coachRole(t.dataset.coachRole, t.value);
  } else if (t.dataset.coachFormation) {
    coachFormation(t.value);
  } else if (t.dataset.coachTempo) {
    coachTempo(t.value);
  } else if (t.dataset.sp) {
    game.setPieces = game.setPieces || {};
    if (t.value) game.setPieces[t.dataset.sp] = t.value; else delete game.setPieces[t.dataset.sp];
    persist();
    render();
  } else if (t.dataset.tac) {
    setTactic(t.dataset.tac, t.value);
    render();
  } else if (t.dataset.set) {
    settings[t.dataset.set] = t.type === 'checkbox' ? t.checked : t.value;
    saveSettings(settings);
  } else if (t.dataset.ghpath && game) {
    game.ghPath = t.value.trim() || defaultGhPath(game);
    delete game.sync;
    persist();
    toast('Saved.');
  } else if (t.dataset.gh) {
    settings.gh[t.dataset.gh] = t.value.trim();
    saveSettings(settings);
    toast('Saved.');
    // A new token or repo: look on GitHub at once.
    ghFiles = null;
    if (syncOn()) { syncNow({ fetchOnly: true }).then(syncOthers); }
    const b = document.getElementById('sync-status'); if (b) b.outerHTML = syncBadge();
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
  const needsGame = ['hub', 'squad', 'player', 'prematch', 'match', 'report', 'league', 'calendar', 'training', 'recruit', 'club', 'more'].includes(path);
  if (game?.gameOver && needsGame) { $app.innerHTML = screenGameOver(); $app.className = 'is-title'; return; }
  if (needsGame && !game) { go(''); return; }
  if (path !== 'match') leaveMatch();
  const screens = {
    '': screenTitle, new: screenNew, hub: screenHub, squad: screenSquad,
    player: () => screenPlayer(arg), settings: screenSettings, saves: screenSaves,
    prematch: screenPrematch, match: screenMatch, report: screenReport, league: screenLeague, calendar: screenCalendar, training: screenTraining, recruit: screenRecruit, club: screenClub, more: screenMore
  };
  $app.innerHTML = (screens[path] || screenTitle)();
  hydrate($app);
  $app.className = path === '' ? 'is-title' : path === 'match' ? 'is-match' : $app.innerHTML.includes('class="bottomnav"') ? 'shell' : '';
  window.scrollTo(0, 0);
  // Every Monday the assistant coach comes to the hub with the week's briefing.
  if (path === 'hub' && needsBriefing(game)) briefingOpen = true;
  if (briefingOpen && game && $app.className === 'shell') drawBriefing(); else briefingOpen = false;
}

// ---------- the assistant's weekly briefing ----------

let briefingOpen = false;

function closeBriefing() {
  briefingOpen = false;
  if (game) { game.briefedFor = trainingKey(game); persist(); }
  document.getElementById('briefing')?.remove();
  if (location.hash.startsWith('#/hub') || location.hash.startsWith('#/training') || location.hash.startsWith('#/calendar')) render();
}

function drawBriefing() {
  const b = briefing(game, data);
  if (!b) { briefingOpen = false; return; }
  let box = document.getElementById('briefing');
  const keep = box?.scrollTop || 0;
  if (!box) { box = document.createElement('div'); box.id = 'briefing'; box.className = 'coach-wrap briefing-wrap'; $app.appendChild(box); }
  const sess = sessionsOf(game.training);
  const formChips = f => (f.length ? f.map(x => `<span class="form-chip f-${x}">${x}</span>`).join('') : '<span class="muted small">No matches yet</span>');
  const bar = (label, a, t) => {
    const max = Math.max(a, t, 1);
    return `<div class="cmp-row"><span class="cmp-v ${a > t ? 'good' : ''}">${a}</span><span class="cmp-bars"><span class="cmp-us" style="width:${(a / max) * 100}%"></span></span>
      <span class="cmp-label">${label}</span><span class="cmp-bars"><span class="cmp-them" style="width:${(t / max) * 100}%"></span></span><span class="cmp-v ${t > a ? 'injured' : ''}">${t}</span></div>`;
  };
  const sessRow = (x, i) => `<div class="sess-row">
      <strong>${SESSION_DAYS[i]}</strong>
      <select data-sess="${i}" data-k="focus" ${x.intensity === 'Rest' ? 'disabled' : ''}>${Object.keys(FOCUS).map(f => `<option ${f === x.focus ? 'selected' : ''}>${f}</option>`).join('')}</select>
      <select data-sess="${i}" data-k="intensity">${Object.keys(INTENSITY).map(f => `<option ${f === x.intensity ? 'selected' : ''}>${f}</option>`).join('')}</select>
      ${b.plan[i].focus !== x.focus || b.plan[i].intensity !== x.intensity ? `<span class="small muted">${ASSISTANT.name.split(' ')[0]} says: ${b.plan[i].intensity === 'Rest' ? 'Rest' : `${b.plan[i].focus}, ${b.plan[i].intensity}`}</span>` : `<span class="small good">As ${ASSISTANT.name.split(' ')[0]} suggests</span>`}
    </div>`;
  const same = b.plan.every((x, i) => x.focus === sess[i].focus && x.intensity === sess[i].intensity);
  box.innerHTML = `<div class="panel coach briefing">
    <div class="brief-head">
      <div class="brief-face mood-${b.mood}">${assistantHTML(b.mood, window.innerWidth < 700 ? 80 : 128)}</div>
      <div><h2>Weekly briefing</h2><p class="small muted">${esc(ASSISTANT.name)}, ${ASSISTANT.title.toLowerCase()} · ${dayLabel(game.date)}</p>
        <div class="speech">${b.lines.map(l => `<p>${esc(l)}</p>`).join('')}</div></div>
    </div>
    <div class="brief-grid">
      <section class="brief-box">
        <h3>Next match · ${dayLabel(fixtureDate(game.season, game.league.round))}</h3>
        <div class="brief-opp">${crestHTML(b.opp.name, 56)}<div><strong>${b.userSide === 'home' ? 'Home' : 'Away'} vs ${esc(b.opp.name)}</strong>
          <span class="small muted">${b.theirPos ? `${ordinal(b.theirPos)} in the table (you are ${ordinal(b.ourPos)})` : 'First match of the season'} · ${esc(b.opp.arena?.name || '')}</span>
          <span class="small muted">Plays ${esc(b.opp.tactics.formation)}, ${esc(b.opp.tactics.mentality.toLowerCase())}, ${esc(b.opp.tactics.aggression.toLowerCase())}</span></div></div>
        <div class="form-line"><span class="small muted">Their form</span>${formChips(b.form)}</div>
        <div class="form-line"><span class="small muted">Your form</span>${formChips(b.ourForm)}</div>
        <div class="cmp"><div class="cmp-head small muted"><span>You</span><span>Them</span></div>
          ${bar('Rating', b.us.rating, b.them.rating)}${bar('Attack', b.us.attack, b.them.attack)}${bar('Defence', b.us.defence, b.them.defence)}${bar('Keeper', b.us.keeper, b.them.keeper)}${bar('Pace', b.us.pace, b.them.pace)}${bar('Brutality', b.us.brutality, b.them.brutality)}</div>
      </section>
      <section class="brief-box">
        <h3>Your squad</h3>
        <dl class="facts">
          <dt>Average condition</dt><dd class="${b.us.condition < 80 ? 'injured' : ''}">${b.us.condition}%</dd>
          <dt>Injured</dt><dd class="${b.injured.length ? 'injured' : ''}">${b.injured.length}</dd>
          <dt>Suspended</dt><dd class="${b.suspended.length ? 'injured' : ''}">${b.suspended.length}</dd>
          <dt>Tired (under 75%)</dt><dd>${b.tired.length}</dd>
          <dt>Unhappy</dt><dd>${b.unhappy.length}</dd>
        </dl>
        ${b.injured.length ? `<p class="small"><span class="injured">Injured:</span> ${b.injured.map(p => `${esc(p.name)} (${esc(p.injury.name.toLowerCase())}, ${p.injury.weeks} ${p.injury.weeks === 1 ? 'week' : 'weeks'})`).join(', ')}</p>` : ''}
        ${b.suspended.length ? `<p class="small"><span class="injured">Suspended:</span> ${b.suspended.map(p => `${esc(p.name)} (${p.suspended} ${p.suspended === 1 ? 'match' : 'matches'})`).join(', ')}</p>` : ''}
        ${b.tired.length ? `<p class="small"><span class="muted">Tired:</span> ${b.tired.map(p => `${esc(p.name)} ${p.condition}%`).join(', ')}</p>` : ''}
      </section>
    </div>
    <section class="brief-box">
      <h3>This week's training</h3>
      ${sess.map(sessRow).join('')}
      <p class="small muted">Each day is half a week of training. Rest: no progress, but legs and moods recover. Individual focus is set on the Training page.</p>
      <div class="row-buttons">
        ${same ? '' : `<button class="btn" data-act="brief-use">Do as ${ASSISTANT.name.split(' ')[0]} says</button>`}
        <button class="btn primary" data-act="brief-close">Done</button>
      </div>
    </section>
  </div>`;
  hydrate(box);
  box.scrollTop = keep;
}

window.addEventListener('hashchange', render);
setTimeout(() => syncNow({ fetchOnly: true }).then(syncOthers), 800);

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

// The league page shows one or two tabs for the table and fixtures depending on screen width.
matchMedia('(min-width: 1000px)').addEventListener('change', () => { if (location.hash.startsWith('#/league')) render(); });
