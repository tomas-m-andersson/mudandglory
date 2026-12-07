// Training: every week the squad trains with a team focus and an intensity.
// Players build up progress in the trained stats; when the progress bar is full the stat goes up by 1.

import { rng, pick } from './gen.js';

export const FOCUS = {
  Fitness: { stats: ['STA', 'PAC'], desc: 'Running in the mud. Stamina and pace.' },
  Technique: { stats: ['TEC'], desc: 'Passing, first touch and keeping the ball out of puddles.' },
  Shooting: { stats: ['SHO'], desc: 'Hitting the target. Any target.' },
  Defending: { stats: ['DEF', 'STR'], desc: 'Marking, blocking and standing your ground.' },
  Goalkeeping: { stats: ['GK'], desc: 'Keepers train saves. Everyone else takes shots at them.', gkOnly: true },
  Tactics: { stats: ['DIS', 'TEC'], desc: 'Chalk on a slate. Discipline and a little technique.' },
  Brutality: { stats: ['BRU', 'STR'], desc: 'Tackling practice on each other. Harder players, more injuries.', risky: true },
  Arcana: { stats: ['ARC'], desc: 'Strange rituals behind the barn. Arcana.' }
};
export const INTENSITY = {
  Rest: { points: 0, xp: 0, condition: 16, morale: 3, injury: 0, desc: 'No training. Legs and heads recover.', rest: true },
  Light: { points: 2, xp: 3, condition: 10, morale: 2, injury: 0, desc: 'Players recover. Little progress.' },
  Normal: { points: 5, xp: 5, condition: 0, morale: 0, injury: 0.005, desc: 'A normal week.' },
  Hard: { points: 8, xp: 8, condition: -12, morale: -3, injury: 0.02, desc: 'Fast progress, tired legs, grumpy players and injuries.' }
};
export const DEFAULT_TRAINING = { focus: 'Fitness', intensity: 'Normal', individual: {}, sessions: [{ focus: 'Fitness', intensity: 'Normal' }, { focus: 'Tactics', intensity: 'Light' }] };
// The two training days of the week, before Saturday's match.
export const SESSION_DAYS = ['Tuesday', 'Thursday'];
// The week's two sessions. Old saves had one focus for the whole week.
export function sessionsOf(plan) {
  if (Array.isArray(plan.sessions) && plan.sessions.length === 2) return plan.sessions;
  plan.sessions = [{ focus: plan.focus || 'Fitness', intensity: plan.intensity || 'Normal' }, { focus: plan.focus || 'Fitness', intensity: plan.intensity || 'Normal' }];
  return plan.sessions;
}
const INDIVIDUAL_BONUS = 4;

const TRAINING_INJURIES = {
  light: ['Pulled hamstring', 'Twisted ankle', 'Bruised ribs', 'Kicked in the shin'],
  serious: ['Torn hamstring', 'Broken toe', 'Dislocated shoulder', 'Cracked rib']
};

// Points needed for the next +1: harder the better the player already is.
export const needFor = value => 10 + value * 2;

// The highest a stat can reach by training: the race's base value + 10, never above 20.
export const capFor = (race, stat) => Math.min(20, race.base[stat] + 10);

// Young players learn faster, old players slower (relative to their race's lifespan).
export function ageFactor(p, race) {
  const [lo, hi] = race.age;
  const f = (p.age - lo) / Math.max(1, hi - lo);
  return f < 0.33 ? 1.3 : f > 0.75 ? 0.6 : 1;
}

// Train one club. scale: 1 for a whole week, 0.5 for one of the week's two sessions. Returns a report.
// Used for the user and for computer clubs.
export function trainClub(club, data, plan, seed, scale = 1) {
  const r = rng(seed >>> 0);
  const focus = FOCUS[plan.focus], base = INTENSITY[plan.intensity] || INTENSITY.Normal;
  const level = { ...base, points: base.points * scale, xp: Math.round(base.xp * scale), condition: Math.round(base.condition * scale), morale: Math.round(base.morale * scale), injury: base.injury * scale };
  const report = { focus: plan.focus, intensity: plan.intensity, gains: [], injuries: [] };
  for (const p of club.players) {
    if (p.injury || p.dead) continue;
    const race = data.raceById[p.race];
    p.train = p.train || {};
    p.condition = Math.max(30, Math.min(100, p.condition + level.condition));
    p.morale = Math.max(10, Math.min(100, (p.morale ?? 60) + level.morale));
    p.xp += level.xp;

    const factor = ageFactor(p, race) * (0.6 + (p.morale ?? 60) / 150);
    const add = (stat, pts) => {
      if (p.stats[stat] >= capFor(race, stat)) return;
      p.train[stat] = (p.train[stat] || 0) + pts * factor;
      while (p.train[stat] >= needFor(p.stats[stat]) && p.stats[stat] < capFor(race, stat)) {
        p.train[stat] -= needFor(p.stats[stat]);
        p.stats[stat]++;
        report.gains.push({ id: p.id, name: p.name, stat, value: p.stats[stat] });
      }
    };
    if (base.rest) continue;
    // Goalkeeping only really helps the keepers.
    const stats = focus.gkOnly && p.pos !== 'GK' ? ['SHO'] : focus.stats;
    for (const s of stats) add(s, level.points / stats.length * (focus.gkOnly && p.pos !== 'GK' ? 0.5 : 1));
    const own = plan.individual?.[p.id];
    if (own) add(own, INDIVIDUAL_BONUS * scale);

    let risk = level.injury * (focus.risky ? 2 : 1);
    if (r() < risk) {
      const serious = r() < 0.25;
      const name = pick(r, TRAINING_INJURIES[serious ? 'serious' : 'light']);
      const weeks = serious ? 2 + Math.floor(r() * 3) : 1;
      p.injury = { name, level: serious ? 'serious' : 'light', weeks };
      report.injuries.push({ id: p.id, name: p.name, injury: name, weeks });
    }
  }
  return report;
}

// Computer clubs: each player trains his own position's key stats, at normal intensity.
const AI_FOCUS = { GK: 'Goalkeeping', DEF: 'Defending', MID: 'Technique', FWD: 'Shooting' };
export function trainAiClub(club, data, seed) {
  const individual = {};
  for (const p of club.players) individual[p.id] = FOCUS[AI_FOCUS[p.pos]].stats[0];
  return trainClub(club, data, { focus: 'Fitness', intensity: 'Normal', individual }, seed);
}
