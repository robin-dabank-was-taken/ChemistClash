// Snapshot / hydrate for authoritative net play. Display clients never call
// step/act; they only paint what the host sends.
import { createGame } from './game.js';
import { attachCharacter } from './traits.js';
import { getPack } from '../packs/index.js';

function snapTile(t) {
  return {
    surf: t.surf,
    t: t.t,
    gas: t.gas ? { kind: t.gas.kind, t: t.gas.t } : null,
    glitch: t.glitch ? { kind: t.glitch.kind, t: t.glitch.t } : null,
    wall: t.wall ? { t: t.wall.t } : null,
  };
}

function snapPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    side: p.side,
    col: p.col,
    row: p.row,
    hp: p.hp,
    moveCd: p.moveCd,
    hurtT: p.hurtT,
    hazardCd: p.hazardCd,
    bag: p.bag.slice(),
    hotbar: p.hotbar.map((s) => ({ el: s.el })),
    pots: p.pots.map((pot) => ({
      atoms: pot.atoms.slice(),
      state: pot.state,
      recipe: pot.recipe ? pot.recipe.id : null,
      t: pot.t,
      total: pot.total,
    })),
    activePot: p.activePot,
    shield: p.shield,
    shieldT: p.shieldT,
    haste: p.haste,
    giddy: p.giddy,
    chill: p.chill,
    frozen: p.frozen,
    stun: p.stun,
    skillCd: p.skillCd || 0,
    healAmp: p.healAmp || 0,
    lifeSteal: p.lifeSteal || 0,
    healCut: p.healCut || 0,
    boltCd: p.boltCd || 0,
    ultMeter: p.ultMeter || 0,
    ultCd: p.ultCd || 0,
    sinceHit: p.sinceHit || 0,
    regenAcc: p.regenAcc || 0,
    characterId: p.characterId,
    offBoard: !!p.offBoard,
    homeC: p.homeC ?? null,
    homeR: p.homeR ?? null,
    shadowSwarm: p.shadowSwarm ? { ...p.shadowSwarm } : null,
    granite: p.granite ? { ...p.granite } : null,
    graniteBeam: p.graniteBeam ? { ...p.graniteBeam } : null,
    iv: p.iv ? { ...p.iv } : null,
    crosslink: p.crosslink ? { cut: !!p.crosslink.cut, stamped: !!p.crosslink.stamped, blasterT: p.crosslink.blasterT || 0 } : null,
  };
}

function snapBolt(b) {
  return {
    x: b.x, row: b.row, dir: b.dir, speed: b.speed, age: b.age,
    owner: b.owner, kind: b.kind, dmg: b.dmg, dy: b.dy || 0,
    ignites: !!b.ignites, dead: !!b.dead, shape: b.shape || null, fx: b.fx || null,
  };
}

function snapStrike(s) {
  return {
    owner: s.owner, kind: s.kind, gas: s.gas, fx: s.fx || null,
    tiles: s.tiles.slice(), t: s.t, delay: s.delay,
  };
}

export function snapshotGame(game) {
  return {
    rng: game.rng.getState(),
    packId: game.packId || 'chemistry',
    time: game.time,
    phase: game.phase,
    countdown: game.countdown,
    winner: game.winner,
    tiles: game.tiles.map(snapTile),
    players: game.players.map(snapPlayer),
    bolts: game.bolts.map(snapBolt),
    strikes: game.strikes.map(snapStrike),
    fuses: game.fuses.map((f) => ({ i: f.i, t: f.t, glitch: !!f.glitch })),
    dashes: (game.dashes || []).map((d) => ({
      pid: d.pid, startC: d.startC, startR: d.startR, t: d.t,
    })),
    domain: game.domain ? {
      ...game.domain,
      highlight: (game.domain.highlight || []).slice(),
      ripple: game.domain.ripple ? { ...game.domain.ripple } : null,
      arrows: (game.domain.arrows || []).map((a) => ({ ...a })),
      tides: (game.domain.tides || []).map((w) => ({ ...w, tiles: w.tiles.slice() })),
      pour: game.domain.pour ? { ...game.domain.pour, tiles: game.domain.pour.tiles.slice() } : null,
      pools: (game.domain.pools || []).slice(),
    } : null,
    ultBeams: game.ultBeams ? { ...game.ultBeams, tiles: (game.ultBeams.tiles || []).slice() } : null,
    scythe: game.scythe ? { ...game.scythe } : null,
    ultSplash: game.ultSplash ? { ...game.ultSplash, title: game.ultSplash.title?.slice() } : null,
  };
}

export function hydrateGame(snap, into = null) {
  const game = into || createGame({
    seed: snap.rng,
    names: snap.players.map((p) => p.name),
    characters: snap.players.map((p) => p.characterId),
    packId: snap.packId || 'chemistry',
  });
  game.rng.setState(snap.rng);
  game.packId = snap.packId || game.packId || 'chemistry';
  game.pack = getPack(game.packId);
  game.time = snap.time;
  game.phase = snap.phase;
  game.countdown = snap.countdown;
  game.winner = snap.winner;
  game.tiles = snap.tiles.map((t) => ({
    surf: t.surf,
    t: t.t,
    gas: t.gas ? { kind: t.gas.kind, t: t.gas.t } : null,
    glitch: t.glitch ? { kind: t.glitch.kind, t: t.glitch.t } : null,
    wall: t.wall ? { t: t.wall.t } : null,
  }));
  game.players = snap.players.map((sp) => {
    const p = {
      id: sp.id,
      name: sp.name,
      side: sp.side,
      col: sp.col,
      row: sp.row,
      hp: sp.hp,
      moveCd: sp.moveCd,
      hurtT: sp.hurtT,
      hazardCd: sp.hazardCd,
      bag: sp.bag.slice(),
      hotbar: sp.hotbar.map((s) => ({ el: s.el })),
      pots: sp.pots.map((pot) => ({
        atoms: pot.atoms.slice(),
        state: pot.state,
        recipe: pot.recipe ? (game.pack.RECIPE_BY_ID[pot.recipe] || null) : null,
        t: pot.t,
        total: pot.total,
      })),
      activePot: sp.activePot,
      shield: sp.shield,
      shieldT: sp.shieldT,
      haste: sp.haste,
      giddy: sp.giddy,
      chill: sp.chill,
      frozen: sp.frozen,
      stun: sp.stun,
      skillCd: sp.skillCd || 0,
      healAmp: sp.healAmp || 0,
      lifeSteal: sp.lifeSteal || 0,
      healCut: sp.healCut || 0,
      boltCd: sp.boltCd || 0,
      ultMeter: sp.ultMeter || 0,
      ultCd: sp.ultCd || 0,
      sinceHit: sp.sinceHit || 0,
      regenAcc: sp.regenAcc || 0,
      offBoard: !!sp.offBoard,
      homeC: sp.homeC ?? null,
      homeR: sp.homeR ?? null,
      shadowSwarm: sp.shadowSwarm ? { ...sp.shadowSwarm } : null,
      granite: sp.granite ? { ...sp.granite } : null,
      graniteBeam: sp.graniteBeam ? { ...sp.graniteBeam } : null,
      iv: sp.iv ? { ...sp.iv } : null,
      crosslink: sp.crosslink ? { ...sp.crosslink } : null,
    };
    attachCharacter(p, sp.characterId);
    return p;
  });
  game.bolts = snap.bolts.map((b) => ({ ...b, onHit: null }));
  game.strikes = snap.strikes.map((s) => ({ ...s, tiles: s.tiles.slice(), onTile: () => {} }));
  game.fuses = snap.fuses.map((f) => ({ i: f.i, t: f.t, glitch: !!f.glitch }));
  game.dashes = (snap.dashes || []).map((d) => ({
    pid: d.pid, startC: d.startC, startR: d.startR, t: d.t,
  }));
  game.domain = snap.domain ? {
    ...snap.domain,
    highlight: (snap.domain.highlight || []).slice(),
    arrows: (snap.domain.arrows || []).map((a) => ({ ...a })),
    tides: (snap.domain.tides || []).map((w) => ({ ...w, tiles: w.tiles.slice() })),
    pour: snap.domain.pour ? { ...snap.domain.pour, tiles: snap.domain.pour.tiles.slice() } : null,
    pools: (snap.domain.pools || []).slice(),
  } : null;
  game.ultBeams = snap.ultBeams ? { ...snap.ultBeams, tiles: (snap.ultBeams.tiles || []).slice() } : null;
  game.scythe = snap.scythe ? { ...snap.scythe } : null;
  game.ultSplash = snap.ultSplash ? { ...snap.ultSplash } : null;
  game.events = [];
  return game;
}
