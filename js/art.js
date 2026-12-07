// Pixel art: sprite sheets, kit colours, faces, club crests, icons and the match stage.
// All sheets are 256x256: player, referee, crowd, icon and effect sheets have 8x8 cells of 32 px,
// face, crest, trophy, staff and emblem sheets have 4x4 cells of 64 px.

let SP = null; // data/sprites.json
const images = {};
const recoloured = {};

export function initArt(sprites) { SP = sprites; }
export const sprites = () => SP;

function load(url) {
  if (!images[url]) {
    images[url] = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { images[url].img = img; resolve(img); };
      img.onerror = e => { images[url].failed = true; reject(e); };
      img.src = url;
    });
  }
  return images[url];
}
const loaded = url => images[url]?.img;
export function preload(urls) { return Promise.all(urls.map(u => load(u).catch(() => null))); }

export const PLAYER_SHEETS = () => Object.keys(SP.players).flatMap(k => [`assets/players/${k}.png`, `assets/players/kit/${k}.png`]);

// Every player sheet has a kit mask: the same picture, where only the shirt and shorts are drawn
// and the red channel holds how light each pixel is. The kit is painted through it.
const maskOf = url => url.startsWith('assets/players/') ? url.replace('assets/players/', 'assets/players/kit/') : null;
const loadWithMask = url => Promise.all([load(url), maskOf(url) ? load(maskOf(url)).catch(() => null) : null]);

// ---------- looks: which sprite sheet and face a player has ----------

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const FACE_SHEETS = { human: ['a', 'b', 'c'], dwarf: ['a', 'b', 'c'], kobold: ['a', 'b', 'c'] };

// The same player always gets the same look (it comes from his name), so nothing needs saving.
export function look(p) {
  const h = hash(`${p.name}|${p.race}`);
  const faces = FACE_SHEETS[p.race] || ['a', 'b'];
  const fv = faces[h % faces.length];
  const sv = SP.faces[p.race]?.[fv] || fv;
  return { sheet: `${p.race}_${sv}`, face: `${p.race}_${fv}`, faceIndex: (h >>> 8) % 16 };
}

// ---------- HTML helpers ----------

// A 64 px cell from a 4x4 sheet, shown at any size.
function cell4(url, index, size, cls, title = '') {
  const c = index % 4, r = Math.floor(index / 4);
  return `<span class="px ${cls}" title="${title}" style="width:${size}px;height:${size}px;background-image:url(${url});background-size:${size * 4}px ${size * 4}px;background-position:-${c * size}px -${r * size}px"></span>`;
}
// A 32 px cell from an 8x8 sheet.
function cell8(url, index, size, cls, title = '') {
  const c = index % 8, r = Math.floor(index / 8);
  return `<span class="px ${cls}" title="${title}" style="width:${size}px;height:${size}px;background-image:url(${url});background-size:${size * 8}px ${size * 8}px;background-position:-${c * size}px -${r * size}px"></span>`;
}

export function faceHTML(p, size = 48) {
  const l = look(p);
  return cell4(`assets/faces/${l.face}.png`, l.faceIndex, size, 'face');
}

const CRESTS = ['rovers', 'wanderers', 'united', 'athletic', 'diggers', 'butchers', 'ploughmen', 'rats', 'boars', 'crows'];
export function crestOf(name) {
  const word = String(name).trim().split(/\s+/).pop().toLowerCase();
  const kind = CRESTS.includes(word) ? word : CRESTS[hash(name) % CRESTS.length];
  return { kind, index: hash(`${name}#crest`) % 16 };
}
export function crestHTML(name, size = 32) {
  const c = crestOf(name);
  return cell4(`assets/crests/${c.kind}.png`, c.index, size, 'crest', name);
}

export const trophyHTML = (size = 64, kind = 'village_league') => cell4(`assets/trophies/${kind}.png`, SP.trophy, size, 'trophy');
// The assistant coach's faces, one per mood (4x4 sheet).
export const ASSISTANT_FACES = { neutral: 0, happy: 1, laughing: 2, proud: 3, worried: 4, scared: 5, angry: 6, furious: 7, thinking: 8, sly: 9, bored: 10, tired: 11, surprised: 12, wink: 13, crying: 14, asleep: 15 };
export const assistantHTML = (mood = 'neutral', size = 64) => cell4('assets/staff/assistant.png', ASSISTANT_FACES[mood] ?? 0, size, 'portrait');
export const chairmanHTML = (size = 64) => cell4('assets/staff/chairman.png', SP.chairman, size, 'portrait');
export const emblemHTML = (size = 96) => cell4('assets/ui/emblem.png', SP.emblem, size, 'emblem');

export function iconHTML(sheet, key, size = 24, title = '') {
  const i = SP.icons[sheet]?.[key];
  if (i == null) return '';
  return cell8(`assets/icons/${sheet}.png`, i, size, `icon ${size < 32 ? 'smooth' : ''}`, title);
}
export const raceIconHTML = (race, size = 24) => iconHTML('races', race, size, race);

// A full-body sprite in club colours: a canvas that is drawn once the sheet has loaded.
export function spriteHTML(p, kit, pose = 'idle', scale = 3) {
  const l = look(p);
  const cell = SP.players[l.sheet]?.[pose];
  const idx = Array.isArray(cell) ? cell[0] : cell;
  return `<canvas class="sprite" width="32" height="32" style="width:${32 * scale}px;height:${32 * scale}px" data-sprite="${l.sheet}|${idx}|${kit}"></canvas>`;
}

export function hydrate(root = document) {
  root.querySelectorAll('canvas[data-sprite]').forEach(cv => {
    const [sheet, idx, kit] = cv.dataset.sprite.split('|');
    const url = sheet === 'referee' ? 'assets/staff/referee.png' : `assets/players/${sheet}.png`;
    loadWithMask(url).then(() => {
      const ctx = cv.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 32, 32);
      ctx.drawImage(kitSheet(url, kit), (idx % 8) * 32, Math.floor(idx / 8) * 32, 32, 32, 0, 0, 32, 32);
    }).catch(() => {});
  });
}

// ---------- kit colours ----------
// The kits are drawn white. White-ish pixels are repainted in the club colour, keeping the shading.

function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }

function kitSheet(url, kit) {
  const key = `${url}|${kit}`;
  if (recoloured[key]) return recoloured[key];
  const img = loaded(url);
  if (!img) return null;
  const mUrl = maskOf(url);
  const mask = mUrl && loaded(mUrl);
  const maskPending = mUrl && !mask && !images[mUrl]?.failed;
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0);
  if (kit && kit !== 'none') {
    const [kr, kg, kb] = hexRgb(kit);
    const d = ctx.getImageData(0, 0, cv.width, cv.height);
    const a = d.data;
    if (mask) {
      // Same shading on every sheet, so a club looks the same on every player.
      const mc = document.createElement('canvas');
      mc.width = mask.width; mc.height = mask.height;
      const mctx = mc.getContext('2d');
      mctx.drawImage(mask, 0, 0);
      const m = mctx.getImageData(0, 0, mc.width, mc.height).data;
      for (let i = 0; i < a.length; i += 4) {
        if (!a[i + 3] || m[i + 3] < 128) continue;
        const light = 0.35 + 0.8 * (m[i] / 255);
        a[i] = Math.min(255, kr * light); a[i + 1] = Math.min(255, kg * light); a[i + 2] = Math.min(255, kb * light);
      }
    } else {
      for (let i = 0; i < a.length; i += 4) {
        if (!a[i + 3]) continue;
        const r = a[i], g = a[i + 1], b = a[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mn >= 135 && mx - mn <= 40) {
          const light = 0.45 + 0.75 * ((r + g + b) / 765);
          a[i] = Math.min(255, kr * light); a[i + 1] = Math.min(255, kg * light); a[i + 2] = Math.min(255, kb * light);
        }
      }
    }
    ctx.putImageData(d, 0, 0);
  }
  // While the mask is still loading, draw this once without caching it.
  if (!maskPending || !kit || kit === 'none') recoloured[key] = cv;
  return cv;
}

// ---------- the match stage ----------
// A 344x192 scene above the commentary. Every line of commentary gets a small scene.

const W = 344, H = 192, GROUND = 182;

function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function pitchFor(arenaName) {
  const words = String(arenaName).split(/\s+/);
  return SP.arenas[arenaName] || SP.arenas[words[words.length - 1]] || 'mud_field';
}

const GOAL_X = 248; // left edge of the goal frame in the *_goal pitch pictures

// Player sheets whose catching picture shows the keeper holding the ball.
const CATCH_HOLDS_BALL = new Set(['dwarf_a', 'dwarf_b', 'golem_a', 'golem_b', 'hobgoblin_a', 'hobgoblin_b', 'human_a', 'human_b', 'human_c',
  'lizardfolk_a', 'lizardfolk_b', 'ogre_a', 'ogre_b', 'orc_a', 'troll_a', 'troll_b']);

export class Stage {
  constructor(canvas, { home, away, pitch, crowd, gore, seed }) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.home = home; this.away = away; // { kit, players: [...] }
    this.pitch = pitch;
    this.gore = gore;
    const r = seeded(seed || 1);
    const n = Math.max(5, Math.min(26, Math.round((crowd || 30) / 7)));
    this.crowd = Array.from({ length: n }, (_, i) => {
      const sheet = r() < 0.75 ? (r() < 0.5 ? 1 : 4) : (r() < 0.5 ? 2 : 3);
      return { sheet, cell: Math.floor(r() * 64), x: 6 + (i + r() * 0.8) * ((W - 12) / n), y: 118 + Math.floor(r() * 6), phase: r() * 6 };
    }).sort((a, b) => a.y - b.y);
    this.scene = { kind: 'idle' };
    this.t0 = performance.now();
    const urls = [`assets/pitches/${pitch}_mid.png`, `assets/pitches/${pitch}_goal.png`, 'assets/staff/referee.png',
      'assets/fx/ball.png', 'assets/fx/blood.png', 'assets/fx/items.png', 'assets/fx/hits.png',
      'assets/crowd/crowd_1.png', 'assets/crowd/crowd_2.png', 'assets/crowd/crowd_3.png', 'assets/crowd/crowd_4.png'];
    for (const t of [home, away]) for (const p of t.players) urls.push(`assets/players/${look(p).sheet}.png`, `assets/players/kit/${look(p).sheet}.png`);
    preload([...new Set(urls)]).then(() => { this.ready = true; });
    this.running = true;
    const tick = () => { if (!this.running) return; this.draw(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }

  stop() { this.running = false; }

  find(name) {
    if (!name) return null;
    for (const side of ['home', 'away']) {
      const p = this[side].players.find(x => x.name === name);
      if (p) return { p, side };
    }
    return null;
  }

  // Pick a scene for a commentary event.
  show(e) {
    const v = e.vars || {};
    const side = e.team || 'home';
    const other = side === 'home' ? 'away' : 'home';
    const pick = (name, s) => this.find(name) || this.anyone(s);
    const sc = { kind: 'idle', side, t0: performance.now() };
    const t = e.type;
    if (['goal', 'crit_goal'].includes(t)) Object.assign(sc, { kind: 'goal', a: pick(v.a, side), gk: pick(v.gk, other), crit: t === 'crit_goal' });
    else if (t === 'save') Object.assign(sc, { kind: 'save', a: pick(v.a, other), gk: pick(v.gk, side) });
    else if (t === 'miss') Object.assign(sc, { kind: 'miss', a: pick(v.a, side), gk: pick(v.gk, other) });
    else if (t === 'fumble') Object.assign(sc, { kind: 'fumble', a: pick(v.a, side) });
    else if (['chance', 'free_kick', 'penalty', 'lucky'].includes(t)) Object.assign(sc, { kind: 'run', a: pick(v.a, side), d: this.anyone(other) });
    else if (t === 'dispossessed') Object.assign(sc, { kind: 'tackle', d: pick(v.d, side), a: pick(v.a, other), clean: true });
    else if (t === 'foul') Object.assign(sc, { kind: 'tackle', d: pick(v.d, side), a: pick(v.a, other), whistle: true });
    else if (['yellow', 'second_yellow', 'red'].includes(t)) Object.assign(sc, { kind: 'card', d: pick(v.d, side), card: t === 'yellow' ? 'yellow' : 'red' });
    else if (t === 'trick_ok') Object.assign(sc, { kind: 'dive', a: pick(v.a, side), ok: true });
    else if (t === 'trick_fail') Object.assign(sc, { kind: 'dive', a: pick(v.a, side), ok: false });
    else if (t.startsWith('injury_')) Object.assign(sc, { kind: 'hurt', a: pick(v.a, side), d: pick(v.d, other), level: t.replace('injury_', '') });
    else if (t === 'death') Object.assign(sc, { kind: 'death', a: pick(v.a, side), d: pick(v.d, other) });
    else if (t === 'stoneskin' || t === 'regen') Object.assign(sc, { kind: 'shrug', a: pick(v.a, side), d: pick(v.d, other) });
    else if (t === 'sub') Object.assign(sc, { kind: 'sub', a: pick(v.a, side) });
    else if (t === 'abandoned') Object.assign(sc, { kind: 'abandoned' });
    else if (['kickoff', 'halftime', 'fulltime'].includes(t)) Object.assign(sc, { kind: 'whistle', a: this.anyone('home'), d: this.anyone('away') });
    else Object.assign(sc, { kind: 'idle', a: pick(v.a, side), d: this.anyone(other) });
    this.scene = sc;
  }

  anyone(side) {
    const ps = this[side].players.filter(p => !p.injury);
    const p = ps[Math.floor(Math.random() * ps.length)] || this[side].players[0];
    return p ? { p, side } : null;
  }

  // ---------- drawing ----------

  img(url) { return loaded(url); }

  sheetFor(who) {
    const l = look(who.p);
    return { sheet: l.sheet, url: `assets/players/${l.sheet}.png`, poses: SP.players[l.sheet], kit: this[who.side].kit };
  }

  // Draw one 32x32 cell, scaled, with its feet at (x, y). flip = face left.
  cell(url, idx, x, y, { scale = 2, flip = false, kit = null, rot = 0 } = {}) {
    const src = kit ? kitSheet(url, kit) : this.img(url);
    if (!src) return;
    const c = this.ctx, s = 32 * scale;
    c.save();
    c.translate(Math.round(x), Math.round(y));
    if (rot) c.rotate(rot);
    if (flip) c.scale(-1, 1);
    c.drawImage(src, (idx % 8) * 32, Math.floor(idx / 8) * 32, 32, 32, -s / 2, -s, s, s);
    c.restore();
  }

  actor(who, pose, x, opts = {}) {
    if (!who) return;
    const s = this.sheetFor(who);
    let idx = s.poses[pose];
    if (Array.isArray(idx)) idx = idx[Math.floor(performance.now() / 120) % idx.length];
    this.cell(s.url, idx, x, opts.y ?? GROUND, { kit: s.kit, flip: opts.flip, scale: opts.scale ?? 2 });
  }

  referee(pose, x, flip = false) {
    let idx = SP.referee[pose];
    if (Array.isArray(idx)) idx = idx[Math.floor(performance.now() / 120) % idx.length];
    this.cell('assets/staff/referee.png', idx, x, GROUND, { flip });
  }

  ball(x, y, spin = 0) {
    const f = SP.ball[Math.floor(spin) % SP.ball.length];
    this.cell('assets/fx/ball.png', f, x, y + 6, { scale: 0.55 });
  }

  item(name, x, y = GROUND, scale = 1) { this.cell('assets/fx/items.png', SP.items[name], x, y, { scale }); }

  blood(kind, i, x, y, scale = 1) {
    if (!this.gore) return;
    const list = SP.blood[kind];
    this.cell('assets/fx/blood.png', list[i % list.length], x, y, { scale });
  }

  // Goal scenes are drawn with the goal on the right. When the away team attacks, the whole
  // picture is mirrored so each team always attacks its own end and keeps its own keeper.
  draw() {
    const c = this.ctx, sc = this.scene;
    const goalView = ['goal', 'save', 'miss'].includes(sc.kind);
    const attacker = sc.kind === 'save' ? (sc.side === 'home' ? 'away' : 'home') : sc.side;
    const mirror = goalView && attacker === 'away';
    c.save();
    if (mirror) { c.translate(W, 0); c.scale(-1, 1); }
    this.drawScene();
    c.restore();
  }

  drawScene() {
    const c = this.ctx;
    const sc = this.scene;
    const now = performance.now();
    const t = (now - (sc.t0 || this.t0)) / 1000;
    const goalView = ['goal', 'save', 'miss'].includes(sc.kind);
    const bg = this.img(`assets/pitches/${this.pitch}_${goalView ? 'goal' : 'mid'}.png`);
    if (!bg) { c.fillStyle = '#2a2017'; c.fillRect(0, 0, W, H); return; }
    c.drawImage(bg, 0, 0);

    // The crowd, small and far away. They jump on goals.
    const cheer = sc.kind === 'goal' && t > 0.6;
    for (const p of this.crowd) {
      const bob = cheer ? Math.abs(Math.sin(now / 90 + p.phase)) * 4 : Math.abs(Math.sin(now / 900 + p.phase)) * 0.6;
      // In the goal view the goal and its net fill the right side: keep the crowd left of it.
      const x = goalView ? 6 + (p.x - 6) * (GOAL_X - 18) / (W - 12) : p.x;
      this.cell(`assets/crowd/crowd_${p.sheet}.png`, p.cell, x, p.y - bob, { scale: 0.75 });
    }

    const ease = (a, b, k) => a + (b - a) * Math.max(0, Math.min(1, k));
    const spin = now / 70;
    switch (sc.kind) {
      case 'goal':
      case 'save':
      case 'miss': {
        const kickT = 0.45, flyT = 0.7;
        const k = (t - kickT) / flyT;
        this.actor(sc.a, t < kickT ? 'run' : t < kickT + 0.5 || sc.kind !== 'goal' ? 'kick' : 'celebrate', t < kickT ? ease(120, 180, t / kickT) : 180);
        // Only one ball is ever on screen. Kicking and diving pictures have no ball in them:
        // the ball is drawn on its own. A keeper who catches it holds it in his catching picture,
        // so he only takes that pose once the ball reaches him.
        const caught = sc.kind === 'save' && k >= 1;
        const gkPose = t < kickT + 0.15 ? 'idle' : sc.kind === 'save' ? (caught ? 'catch' : 'idle') : 'dive';
        this.actor(sc.gk, gkPose, sc.kind === 'save' ? 292 : 285, { flip: true, y: gkPose === 'dive' ? GROUND - 6 : GROUND });
        const heldInPicture = sc.gk && CATCH_HOLDS_BALL.has(this.sheetFor(sc.gk).sheet);
        if (t < kickT) this.ball(ease(140, 200, t / kickT), GROUND - 4, spin);
        else if (sc.kind === 'goal') this.ball(ease(205, 326, k), ease(GROUND - 10, GROUND - 40, k) + (k > 1 ? Math.min(30, (k - 1) * 40) : 0), spin);
        else if (sc.kind === 'save') { if (!caught || !heldInPicture) this.ball(ease(205, 284, k), ease(GROUND - 10, GROUND - 36, k), caught ? 0 : spin); }
        else this.ball(ease(205, 360, k), ease(GROUND - 10, 60, k), spin);
        if (sc.crit && t > kickT && t < kickT + 0.4) this.cell('assets/fx/hits.png', 48 + Math.floor(t * 20) % 4, 200, GROUND - 16, { scale: 1.5 });
        break;
      }
      case 'run':
        // Runs with the ball, then stops with it at his feet instead of running on the spot.
        const runT = 2.2, arrived = t >= runT;
        const rx = ease(40, 200, t / runT);
        this.actor(sc.a, arrived ? 'idle' : 'run', rx);
        this.ball(rx + 22, GROUND - 4, arrived ? 0 : spin);
        this.actor(sc.d, 'idle', 270, { flip: true });
        break;
      case 'tackle': {
        const hit = t > 0.35;
        this.actor(sc.a, hit ? 'fall' : 'run', hit ? 165 : ease(110, 160, t / 0.35));
        this.actor(sc.d, 'tackle', ease(260, 190, t / 0.35), { flip: true });
        if (hit && t < 0.8) this.cell('assets/fx/hits.png', 8 + (Math.floor(t * 16) % 4), 175, GROUND - 4, { scale: 1 });
        if (sc.whistle && t > 0.6) this.referee('whistle', 280, true);
        break;
      }
      case 'card':
        this.actor(sc.d, 'idle', 130);
        this.referee(t < 0.4 ? 'run' : sc.card, t < 0.4 ? ease(300, 210, t / 0.4) : 210, true);
        break;
      case 'dive':
        this.actor(sc.a, 'hurt', 160);
        this.referee(sc.ok ? 'point' : 'yellow', 240, true);
        break;
      case 'hurt':
      case 'death': {
        const bad = sc.kind === 'death' || sc.level !== 'light';
        if (bad) this.blood('pool', sc.kind === 'death' ? 3 : 1, 160, GROUND + 4, 1.6);
        this.actor(sc.a, 'hurt', 160);
        if (t < 0.6) this.blood('spray', Math.floor(t * 12), 165, GROUND - 20, 1.2);
        this.blood('splat', 2, 132, GROUND - 2, 0.8);
        if (bad) this.blood('splat', 5, 190, GROUND - 6, 0.6);
        this.actor(sc.d, sc.kind === 'death' ? 'idle' : 'celebrate', 245, { flip: true });
        if (sc.kind === 'death' && t > 1) this.item('coffin', 70, GROUND, 1.6);
        else if (bad && t > 1) this.item('stretcher', 70, GROUND, 1.4);
        break;
      }
      case 'shrug':
        this.actor(sc.a, 'idle', 160);
        this.actor(sc.d, 'fall', 215, { flip: true });
        break;
      case 'sub':
        this.actor(sc.a, t < 1.2 ? 'run' : 'idle', ease(-20, 150, t / 1.2));
        break;
      case 'abandoned':
        this.referee(t < 1 ? 'scared' : 'run', t < 1 ? 172 : ease(172, 400, (t - 1) / 1.5), t >= 1 ? false : false);
        break;
      case 'whistle':
        this.actor(sc.a, 'idle', 110);
        this.actor(sc.d, 'idle', 234, { flip: true });
        this.referee('whistle', 172);
        this.ball(172, GROUND - 2, 0);
        break;
      default:
        this.actor(sc.a, 'idle', 130);
        this.actor(sc.d, 'idle', 214, { flip: true });
    }
  }
}
