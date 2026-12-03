// The rules of a match. Pure simulation: no DOM, no drawing. Everything a
// player (human or bot) can do goes through act(); time advances through step().
import { COLS, ROWS, GASES } from '../data.js';
import '../families.js'; // stamp chem recipe.family at load
import { DEFAULT_CHARACTER_ID, getCharacter } from '../characters.js';
import { getPack, DEFAULT_PACK_ID } from '../packs/index.js';
import { makeRng } from './rng.js';
import { EFFECTS } from './effects.js';
import { attachCharacter } from './traits.js';
import {
  TUNE, idx, inField, sideOfCol, emit, damage, reactionRate, explode, explodeGlitch, stepBolt, addBolt, withFx,
} from './world.js';
import { castSkill } from './skills.js';
import {
  ALWAYS_FULL, brewLocked, castUlt, domainFire, nudgeOffBoard, onMoved, roamAll, stepUlts, yerinSkill, noteSwarmBolt,
} from './ults.js';

const HOTBAR_SIZE = 5;
const MAX_EVENTS = 4000;

// Tokens come off a shuffled bag; an empty bag is replaced by a fresh one.
function drawAtom(game, p) {
  if (!p.bag.length) p.bag = game.rng.shuffle(game.pack.buildBag());
  return p.bag.pop();
}

function makePlayer(game, id, name, characterId) {
  const p = {
    id, name,
    side: id, // 0 = left half, 1 = right half
    col: id === 0 ? 1 : COLS - 2,
    row: id === 0 ? 1 : 2,
    hp: TUNE.maxHp,
    moveCd: 0, hurtT: 0, hazardCd: 0,
    bag: [],
    hotbar: [],
    pots: [0, 1].map(() => ({ atoms: [], state: 'idle', recipe: null, t: 0, total: 0 })),
    activePot: 0,
    shield: 0, shieldT: 0, haste: 0, giddy: 0, chill: 0, frozen: 0, stun: 0,
    skillCd: 0, healAmp: 0, lifeSteal: 0, healCut: 0, boltCd: 0,
    ultMeter: 0, ultCd: 0, sinceHit: 0, regenAcc: 0,
  };
  attachCharacter(p, characterId || DEFAULT_CHARACTER_ID);
  if (ALWAYS_FULL.has(p.characterId)) p.ultMeter = 100;
  for (let i = 0; i < HOTBAR_SIZE; i++) p.hotbar.push({ el: drawAtom(game, p) });
  return p;
}

export function createGame({
  seed = (Math.random() * 2 ** 32) >>> 0,
  names = ['Player 1', 'Player 2'],
  characters = [DEFAULT_CHARACTER_ID, DEFAULT_CHARACTER_ID],
  packId = null,
} = {}) {
  const resolvedPack = packId
    || getCharacter(characters[0])?.pack
    || DEFAULT_PACK_ID;
  const game = {
    rng: makeRng(seed),
    packId: resolvedPack,
    pack: getPack(resolvedPack),
    time: 0,
    phase: 'countdown', // countdown -> playing -> over
    countdown: TUNE.countdown,
    winner: null, // player id, or -1 for a draw
    tiles: Array.from({ length: COLS * ROWS }, () => ({ surf: null, t: 0, gas: null, glitch: null, wall: null })),
    players: [],
    bolts: [],
    strikes: [],
    fuses: [],
    dashes: [], // timed skill leaps (e.g. Kuro return)
    domain: null,
    ultSplash: null,
    ultBeams: null,
    scythe: null,
    events: [], // drained by whoever is presenting the match
  };
  game.players.push(
    makePlayer(game, 0, names[0], characters[0]),
    makePlayer(game, 1, names[1], characters[1]),
  );
  return game;
}

// ---------------------------------------------------------------- actions

function tryMove(game, p, dx, dy) {
  if (p.offBoard) return nudgeOffBoard(game, p, dx, dy) || false;
  if (p.frozen > 0 || p.stun > 0 || p.moveCd > 0) return false;
  if (p.giddy > 0) {
    dx = -dx;
    dy = -dy;
  }
  const c = p.col + dx;
  const r = p.row + dy;
  const roam = roamAll(game, p);
  if (!inField(c, r) || (!roam && sideOfCol(c) !== p.side)) return false;
  if (game.tiles[idx(c, r)].wall) return false;
  const taxed = game.domain?.kind === 'sora' && p.id === game.domain.victim && game.domain.moveCredit <= 0;
  p.col = c;
  p.row = r;
  p.moveCd = TUNE.moveCd * (p.chill > 0 ? TUNE.chillMove : 1) * (p.haste > 0 ? TUNE.hasteMove : 1);
  emit(game, 'move', { pid: p.id });
  if (taxed) damage(game, p, 6, 'base', { noUltCharge: true });
  else if (game.domain?.kind === 'sora' && p.id === game.domain.victim) game.domain.moveCredit -= 1;
  onMoved(game, p, dx, dy);
  return true;
}

function throwAtom(game, p, i) {
  const slot = p.hotbar[i];
  const pot = p.pots[p.activePot];
  if (!slot) return false;
  if (pot.state !== 'idle') {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  pot.atoms.push(slot.el);
  emit(game, 'throw', { pid: p.id, pot: p.activePot, el: slot.el });
  slot.el = drawAtom(game, p); // the next atom takes its place at once
  return true;
}

function clearPot(game, p) {
  const pot = p.pots[p.activePot];
  if (pot.state !== 'idle' || !pot.atoms.length) {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  pot.atoms = [];
  emit(game, 'clear', { pid: p.id, pot: p.activePot });
  return true;
}

function finishPot(game, p, k) {
  const pot = p.pots[k];
  const recipe = pot.recipe;
  pot.atoms = [];
  pot.state = 'idle';
  pot.recipe = null;
  pot.t = 0;
  pot.total = 0;
  if (recipe) {
    emit(game, 'react-done', { pid: p.id, pot: k, recipe: recipe.id });
    const fx = game.pack.effects[recipe.id] || EFFECTS[recipe.id];
    if (fx) withFx(game, recipe.id, () => fx(game, p, recipe));
  } else {
    emit(game, 'fizzle', { pid: p.id, pot: k });
  }
}

function runPot(game, p) {
  const k = p.activePot;
  const pot = p.pots[k];
  if (pot.state !== 'idle' || !pot.atoms.length) {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  // Atoms that do not add up to a known molecule still "react": they fizzle.
  pot.recipe = game.pack.findRecipe(pot.atoms);
  pot.state = 'reacting';
  pot.t = 0;
  pot.total = pot.recipe ? pot.recipe.time : TUNE.fizzleTime;
  emit(game, 'react-start', { pid: p.id, pot: k, recipe: pot.recipe ? pot.recipe.id : null });
  if (pot.total <= 0) finishPot(game, p, k);
  return true;
}

// action: move | slot | toggle | selectPot | run | clear | skill
export function act(game, pid, action) {
  if (game.phase !== 'playing') return false;
  const p = game.players[pid];
  if (p.hp <= 0) return false;
  if (action.type === 'move') return tryMove(game, p, action.dx, action.dy);
  if (p.stun > 0) {
    emit(game, 'deny', { pid });
    return false;
  }
  const ultHands = game.domain?.caster === p.id || (p.crosslink && !p.crosslink.stamped) || p.iv;
  if (action.type === 'run' && ultHands) return domainFire(game, p);
  if (brewLocked(game, p) && (action.type === 'slot' || action.type === 'run' || action.type === 'clear')) {
    emit(game, 'deny', { pid });
    return false;
  }
  switch (action.type) {
    case 'slot':
      return throwAtom(game, p, action.i);
    case 'toggle':
      p.activePot = 1 - p.activePot;
      emit(game, 'toggle', { pid });
      return true;
    case 'selectPot': {
      const pot = action.pot === 1 ? 1 : 0;
      if (p.activePot === pot) return true;
      p.activePot = pot;
      emit(game, 'toggle', { pid });
      return true;
    }
    case 'run':
      return runPot(game, p);
    case 'clear':
      return clearPot(game, p);
    case 'skill':
      if (p.granite?.t > 0) return yerinSkill(game, p);
      if (game.domain?.caster === p.id) return domainFire(game, p);
      if (p.crosslink && !p.crosslink.stamped) return domainFire(game, p);
      if (p.iv) return domainFire(game, p);
      return castSkill(game, p);
    case 'ult':
      return castUlt(game, p);
    case 'shuffle':
      return shuffleHotbar(game, p);
    case 'bolt':
      return fireBolt(game, p);
    default:
      return false;
  }
}

function shuffleHotbar(game, p) {
  for (let i = 0; i < p.hotbar.length; i++) p.hotbar[i].el = drawAtom(game, p);
  emit(game, 'shuffle', { pid: p.id });
  return true;
}

function fireBolt(game, p) {
  if ((p.boltCd || 0) > 0) {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  if (game.domain?.kind === 'kuro') {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  if (p.shadowSwarm) {
    addBolt(game, p, {
      kind: 'swarm', dmg: 0, speed: 18,
      onHit: (_i, victim) => noteSwarmBolt(game, p.id, victim),
    });
    p.boltCd = 0.45;
    p.shadowSwarm.boltsFired += 1;
    emit(game, 'skill', { pid: p.id, skill: 'swarm-bolt' });
    return true;
  }
  withFx(game, 'poke', () => addBolt(game, p, { kind: 'spark', dmg: 2, speed: 18 }));
  p.boltCd = 0.45;
  emit(game, 'skill', { pid: p.id, skill: 'bolt' });
  return true;
}

// ---------------------------------------------------------------- time

const tick = (v, dt) => (v > dt ? v - dt : 0);

function stepPlayer(game, p, dt) {
  p.moveCd = tick(p.moveCd, dt);
  p.hurtT = tick(p.hurtT, dt);
  p.hazardCd = tick(p.hazardCd, dt);
  p.skillCd = tick(p.skillCd || 0, dt);
  p.boltCd = tick(p.boltCd || 0, dt);
  p.ultCd = tick(p.ultCd || 0, dt);
  p.sinceHit = (p.sinceHit || 0) + dt;
  if (p.hp > 0 && p.hp < TUNE.maxHp && p.sinceHit >= 5) {
    p.regenAcc = (p.regenAcc || 0) + dt;
    if (p.regenAcc >= 2) {
      p.regenAcc -= 2;
      p.hp = Math.min(TUNE.maxHp, p.hp + 1);
      emit(game, 'heal', { pid: p.id, amount: 1, regen: true });
    }
  }
  p.haste = tick(p.haste, dt);
  p.giddy = tick(p.giddy, dt);
  p.chill = tick(p.chill, dt);
  p.frozen = tick(p.frozen, dt);
  p.stun = tick(p.stun, dt);
  p.healCut = tick(p.healCut || 0, dt);
  if (p.shieldT > 0) {
    p.shieldT = tick(p.shieldT, dt);
    if (p.shieldT === 0) p.shield = 0;
  }

  // Domains shut all chemistry down; pots already reacting hold until it ends.
  if (game.domain) return;
  const rate = reactionRate(game, p);
  for (let k = 0; k < p.pots.length; k++) {
    const pot = p.pots[k];
    if (pot.state !== 'reacting') continue;
    // Only real reactions care about lab temperature; a fizzle is just a fizzle.
    pot.t += dt * (pot.recipe ? rate : 1);
    if (pot.t >= pot.total) finishPot(game, p, k);
  }
}

function stepHazards(game, p) {
  if (p.offBoard || p.hp <= 0) return;
  const tile = game.tiles[idx(p.col, p.row)];
  if (tile.surf === 'frost') p.chill = Math.max(p.chill, 1);
  const gases = game.pack?.gases || GASES;
  const glitches = game.pack?.glitches || {};
  const gas = tile.gas ? gases[tile.gas.kind] : null;
  const glitch = tile.glitch ? glitches[tile.glitch.kind] : null;
  if (gas && gas.giddy) p.giddy = Math.max(p.giddy, gas.giddy);
  if (glitch && glitch.giddy) p.giddy = Math.max(p.giddy, glitch.giddy);
  if (p.hazardCd > 0) return;
  // The cooldown starts even when a shield soaks the tick, so shields drain at
  // the same pace health would.
  let exposed = false;
  if (tile.surf === 'fire') {
    damage(game, p, TUNE.fireDmg, 'burn');
    exposed = true;
  }
  if (tile.surf === 'acid') {
    const acid = game.domain?.kind === 'akari' ? 2 : TUNE.acidDmg;
    damage(game, p, acid, 'acid');
    exposed = true;
  }
  if (gas && gas.dmg && !(game.domain?.kind === 'kuro' && tile.gas.kind === 'miasma')) {
    damage(game, p, gas.dmg, 'gas');
    exposed = true;
  }
  if (glitch && glitch.dmg) {
    damage(game, p, glitch.dmg, 'glitch');
    exposed = true;
  }
  if (exposed) p.hazardCd = TUNE.hazardTick;
}

export function step(game, dt) {
  if (game.phase === 'over') return;
  if (game.phase === 'countdown') {
    game.countdown -= dt;
    if (game.countdown <= 0) {
      game.phase = 'playing';
      emit(game, 'go', {});
    }
    return;
  }
  game.time += dt;

  for (const p of game.players) stepPlayer(game, p, dt);

  for (const b of game.bolts) stepBolt(game, b, dt);
  game.bolts = game.bolts.filter((b) => !b.dead);

  const landed = [];
  for (const s of game.strikes) {
    s.t += dt;
    if (s.t >= s.delay) landed.push(s);
  }
  if (landed.length) {
    game.strikes = game.strikes.filter((s) => s.t < s.delay);
    for (const s of landed) {
      emit(game, 'strike', { owner: s.owner, kind: s.kind, gas: s.gas, tiles: s.tiles, fx: s.fx });
      // Where the victim stands is fixed before any tile resolves, so an effect
      // that moves them (knockback) cannot push them into a second hit.
      const foe = game.players[1 - s.owner];
      const hitTile = foe.hp > 0 ? idx(foe.col, foe.row) : -1;
      for (const i of s.tiles) s.onTile(i, i === hitTile ? foe : null);
    }
  }

  if (game.fuses.length) {
    const lit = [];
    for (const f of game.fuses) {
      f.t -= dt;
      if (f.t <= 0) lit.push(f);
    }
    game.fuses = game.fuses.filter((f) => f.t > 0);
    for (const f of lit) {
      if (f.glitch) explodeGlitch(game, f.i);
      else explode(game, f.i);
    }
  }

  if (game.dashes?.length) {
    for (const d of game.dashes) {
      d.t -= dt;
      if (d.t > 0) continue;
      const p = game.players[d.pid];
      if (p && p.hp > 0) {
        p.col = d.startC;
        p.row = d.startR;
        emit(game, 'move', { pid: p.id });
      }
    }
    game.dashes = game.dashes.filter((d) => d.t > 0);
  }

  for (const tile of game.tiles) {
    if (tile.surf) {
      tile.t -= dt;
      if (tile.t <= 0) {
        tile.surf = null;
        tile.t = 0;
      }
    }
    if (tile.gas) {
      tile.gas.t -= dt;
      if (tile.gas.t <= 0) tile.gas = null;
    }
    if (tile.glitch) {
      tile.glitch.t -= dt;
      if (tile.glitch.t <= 0) tile.glitch = null;
    }
    if (tile.wall) {
      tile.wall.t -= dt;
      if (tile.wall.t <= 0) tile.wall = null;
    }
  }

  for (const p of game.players) stepHazards(game, p);
  stepUlts(game, dt);

  const down = game.players.filter((p) => p.hp <= 0);
  if (down.length) {
    game.phase = 'over';
    game.winner = down.length === 2 ? -1 : 1 - down[0].id;
    emit(game, 'ko', { winner: game.winner });
  }

  // Nobody is listening (headless run): do not let the log grow without bound.
  if (game.events.length > MAX_EVENTS) game.events.splice(0, game.events.length - MAX_EVENTS);
}
