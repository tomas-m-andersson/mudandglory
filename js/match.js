// Match engine. A match is about 30 moments. Each moment is decided with d20 rolls.
// The engine is stepped one moment at a time so tactics can change during the match.

import { rng as makeRng, overall, clamp } from './gen.js';

export const FORMATIONS = {
  '4-4-2': { DEF: 4, MID: 4, FWD: 2 },
  '4-3-3': { DEF: 4, MID: 3, FWD: 3 },
  '5-3-2': { DEF: 5, MID: 3, FWD: 2 },
  '3-5-2': { DEF: 3, MID: 5, FWD: 2 }
};
export const MENTALITIES = ['Defensive', 'Balanced', 'Attacking'];
export const AGGRESSIONS = ['Clean', 'Hard', 'Dirty'];
export const TEMPOS = ['Slow build-up', 'Mixed', 'Direct'];

const MENT = {
  Defensive: { att: -2, def: 2, poss: -0.04 },
  Balanced: { att: 0, def: 0, poss: 0 },
  Attacking: { att: 2, def: -2, poss: 0.04 }
};
const AGG = {
  Clean: { tackle: -2, foul: -4, hurt: -4 },
  Hard: { tackle: 1, foul: 0, hurt: 0 },
  Dirty: { tackle: 3, foul: 4, hurt: 4 }
};
const TEMPO = {
  'Slow build-up': { stat: 'TEC', att: -1 },
  Mixed: { stat: 'TEC', att: 0 },
  Direct: { stat: 'PAC', att: 1 }
};

// Best available XI for a formation, plus up to 5 on the bench.
// manual: the manager's own choice, a list of { id, role }. Players who cannot play are replaced
// by the best one available for that role.
export function pickLineup(players, formation, manual = null) {
  const avail = players.filter(p => !p.injury && !p.dead && !p.suspended);
  const ok = new Set(avail.map(p => p.id));
  const used = new Set();
  const xi = [];
  const need = { GK: 1, ...FORMATIONS[formation] };
  const best = list => list.sort((a, b) => overall(b) - overall(a));
  for (const pos of ['GK', 'DEF', 'MID', 'FWD']) {
    let n = need[pos];
    for (const m of manual || []) {
      if (n > 0 && m.role === pos && ok.has(m.id) && !used.has(m.id)) { used.add(m.id); xi.push({ id: m.id, role: pos }); n--; }
    }
    const cands = best(avail.filter(p => p.pos === pos && !used.has(p.id)));
    for (let i = 0; i < n; i++) {
      const p = cands[i] || best(avail.filter(x => !used.has(x.id)))[0];
      if (p) { used.add(p.id); xi.push({ id: p.id, role: pos }); }
    }
  }
  const bench = best(avail.filter(p => !used.has(p.id))).slice(0, 5).map(p => p.id);
  return { xi, bench };
}

// The user's starting eleven: their own picks where they made them.
export const userLineup = game => pickLineup(game.players, game.tactics.formation, game.manualXI);

// Put a player into a place in the eleven (index in the lineup). A player already in the eleven swaps places.
export function placeInXI(game, playerId, slot) {
  const xi = userLineup(game).xi.map(x => ({ ...x }));
  if (!xi[slot]) return false;
  const from = xi.findIndex(x => x.id === playerId);
  if (from === slot) return false;
  if (from >= 0) { xi[from].id = xi[slot].id; }
  xi[slot].id = playerId;
  game.manualXI = xi;
  return true;
}

// manual: the side whose substitutions the user makes (injured players wait for the user's choice).
export function createMatch({ home, away, seed, settings, text, crowd = 50, manual = null }) {
  const r = makeRng(seed);
  const d20 = () => 1 + Math.floor(r() * 20);
  const pick = arr => arr[Math.floor(r() * arr.length)];
  const events = [];
  const st = {};
  let curPoss = null, momentNo = 0;
  let half = 1;

  const teams = { home, away };
  for (const side of ['home', 'away']) {
    const t = teams[side];
    t.side = side;
    t.score = 0;
    t.subsLeft = 3;
    t.byId = Object.fromEntries(t.players.map(p => [p.id, p]));
    t.bench = [...t.lineup.bench];
    t.on = t.lineup.xi.map(({ id, role }) => addState(t, t.byId[id], role));
    t.needSub = [];
    t.setPieces = { ...(t.setPieces || {}) };
    // No captain chosen: the most disciplined player on the pitch wears the armband.
    if (!t.setPieces.captain || !t.on.some(x => x.p.id === t.setPieces.captain)) {
      t.setPieces.captain = [...t.on].sort((a, b) => b.p.stats.DIS + b.p.level - a.p.stats.DIS - a.p.level)[0]?.p.id;
    }
  }
  let lastMin = 0;

  function addState(t, p, role) {
    const s = { p, team: t, role, yellow: 0, rating: 6, goals: 0, saves: 0, shots: 0, onTarget: 0, tackles: 0, fouls: 0, injury: null, sentOff: false, dead: false, out: false, lucky: false, trick: 0, minutes: 0, from: 0 };
    st[p.id] = s;
    return s;
  }

  const other = t => (t === home ? away : home);
  const active = t => t.on.filter(s => !s.out);
  const has = (s, t) => s.p.traits.includes(t);
  const count = (t, race) => active(t).filter(x => x.p.race === race).length;
  let blood = false; // set by the first injury: gnolls go into a frenzy

  // Bonuses from traits and team chemistry that apply to every roll.
  // The captain on the pitch keeps heads cool, and rallies the team when it is behind.
  const captainOn = t => active(t).some(x => x.p.id === t.setPieces.captain);
  function traitBonus(s) {
    let b = s.team.chem || 0;
    if (s.team.score < other(s.team).score && captainOn(s.team)) b += 1;
    if (has(s, 'pack_tactics') && count(s.team, 'kobold') >= 2) b += 1;
    if (has(s, 'blood_frenzy') && blood) b += 2;
    return b;
  }

  // Stat after fatigue and condition.
  function eff(s, k, min) {
    const fatigue = (min / 90) * Math.max(0, 20 - s.p.stats.STA) / 5;
    const cond = (100 - (s.p.condition ?? 100)) / 20;
    const morale = ((s.p.morale ?? 60) - 60) / 25; // happy players play a little better
    return s.p.stats[k] - fatigue - cond + morale;
  }

  function weighted(list, k, min) {
    if (!list.length) return null;
    const ws = list.map(s => Math.max(1, eff(s, k, min)));
    let x = r() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) { if ((x -= ws[i]) < 0) return list[i]; }
    return list[list.length - 1];
  }

  function pickRole(t, roles, k, min) {
    const list = active(t).filter(s => roles.includes(s.role));
    return weighted(list.length ? list : active(t).filter(s => s.role !== 'GK'), k, min) || active(t)[0];
  }

  // The chosen taker for a set piece, if he is on the pitch. Otherwise someone suitable steps up.
  // Automatic: the best outfield player on the pitch for the job, the same one the squad page shows.
  function taker(t, kind, stat) {
    const id = t.setPieces[kind];
    const chosen = id && active(t).find(x => x.p.id === id);
    if (chosen) return chosen;
    const field = active(t).filter(x => x.role !== 'GK');
    return [...(field.length ? field : active(t))].sort((a, b) => b.p.stats[stat] - a.p.stats[stat])[0];
  }

  function keeper(t) {
    return active(t).find(s => s.role === 'GK') || active(t).sort((a, b) => b.p.stats.GK - a.p.stats.GK)[0];
  }

  function say(min, key, vars, extra = {}) {
    let k = key;
    if (settings.gore && text[`${key}_gore`]) k = `${key}_gore`;
    let line = pick(text[k]);
    for (const [name, val] of Object.entries(vars)) line = line.split(`{${name}}`).join(val);
    lastMin = min;
    events.push({ min, text: line, type: key, score: [home.score, away.score], vars, poss: curPoss, mi: momentNo, ...extra });
  }

  function roll(s, k, min) {
    let raw = d20();
    if (raw === 1 && s.p.traits.includes('lucky') && !s.lucky) {
      s.lucky = true;
      say(min, 'lucky', { a: s.p.name });
      raw = d20();
    }
    let total = raw + eff(s, k, min) + traitBonus(s);
    if (k === 'DEF' && has(s, 'formation_drill')) total += Math.min(3, count(s.team, 'hobgoblin') - 1);
    return { raw, total };
  }

  function takeOff(t, s, min) {
    s.out = true;
    s.minutes = min - s.from;
    if (s.sentOff) return;
    const cands = t.bench.map(id => t.byId[id]).filter(Boolean);
    if (t.side === manual && t.subsLeft > 0 && cands.length) {
      // The manager decides who comes on. Until then the team plays a man short.
      t.needSub.push({ out: s.p.id, role: s.role });
      return;
    }
    autoSub(t, s, min, cands);
  }

  function autoSub(t, s, min, cands = t.bench.map(id => t.byId[id]).filter(Boolean)) {
    if (t.subsLeft > 0 && cands.length) {
      cands.sort((a, b) => (b.pos === s.role) - (a.pos === s.role) || overall(b) - overall(a));
      const inP = cands[0];
      t.bench = t.bench.filter(id => id !== inP.id);
      t.subsLeft--;
      const ns = addState(t, inP, s.role);
      ns.from = min;
      t.on.push(ns);
      say(min, 'sub', { team: t.name, a: inP.name, b: s.p.name }, { team: t.side, pin: inP.id, pout: s.p.id, role: s.role });
    } else {
      say(min, 'no_sub', { team: t.name }, { team: t.side });
    }
  }

  function card(s, min, straightRed) {
    const t = s.team;
    if (straightRed) {
      s.rating -= 2; s.sentOff = true;
      say(min, 'red', { d: s.p.name }, { team: t.side, highlight: true, kind: 'red', pid: s.p.id });
      takeOff(t, s, min);
    } else if (s.yellow === 1) {
      s.yellow = 2; s.rating -= 1.5; s.sentOff = true;
      say(min, 'second_yellow', { d: s.p.name }, { team: t.side, highlight: true, kind: 'red', pid: s.p.id });
      takeOff(t, s, min);
    } else {
      s.yellow = 1; s.rating -= 0.5;
      say(min, 'yellow', { d: s.p.name }, { team: t.side, kind: 'yellow', pid: s.p.id });
    }
  }

  function frenzy(min) {
    if (blood) return;
    blood = true;
    for (const t of [home, away]) {
      const g = active(t).find(x => has(x, 'blood_frenzy'));
      if (g) say(min, 'frenzy', { a: g.p.name }, { team: t.side });
    }
  }

  function injure(victim, by, margin, min) {
    const v = victim, vars = { a: v.p.name, d: by.p.name };
    if (v.p.traits.includes('stoneskin')) { say(min, 'stoneskin', vars, { team: v.team.side }); return; }
    let sev = Math.floor(r() * 100) + margin * 2;
    if (has(v, 'thick_hide')) sev -= 25;
    if (sev >= 0) frenzy(min);
    if (sev < 75) {
      if (v.p.traits.includes('regeneration')) { say(min, 'regen', vars, { team: v.team.side }); return; }
      v.injury = { level: 'light', name: pick(text.injuries.light), weeks: Math.floor(r() * 2) };
      v.rating -= 0.3;
      say(min, 'injury_light', vars, { team: v.team.side, kind: 'injury', pid: v.p.id });
      return;
    }
    if (sev < 98) {
      v.injury = { level: 'serious', name: pick(text.injuries.serious), weeks: 3 + Math.floor(r() * 6) };
      say(min, 'injury_serious', vars, { team: v.team.side, highlight: true, kind: 'injury', pid: v.p.id });
    } else if (settings.deaths && r() < 0.1) {
      v.dead = true;
      say(min, 'death', vars, { team: v.team.side, highlight: true, kind: 'death', pid: v.p.id });
    } else {
      v.injury = { level: 'permanent', name: pick(text.injuries.permanent), weeks: 4 + Math.floor(r() * 7) };
      say(min, 'injury_permanent', vars, { team: v.team.side, highlight: true, kind: 'injury', pid: v.p.id });
    }
    takeOff(v.team, v, min);
  }

  // A tackle: may hurt the victim and may be a foul. Returns true if it was a foul.
  function tackle(tackler, victim, min) {
    const tt = tackler.team.tactics;
    const brutal = tackler.p.traits.includes('brutal_tackle') ? 1.6 : 1;
    const bru = eff(tackler, 'BRU', min);
    const hurt = d20() + (bru / 2) * brutal + AGG[tt.aggression].hurt;
    const resist = 19 + eff(victim, 'STR', min) / 3;
    const foulRoll = d20() + eff(tackler, 'DIS', min) - AGG[tt.aggression].foul - (bru / 4) * (brutal > 1 ? 1.3 : 1) - (has(tackler, 'blood_frenzy') && blood ? 2 : 0) + (captainOn(tackler.team) ? 1 : 0);
    const foul = foulRoll < 13;
    if (hurt > resist) injure(victim, tackler, Math.round(hurt - resist), min);
    if (foul) {
      tackler.fouls++;
      say(min, 'foul', { a: victim.p.name, d: tackler.p.name }, { team: tackler.team.side, kind: 'foul' });
      tackler.rating -= 0.2;
      const c = d20() + bru / 2 + (hurt > resist ? 4 : 0) + (tt.aggression === 'Dirty' ? 2 : 0);
      if (c >= 27) card(tackler, min, true);
      else if (c >= 16) card(tackler, min, false);
    }
    return foul;
  }

  function shoot(att, shooter, bonus, min, intro, stat = 'SHO', fromCorner = false) {
    const def = other(att);
    const gk = keeper(def);
    if (intro) say(min, intro, { a: shooter.p.name }, { team: att.side });
    shooter.shots++;
    const sr = roll(shooter, stat, min);
    const gr = gk ? roll(gk, 'GK', min) : { total: 0 };
    let total = sr.total + bonus + MENT[att.tactics.mentality].att;
    if (has(shooter, 'tinker') && (intro === 'free_kick' || intro === 'penalty')) total += 2;
    if (active(def).some(x => x.role === 'DEF' && has(x, 'wall_of_flesh'))) total -= 1;
    const vars = { a: shooter.p.name, gk: gk ? gk.p.name : 'the empty goal' };
    if (sr.raw === 20 || (sr.raw !== 1 && total > gr.total + 2)) {
      att.score++;
      shooter.goals++;
      shooter.onTarget++;
      shooter.rating += 1.2;
      if (gk) gk.rating -= 0.4;
      say(min, sr.raw === 20 ? 'crit_goal' : 'goal', vars, { team: att.side, highlight: true, kind: 'goal', pid: shooter.p.id });
    } else if (sr.raw === 1) {
      shooter.rating -= 0.3;
      say(min, 'fumble', vars, { team: att.side });
    } else if (total >= gr.total - 3) {
      if (gk) { gk.saves++; gk.rating += 0.4; }
      shooter.onTarget++;
      say(min, 'save', vars, { team: def.side, kind: 'save', highlight: total >= gr.total });
      // Pushed round the post: a corner, and sometimes a header from it.
      if (!fromCorner && r() < 0.6) corner(att, min);
    } else {
      shooter.rating -= 0.1;
      say(min, 'miss', vars, { team: att.side });
      if (!fromCorner && r() < 0.3) corner(att, min); // deflected wide
    }
  }

  function corner(att, min) {
    const tk = taker(att, 'corner', 'TEC');
    if (!tk) return;
    say(min, 'corner', { a: tk.p.name, team: att.name }, { team: att.side });
    if (r() < (has(tk, 'tinker') ? 0.55 : 0.4)) {
      const big = active(att).filter(x => x.role !== 'GK').sort((x, y) => eff(y, 'STR', min) - eff(x, 'STR', min))[0];
      if (big) shoot(att, big, -3, min, 'header', 'STR', true);
    }
  }

  function power(t, min) {
    return active(t).reduce((sum, s) => {
      const v = eff(s, 'TEC', min) + eff(s, 'STA', min);
      return sum + (s.role === 'MID' ? v : v / 3);
    }, 0);
  }

  function moment(min) {
    const hp = power(home, min), ap = power(away, min);
    const pHome = clamp(0.5 + ((hp - ap) / (hp + ap)) * 1.2 + 0.04 + MENT[home.tactics.mentality].poss - MENT[away.tactics.mentality].poss, 0.2, 0.8);
    const att = r() < pHome ? home : away;
    const def = other(att);
    momentNo++;
    curPoss = att.side;
    if (!active(def).length || !active(att).length) return;

    if (r() < 0.16) {
      if (r() < 0.5) say(min, 'throw_in', { a: pick(active(att)).p.name, team: att.name }, { team: att.side });
      else say(min, 'quiet', { a: pick(active(att)).p.name }, { team: att.side });
      return;
    }

    const tempo = TEMPO[att.tactics.tempo];
    const a = pickRole(att, ['MID', 'FWD'], tempo.stat, min);
    const d = pickRole(def, ['DEF', 'MID'], 'DEF', min);
    let aTotal = roll(a, tempo.stat, min).total + MENT[att.tactics.mentality].att + tempo.att;
    if (tempo.stat === 'PAC' && a.p.traits.includes('fleetfoot')) aTotal += 3;
    let dTotal = roll(d, 'DEF', min).total + MENT[def.tactics.mentality].def + AGG[def.tactics.aggression].tackle;
    if (d.p.traits.includes('stubborn')) dTotal += 2;
    if (has(a, 'charge')) { aTotal += 4; if (r() < 0.25) say(min, 'charge', { a: a.p.name }, { team: att.side }); }
    if (has(d, 'charge')) dTotal -= 3;
    if (has(a, 'gallop')) aTotal += att.tactics.tempo === 'Direct' ? 3 : att.tactics.tempo === 'Slow build-up' ? -2 : 0;
    if (has(d, 'wall_of_flesh')) dTotal += 3;
    const isTackle = r() < 0.45 + AGG[def.tactics.aggression].tackle * 0.06;

    if (dTotal >= aTotal) {
      d.rating += 0.15; a.rating -= 0.1;
      d.tackles++;
      // Goblins try to fool the referee when they lose the ball.
      if (a.p.traits.includes('dirty_trick') && a.trick !== half && r() < 0.5) {
        a.trick = half;
        if (d20() + 8 >= 15) {
          say(min, 'trick_ok', { a: a.p.name }, { team: att.side });
          if (r() < 0.35) shoot(att, taker(att, 'penalty', 'SHO'), 6, min, 'penalty');
          else shoot(att, taker(att, 'freeKick', 'SHO'), 0, min, 'free_kick');
        } else {
          say(min, 'trick_fail', { a: a.p.name }, { team: att.side });
          card(a, min, false);
        }
        return;
      }
      if (isTackle) {
        if (!tackle(d, a, min) && !a.out) say(min, 'dispossessed', { a: a.p.name, d: d.p.name }, { team: def.side });
      } else {
        say(min, 'dispossessed', { a: a.p.name, d: d.p.name }, { team: def.side });
        if (r() < 0.3) say(min, 'throw_in', { a: a.p.name, team: att.name }, { team: att.side }); // knocked out of play
      }
      return;
    }

    a.rating += 0.15; d.rating -= 0.1;
    // A late, desperate tackle after being beaten.
    if (isTackle && r() < 0.35) {
      const foul = tackle(d, a, min);
      if (foul && r() < 0.5) {
        shoot(att, taker(att, 'freeKick', 'SHO'), 0, min, 'free_kick');
        return;
      }
      if (a.out) return;
    }
    const shooter = r() < 0.7 ? pickRole(att, ['FWD'], 'SHO', min) : pickRole(att, ['MID', 'FWD'], 'SHO', min);
    say(min, 'chance', { a: shooter.p.name }, { team: att.side });
    shoot(att, shooter, 0, min, null);
  }

  // Minutes for the moments, sorted, plus the half-time break.
  const minutes = new Set();
  while (minutes.size < 30) minutes.add(1 + Math.floor(r() * 90));
  const plan = [...minutes].sort((a, b) => a - b);
  let i = 0, started = false, halfDone = false, done = false, abandoned = null;

  // Fewer than 7 players left: the referee abandons the match.
  function checkAbandon(min) {
    for (const t of [home, away]) {
      if (active(t).length >= 7) continue;
      const o = other(t);
      if (o.score - t.score < 3) { t.score = 0; o.score = 3; }
      abandoned = t.side;
      done = true;
      for (const tm of [home, away]) for (const s of tm.on) if (!s.out) s.minutes = min - s.from;
      say(min, 'abandoned', { team: t.name, home: home.name, away: away.name, hs: home.score, as: away.score }, { team: t.side, highlight: true, kind: 'abandoned' });
      return;
    }
  }
  const vars = () => ({ home: home.name, away: away.name, hs: home.score, as: away.score, crowd });

  return {
    home, away, events,
    get done() { return done; },
    get abandoned() { return abandoned; },
    // Run the next moment. Returns the new events.
    next() {
      if (done) return [];
      const before = events.length;
      // Nobody chose a substitute: the usual one comes on.
      for (const t of [home, away]) {
        while (t.needSub.length) {
          const n = t.needSub.shift();
          autoSub(t, t.on.find(x => x.p.id === n.out), lastMin);
        }
      }
      if (!started) {
        started = true;
        say(0, 'kickoff', vars());
      } else if (!halfDone && (i >= plan.length || plan[i] > 45)) {
        halfDone = true; half = 2;
        say(45, 'halftime', vars(), { kind: 'break' });
      } else if (i < plan.length) {
        const min = plan[i++];
        moment(min);
        checkAbandon(min);
      } else {
        done = true;
        for (const t of [home, away]) for (const s of t.on) if (!s.out) s.minutes = 90 - s.from;
        say(90, 'fulltime', vars(), { kind: 'break' });
      }
      return events.slice(before);
    },
    finish() { while (!done) this.next(); },
    setTactics(side, patch) { Object.assign(teams[side].tactics, patch); },
    get minute() { return lastMin; },
    pendingSubs(side) { return teams[side].needSub.map(n => ({ ...n })); },
    // The manager's substitution. out: a player on the pitch, or one waiting to be replaced.
    substitute(side, outId, inId, role) {
      const t = teams[side];
      if (done || t.subsLeft <= 0 || !t.bench.includes(inId)) return [];
      const s = t.on.find(x => x.p.id === outId);
      if (!s) return [];
      const before = events.length;
      const pending = t.needSub.findIndex(n => n.out === outId);
      if (pending >= 0) t.needSub.splice(pending, 1);
      else if (s.out || s.sentOff || s.dead) return [];
      else { s.out = true; s.minutes = lastMin - s.from; }
      const inP = t.byId[inId];
      t.bench = t.bench.filter(id => id !== inId);
      t.subsLeft--;
      const ns = addState(t, inP, role || s.role);
      ns.from = lastMin;
      t.on.push(ns);
      say(lastMin, 'sub', { team: t.name, a: inP.name, b: s.p.name }, { team: t.side, pin: inP.id, pout: s.p.id, role: ns.role });
      return events.slice(before);
    },
    // Play on a man short instead of bringing someone on.
    playShort(side, outId) {
      const t = teams[side];
      t.needSub = t.needSub.filter(n => n.out !== outId);
    },
    // Move players to new positions: list of [id, role].
    setRoles(side, list) {
      const t = teams[side];
      for (const [id, role] of list) {
        const s = active(t).find(x => x.p.id === id);
        if (s && ['GK', 'DEF', 'MID', 'FWD'].includes(role)) s.role = role;
      }
    },
    onPitch(side) { return active(teams[side]).map(s => ({ id: s.p.id, role: s.role })); },
    bench(side) { return [...teams[side].bench]; },
    subsLeft(side) { return teams[side].subsLeft; },
    captain(side) { return teams[side].setPieces.captain; },
    playerStates() { return Object.values(st); }
  };
}

// Final ratings 1-10 with one decimal, and the player of the match.
export function summary(match) {
  const all = match.playerStates().map(s => ({
    id: s.p.id, name: s.p.name, side: s.team.side, role: s.role,
    rating: Math.round(clamp(s.rating, 1, 10) * 10) / 10,
    goals: s.goals, saves: s.saves, yellow: s.yellow, sentOff: s.sentOff,
    shots: s.shots, onTarget: s.onTarget, tackles: s.tackles, fouls: s.fouls,
    injury: s.injury, dead: s.dead, minutes: s.minutes
  }));
  const potm = all.slice().sort((a, b) => b.rating - a.rating || b.goals - a.goals)[0];
  return { score: [match.home.score, match.away.score], players: all, potm: potm?.id, abandoned: match.abandoned };
}

// Team statistics, counted from the events. Pass "upto" to count only what has been shown so far.
export const STAT_ROWS = [
  ['possession', 'Possession', '%'], ['shots', 'Shots'], ['onTarget', 'Shots on target'], ['corners', 'Corners'],
  ['freeKicks', 'Free kicks'], ['penalties', 'Penalties'], ['fouls', 'Fouls'], ['tackles', 'Tackles won'],
  ['throwIns', 'Throw-ins'], ['yellow', 'Yellow cards'], ['red', 'Red cards'], ['injuries', 'Injuries'], ['subs', 'Substitutions']
];

export function matchStats(events, upto = events.length) {
  const blank = () => ({ goals: 0, shots: 0, onTarget: 0, corners: 0, freeKicks: 0, penalties: 0, fouls: 0, tackles: 0, throwIns: 0, yellow: 0, red: 0, injuries: 0, subs: 0, possession: 50 });
  const s = { home: blank(), away: blank() };
  const moments = { home: new Set(), away: new Set() };
  for (const e of events.slice(0, upto)) {
    if (e.poss && e.mi) moments[e.poss].add(e.mi);
    const t = e.team;
    if (!t) continue;
    const o = t === 'home' ? 'away' : 'home';
    switch (e.type) {
      case 'goal': case 'crit_goal': s[t].goals++; s[t].shots++; s[t].onTarget++; break;
      case 'save': s[o].shots++; s[o].onTarget++; break; // a save belongs to the keeper's team
      case 'miss': case 'fumble': s[t].shots++; break;
      case 'foul': s[t].fouls++; s[o].freeKicks++; break;
      case 'trick_ok': s[t].freeKicks++; break;
      case 'penalty': s[t].penalties++; break;
      case 'corner': s[t].corners++; break;
      case 'throw_in': s[t].throwIns++; break;
      case 'dispossessed': s[t].tackles++; break;
      case 'yellow': s[t].yellow++; break;
      case 'second_yellow': s[t].yellow++; s[t].red++; break;
      case 'red': s[t].red++; break;
      case 'injury_light': case 'injury_serious': case 'injury_permanent': case 'death': s[t].injuries++; break;
      case 'sub': s[t].subs++; break;
    }
  }
  const h = moments.home.size, a = moments.away.size;
  if (h + a) { s.home.possession = Math.round(100 * h / (h + a)); s.away.possession = 100 - s.home.possession; }
  return s;
}
