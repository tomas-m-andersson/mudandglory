// The assistant coach: a small goblin who briefs the manager every Monday about the coming match,
// the state of the squad, and suggests the week's two training sessions.

import { overall } from './gen.js';
import { userLineup, pickLineup } from './match.js';
import { userFixture, table, hasPlayed, ordinal } from './league.js';
import { trainingKey } from './matchday.js';

export const ASSISTANT = { id: 'assistant-snikkit', name: 'Snikkit Mudfoot', race: 'goblin', title: 'Assistant coach' };

const avg = (list, f) => (list.length ? list.reduce((s, x) => s + f(x), 0) / list.length : 0);
const round1 = v => Math.round(v * 10) / 10;

function xiOf(players, lineup) {
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  return lineup.xi.map(x => ({ p: byId[x.id], role: x.role })).filter(x => x.p);
}

// Numbers for one side: how good they are in each part of the game.
function profile(xi) {
  const by = role => xi.filter(x => x.role === role).map(x => x.p);
  const att = [...by('FWD'), ...by('MID')];
  return {
    rating: round1(avg(xi, x => overall(x.p))),
    attack: round1(avg(att, p => (p.stats.SHO + p.stats.PAC + p.stats.TEC) / 3)),
    defence: round1(avg(by('DEF'), p => (p.stats.DEF + p.stats.STR) / 2)),
    keeper: by('GK')[0]?.stats.GK ?? 0,
    brutality: round1(avg(xi, x => x.p.stats.BRU)),
    pace: round1(avg(xi, x => x.p.stats.PAC)),
    condition: Math.round(avg(xi, x => x.p.condition ?? 100))
  };
}

function formOf(game, id) {
  return game.league.results
    .filter(r => r.h === id || r.a === id)
    .slice(-5)
    .map(r => {
      const mine = r.h === id ? r.hs : r.as, theirs = r.h === id ? r.as : r.hs;
      return mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
    });
}

export function needsBriefing(game) {
  return !!(game && !game.seasonOver && !game.pendingMatch && !game.gameOver && userFixture(game)
    && game.briefedFor !== trainingKey(game) && game.trainedFor !== trainingKey(game));
}

export function briefing(game, data) {
  const info = userFixture(game);
  if (!info) return null;
  const { opp, userSide } = info;
  const ourLu = userLineup(game);
  const ourXI = xiOf(game.players, ourLu);
  const theirXI = xiOf(opp.players, pickLineup(opp.players, opp.tactics.formation));
  const us = profile(ourXI), them = profile(theirXI);
  const t = hasPlayed(game) ? table(game) : null;
  const theirPos = t ? t.findIndex(r => r.id === opp.id) + 1 : null;
  const ourPos = t ? t.findIndex(r => r.id === 'user') + 1 : null;
  const star = [...theirXI].sort((a, b) => overall(b.p) - overall(a.p))[0]?.p;
  const races = {};
  for (const x of theirXI) races[x.p.race] = (races[x.p.race] || 0) + 1;
  const mainRaces = Object.entries(races).sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, n]) => n >= 2);

  const injured = game.players.filter(p => p.injury);
  const suspended = game.players.filter(p => p.suspended);
  const tired = ourXI.map(x => x.p).filter(p => (p.condition ?? 100) < 75);
  const unhappy = game.players.filter(p => (p.morale ?? 60) < 35);
  const expiring = game.players.filter(p => p.contract.seasons <= 1);

  // ---- advice and a suggested plan ----
  const lines = [];
  let s1 = { focus: 'Fitness', intensity: 'Normal' }, s2 = { focus: 'Tactics', intensity: 'Light' };
  const gap = us.rating - them.rating;
  let mood = gap >= 2 ? 'proud' : gap >= 1 ? 'happy' : gap <= -2 ? 'scared' : gap <= -1 ? 'worried' : 'thinking';

  if (gap <= -1.5) lines.push(`Boss, ${opp.name} are better than us on paper. Much better. We need a plan, and maybe a miracle.`);
  else if (gap <= -0.8) lines.push(`${opp.name} are a bit better than us. We need to be sharp, boss.`);
  else if (gap >= 1.5) lines.push(`${opp.name}? We should beat this lot. Use the week to make the lads better, not to rest.`);
  else if (gap >= 0.8) lines.push(`We are a bit better than ${opp.name}. A bit. Do not tell the lads, they get lazy.`);
  else lines.push(`${opp.name} are about as good as us. Small things will decide it.`);

  // What to train: find our biggest problem against them.
  const needs = [];
  if (them.attack - us.defence > 0.5) needs.push(['Defending', them.attack - us.defence, `Their attack is sharper than our defence. Defending on Tuesday, so we stop leaking goals.`]);
  if (them.defence - us.attack > 0.5) needs.push(['Shooting', them.defence - us.attack, `Their defence is a wall. Shooting practice, so we hit the target when we get the one chance.`]);
  if (them.keeper && them.keeper <= 8) needs.push(['Shooting', 1.2, `Their keeper is a sieve (GK ${them.keeper}). Shoot from everywhere. Shooting practice!`]);
  if (them.attack - us.keeper / 1.3 > 3) needs.push(['Goalkeeping', 0.8, `Our keeper will be busy. Goalkeeping for him.`]);
  if (them.pace - us.pace > 1.5) needs.push(['Fitness', them.pace - us.pace, `They are quick. We need running legs, so Fitness.`]);
  if (them.brutality >= 10 || opp.tactics.aggression === 'Dirty') needs.push(['Defending', 0.9, `They play ${opp.tactics.aggression.toLowerCase()} and kick like mules. Keep the ball moving, stand your ground.`]);
  needs.sort((a, b) => b[1] - a[1]);
  if (needs.length) { s1.focus = needs[0][0]; lines.push(needs[0][2]); }
  if (needs.length > 1 && needs[1][0] !== needs[0][0]) { s2.focus = needs[1][0]; lines.push(needs[1][2].replace('on Tuesday', 'on Thursday')); }

  // How hard: depends on legs and injuries.
  if (us.condition < 78 || tired.length >= 3) {
    s1.intensity = 'Light'; s2 = { focus: s2.focus, intensity: 'Rest' };
    lines.push(`Half the lads can barely walk (average condition ${us.condition}%). Light on Tuesday, rest on Thursday.`);
    mood = 'tired';
  } else if (gap >= 1.5 && injured.length < 3) {
    s1.intensity = 'Hard';
    lines.push(`Legs are fresh. Let's work them hard on Tuesday, they have time to recover before Saturday.`);
  }
  if (injured.length >= 3) {
    if (s1.intensity === 'Hard') s1.intensity = 'Normal';
    lines.push(`${injured.length} players are injured already. No hard training, we cannot lose more.`);
    if (injured.length >= 5) mood = 'crying';
  }
  if (star) lines.push(`Watch out for ${star.name}, their best player (${data.raceById[star.race].name}, rating ${overall(star)}).`);
  if (opp.tactics.aggression === 'Dirty' && mood === 'thinking') mood = 'angry';
  if (mainRaces.some(([r]) => r === 'gnoll')) lines.push(`They have gnolls. Once someone bleeds, the gnolls go mad. Keep it clean early.`);
  if (unhappy.length) lines.push(`${unhappy.map(p => p.name).join(', ')} ${unhappy.length === 1 ? 'is' : 'are'} sulking. A Light or Rest day lifts their mood.`);
  if (expiring.length && game.league.round >= Math.floor(game.league.clubs.length)) lines.push(`${expiring.length} contracts run out at the end of the season. Look at the Contracts tab.`);

  return {
    opp, userSide, date: game.date, theirPos, ourPos, form: formOf(game, opp.id), ourForm: formOf(game, 'user'),
    us, them, star, mainRaces, injured, suspended, tired, unhappy, lines, mood,
    plan: [s1, s2]
  };
}
