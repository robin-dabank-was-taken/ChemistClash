// Character ultimates. Meter is filled only by damage dealt (see world.damage).
import { COLS, ROWS, HALF } from '../data.js';
import {
  idx, rowOf, inField, sideOfCol, emit, damage, heal, gasify, acidify,
  ignite, glitchify, raiseWall, addBolt, leapStrike, breakWall, withFx,
} from './world.js';

export const ULT_COST = 100;
// Hana's line snaps once the foe is more than this many tiles (Chebyshev) from the
// anchor. A half is only 4 wide, so anything above 2 can never snap.
export const IV_LEASH = 1;
const ULT_TITLES = {
  sora: ['ALKALI', 'PROJECTION'],
  akari: ['AQUA', 'REGIA'],
  kuro: ['SHADOW', 'SWARM'],
  rin: ['FIRES', 'OF THE DIVINE'],
  yui: ['CROSS', 'LINK'],
  hana: ['IV', 'LINE'],
  junseo: ['EMP', 'CASCADE'],
  minjae: ['IMPACT', 'CRASH'],
  hajun: ['WAVEFUNCTION', 'COLLAPSE'],
  yerin: ['GRANITE', 'BLAST'],
  doyun: ['CRITICAL', 'IGNITION'],
  sua: ['RESONANCE', 'FIELD'],
  sidor: ['DEATH', 'SCYTHE'],
  baseline: ['SPARK', 'SURGE'],
};

const foeOf = (game, p) => game.players[1 - p.id];

// Telegraph lengths for ult hazards, so every damaging tile is readable first.
export const AQUA_TIDE_T = 0.8;
export const AQUA_POUR_T = 0.45;
export const AQUA_FINALE_T = 1.5;
const AQUA_TIDE_GAP = 1.5;
const AQUA_TIDE_N = 3;
// The tide never dissolves the last few tiles, so the finale stays dodgeable.
const AQUA_KEEP_DRY = 6;
const AQUA_POUR_CD = 1.6;
const AQUA_POUR_DMG = 7;
const AQUA_FINALE_DMG = 14;
const RIN_ARROW_T = 0.55;
const RIN_ARROW_HEAVY_T = 0.4;
const RIN_REVEAL_T = 1.2;

function ultHit(game, fx, tiles, extra = {}) {
  emit(game, 'ult-hit', { fx, tiles, ...extra });
}

export const SPLASH_T = 1.35;

function splash(game, p, id, phase = 'a') {
  const title = ULT_TITLES[id] || ULT_TITLES.baseline;
  game.ultSplash = { pid: p.id, id, phase, title, t: SPLASH_T, dur: SPLASH_T };
  emit(game, 'ult-splash', { pid: p.id, id, phase });
}

function spend(p) {
  p.ultMeter = 0;
  p.ultCd = 1;
}

// Sidor's meter never drains.
export const ALWAYS_FULL = new Set(['sidor']);

// DeathScythe timeline, in seconds from the cast.
export const SCYTHE_SUMMON = SPLASH_T - 0.4;
export const SCYTHE_SWING = 0.36;
export const SCYTHE_HIT = SCYTHE_SUMMON + 0.75;
export const SCYTHE_END = SCYTHE_HIT + 0.6;

export function roamAll(game, p) {
  const d = game.domain;
  if (!d || p.offBoard) return false;
  if (d.kind === 'akari' || d.kind === 'kuro') return true;
  if ((d.kind === 'sora' || d.kind === 'rin') && p.id !== d.caster) return true;
  return false;
}

export function brewLocked(game, p) {
  if (p.granite?.channelT > 0) return true;
  return !!game.domain;
}

function openDomain(game, p, kind, extra = {}) {
  const foe = foeOf(game, p);
  game.domain = {
    kind,
    caster: p.id,
    victim: foe.id,
    t: 10,
    fireCd: 0,
    moveCredit: 1,
    creditT: 0,
    aimC: foe.col,
    aimR: foe.row,
    highlight: [],
    ripple: null,
    rainT: 0,
    heavy: false,
    lock: Math.max(0, Math.min(COLS - 2, foe.col)),
    locked: false,
    tagged: false,
    homeC: p.col,
    homeR: p.row,
    ...extra,
  };
  emit(game, 'domain', { pid: p.id, kind });
}

function endDomain(game) {
  const d = game.domain;
  if (!d) return;
  const caster = game.players[d.caster];
  const victim = game.players[d.victim];
  if (caster?.offBoard) {
    caster.offBoard = false;
    caster.col = caster.homeC ?? (caster.side === 0 ? 1 : COLS - 2);
    caster.row = caster.homeR ?? 1;
  }
  const park = (p) => {
    if (!p || p.hp <= 0) return;
    const lo = p.side * HALF;
    let c = Math.max(lo, Math.min(lo + HALF - 1, p.col));
    let r = Math.max(0, Math.min(ROWS - 1, p.row));
    if (game.tiles[idx(c, r)].wall) r = (r + 1) % ROWS;
    p.col = c;
    p.row = r;
    p.offBoard = false;
  };
  if (d.kind === 'sora' || d.kind === 'akari' || d.kind === 'rin') {
    park(victim);
    park(caster);
  }
  for (const pl of game.players) pl.rinAim = null;
  game.domain = null;
  emit(game, 'domain-end', { kind: d.kind });
}

function ring(c, r) {
  const out = [];
  for (let dc = -1; dc <= 1; dc++) {
    for (let dr = -1; dr <= 1; dr++) {
      if (dc === 0 && dr === 0) continue;
      if (Math.max(Math.abs(dc), Math.abs(dr)) !== 1) continue;
      const cc = c + dc;
      const rr = r + dr;
      if (inField(cc, rr)) out.push(idx(cc, rr));
    }
  }
  return out;
}

function soraUlt(game, p) {
  splash(game, p, 'sora');
  const foe = foeOf(game, p);
  const dir = p.side === 0 ? 1 : -1;
  let hit = false;
  const homeC = p.col;
  const homeR = p.row;
  leapStrike(game, p, {
    col: p.col + dir * 4,
    row: p.row,
    returnT: 0.2,
    onLand: (i) => {
      hit = foe.hp > 0 && idx(foe.col, foe.row) === i;
    },
  });
  if (!hit) {
    p.ultMeter = 50;
    emit(game, 'ult-refund', { pid: p.id, amount: 50 });
    return;
  }
  openDomain(game, p, 'sora', { homeC, homeR });
  p.offBoard = true;
}

function akariUlt(game, p) {
  splash(game, p, 'akari');
  openDomain(game, p, 'akari', { tideT: 0.5, tides: [], pour: null, pools: [] });
  p.offBoard = true;
}

export function plusTiles(c, r) {
  const out = [];
  for (const [dc, dr] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
    if (inField(c + dc, r + dr)) out.push(idx(c + dc, r + dr));
  }
  return out;
}

function dissolve(game, d, i) {
  acidify(game, i, d.t + 1);
  if (!d.pools.includes(i)) d.pools.push(i);
}

function pickTide(game, d) {
  const foe = game.players[d.victim];
  const pending = new Set(d.tides.flatMap((w) => w.tiles).concat(d.pour?.tiles || []));
  const dry = [];
  for (let i = 0; i < game.tiles.length; i++) {
    if (game.tiles[i].surf !== 'acid' && !pending.has(i)) dry.push(i);
  }
  const n = Math.min(AQUA_TIDE_N, dry.length - AQUA_KEEP_DRY);
  const out = [];
  const under = idx(foe.col, foe.row);
  if (n > 0 && dry.includes(under)) out.push(under);
  while (out.length < n) {
    const i = dry[Math.floor(game.rng.next() * dry.length)];
    if (!out.includes(i)) out.push(i);
  }
  return out;
}

function kuroUlt(game, p) {
  p.shadowSwarm = { t: 10, boltsFired: 0, hits: 0 };
  emit(game, 'swarm', { pid: p.id });
}

function rinUlt(game, p) {
  splash(game, p, 'rin', 'a');
  p.homeC = p.col;
  p.homeR = p.row;
  p.offBoard = true;
  openDomain(game, p, 'rin', { phase: 'rain' });
}

function linkedWalls(game, pid) {
  const out = [];
  for (let i = 0; i < game.tiles.length; i++) {
    const w = game.tiles[i].wall;
    if (w?.cross === pid && w.t > 0) out.push(i);
  }
  return out;
}

function yuiUlt(game, p) {
  splash(game, p, 'yui');
  const col = p.side === 0 ? HALF - 1 : HALF;
  for (let r = 0; r < ROWS; r++) {
    const i = idx(col, r);
    if (game.tiles[i].wall) game.tiles[i].wall = null;
    if (raiseWall(game, i, 8) || game.tiles[i].wall) {
      if (!game.tiles[i].wall) game.tiles[i].wall = { t: 8 };
      game.tiles[i].wall.t = Math.max(game.tiles[i].wall.t, 8);
      game.tiles[i].wall.cross = p.id;
    }
  }
  p.crosslink = { cut: true, blasterT: 0, stamped: false, wind: null };
  fireBlasters(game, p);
}

function fireBlasters(game, p) {
  if (!linkedWalls(game, p.id).length) {
    if (p.crosslink) p.crosslink.wind = null;
    return;
  }
  const foe = foeOf(game, p);
  const col = foe.col;
  const row = Math.floor(game.rng.next() * ROWS);
  const tiles = [];
  for (let r = 0; r < ROWS; r++) tiles.push(idx(col, r));
  for (let c = 0; c < COLS; c++) if (c !== col) tiles.push(idx(c, row));
  p.crosslink.wind = { t: 0.35, dur: 0.35, tiles, col, row };
  if (game.domain) { /* unused */ }
  game.ultBeams = p.crosslink.wind;
}

function hanaUlt(game, p) {
  splash(game, p, 'hana');
  const foe = foeOf(game, p);
  p.iv = { t: 10, foe: foe.id, anchorC: foe.col, anchorR: foe.row, healed: 0, yankCd: 0 };
}

export const GRANITE_ROWS = 3;

export function inGraniteBeam(beam, row) {
  return row >= beam.r0 && row < beam.r0 + GRANITE_ROWS;
}

// A horizontal beam fired from Yerin across the board, three rows thick and centred on her
// row (clamped to the board). It stays on those rows for its duration.
function yerinUlt(game, p) {
  splash(game, p, 'yerin');
  const r0 = Math.max(0, Math.min(ROWS - GRANITE_ROWS, p.row - 1));
  p.graniteBeam = { t: 5, r0, col: p.col, dir: p.side === 0 ? 1 : -1, hit: false };
}

function junseoUlt(game, p) {
  splash(game, p, 'junseo');
  game.bolts = game.bolts.filter((b) => b.owner === p.id || b.dir !== (p.side === 0 ? 1 : -1));
  const foe = foeOf(game, p);
  for (let r = 0; r < ROWS; r++) {
    for (let c = foe.side * HALF; c < foe.side * HALF + HALF; c += 2) {
      glitchify(game, idx(c, r), 'static', 2);
    }
  }
  addBolt(game, p, { kind: 'spark', dmg: 3, speed: 22 });
  game.bolts[game.bolts.length - 1].noUlt = true;
}

function minjaeUlt(game, p) {
  splash(game, p, 'minjae');
  const foe = foeOf(game, p);
  leapStrike(game, p, {
    col: foe.col,
    row: foe.row,
    returnT: 0.25,
    onLand: (i) => {
      if (foe.hp > 0 && idx(foe.col, foe.row) === i) {
        damage(game, foe, 6, 'blast', { from: p.id, noUltCharge: true });
        foe.stun = Math.max(foe.stun, 0.8);
      }
    },
  });
}

function hajunUlt(game, p) {
  splash(game, p, 'hajun');
  const foe = foeOf(game, p);
  for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const c = foe.col + dc;
    const r = foe.row + dr;
    if (inField(c, r)) glitchify(game, idx(c, r), 'probability', 3);
  }
  const c = foe.side * HALF + Math.floor(game.rng.next() * HALF);
  const r = Math.floor(game.rng.next() * ROWS);
  leapStrike(game, p, {
    col: c,
    row: r,
    returnT: 0.3,
    onLand: (i) => {
      if (foe.hp > 0 && idx(foe.col, foe.row) === i) {
        damage(game, foe, 3, 'blast', { from: p.id, noUltCharge: true });
      }
    },
  });
}

function doyunUlt(game, p) {
  splash(game, p, 'doyun');
  const foe = foeOf(game, p);
  for (let r = 0; r < ROWS; r++) {
    for (let c = foe.side * HALF; c < foe.side * HALF + HALF; c++) {
      const i = idx(c, r);
      const tile = game.tiles[i];
      if (tile.surf === 'fire' || tile.glitch) ignite(game, i, 2);
    }
  }
  addBolt(game, p, { kind: 'rocket', dmg: 4, speed: 18, ignites: true });
  game.bolts[game.bolts.length - 1].noUlt = true;
}

function suaUlt(game, p) {
  splash(game, p, 'sua');
  heal(game, p, 18, { allowLocked: true });
  for (let r = 0; r < ROWS; r++) {
    for (let c = p.side * HALF; c < p.side * HALF + HALF; c++) {
      const tile = game.tiles[idx(c, r)];
      tile.gas = null;
      tile.glitch = null;
    }
  }
  addBolt(game, p, { kind: 'spark', dmg: 2, speed: 16 });
  game.bolts[game.bolts.length - 1].noUlt = true;
}

function sidorUlt(game, p) {
  splash(game, p, 'sidor');
  game.scythe = { pid: p.id, t: 0, reaped: false };
}

// The scythe ignores shields, cuts, and being off the board.
function reap(game, p) {
  if (p.hp <= 0) return;
  const amount = p.hp;
  p.shield = 0;
  p.shieldT = 0;
  p.hp = 0;
  p.hurtT = 0.25;
  emit(game, 'damage', { pid: p.id, amount, kind: 'hit' });
}

function stepScythe(game, dt) {
  const sc = game.scythe;
  if (!sc) return;
  sc.t += dt;
  if (!sc.reaped && sc.t >= SCYTHE_HIT) {
    sc.reaped = true;
    const foe = foeOf(game, game.players[sc.pid]);
    const tiles = [];
    for (let r = 0; r < ROWS; r++) for (let c = foe.side * HALF; c < foe.side * HALF + HALF; c++) tiles.push(idx(c, r));
    ultHit(game, 'sidor-scythe', tiles, { pid: sc.pid });
    reap(game, foe);
  }
  if (sc.t >= SCYTHE_END) game.scythe = null;
}

function baselineUlt(game, p) {
  addBolt(game, p, { kind: 'spark', dmg: 6, speed: 18 });
}

const ULTS = {
  sora: soraUlt, akari: akariUlt, kuro: kuroUlt, rin: rinUlt, yui: yuiUlt, hana: hanaUlt,
  junseo: junseoUlt, minjae: minjaeUlt, hajun: hajunUlt, yerin: yerinUlt, doyun: doyunUlt, sua: suaUlt,
  sidor: sidorUlt, baseline: baselineUlt,
};

export function castUlt(game, p) {
  if ((p.ultCd || 0) > 0 || (p.ultMeter || 0) < ULT_COST) {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  if (game.domain || game.scythe) {
    emit(game, 'deny', { pid: p.id });
    return false;
  }
  const id = p.characterId || 'baseline';
  spend(p);
  withFx(game, `ult-${id}`, () => (ULTS[id] || baselineUlt)(game, p));
  emit(game, 'ult', { pid: p.id, ult: id });
  return true;
}

export function noteSwarmBolt(game, owner, victim) {
  const p = game.players[owner];
  if (!p?.shadowSwarm || !victim) return;
  p.shadowSwarm.hits += 1;
  if (p.shadowSwarm.hits >= 3) openSwarmDomain(game, p);
}

function openSwarmDomain(game, p) {
  if (game.domain?.kind === 'kuro') return;
  p.shadowSwarm = null;
  splash(game, p, 'kuro');
  openDomain(game, p, 'kuro', { homeC: p.col, homeR: p.row, tagT: null });
}

export function onMoved(game, p, dx = 0, dy = 0) {
  const d = game.domain;
  if (!d) return;
  if (d.kind === 'kuro' && p.id === d.caster) {
    gasify(game, idx(p.col, p.row), 'miasma', 1.3);
    const foe = foeOf(game, p);
    if (foe.hp > 0 && foe.col === p.col && foe.row === p.row) {
      ultHit(game, 'kuro-tag', [idx(p.col, p.row)]);
      damage(game, foe, 15, 'poison', { from: p.id, noUltCharge: true });
      p.col = d.homeC;
      p.row = d.homeR;
      emit(game, 'move', { pid: p.id });
      if (!d.tagged) {
        d.tagged = true;
        d.t = 10;
      }
    }
  }
}

export function domainFire(game, p) {
  const d = game.domain;
  if (d && d.caster === p.id) {
    if (d.kind === 'sora') return soraFire(game, p);
    if (d.kind === 'akari') return akariFire(game, p);
    if (d.kind === 'rin') return rinLock(game);
  }
  if (p.iv) return hanaYank(game, p);
  if (p.crosslink && !p.crosslink.stamped) return yuiStamp(game, p);
  return false;
}

function soraFire(game, p) {
  const d = game.domain;
  if (d.fireCd > 0 || d.ripple) return false;
  d.fireCd = 0.5;
  d.ripple = { c: d.aimC, r: d.aimR, wave: 0, t: 0 };
  d.highlight = [idx(d.aimC, d.aimR)];
  return true;
}

function akariFire(game, p) {
  const d = game.domain;
  if (d.fireCd > 0 || d.pour) return false;
  d.fireCd = AQUA_POUR_CD;
  d.pour = { c: d.aimC, r: d.aimR, tiles: plusTiles(d.aimC, d.aimR), t: AQUA_POUR_T, dur: AQUA_POUR_T };
  d.highlight = d.highlight.concat(d.pour.tiles);
  return true;
}

function rinLock(game) {
  const d = game.domain;
  if (d.locked || d.t <= 5) return false;
  d.locked = true;
  d.lockCols = [d.lock, d.lock + 1];
  emit(game, 'rin-lock', { cols: d.lockCols });
  return true;
}

function hanaYank(game, p) {
  if (!p.iv || p.iv.yankCd > 0) return false;
  const foe = game.players[p.iv.foe];
  p.iv.yankCd = 3;
  foe.stun = Math.max(foe.stun || 0, 0.6);
  heal(game, p, 8, { allowLocked: true });
  p.iv.healed += 8;
  emit(game, 'iv-yank', { pid: p.id, foe: foe.id });
  return true;
}

function yuiStamp(game, p) {
  const tiles = linkedWalls(game, p.id);
  const foe = foeOf(game, p);
  const destCol = foe.side === 0 ? HALF - 1 : HALF;
  ultHit(game, 'yui-stamp', tiles.map((i) => idx(destCol, rowOf(i))), { from: tiles });
  for (const i of tiles) {
    const r = rowOf(i);
    breakWall(game, i);
    const j = idx(destCol, r);
    if (foe.hp > 0 && foe.col === destCol && foe.row === r) {
      damage(game, foe, 8, 'hit', { from: p.id, noUltCharge: true });
    }
    if (game.tiles[j].wall) game.tiles[j].wall = null;
    raiseWall(game, j, 4);
    if (game.tiles[j].wall) {
      game.tiles[j].wall.t = 4;
      game.tiles[j].wall.cross = p.id;
    }
  }
  p.crosslink.stamped = true;
  p.crosslink.cut = false;
  return true;
}

function finishIv(game, p) {
  const iv = p.iv;
  if (!iv) return;
  const foe = game.players[iv.foe];
  const bill = Math.round((iv.healed || 0) * 1.5);
  p.iv = null;
  emit(game, 'iv-end', { pid: p.id, foe: iv.foe, bill });
  if (bill > 0 && foe?.hp > 0) damage(game, foe, bill, 'hit', { from: p.id, noUltCharge: true });
}

function stepDomain(game, dt) {
  const d = game.domain;
  if (!d) return;
  d.t -= dt;
  d.fireCd = Math.max(0, (d.fireCd || 0) - dt);
  if (d.kind === 'sora') {
    d.creditT = (d.creditT || 0) + dt;
    if (d.creditT >= 1) {
      d.creditT -= 1;
      d.moveCredit = 1;
    }
    if (!d.ripple) d.highlight = [idx(d.aimC, d.aimR)];
    if (d.ripple) {
      d.ripple.t += dt;
      if (d.ripple.t >= 0.7) {
        const { c, r, wave } = d.ripple;
        const tiles = wave === 0 ? [idx(c, r)] : ring(c, r);
        const foe = game.players[d.victim];
        const dmg = wave === 0 ? 8 : 5;
        ultHit(game, 'sora-wave', tiles, { wave, c, r });
        for (const i of tiles) {
          if (foe.hp > 0 && idx(foe.col, foe.row) === i) {
            damage(game, foe, dmg, 'base', { from: d.caster, noUltCharge: true });
          }
        }
        if (wave === 0) {
          d.ripple = { c, r, wave: 1, t: 0 };
          d.highlight = ring(c, r);
        } else {
          d.ripple = null;
          d.highlight = [idx(d.aimC, d.aimR)];
        }
      }
    }
  }
  if (d.kind === 'akari') {
    const foe = game.players[d.victim];
    for (const w of d.tides) w.t -= dt;
    for (const w of d.tides.filter((x) => x.t <= 0)) {
      ultHit(game, 'akari-tide', w.tiles);
      for (const i of w.tiles) dissolve(game, d, i);
    }
    d.tides = d.tides.filter((x) => x.t > 0);
    d.tideT -= dt;
    if (d.tideT <= 0 && d.t > AQUA_FINALE_T + AQUA_TIDE_T) {
      d.tideT = AQUA_TIDE_GAP;
      const tiles = pickTide(game, d);
      if (tiles.length) d.tides.push({ tiles, t: AQUA_TIDE_T, dur: AQUA_TIDE_T });
    }
    if (d.pour) {
      d.pour.t -= dt;
      if (d.pour.t <= 0) {
        const { tiles, c, r } = d.pour;
        d.pour = null;
        ultHit(game, 'akari-pour', tiles, { c, r });
        if (foe.hp > 0 && tiles.includes(idx(foe.col, foe.row))) {
          damage(game, foe, AQUA_POUR_DMG, 'acid', { from: d.caster, noUltCharge: true });
        }
        for (const i of tiles) dissolve(game, d, i);
      }
    }
    d.finale = d.t <= AQUA_FINALE_T;
    d.highlight = d.tides.flatMap((w) => w.tiles).concat(d.pour?.tiles || []);
  }
  if (d.kind === 'rin') {
    const rin = game.players[d.caster];
    if (rin) rin.rinAim = d.locked ? null : d.lock;
    if (d.t <= 5 && !d.locked) {
      d.locked = true;
      d.lockCols = [d.lock, d.lock + 1];
    }
    if (d.t <= 5) d.heavy = true;
    if (d.t <= RIN_REVEAL_T) d.reveal = true;
    if (!d.arrows) d.arrows = [];
    for (const a of d.arrows) a.t -= dt;
    for (const a of d.arrows.filter((x) => x.t <= 0)) {
      ultHit(game, 'rin-arrow', [a.i]);
      for (const pl of game.players) {
        if (!pl.offBoard && pl.hp > 0 && idx(pl.col, pl.row) === a.i) {
          damage(game, pl, 7, 'burn', { from: d.caster, noUltCharge: true });
        }
      }
    }
    d.arrows = d.arrows.filter((x) => x.t > 0);
    d.highlight = d.arrows.map((a) => a.i);
    d.rainT -= dt;
    const gap = d.heavy ? 0.18 : 0.45;
    if (d.rainT <= 0 && d.t > RIN_ARROW_HEAVY_T) {
      d.rainT = gap;
      const c = Math.floor(game.rng.next() * COLS);
      const r = Math.floor(game.rng.next() * ROWS);
      const dur = d.heavy ? RIN_ARROW_HEAVY_T : RIN_ARROW_T;
      d.arrows.push({ i: idx(c, r), t: dur, dur });
    }
    if (d.t <= 0) {
      splash(game, game.players[d.caster], 'rin', 'b');
      const cols = d.lockCols || [d.lock, d.lock + 1];
      const tiles = [];
      for (const c of cols) for (let r = 0; r < ROWS; r++) tiles.push(idx(c, r));
      ultHit(game, 'rin-finisher', tiles, { cols });
      for (const pl of game.players) {
        if (pl.offBoard || pl.hp <= 0) continue;
        if (cols.includes(pl.col)) damage(game, pl, 40, 'burn', { from: d.caster, noUltCharge: true });
      }
      endDomain(game);
      return;
    }
  }
  if (d.kind === 'kuro') {
    const foe = game.players[d.victim];
    const tile = game.tiles[idx(foe.col, foe.row)];
    if (tile.gas?.kind === 'miasma') {
      d.mistAcc = (d.mistAcc || 0) + dt;
      if (d.mistAcc >= 1) {
        d.mistAcc -= 1;
        damage(game, foe, 7, 'poison', { from: d.caster, noUltCharge: true });
      }
    }
  }
  if (d.kind !== 'rin' && d.t <= 0) {
    if (d.kind === 'akari') {
      const foe = game.players[d.victim];
      const pools = d.pools.filter((i) => game.tiles[i].surf === 'acid');
      ultHit(game, 'akari-dissolve', pools);
      if (foe.hp > 0 && pools.includes(idx(foe.col, foe.row))) {
        damage(game, foe, AQUA_FINALE_DMG, 'acid', { from: d.caster, noUltCharge: true });
      }
      for (const i of pools) {
        game.tiles[i].surf = null;
        game.tiles[i].t = 0;
      }
    }
    endDomain(game);
  }
}

function stepExtras(game, dt) {
  for (const p of game.players) {
    if (p.shadowSwarm) {
      p.shadowSwarm.t -= dt;
      const live = game.bolts.some((b) => b.owner === p.id && b.kind === 'swarm' && !b.dead);
      if ((p.shadowSwarm.boltsFired >= 6 && !live) || p.shadowSwarm.t <= 0) p.shadowSwarm = null;
    }
    if (p.graniteBeam) {
      p.graniteBeam.t -= dt;
      const foe = foeOf(game, p);
      if (foe.hp > 0 && inGraniteBeam(p.graniteBeam, foe.row)) {
        p.graniteBeam.acc = (p.graniteBeam.acc || 0) + dt;
        if (p.graniteBeam.acc >= 1) {
          p.graniteBeam.acc -= 1;
          p.graniteBeam.hit = true;
          damage(game, foe, 10, 'hit', { from: p.id, noUltCharge: true });
        }
      }
      if (p.graniteBeam.t <= 0) {
        const beam = p.graniteBeam;
        p.graniteBeam = null;
        if (!beam.hit) p.ultMeter = Math.min(100, (p.ultMeter || 0) + 25);
        else if (foe.hp > 0) p.granite = { t: 30, channelT: 0 };
      }
    }
    if (p.granite?.t > 0) {
      p.granite.t -= dt;
      if (p.granite.channelT > 0) {
        p.granite.channelT -= dt;
        if (p.granite.channelT <= 0) {
          p.granite.channelT = 0;
          heal(game, p, 3, { allowLocked: true });
          p.ultMeter = Math.min(100, (p.ultMeter || 0) + 3);
        }
      } else if (p.granite.channelT < 0) p.granite.channelT = 0;
      if (p.granite.t <= 0) p.granite = null;
    }
    if (p.iv) {
      p.iv.t -= dt;
      p.iv.yankCd = Math.max(0, (p.iv.yankCd || 0) - dt);
      const foe = game.players[p.iv.foe];
      const dist = Math.max(Math.abs(foe.col - p.iv.anchorC), Math.abs(foe.row - p.iv.anchorR));
      if (dist > IV_LEASH) {
        emit(game, 'iv-snap', { pid: p.id, foe: foe.id });
        damage(game, foe, 10, 'hit', { from: p.id, noUltCharge: true });
        heal(game, p, 15, { allowLocked: true });
        p.iv.healed += 15;
        finishIv(game, p);
      } else if (p.iv && p.iv.t <= 0) finishIv(game, p);
    }
    if (p.crosslink) {
      p.crosslink.blasterT = (p.crosslink.blasterT || 0) + dt;
      if (p.crosslink.wind) {
        p.crosslink.wind.t -= dt;
        game.ultBeams = p.crosslink.wind;
        if (p.crosslink.wind.t <= 0) {
          const foe = foeOf(game, p);
          const { col, row, tiles } = p.crosslink.wind;
          ultHit(game, 'yui-beam', tiles, { col, row, pid: p.id });
          if (foe.hp > 0 && (foe.col === col || foe.row === row)) {
            damage(game, foe, 7, 'hit', { from: p.id, noUltCharge: true });
          }
          p.crosslink.wind = null;
          game.ultBeams = null;
        }
      } else if (p.crosslink.blasterT >= 1.2) {
        p.crosslink.blasterT = 0;
        fireBlasters(game, p);
      }
      if (!linkedWalls(game, p.id).length && !p.crosslink.wind) {
        p.crosslink = null;
        game.ultBeams = null;
      }
    }
  }
}

export function stepUlts(game, dt) {
  if (game.ultSplash) {
    game.ultSplash.t -= dt;
    if (game.ultSplash.t <= 0) game.ultSplash = null;
  }
  for (const p of game.players) if (ALWAYS_FULL.has(p.characterId)) p.ultMeter = 100;
  stepScythe(game, dt);
  stepDomain(game, dt);
  stepExtras(game, dt);
}

// Movement keys for a caster who is off the board steer the domain's aim instead.
export function nudgeOffBoard(game, p, dx, dy) {
  const d = game.domain;
  if (!d || d.caster !== p.id) return false;
  if (d.kind === 'sora' || d.kind === 'akari') {
    d.aimC = Math.max(0, Math.min(COLS - 1, d.aimC + dx));
    d.aimR = Math.max(0, Math.min(ROWS - 1, d.aimR + dy));
    if (d.kind === 'sora' && !d.ripple) d.highlight = [idx(d.aimC, d.aimR)];
    return true;
  }
  if (d.kind !== 'rin' || d.locked) return false;
  if (dx < 0) d.lock = Math.max(0, d.lock - 1);
  if (dx > 0) d.lock = Math.min(COLS - 2, d.lock + 1);
  return true;
}

export function yerinSkill(game, p) {
  if (!p.granite || p.granite.t <= 0) return false;
  if (p.granite.channelT > 0) return false;
  p.granite.channelT = 1;
  emit(game, 'status', { pid: p.id, status: 'channel' });
  return true;
}

