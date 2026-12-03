// ─────────────────────────────────────────────────────────────
// Battle engine — pure game logic, no drawing.
// The UI sends an action in and gets back a list of "events" to animate.
// Keeping it this way means a server can run the exact same code later for
// co-op / PvP, and every player just plays back the same events.
// ─────────────────────────────────────────────────────────────
import { CREATURES } from '../data/creatures.js';
import { MOVES } from '../data/moves.js';
import { effectiveness, TYPES } from '../data/types.js';

let uidCounter = Date.now() % 100000;
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

export const expForLevel = (lvl) => lvl ** 3;

export function createMonster(speciesId, level) {
  const sp = CREATURES[speciesId];
  const ivs = {};
  for (const k of Object.keys(sp.base)) ivs[k] = rand(0, 31);
  const mon = {
    uid: 'm' + (uidCounter++), species: speciesId, nickname: null,
    level, exp: expForLevel(level), ivs, hp: 1, moves: [],
    care: { hunger: 80, thirst: 80, happiness: 70, groomed: 50 },
  };
  // Knows the last 4 moves it could have learned by now.
  const learnable = sp.learnset.filter(([l]) => l <= level).map(([, m]) => m);
  mon.moves = [...new Set(learnable)].slice(-4).map((id) => ({ id, pp: MOVES[id].pp }));
  mon.hp = stats(mon).hp;
  return mon;
}

export function stats(mon) {
  const b = CREATURES[mon.species].base, L = mon.level, s = {};
  for (const k of Object.keys(b)) {
    const core = Math.floor(((2 * b[k] + mon.ivs[k]) * L) / 100);
    s[k] = k === 'hp' ? core + L + 10 : core + 5;
  }
  return s;
}

export const nameOf = (mon) => mon.nickname || CREATURES[mon.species].name;

export function healMonster(mon) {
  mon.hp = stats(mon).hp;
  for (const m of mon.moves) m.pp = MOVES[m.id].pp;
}

// Grant exp outside battle too (care activities, minigames).
// Returns events: level-ups and moves to learn.
export function gainExp(mon, amount) {
  const ev = [];
  mon.exp += amount;
  while (mon.level < 100 && mon.exp >= expForLevel(mon.level + 1)) {
    const before = stats(mon).hp;
    mon.level++;
    mon.hp += stats(mon).hp - before;
    ev.push({ t: 'text', text: `${nameOf(mon)} grew to Lv. ${mon.level}!` });
    for (const [l, moveId] of CREATURES[mon.species].learnset) {
      if (l !== mon.level || mon.moves.some((m) => m.id === moveId)) continue;
      if (mon.moves.length < 4) {
        mon.moves.push({ id: moveId, pp: MOVES[moveId].pp });
        ev.push({ t: 'text', text: `${nameOf(mon)} learned ${MOVES[moveId].name}!` });
      } else {
        ev.push({ t: 'learn', uid: mon.uid, moveId });
      }
    }
  }
  return ev;
}

export function learnMove(mon, moveId, replaceIndex) {
  const old = MOVES[mon.moves[replaceIndex].id].name;
  mon.moves[replaceIndex] = { id: moveId, pp: MOVES[moveId].pp };
  return `${nameOf(mon)} forgot ${old} and learned ${MOVES[moveId].name}!`;
}

// ── Battle setup ─────────────────────────────────────────────
export function startBattle({ kind, playerParty, foeParty, trainerName }) {
  const b = {
    kind, trainerName,
    sides: {
      player: { party: playerParty, active: playerParty.findIndex((m) => m.hp > 0), stages: {} },
      foe: { party: foeParty, active: 0, stages: {} },
    },
    participants: new Set(), over: false, outcome: null, runAttempts: 0,
  };
  b.participants.add(active(b, 'player').uid);
  return b;
}

export const active = (b, side) => b.sides[side].party[b.sides[side].active];
const other = (side) => (side === 'player' ? 'foe' : 'player');
const alive = (party) => party.filter((m) => m.hp > 0);
const label = (b, side) => {
  const n = nameOf(active(b, side));
  if (side === 'player') return n;
  return b.kind === 'wild' ? `The wild ${n}` : `The foe's ${n}`;
};

function stageMult(stage) {
  return stage >= 0 ? (2 + stage) / 2 : 2 / (2 - stage);
}
function effStat(b, side, stat) {
  return stats(active(b, side))[stat] * stageMult(b.sides[side].stages[stat] || 0);
}

// ── AI: prefers effective moves, with some randomness ───────
function chooseFoeMove(b) {
  const me = active(b, 'foe'), them = active(b, 'player');
  const opts = me.moves.map((m, i) => ({ i, m })).filter(({ m }) => m.pp > 0);
  if (!opts.length) return { type: 'struggle' };
  const themTypes = CREATURES[them.species].types;
  const weights = opts.map(({ m }) => {
    const mv = MOVES[m.id];
    if (mv.category === 'status') return 0.6;
    return (mv.power / 40) * effectiveness(mv.type, themTypes) + 0.2;
  });
  let r = Math.random() * weights.reduce((a, c) => a + c, 0);
  for (let k = 0; k < opts.length; k++) if ((r -= weights[k]) <= 0) return { type: 'move', index: opts[k].i };
  return { type: 'move', index: opts[0].i };
}

// ── Turn resolution ──────────────────────────────────────────
export function resolveTurn(b, action) {
  const ev = [];
  const foeAction = chooseFoeMove(b);

  // Non-move actions happen first.
  if (action.type === 'run') {
    if (b.kind !== 'wild') { ev.push({ t: 'text', text: "You can't run from a trainer battle!" }); return ev; }
    b.runAttempts++;
    const odds = (effStat(b, 'player', 'spe') * 128) / Math.max(1, effStat(b, 'foe', 'spe')) + 30 * b.runAttempts;
    if (odds >= 256 || Math.random() * 256 < odds) {
      ev.push({ t: 'text', text: 'Got away safely!' });
      return end(b, ev, 'run');
    }
    ev.push({ t: 'text', text: "Couldn't get away!" });
  } else if (action.type === 'switch') {
    ev.push(...doSwitch(b, 'player', action.index, true));
  } else if (action.type === 'item') {
    const res = useItem(b, action);
    ev.push(...res);
    if (b.over) return ev;
  }

  const order = [];
  if (action.type === 'move') order.push(['player', action]);
  order.push(['foe', foeAction]);
  if (order.length === 2) {
    const pr = (s, a) => (a.type === 'move' && active(b, s).moves[a.index].pp > 0 ? MOVES[active(b, s).moves[a.index].id].priority || 0 : 0);
    const [p, f] = [pr('player', action), pr('foe', foeAction)];
    const ps = effStat(b, 'player', 'spe'), fs = effStat(b, 'foe', 'spe');
    if (f > p || (f === p && (fs > ps || (fs === ps && Math.random() < 0.5)))) order.reverse();
  }

  for (const [side, act] of order) {
    if (b.over) break;
    if (active(b, side).hp <= 0) continue;
    ev.push(...doMove(b, side, act));
    ev.push(...checkFaints(b));
  }
  return ev;
}

function doMove(b, side, act) {
  const ev = [];
  const user = active(b, side), target = active(b, other(side));
  let mv;
  if (act.type === 'move' && user.moves[act.index].pp <= 0) act = { type: 'struggle' };
  if (act.type === 'struggle') mv = { name: 'Struggle', type: 'normal', category: 'physical', power: 50, accuracy: 100 };
  else { const slot = user.moves[act.index]; slot.pp--; mv = MOVES[slot.id]; }

  ev.push({ t: 'text', text: `${label(b, side)} used ${mv.name}!`, anim: { side, type: mv.type, category: mv.category } });

  if (mv.accuracy && Math.random() * 100 >= mv.accuracy) {
    ev.push({ t: 'text', text: `${label(b, side)}'s attack missed!` });
    return ev;
  }

  if (mv.category === 'status') {
    const tSide = mv.effect.target === 'self' ? side : other(side);
    const st = b.sides[tSide].stages;
    const cur = st[mv.effect.stat] || 0;
    const next = Math.max(-6, Math.min(6, cur + mv.effect.stages));
    const statName = { atk: 'Attack', def: 'Defense', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed' }[mv.effect.stat];
    if (next === cur) ev.push({ t: 'text', text: `${label(b, tSide)}'s ${statName} won't go any ${mv.effect.stages > 0 ? 'higher' : 'lower'}!` });
    else {
      st[mv.effect.stat] = next;
      ev.push({ t: 'stat', side: tSide, up: mv.effect.stages > 0 });
      ev.push({ t: 'text', text: `${label(b, tSide)}'s ${statName} ${mv.effect.stages > 0 ? 'rose' : 'fell'}!` });
    }
    return ev;
  }

  const phys = mv.category === 'physical';
  const A = effStat(b, side, phys ? 'atk' : 'spa');
  const D = effStat(b, other(side), phys ? 'def' : 'spd');
  const userTypes = CREATURES[user.species].types;
  const eff = effectiveness(mv.type, CREATURES[target.species].types);
  if (eff === 0) { ev.push({ t: 'text', text: `It doesn't affect ${label(b, other(side))}...` }); return ev; }
  const crit = Math.random() < 1 / 24;
  let dmg = ((((2 * user.level) / 5 + 2) * mv.power * (A / D)) / 50 + 2);
  dmg *= (userTypes.includes(mv.type) ? 1.5 : 1) * eff * (crit ? 1.5 : 1) * (0.85 + Math.random() * 0.15);
  dmg = Math.max(1, Math.floor(dmg));
  target.hp = Math.max(0, target.hp - dmg);
  ev.push({ t: 'hit', side: other(side), eff });
  ev.push({ t: 'hp', side: other(side), hp: target.hp, max: stats(target).hp });
  if (crit) ev.push({ t: 'text', text: 'A critical hit!' });
  if (eff > 1) ev.push({ t: 'text', text: "It's super effective!" });
  if (eff < 1) ev.push({ t: 'text', text: "It's not very effective..." });
  if (act.type === 'struggle') {
    user.hp = Math.max(0, user.hp - Math.ceil(stats(user).hp / 4));
    ev.push({ t: 'hp', side, hp: user.hp, max: stats(user).hp });
  }
  return ev;
}

function checkFaints(b) {
  const ev = [];
  const foe = active(b, 'foe');
  if (foe.hp <= 0 && !foe._fainted) {
    foe._fainted = true;
    ev.push({ t: 'faint', side: 'foe' }, { t: 'text', text: `${label(b, 'foe')} fainted!` });
    // Exp split between everyone that fought this foe and is still standing.
    const earners = b.sides.player.party.filter((m) => b.participants.has(m.uid) && m.hp > 0);
    const total = Math.floor((CREATURES[foe.species].baseExp * foe.level) / 7 * (b.kind === 'trainer' ? 1.5 : 1));
    for (const m of earners) {
      const share = Math.max(1, Math.floor(total / earners.length));
      ev.push({ t: 'text', text: `${nameOf(m)} gained ${share} Exp. Points!` });
      const before = m.level;
      const lv = gainExp(m, share);
      ev.push(...lv);
      if (m.level !== before && m === active(b, 'player')) ev.push({ t: 'hp', side: 'player', hp: m.hp, max: stats(m).hp, level: m.level });
    }
    ev.push({ t: 'expbar' });
    const next = b.sides.foe.party.findIndex((m) => m.hp > 0);
    if (next === -1) {
      if (b.kind === 'trainer') ev.push({ t: 'text', text: `You defeated ${b.trainerName}!` });
      return end(b, ev, 'win');
    }
    b.participants = new Set([active(b, 'player').uid]);
    ev.push({ t: 'text', text: `${b.trainerName} is about to send out ${nameOf(b.sides.foe.party[next])}.` });
    ev.push(...doSwitch(b, 'foe', next, false));
  }
  const me = active(b, 'player');
  if (me.hp <= 0 && !me._fainted) {
    me._fainted = true;
    ev.push({ t: 'faint', side: 'player' }, { t: 'text', text: `${nameOf(me)} fainted!` });
    if (!alive(b.sides.player.party).length) {
      ev.push({ t: 'text', text: 'You have no creatures left that can fight!' });
      ev.push({ t: 'text', text: 'You hurried back to the Care Center...' });
      return end(b, ev, 'lose');
    }
    ev.push({ t: 'needSwitch' });
  }
  return ev;
}

function doSwitch(b, side, index, voluntary) {
  const ev = [];
  const s = b.sides[side];
  if (side === 'player' && voluntary) ev.push({ t: 'text', text: `Come back, ${nameOf(active(b, side))}!` });
  s.active = index;
  s.stages = {};
  const mon = active(b, side);
  delete mon._fainted;
  if (side === 'player') b.participants.add(mon.uid);
  ev.push({ t: 'send', side, uid: mon.uid });
  ev.push({ t: 'text', text: side === 'player' ? `Go, ${nameOf(mon)}!` : `${b.trainerName} sent out ${nameOf(mon)}!` });
  return ev;
}

// Called by the UI after a 'needSwitch' event (does not use up a turn).
export function forcedSwitch(b, index) {
  return doSwitch(b, 'player', index, false);
}

function useItem(b, action) {
  const ev = [];
  if (action.item === 'potion') {
    const m = b.sides.player.party[action.target];
    const max = stats(m).hp;
    const healed = Math.min(20, max - m.hp);
    m.hp += healed;
    ev.push({ t: 'text', text: `You used a Potion! ${nameOf(m)} recovered ${healed} HP.` });
    if (m === active(b, 'player')) ev.push({ t: 'hp', side: 'player', hp: m.hp, max });
  } else if (action.item === 'orb') {
    if (b.kind !== 'wild') { ev.push({ t: 'text', text: "You can't catch another trainer's creature!" }); return ev; }
    ev.push({ t: 'text', text: 'You threw a Capture Orb!' });
    const foe = active(b, 'foe');
    const max = stats(foe).hp;
    const a = ((3 * max - 2 * foe.hp) * CREATURES[foe.species].catchRate) / (3 * max);
    const chance = Math.min(1, a / 255);
    const shakeP = Math.pow(chance, 1 / 4);
    let shakes = 0;
    while (shakes < 4 && Math.random() < shakeP) shakes++;
    const success = shakes === 4;
    ev.push({ t: 'catch', shakes: Math.min(3, shakes), success });
    if (success) {
      ev.push({ t: 'text', text: `Gotcha! ${nameOf(foe)} was caught!` });
      return end(b, ev, 'caught');
    }
    ev.push({ t: 'text', text: ['Oh no! It broke free!', 'Argh! Almost had it!', 'Aaah! It was so close!', 'Shoot! So close!'][shakes] });
  }
  return ev;
}

function end(b, ev, outcome) {
  b.over = true; b.outcome = outcome;
  for (const m of b.sides.player.party) delete m._fainted;
  ev.push({ t: 'end', outcome });
  return ev;
}

export { TYPES, MOVES, CREATURES };
