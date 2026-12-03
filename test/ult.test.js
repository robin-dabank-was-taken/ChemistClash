import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, act } from '../src/sim/game.js';
import { TUNE, idx, damage } from '../src/sim/world.js';
import { EFFECTS as PHYS } from '../src/packs/physics/effects.js';
import { inGraniteBeam, SCYTHE_HIT } from '../src/sim/ults.js';

const DT = 1 / 60;

function playing(opts = {}) {
  const game = createGame({ seed: 3, ...opts });
  step(game, TUNE.countdown + DT);
  return game;
}

function run(game, seconds) {
  for (let n = 0; n < Math.round(seconds / DT); n++) step(game, DT);
}

function fill(p) {
  p.ultMeter = 100;
  p.ultCd = 0;
}

test('ult meter does not drip and empty casts are denied', () => {
  const game = playing();
  const before = game.players[0].ultMeter;
  run(game, 3);
  assert.equal(game.players[0].ultMeter, before);
  assert.equal(act(game, 0, { type: 'ult' }), false);
});

test('out of combat regen is 1 HP per 2s after 5s unhit', () => {
  const game = playing();
  const p = game.players[0];
  p.hp = 80;
  run(game, 4.9);
  assert.equal(p.hp, 80);
  run(game, 2.2);
  assert.equal(p.hp, 81);
});

test('sora miss refunds 50 and a hit opens a two-wave ripple', () => {
  const miss = playing({ characters: ['sora', 'akari'] });
  fill(miss.players[0]);
  assert.equal(act(miss, 0, { type: 'ult' }), true);
  assert.equal(miss.domain, null);
  assert.equal(miss.players[0].ultMeter, 50);
  assert.ok(miss.ultSplash);

  const hit = playing({ characters: ['sora', 'akari'] });
  const sora = hit.players[0];
  const foe = hit.players[1];
  foe.col = sora.col + 4;
  foe.row = sora.row;
  fill(sora);
  act(hit, 0, { type: 'ult' });
  assert.equal(hit.domain.kind, 'sora');
  act(hit, 0, { type: 'skill' });
  assert.deepEqual(hit.domain.highlight, [idx(hit.domain.aimC, hit.domain.aimR)]);
  const hp = foe.hp;
  run(hit, 0.7);
  assert.equal(foe.hp, hp - 8);
  assert.ok(hit.domain.highlight.length > 1);
  assert.equal(hit.domain.highlight.includes(idx(hit.domain.ripple.c, hit.domain.ripple.r)), false);
});

test('sora leaves the board for his domain, steers the aim with moves, and returns home', () => {
  const game = playing({ characters: ['sora', 'akari'] });
  const sora = game.players[0];
  const foe = game.players[1];
  const home = [sora.col, sora.row];
  foe.col = sora.col + 4;
  foe.row = sora.row;
  fill(sora);
  act(game, 0, { type: 'ult' });
  assert.equal(game.domain.kind, 'sora');
  assert.equal(sora.offBoard, true);
  const hp = sora.hp;
  damage(game, sora, 10, 'hit', { from: 1 });
  assert.equal(sora.hp, hp);

  const [c, r] = [game.domain.aimC, game.domain.aimR];
  const dy = r > 0 ? -1 : 1;
  assert.equal(act(game, 0, { type: 'move', dx: -1, dy }), true);
  assert.deepEqual([game.domain.aimC, game.domain.aimR], [c - 1, r + dy]);
  assert.deepEqual(game.domain.highlight, [idx(c - 1, r + dy)]);

  game.domain.t = 0.01;
  run(game, 0.05);
  assert.equal(game.domain, null);
  assert.equal(sora.offBoard, false);
  assert.deepEqual([sora.col, sora.row], home);
});

test('every domain locks chemistry for both players and holds reacting pots', () => {
  for (const id of ['sora', 'akari', 'rin', 'kuro']) {
    const game = playing({ characters: [id, 'baseline'] });
    const foe = game.players[1];
    const pot = foe.pots[0];
    Object.assign(pot, { atoms: ['H'], state: 'reacting', recipe: null, t: 0.1, total: 5 });
    const t = pot.t;
    game.domain = { kind: id, caster: 0, victim: 1, t: 10, fireCd: 0, highlight: [], tides: [], pools: [], arrows: [], aimC: 0, aimR: 0, lock: 0 };
    assert.equal(act(game, 1, { type: 'slot', i: 0 }), false, `${id}: victim cannot throw atoms`);
    assert.equal(act(game, 0, { type: 'slot', i: 0 }), false, `${id}: caster cannot throw atoms`);
    run(game, 0.5);
    assert.equal(pot.state, 'reacting', `${id}: the pot holds`);
    assert.equal(pot.t, t);
  }
});

test('sidor ult is always full and deathscythe reaps through shields', () => {
  const game = createGame({ seed: 3, characters: ['sidor', 'akari'] });
  const sidor = game.players[0];
  const foe = game.players[1];
  assert.equal(sidor.ultMeter, 100);
  step(game, TUNE.countdown + DT);
  foe.shield = 500;
  foe.shieldT = 99;
  assert.equal(act(game, 0, { type: 'ult' }), true);
  assert.ok(game.scythe);
  run(game, 0.1);
  assert.equal(sidor.ultMeter, 100, 'meter refills at once');
  assert.equal(act(game, 1, { type: 'ult' }), false, 'no other ult while the scythe is out');
  run(game, SCYTHE_HIT - 0.25);
  assert.ok(foe.hp > 0, 'nothing lands before the swing');
  run(game, 0.3);
  assert.equal(foe.hp, 0);
  assert.equal(game.phase, 'over');
  assert.equal(game.winner, 0);
});

test('kuro arming bolts deal no damage and the third hit opens the swarm', () => {
  const game = playing({ characters: ['kuro', 'sora'] });
  const kuro = game.players[0];
  const foe = game.players[1];
  foe.row = kuro.row;
  fill(kuro);
  act(game, 0, { type: 'ult' });
  assert.equal(game.ultSplash, null);
  assert.ok(kuro.shadowSwarm);
  const hp = foe.hp;
  for (let n = 0; n < 3; n++) {
    kuro.boltCd = 0;
    act(game, 0, { type: 'bolt' });
    run(game, 0.6);
  }
  assert.equal(foe.hp, hp);
  assert.equal(game.domain.kind, 'kuro');
  assert.equal(game.ultSplash.id, 'kuro');
});

test('yerin beam covers three rows around her, clamped to the board', () => {
  for (const [row, rows] of [[0, [0, 1, 2]], [1, [0, 1, 2]], [2, [1, 2, 3]], [3, [1, 2, 3]]]) {
    const game = playing({ characters: ['yerin', 'junseo'], packId: 'physics' });
    const yerin = game.players[0];
    yerin.row = row;
    fill(yerin);
    act(game, 0, { type: 'ult' });
    const covered = [0, 1, 2, 3].filter((r) => inGraniteBeam(yerin.graniteBeam, r));
    assert.deepEqual(covered, rows);
  }
});

test('yerin beam miss refunds 25 and a hit opens heightened mode', () => {
  const miss = playing({ characters: ['yerin', 'junseo'], packId: 'physics' });
  miss.players[0].row = 0;
  miss.players[1].row = 3;
  fill(miss.players[0]);
  act(miss, 0, { type: 'ult' });
  run(miss, 5.1);
  assert.equal(miss.players[0].ultMeter, 25);
  assert.equal(miss.players[0].granite ?? null, null);

  const hit = playing({ characters: ['yerin', 'junseo'], packId: 'physics' });
  const yerin = hit.players[0];
  const foe = hit.players[1];
  yerin.row = 1;
  foe.row = 2;
  fill(yerin);
  act(hit, 0, { type: 'ult' });
  run(hit, 1.05);
  assert.ok(foe.hp <= TUNE.maxHp - 10);
  run(hit, 4.2);
  assert.ok(yerin.granite?.t > 0);
  yerin.hp = 50;
  act(hit, 0, { type: 'skill' });
  run(hit, 1.05);
  assert.equal(yerin.hp, 53);
});

test('hana bills 1.5x the transfusion total when the line ends', () => {
  const game = playing({ characters: ['hana', 'yui'] });
  const hana = game.players[0];
  const foe = game.players[1];
  fill(hana);
  hana.hp = 40;
  act(game, 0, { type: 'ult' });
  damage(game, foe, 10, 'hit', { from: 99 });
  assert.equal(hana.iv.healed, 5);
  hana.iv.t = 0.01;
  run(game, 0.05);
  assert.equal(hana.iv, null);
  assert.equal(foe.hp, TUNE.maxHp - 10 - 8);
});

test('hana yank at full hp still adds to the bill', () => {
  const game = playing({ characters: ['hana', 'yui'] });
  const hana = game.players[0];
  const foe = game.players[1];
  fill(hana);
  act(game, 0, { type: 'ult' });
  act(game, 0, { type: 'run' });
  assert.ok(foe.stun > 0);
  assert.equal(hana.iv.healed, 8);
});

test('hana line snaps when the foe walks two tiles from the anchor', () => {
  const game = playing({ characters: ['hana', 'yui'] });
  const hana = game.players[0];
  const foe = game.players[1];
  fill(hana);
  act(game, 0, { type: 'ult' });
  const { anchorC } = hana.iv;
  foe.col = anchorC <= 5 ? anchorC + 2 : anchorC - 2;
  run(game, 0.05);
  assert.equal(hana.iv, null);
  // The snap's own 10 damage transfuses 5, so the bill is (5 + 15) × 1.5.
  assert.equal(foe.hp, TUNE.maxHp - 10 - 30);
});

test('yui blasters stop only after the linked wall is gone', () => {
  const game = playing({ characters: ['yui', 'kuro'] });
  const yui = game.players[0];
  const foe = game.players[1];
  foe.col = 6;
  foe.row = 0;
  fill(yui);
  act(game, 0, { type: 'ult' });
  assert.ok(yui.crosslink);
  run(game, 0.4);
  assert.ok(foe.hp < TUNE.maxHp);
  for (const tile of game.tiles) {
    if (tile.wall?.cross === yui.id) tile.wall = null;
  }
  run(game, 0.2);
  assert.equal(yui.crosslink, null);
});

test('rin locks two columns and the furnace hits them', () => {
  const game = playing({ characters: ['rin', 'akari'] });
  const rin = game.players[0];
  const foe = game.players[1];
  fill(rin);
  act(game, 0, { type: 'ult' });
  assert.equal(rin.offBoard, true);
  assert.equal(game.domain.kind, 'rin');
  act(game, 0, { type: 'move', dx: 1, dy: 0 });
  act(game, 0, { type: 'skill' });
  const cols = game.domain.lockCols.slice();
  assert.equal(cols.length, 2);
  assert.equal(cols[1], cols[0] + 1);
  foe.col = cols[0];
  foe.hp = 100;
  game.domain.t = 0.05;
  run(game, 0.1);
  assert.ok(foe.hp <= 60);
  assert.equal(game.domain, null);
  assert.equal(rin.offBoard, false);
});

test('aqua regia tide telegraphs then dissolves the foe tile while akari is off the board', () => {
  const game = playing({ characters: ['akari', 'sora'] });
  const akari = game.players[0];
  const foe = game.players[1];
  fill(akari);
  act(game, 0, { type: 'ult' });
  assert.equal(game.domain.kind, 'akari');
  run(game, 0.55);
  const wave = game.domain.tides[0];
  assert.ok(wave, 'a tide wave is telegraphed');
  const under = idx(foe.col, foe.row);
  assert.ok(wave.tiles.includes(under), 'the tide always marks the foe tile');
  assert.ok(game.domain.highlight.includes(under));
  assert.notEqual(game.tiles[under].surf, 'acid');
  run(game, 0.85);
  assert.equal(game.tiles[under].surf, 'acid');
  assert.ok(game.domain.pools.includes(under));

  assert.equal(akari.offBoard, true);
  const hp = akari.hp;
  damage(game, akari, 10, 'hit', { from: 1 });
  run(game, 1.2);
  assert.equal(akari.hp, hp);
});

test('royal pour hits a plus of tiles and floods it', () => {
  const game = playing({ characters: ['akari', 'sora'] });
  const akari = game.players[0];
  const foe = game.players[1];
  fill(akari);
  act(game, 0, { type: 'ult' });
  game.domain.tideT = 99;
  const home = [akari.col, akari.row];
  while (game.domain.aimC !== foe.col - 1) act(game, 0, { type: 'move', dx: Math.sign(foe.col - 1 - game.domain.aimC), dy: 0 });
  while (game.domain.aimR !== foe.row) act(game, 0, { type: 'move', dx: 0, dy: Math.sign(foe.row - game.domain.aimR) });
  assert.deepEqual([akari.col, akari.row], home, 'moves steer the flask, not akari');
  assert.equal(act(game, 0, { type: 'skill' }), true);
  assert.equal(act(game, 0, { type: 'skill' }), false);
  assert.ok(game.domain.highlight.includes(idx(foe.col, foe.row)));
  const hp = foe.hp;
  foe.hazardCd = 99;
  run(game, 0.5);
  assert.equal(foe.hp, hp - 7);
  assert.equal(game.tiles[idx(foe.col - 1, foe.row)].surf, 'acid');
  assert.equal(game.tiles[idx(foe.col, foe.row)].surf, 'acid');
});

test('aqua regia finale punishes standing in acid and then drains the board', () => {
  const game = playing({ characters: ['akari', 'sora'] });
  const akari = game.players[0];
  const foe = game.players[1];
  fill(akari);
  act(game, 0, { type: 'ult' });
  run(game, 3);
  const pools = game.domain.pools.slice();
  assert.ok(pools.length >= 3);
  const dry = game.tiles.filter((t) => t.surf !== 'acid').length;
  assert.ok(dry >= 6);
  const wet = pools.find((i) => game.tiles[i].surf === 'acid');
  foe.col = wet % 8;
  foe.row = Math.floor(wet / 8);
  foe.hp = 100;
  foe.hazardCd = 99;
  game.domain.tideT = 99;
  game.domain.t = 0.05;
  run(game, 0.1);
  assert.equal(foe.hp, 86);
  assert.equal(game.domain, null);
  for (const i of pools) assert.notEqual(game.tiles[i].surf, 'acid');
});

test('heightened coherence cages instead of healing', () => {
  const game = playing({ characters: ['yerin', 'junseo'], packId: 'physics' });
  const yerin = game.players[0];
  yerin.granite = { t: 10, channelT: 0 };
  yerin.hp = 40;
  PHYS.coherence(game, yerin);
  assert.equal(yerin.hp, 40);
  const foe = game.players[1];
  const walled = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dc, dr]) => {
    const c = foe.col + dc;
    const r = foe.row + dr;
    return c >= 0 && r >= 0 && game.tiles[r * 8 + c]?.wall;
  });
  assert.ok(walled.length >= 3);
});
