// Draws the board: tiles, surfaces, gas, incoming attacks, the two chemists,
// and the short-lived effects (particles, rings, floating numbers).
import { COLS, ROWS, HALF, GASES, RECIPE_BY_ID } from '../data.js';
import { TUNE, colOf, rowOf, sideOfCol } from '../sim/world.js';
import { GRANITE_ROWS, IV_LEASH } from '../sim/ults.js';
import { tileRect, tileCenter, playerColor, viewDir, TILE_H, FIELD_Y, FIELD_BOTTOM } from './layout.js';
import { rr, circle, hash, alpha, text, font } from './draw.js';
import { drawChemist } from './chemist.js';
import {
  FxLayer, boltPos, drawBoltSprite, drawStrikeDanger, drawStrikeIncoming, drawUltDanger, drawUltIncoming,
} from './fx.js';

const SIDE_TILE = [
  { fill: '#1e5a7a', edge: '#0a2030', line: '#3aa8d4' },
  { fill: '#6a2a3c', edge: '#2a1018', line: '#e86888' },
];
const STRIKE_COLOR = {
  water: '#5db8ff', frost: '#c9eeff', acid: '#9be33c', fire: '#ff8a3c', cyanide: '#c77dff', blast: '#ffd24a',
  knockout: '#d9c2ff', solvent: '#ff9ecf', trump: '#fff0a8', wall: '#c4b49a', base: '#86a8ff',
};
const BOLT_COLOR = { acid: '#a9f04a', rocket: '#ffb23c', spark: '#e9f6ff', base: '#86a8ff', poison: '#d49bff', swarm: '#c77dff' };
const DAMAGE_COLOR = { burn: '#ff9d4a', acid: '#b6f25a', gas: '#d6e86a', frost: '#bfe9ff', water: '#7cc6ff', poison: '#d49bff', blast: '#ffd24a', base: '#86a8ff' };
const STATUS_TEXT = {
  haste: 'HASTE', frozen: 'FROZEN!', chill: 'CHILLED', shield: 'SHIELD', stun: 'KNOCKED OUT!',
  healamp: 'HEAL ×2', lifesteal: 'LIFESTEAL', healCut: 'HEAL CUT',
};

const FEET = 16; // how far below the tile centre a chemist's feet sit

export class FieldView {
  constructor() {
    this.reset();
  }

  reset() {
    this.parts = [];
    this.rings = [];
    this.texts = [];
    this.shake = 0;
    this.pos = null; // smoothed on-screen position of each chemist
    // Per-player anim state: idle / walk / cast / hurt / death.
    this.anim = [
      { moving: false, phase: 1, face: 1, from: null, tCol: null, tRow: null, state: 'idle', castT: 0, deathT: 0 },
      { moving: false, phase: 1, face: -1, from: null, tCol: null, tRow: null, state: 'idle', castT: 0, deathT: 0 },
    ];
    this.hpLag = [TUNE.maxHp, TUNE.maxHp];
    this.potPulse = [[0, 0], [0, 0]];
    this.fxl = new FxLayer(this);
  }

  // ---------------------------------------------------------------- effects

  burst(x, y, color, n, speed, { up = 0, size = 4, life = 0.5, gravity = 300 } = {}) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.65);
      this.parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6 - up,
        life: life * (0.6 + Math.random() * 0.6), max: life, size: size * (0.6 + Math.random() * 0.8), color, gravity,
      });
    }
  }

  ring(x, y, color, radius, life = 0.35) {
    this.rings.push({ x, y, color, radius, life, max: life });
  }

  float(x, y, str, color, size = 18) {
    this.texts.push({ x: x + (Math.random() - 0.5) * 16, y, str, color, size, life: 0.9, max: 0.9 });
  }

  feet(pid) {
    return this.pos ? this.pos[pid] : { x: 0, y: 0 };
  }

  tileBurst(i, color, n, speed, opts) {
    const c = tileCenter(colOf(i), rowOf(i));
    this.burst(c.x, c.y, color, n, speed, opts);
    return c;
  }

  onEvent(game, ev, sfx) {
    switch (ev.type) {
      case 'throw':
        this.potPulse[ev.pid][ev.pot] = 1;
        sfx.play('throw', ev.el);
        break;
      case 'toggle': sfx.play('toggle'); break;
      case 'deny': sfx.play('deny'); break;
      case 'react-start': {
        // Short cast punch on confirm — not the whole brew duration.
        if (this.anim?.[ev.pid]) this.anim[ev.pid].castT = Math.max(this.anim[ev.pid].castT, 0.4);
        const startRecipe = recipeOf(game, ev.recipe);
        if (startRecipe && startRecipe.time > 0) sfx.play('start');
        break;
      }
      case 'react-done': {
        const f = this.feet(ev.pid);
        const r = recipeOf(game, ev.recipe);
        if (r) this.float(f.x, f.y - 92, `${r.label}  ${r.name}`, playerColor(ev.pid), 15);
        this.potPulse[ev.pid][ev.pot] = 1;
        if (this.anim?.[ev.pid]) this.anim[ev.pid].castT = Math.max(this.anim[ev.pid].castT, 0.35);
        break;
      }
      case 'fizzle': {
        const f = this.feet(ev.pid);
        this.float(f.x, f.y - 92, 'fizzle…', '#9aa7bd', 14);
        this.burst(f.x, f.y - 50, '#8b97ad', 8, 60, { up: 40, gravity: -60, size: 6, life: 0.7 });
        sfx.play('fizzle');
        break;
      }
      case 'clear': {
        const f = this.feet(ev.pid);
        this.float(f.x, f.y - 92, 'emptied', '#9aa7bd', 13);
        sfx.play('fizzle');
        break;
      }
      case 'bolt': sfx.play('bolt'); break;
      case 'bolt-hit':
        if (!this.fxl.boltHit(ev)) this.tileBurst(ev.i, BOLT_COLOR[ev.kind] || '#e9f6ff', 12, 220);
        break;
      case 'leap':
        this.fxl.leap(game, ev);
        break;
      case 'ult-hit': {
        this.fxl.ultHit(game, ev);
        const sound = {
          'sora-wave': 'hit', 'sidor-scythe': 'boom', 'akari-tide': 'fizzle', 'akari-pour': 'splash', 'akari-dissolve': 'boom', 'rin-arrow': 'burn',
          'rin-finisher': 'boom', 'yui-beam': 'bolt', 'yui-stamp': 'shield', 'kuro-tag': 'hit',
        }[ev.fx];
        if (sound) sfx.play(sound);
        break;
      }
      case 'ult':
        this.fxl.ult(game, ev);
        break;
      case 'domain':
        this.fxl.domain(game, ev);
        break;
      case 'bolt-bounce':
        sfx.play('toggle');
        break;
      case 'skill':
        if (this.anim?.[ev.pid]) this.anim[ev.pid].castT = Math.max(this.anim[ev.pid].castT, 0.35);
        sfx.play('buff');
        break;
      case 'ignite':
        this.tileBurst(ev.i, '#ff8a3c', 10, 140, { up: 50, size: 5 });
        sfx.play('burn');
        break;
      case 'gas': {
        const color = gasInfo(game, ev.kind)?.color || '#d6e86a';
        this.tileBurst(ev.i, color, 6, 70, { gravity: -25, size: 7, life: 0.55 });
        sfx.play('gas');
        break;
      }
      case 'glitch':
        this.tileBurst(ev.i, '#9ad0ff', 8, 100, { gravity: -10, size: 4, life: 0.45 });
        sfx.play('warn');
        break;
      case 'glitch-clear':
        this.tileBurst(ev.i, '#cfe0ff', 4, 60, { size: 3, life: 0.3 });
        break;
      case 'telegraph': sfx.play('warn'); break;
      case 'strike': this.onStrike(game, ev, sfx); break;
      case 'explosion': {
        const c = this.tileBurst(ev.i, '#ffb23c', 18, 320, { size: 6 });
        this.burst(c.x, c.y, '#fff1b8', 8, 180, { size: 4 });
        this.ring(c.x, c.y, '#ffd24a', 70 + ev.power);
        this.shake = Math.max(this.shake, 6 + ev.power * 0.25);
        sfx.play('boom');
        break;
      }
      case 'steam':
        this.tileBurst(ev.i, '#e6eef8', 7, 50, { up: 70, gravity: -80, size: 7, life: 0.8 });
        break;
      case 'wall': {
        if (!this.fxl.wall(game, ev)) {
          const c = this.tileBurst(ev.i, '#c4b49a', 10, 90, { up: 40, size: 5, life: 0.55 });
          this.ring(c.x, c.y, '#e8dcc8', 36, 0.3);
        }
        sfx.play('shield');
        break;
      }
      case 'wall-break': {
        this.tileBurst(ev.i, '#d9cbb4', 14, 180, { up: 60, size: 5, life: 0.55 });
        sfx.play('fizzle');
        break;
      }
      case 'damage': {
        const f = this.feet(ev.pid);
        this.float(f.x, f.y - 70, `-${Math.round(ev.amount)}`, DAMAGE_COLOR[ev.kind] || '#ff6b6b', ev.amount >= 15 ? 26 : 19);
        this.burst(f.x, f.y - 36, '#ff6b6b', Math.min(14, 4 + ev.amount / 2), 160);
        this.shake = Math.max(this.shake, Math.min(12, 2 + ev.amount * 0.3));
        sfx.play(ev.kind === 'burn' || ev.kind === 'acid' || ev.kind === 'gas' ? 'burn' : 'hit');
        break;
      }
      case 'shield-hit': {
        const f = this.feet(ev.pid);
        this.float(f.x, f.y - 70, 'blocked', '#9fe8ff', 14);
        this.ring(f.x, f.y - 36, '#9fe8ff', 46, 0.25);
        break;
      }
      case 'heal': {
        const f = this.feet(ev.pid);
        if (ev.amount > 0) this.float(f.x, f.y - 70, `+${Math.round(ev.amount)}`, '#7dffa0', 20);
        this.burst(f.x, f.y - 30, '#7dffa0', 12, 70, { up: 90, gravity: -40, life: 0.8 });
        sfx.play('heal');
        break;
      }
      case 'status': {
        const f = this.feet(ev.pid);
        if (STATUS_TEXT[ev.status]) this.float(f.x, f.y - 108, STATUS_TEXT[ev.status], '#ffffff', 13);
        sfx.play(ev.status === 'frozen' || ev.status === 'chill' ? 'freeze' : ev.status === 'shield' ? 'shield' : 'buff');
        break;
      }
      case 'blanket':
      case 'fan': {
        for (let r = 0; r < ROWS; r++) {
          const c = tileCenter(ev.side * HALF + (r % 2 ? 1 : 2), r);
          this.burst(c.x, c.y, ev.type === 'fan' ? '#ffd9a0' : '#cfe0ff', 8, 260, { gravity: 0, size: 5, life: 0.6 });
        }
        sfx.play('gas');
        break;
      }
      case 'ko': {
        this.shake = 16;
        for (const p of game.players) {
          if (p.hp > 0) continue;
          const f = this.feet(p.id);
          this.burst(f.x, f.y - 36, playerColor(p.id), 40, 380, { size: 7, life: 1 });
          this.ring(f.x, f.y - 36, '#ffffff', 160, 0.6);
        }
        sfx.play('ko');
        break;
      }
      case 'iv-yank': {
        const f = this.feet(ev.foe);
        this.float(f.x, f.y - 108, 'YANK!', '#ff7d96', 15);
        this.ring(f.x, f.y - 40, '#ff4f6d', 56, 0.3);
        this.burst(f.x, f.y - 40, '#ff4f6d', 10, 140, { size: 4, life: 0.4 });
        this.shake = Math.max(this.shake, 4);
        sfx.play('hit');
        break;
      }
      case 'iv-snap': {
        const f = this.feet(ev.foe);
        this.float(f.x, f.y - 108, 'LINE SNAPPED!', '#ff4f6d', 17);
        this.ring(f.x, f.y - 40, '#ffffff', 90, 0.4);
        this.burst(f.x, f.y - 40, '#ff4f6d', 26, 300, { size: 6, life: 0.7 });
        this.shake = Math.max(this.shake, 10);
        sfx.play('boom');
        break;
      }
      case 'iv-end': {
        if (ev.bill <= 0) break;
        const f = this.feet(ev.foe);
        this.float(f.x, f.y - 124, `IV BILL ×1.5`, '#ff7d96', 15);
        this.burst(f.x, f.y - 40, '#ff4f6d', 18, 220, { up: 60, size: 5, life: 0.6 });
        break;
      }
      case 'go': sfx.play('go'); break;
      default:
    }
  }

  onStrike(game, ev, sfx) {
    const gasColor = gasInfo(game, ev.gas)?.color;
    const color = (ev.kind === 'gas' ? gasColor : STRIKE_COLOR[ev.kind]) || '#e9f6ff';
    const themed = this.fxl.strike(game, ev);
    for (const i of themed ? [] : ev.tiles) {
      if (ev.kind === 'gas') this.tileBurst(i, color, 4, 60, { gravity: -20, size: 9, life: 0.7 });
      else if (ev.kind === 'water') this.tileBurst(i, color, 7, 150, { up: 120 });
      else if (ev.kind === 'frost') this.tileBurst(i, color, 8, 120, { gravity: 60 });
      else if (ev.kind === 'cyanide') {
        const c = this.tileBurst(i, color, 16, 240);
        this.ring(c.x, c.y, color, 60);
      } else if (ev.kind === 'trump') {
        const c = this.tileBurst(i, color, 10, 340, { size: 6, life: 0.8 });
        this.ring(c.x, c.y, '#ffffff', 90, 0.5);
      } else if (ev.kind === 'base') {
        const c = this.tileBurst(i, color, 6, 140, { up: 50, size: 5 });
        this.ring(c.x, c.y, color, 42, 0.28);
      } else if (ev.kind === 'spark') {
        this.tileBurst(i, color, 10, 200, { size: 4 });
      } else if (ev.kind !== 'blast') this.tileBurst(i, color, 7, 160, { up: 80 });
    }
    if (ev.kind === 'trump') this.shake = 22;
    const sound = {
      gas: 'gas', water: 'splash', frost: 'freeze', acid: 'splash', fire: 'burn', cyanide: 'hit', knockout: 'hit', solvent: 'hit', trump: 'boom', wall: 'shield', base: 'splash', spark: 'bolt',
    }[ev.kind];
    if (sound) sfx.play(sound);
  }

  update(dt, game) {
    const ease = 1 - Math.exp(-dt * 16);
    if (!this.pos) this.pos = game.players.map((p) => this.target(p));
    if (!this.anim) {
      this.anim = game.players.map((p) => ({
        moving: false, phase: 0, face: p.side === 0 ? 1 : -1, from: null, tCol: null, tRow: null,
        state: 'idle', castT: 0, deathT: 0,
      }));
    }
    game.players.forEach((p, k) => {
      const t = this.target(p);
      const a = this.anim[k];
      a.castT = Math.max(0, (a.castT || 0) - dt);

      if (a.tCol !== p.col || a.tRow !== p.row) {
        a.from = { x: this.pos[k].x, y: this.pos[k].y };
        a.tCol = p.col;
        a.tRow = p.row;
      }
      const dx = t.x - this.pos[k].x;
      const dy = t.y - this.pos[k].y;
      const dist = Math.hypot(dx, dy);
      const span = a.from ? Math.hypot(t.x - a.from.x, t.y - a.from.y) : 0;
      const moving = dist > 1.0 && p.hp > 0 && p.frozen <= 0 && p.stun <= 0;
      a.moving = moving;
      // Always face the opponent; don't flicker with vertical steps.
      a.face = p.side === 0 ? 1 : -1;
      if (moving && span > 1) {
        a.phase = Math.max(0, Math.min(0.999, 1 - dist / span));
      } else {
        a.phase = 0;
      }

      // Priority: death > hurt > cast > walk > idle (no sticky cast during brew)
      if (p.hp <= 0) {
        a.state = 'death';
        a.deathT = (a.deathT || 0) + dt;
        a.moving = false;
      } else {
        a.deathT = 0;
        if (p.hurtT > 0) a.state = 'hurt';
        else if (a.castT > 0) a.state = 'cast';
        else if (moving) a.state = 'walk';
        else a.state = 'idle';
      }

      this.pos[k].x += dx * ease;
      this.pos[k].y += dy * ease;
      // The pale "recent damage" bar drains after the real one.
      if (this.hpLag[k] > p.hp) this.hpLag[k] = Math.max(p.hp, this.hpLag[k] - dt * 30);
      else this.hpLag[k] = p.hp;
      for (let j = 0; j < 2; j++) this.potPulse[k][j] = Math.max(0, this.potPulse[k][j] - dt * 5);
    });
    this.shake *= Math.exp(-dt * 12);
    for (const q of this.parts) {
      q.life -= dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.vy += q.gravity * dt;
    }
    for (const q of this.rings) q.life -= dt;
    for (const q of this.texts) {
      q.life -= dt;
      q.y -= 34 * dt;
    }
    this.parts = this.parts.filter((q) => q.life > 0);
    this.rings = this.rings.filter((q) => q.life > 0);
    this.texts = this.texts.filter((q) => q.life > 0);
    this.fxl.update(dt, game);
  }

  target(p) {
    const c = tileCenter(p.col, p.row);
    return { x: c.x, y: c.y + FEET };
  }

  // ---------------------------------------------------------------- drawing

  // humans: ids of the players sitting at this keyboard (they get aim markers).
  draw(ctx, game, time, humans) {
    ctx.save();
    if (this.shake > 0.3) ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);

    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) drawTile(ctx, game, c, r, time);
    // Pixel stage divider between the two halves.
    {
      const left = tileRect(HALF - 1, 0);
      const right = tileRect(HALF, 0);
      const cx = Math.round((left.x + left.w + right.x) / 2);
      for (let y = FIELD_Y - 4; y < FIELD_BOTTOM + 4; y += 8) {
        const mid = Math.abs((y - (FIELD_Y + FIELD_BOTTOM) / 2) / ((FIELD_BOTTOM - FIELD_Y) / 2));
        ctx.fillStyle = `rgba(255,220,120,${0.85 - mid * 0.7})`;
        ctx.fillRect(cx - 1, y, 3, 5);
      }
    }
    this.fxl.drawUnder(ctx, time);
    for (const pid of humans) drawAim(ctx, game.players[pid], time);
    for (const s of game.strikes) drawStrikeDanger(ctx, s, time, game);
    drawUltDanger(ctx, game, time, humans);
    for (const p of game.players) if (p.graniteBeam) drawGraniteBeam(ctx, p.graniteBeam, time);

    // Back rows first so chemists and flames overlap the tiles behind them.
    for (let r = 0; r < ROWS; r++) {
      for (const p of game.players) {
        if (p.row === r && this.pos && !p.offBoard) drawChemist(ctx, p, this.pos[p.id], time, this.anim?.[p.id]);
      }
      for (let c = 0; c < COLS; c++) {
        const tile = game.tiles[r * COLS + c];
        const rect = tileRect(c, r);
        if (tile.surf === 'fire') drawFlames(ctx, rect, r * COLS + c, time, Math.min(1, tile.t / 0.4));
        if (tile.gas) drawGas(ctx, rect, r * COLS + c, tile.gas, time, game);
        if (tile.glitch) drawGlitch(ctx, rect, r * COLS + c, tile.glitch, time, game);
      }
    }
    for (const p of game.players) if (this.pos) drawBrewing(ctx, p, this.pos[p.id]);
    for (const b of game.bolts) {
      if (b.shape === 'wave') drawAcidWave(ctx, b, boltPos(b).x);
      else drawBoltSprite(ctx, b, time);
    }
    drawDomainMarks(ctx, game, time);
    drawSwarmBits(ctx, game, time);
    if (this.pos) for (const p of game.players) if (p.iv) drawIvLine(ctx, game, p, this.pos, time);
    drawStrikeIncoming(ctx, game, this, time);
    drawUltIncoming(ctx, game, time, humans);

    for (const q of this.rings) {
      const k = 1 - q.life / q.max;
      const rw = Math.round(q.radius * k);
      const rh = Math.round(q.radius * k * 0.65);
      // Stepped pixel ring (3 nested square outlines).
      for (let layer = 0; layer < 3; layer++) {
        const inset = layer * 3;
        ctx.strokeStyle = alpha(q.color, (1 - k) * (1 - layer * 0.28));
        ctx.lineWidth = 2;
        ctx.strokeRect(
          Math.round(q.x - rw + inset),
          Math.round(q.y - rh + inset),
          Math.max(2, rw * 2 - inset * 2),
          Math.max(2, rh * 2 - inset * 2),
        );
      }
    }
    for (const q of this.parts) {
      ctx.globalAlpha = Math.max(0, Math.min(1, q.life / (q.max * 0.5)));
      ctx.fillStyle = q.color;
      const s = Math.max(3, Math.round(q.size / 2) * 2); // even pixel sizes
      ctx.fillRect(Math.round(q.x - s / 2), Math.round(q.y - s / 2), s, s);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(q.x - s / 2) + 1, Math.round(q.y - s / 2) + 1, Math.max(1, s - 4), 1);
    }
    ctx.globalAlpha = 1;
    this.fxl.drawOver(ctx, time);
    this.fxl.drawFlash(ctx);
    for (const q of this.texts) {
      ctx.globalAlpha = Math.min(1, q.life / (q.max * 0.4));
      ctx.font = font(q.size);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      // Hard pixel outline (4-dir) instead of soft stroke.
      ctx.fillStyle = 'rgba(6,10,19,0.95)';
      for (const [ox, oy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
        ctx.fillText(q.str, q.x + ox, q.y + oy);
      }
      ctx.fillStyle = q.color;
      ctx.fillText(q.str, q.x, q.y);
    }
    ctx.restore();
  }
}

function domainPalette(game, c, r) {
  const d = game.domain;
  if (!d) return null;
  const i = r * COLS + c;
  if (d.kind === 'akari' && !d.pour && Math.abs(c - d.aimC) + Math.abs(r - d.aimR) <= 1) {
    return { fill: '#0d2414', edge: '#04140c', line: '#ffd24a' };
  }
  if (d.kind === 'akari') return { fill: '#1c4a28', edge: '#062010', line: '#9be33c' };
  if (d.highlight?.includes(i) || (d.kind === 'sora' && c === d.aimC && r === d.aimR)) {
    return { fill: '#141820', edge: '#05070c', line: '#f4f7fb' };
  }
  const wash = DOMAIN_WASH[d.kind];
  if (wash) return wash[c < HALF ? 0 : 1];
  return null;
}

const DOMAIN_WASH = {
  sora: [
    { fill: '#143044', edge: '#07141c', line: '#8fd4ff' },
    { fill: '#3a2844', edge: '#160e1c', line: '#c5dcff' },
  ],
  rin: [
    { fill: '#4a2216', edge: '#1a0c08', line: '#ffb070' },
    { fill: '#5c1c22', edge: '#220c10', line: '#ff8a3c' },
  ],
  kuro: [
    { fill: '#241636', edge: '#0c0814', line: '#c77dff' },
    { fill: '#321428', edge: '#140810', line: '#e0b0ff' },
  ],
};

function drawDomainMarks(ctx, game, time) {
  drawDomainAir(ctx, game, time);
}

const DOMAIN_MOTE = { sora: '#d6ecff', akari: '#d6ff6a', rin: '#ffb070', kuro: '#d49bff' };

function drawDomainAir(ctx, game, time) {
  const d = game.domain;
  const color = DOMAIN_MOTE[d?.kind];
  if (!color) return;
  const a = tileRect(0, 0);
  const b = tileRect(COLS - 1, ROWS - 1);
  const x0 = a.x;
  const y0 = a.y;
  const w = b.x + b.w - a.x;
  const h = b.y + b.h - a.y;
  ctx.save();
  for (let i = 0; i < 26; i++) {
    const drift = (hash(i, 1) * w + time * (16 + (i % 5) * 9)) % w;
    const fall = (hash(i, 2) * h - time * (22 + (i % 4) * 11) + h) % h;
    const s = 2 + (i % 3);
    ctx.globalAlpha = 0.28 + 0.5 * Math.abs(Math.sin(time * 2 + i));
    ctx.fillStyle = i % 4 === 0 ? '#ffffff' : color;
    ctx.fillRect(x0 + drift, y0 + fall, s, i % 5 === 0 ? s * 3 : s);
  }
  ctx.restore();
}

const GRANITE_BEAM_T = 5;
const GRANITE_CELL = 6;

function graniteFleck(v) {
  if (v < 0.08) return '#1f2127';
  if (v < 0.36) return '#4a4e58';
  if (v < 0.66) return '#6f7380';
  if (v < 0.86) return '#9a9ea9';
  if (v < 0.95) return '#d6d8de';
  return '#c99a92';
}

// A horizontal blast of speckled granite, three rows thick, fired from Yerin to the far
// edge: flecks and veins stream toward the foe, with a bright core, dark edges, and chips
// shed off the top and bottom.
function drawGraniteBeam(ctx, beam, time) {
  const life = Math.max(0, Math.min(1, (GRANITE_BEAM_T - beam.t) / 0.25, beam.t / 0.4));
  if (life <= 0) return;
  const sdir = viewDir(beam.dir);
  const top = tileRect(beam.col, beam.r0);
  const bottom = tileRect(beam.col, beam.r0 + GRANITE_ROWS - 1);
  const far = tileRect(beam.dir > 0 ? COLS - 1 : 0, beam.r0);
  const muzzle = top.x + top.w / 2;
  const edge = sdir > 0 ? far.x + far.w + 18 : far.x - 18;
  const x0 = Math.min(muzzle, edge);
  const x1 = Math.max(muzzle, edge);
  const y0 = top.y + 8;
  const y1 = bottom.y + bottom.h - 8;
  const grow = Math.min(1, (GRANITE_BEAM_T - beam.t) / 0.25);
  const reach = (x1 - x0) * grow;
  const bx0 = sdir > 0 ? x0 : x1 - reach;
  const shift = Math.floor((time * 260) / GRANITE_CELL) * sdir;

  ctx.save();
  ctx.globalAlpha = life;
  ctx.fillStyle = 'rgba(214, 228, 255, 0.16)';
  ctx.fillRect(bx0, y0 - 12, reach, y1 - y0 + 24);

  const cols = Math.floor(reach / GRANITE_CELL);
  ctx.globalAlpha = life * 0.78;
  for (let y = y0, row = 0; y < y1; y += GRANITE_CELL, row++) {
    for (let k = 0; k < cols; k++) {
      ctx.fillStyle = graniteFleck(hash(k - shift, beam.r0 * 31 + row));
      ctx.fillRect(bx0 + k * GRANITE_CELL, y, GRANITE_CELL, Math.min(GRANITE_CELL, y1 - y));
    }
  }

  ctx.globalAlpha = life;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.fillRect(bx0, y0, reach, 6);
  ctx.fillRect(bx0, y1 - 6, reach, 6);

  const h = y1 - y0;
  ctx.fillStyle = 'rgba(232, 240, 255, 0.55)';
  for (let v = 0; v < 4; v++) {
    let vy = y0 + Math.floor(h * (0.2 + v * 0.2));
    for (let k = 0; k < cols; k++) {
      const step = hash(v * 17 + beam.r0, k - shift);
      if (step < 0.3) vy -= 2;
      else if (step > 0.7) vy += 2;
      vy = Math.max(y0 + 6, Math.min(y1 - 8, vy));
      ctx.fillRect(bx0 + k * GRANITE_CELL, vy, GRANITE_CELL, 2);
    }
  }

  const cy = y0 + Math.floor(h / 2);
  const flicker = 0.55 + 0.35 * Math.abs(Math.sin(time * 18));
  ctx.fillStyle = `rgba(238, 244, 255, ${0.5 * flicker})`;
  ctx.fillRect(bx0, cy - 6, reach, 12);
  ctx.fillStyle = `rgba(255, 255, 255, ${flicker})`;
  ctx.fillRect(bx0, cy - 2, reach, 4);
  ctx.fillStyle = `rgba(238, 244, 255, ${0.35 * flicker})`;
  circle(ctx, muzzle, cy, 26 + 6 * flicker);
  ctx.fill();

  for (let i = 0; i < 18; i++) {
    const side = i % 2 ? 1 : -1;
    const run = (time * (220 + (i % 4) * 60) + i * 53) % Math.max(1, reach);
    const px = sdir > 0 ? x0 + run : x1 - run;
    const py = side > 0 ? y1 + 3 + (i % 3) * 4 : y0 - 7 - (i % 3) * 4;
    ctx.fillStyle = i % 3 === 0 ? '#d6d8de' : '#6f7380';
    ctx.fillRect(px, py, 5, 4);
  }
  ctx.restore();
}

function drawSwarmBits(ctx, game, time) {
  for (const p of game.players) {
    if (!p.shadowSwarm) continue;
    const rect = tileRect(p.col, p.row);
    for (let k = 0; k < 6; k++) {
      const a = time * 3 + k;
      ctx.fillStyle = k % 2 ? '#d49bff' : '#f4f7fb';
      ctx.fillRect(rect.x + 20 + Math.cos(a) * 18, rect.y + 10 + Math.sin(a * 1.3) * 10, 4, 4);
    }
  }
}

const IV_T = 10;

function ivPoint(a, ctrl, b, u) {
  const v = 1 - u;
  return {
    x: v * v * a.x + 2 * v * u * ctrl.x + u * u * b.x,
    y: v * v * a.y + 2 * v * u * ctrl.y + u * u * b.y,
  };
}

// Hana's IV line: the leash zone around the anchor tile, a sagging tube from Hana
// to the foe with blood drops flowing back to her, and a bag that fills with the bill.
function drawIvLine(ctx, game, p, pos, time) {
  const iv = p.iv;
  const foe = game.players[iv.foe];
  if (!foe) return;
  const life = Math.max(0, Math.min(1, (IV_T - iv.t) / 0.3, iv.t / 0.3));
  const dist = Math.max(Math.abs(foe.col - iv.anchorC), Math.abs(foe.row - iv.anchorR));
  const taut = dist >= IV_LEASH;
  const warn = taut ? 0.5 + 0.5 * Math.abs(Math.sin(time * 12)) : 0;

  ctx.save();
  ctx.globalAlpha = life;

  const side = sideOfCol(iv.anchorC);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (sideOfCol(c) !== side) continue;
      if (Math.max(Math.abs(c - iv.anchorC), Math.abs(r - iv.anchorR)) > IV_LEASH) continue;
      const rect = tileRect(c, r);
      ctx.fillStyle = alpha('#ff4f6d', 0.1 + warn * 0.08);
      ctx.fillRect(rect.x + 4, rect.y + 4, rect.w - 8, rect.h - 8);
      ctx.fillStyle = alpha('#ff7d96', 0.75);
      for (let x = rect.x + 6; x < rect.x + rect.w - 6; x += 10) {
        ctx.fillRect(x, rect.y + 4, 5, 2);
        ctx.fillRect(x, rect.y + rect.h - 6, 5, 2);
      }
      for (let y = rect.y + 6; y < rect.y + rect.h - 6; y += 10) {
        ctx.fillRect(rect.x + 4, y, 2, 5);
        ctx.fillRect(rect.x + rect.w - 6, y, 2, 5);
      }
    }
  }
  const anchor = tileCenter(iv.anchorC, iv.anchorR);
  ctx.fillStyle = '#ff4f6d';
  ctx.fillRect(anchor.x - 8, anchor.y - 1, 16, 3);
  ctx.fillRect(anchor.x - 1, anchor.y - 8, 3, 16);

  const hp = pos[p.id];
  const fp = pos[foe.id];
  const a = { x: hp.x, y: hp.y - 44 };
  const b = { x: fp.x, y: fp.y - 44 };
  const sag = taut ? 10 : 48;
  const ctrl = { x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) + sag + Math.sin(time * 3) * 4 };
  const len = Math.hypot(b.x - a.x, b.y - a.y) + sag;
  const n = Math.max(12, Math.floor(len / 3));
  const pts = [];
  for (let k = 0; k <= n; k++) pts.push(ivPoint(a, ctrl, b, k / n));
  const layers = [
    [8, 'rgba(20, 6, 12, 0.85)'],
    [5, taut ? `rgba(255, ${Math.round(90 + 120 * warn)}, ${Math.round(110 + 100 * warn)}, 1)` : '#d8324f'],
    [2, 'rgba(255, 214, 222, 0.8)'],
  ];
  for (const [s, color] of layers) {
    ctx.fillStyle = color;
    for (const q of pts) ctx.fillRect(Math.round(q.x - s / 2), Math.round(q.y - s / 2 - (s === 2 ? 1 : 0)), s, s);
  }

  for (let k = 0; k < 7; k++) {
    const u = 1 - ((time * 0.7 + k / 7) % 1);
    const q = ivPoint(a, ctrl, b, u);
    ctx.fillStyle = '#ff2a4a';
    ctx.fillRect(Math.round(q.x - 3), Math.round(q.y - 3), 6, 6);
    ctx.fillStyle = '#ffd6de';
    ctx.fillRect(Math.round(q.x - 2), Math.round(q.y - 2), 2, 2);
  }

  const bill = Math.round((iv.healed || 0) * 1.5);
  const bx = Math.round(hp.x + 22);
  const by = Math.round(hp.y - 112);
  const fill = Math.min(1, bill / 40);
  ctx.fillStyle = 'rgba(20, 6, 12, 0.85)';
  ctx.fillRect(bx - 2, by - 2, 20, 28);
  ctx.fillStyle = '#f4f7fb';
  ctx.fillRect(bx, by, 16, 24);
  ctx.fillStyle = '#ff2a4a';
  const fh = Math.round(22 * fill);
  ctx.fillRect(bx + 1, by + 23 - fh, 14, fh);
  ctx.fillStyle = '#f4f7fb';
  ctx.fillRect(bx + 6, by + 24, 4, 6);
  ctx.globalAlpha = 1;
  text(ctx, `${Math.ceil(iv.t)}s`, bx + 8, by - 10, { size: 10, color: '#ffd6de', align: 'center', baseline: 'middle' });
  if (bill > 0) text(ctx, `${bill}`, bx + 8, by + 12, { size: 10, color: '#ffffff', align: 'center', baseline: 'middle' });
  ctx.restore();
}

function drawTile(ctx, game, c, r, time) {
  const i = r * COLS + c;
  const tile = game.tiles[i];
  const { x, y, w, h } = tileRect(c, r);
  const pal = domainPalette(game, c, r) || SIDE_TILE[c < HALF ? 0 : 1];
  // Chunky retro pads with a hard drop-shadow.
  ctx.fillStyle = pal.edge;
  ctx.fillRect(x + 2, y + 5, w, h);
  ctx.fillStyle = pal.fill;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = alpha('#ffffff', 0.08);
  ctx.fillRect(x + 4, y + 4, w - 8, 6);
  if (tile.surf) {
  const fade = Math.min(1, tile.t / 0.5);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 2, y + 2, w - 4, h - 4);
  ctx.clip();
  if (tile.surf === 'fire') {
    ctx.fillStyle = `rgba(255,70,20,${0.35 * fade})`;
    ctx.fillRect(x, y, w, h);
    for (let k = 0; k < 12; k++) {
      const px = Math.round(x + 6 + (k % 4) * ((w - 12) / 3));
      const py = Math.round(y + h - 8 - Math.floor(k / 4) * 10 - (Math.floor(time * 8 + k) % 3) * 3);
      ctx.fillStyle = k % 3 === 0 ? `rgba(255,60,10,${0.9 * fade})` : k % 3 === 1 ? `rgba(255,160,30,${0.9 * fade})` : `rgba(255,230,90,${0.85 * fade})`;
      ctx.fillRect(px, py, 8, 8);
    }
  } else if (tile.surf === 'wet') {
    ctx.fillStyle = `rgba(70,160,255,${0.42 * fade})`;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = `rgba(210,235,255,${0.55 * fade})`;
    for (let k = 0; k < 4; k++) {
      const ph = (time * 0.7 + hash(i, k)) % 1;
      const s = Math.round(4 + ph * 14);
      ctx.globalAlpha = 1 - ph;
      ctx.fillRect(Math.round(x + w * hash(i, k + 3) - s / 2), Math.round(y + h * 0.45 - s / 4), s, Math.max(2, s / 3));
    }
  } else if (tile.surf === 'acid') {
    ctx.fillStyle = `rgba(120,200,30,${0.4 * fade})`;
    ctx.fillRect(x, y, w, h);
    // Chunky slime pool with stepped edge
    ctx.fillStyle = `rgba(165,235,60,${0.9 * fade})`;
    ctx.fillRect(x + 14, y + h * 0.5, w - 28, h * 0.32);
    ctx.fillRect(x + 22, y + h * 0.42, w - 44, 8);
    ctx.fillStyle = `rgba(235,255,170,${0.95 * fade})`;
    for (let k = 0; k < 7; k++) {
      const ph = (time * (0.9 + hash(i, k) * 0.5) + hash(i, k + 4)) % 1;
      const s = 3 + Math.floor(ph * 5);
      ctx.globalAlpha = 1 - ph;
      ctx.fillRect(Math.round(x + w * (0.18 + 0.64 * hash(i, k + 8))), Math.round(y + h * (0.72 - ph * 0.28)), s, s);
    }
  } else if (tile.surf === 'frost') {
    ctx.fillStyle = `rgba(200,235,255,${0.55 * fade})`;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = `rgba(255,255,255,${0.85 * fade})`;
    for (let k = 0; k < 10; k++) {
      const cx = Math.round(x + w * hash(i, k + 11));
      const cy = Math.round(y + h * hash(i, k + 17));
      // pixel snowflake: plus + diagonals
      ctx.fillRect(cx - 5, cy, 11, 2);
      ctx.fillRect(cx, cy - 5, 2, 11);
      ctx.fillRect(cx - 3, cy - 3, 2, 2);
      ctx.fillRect(cx + 2, cy - 3, 2, 2);
      ctx.fillRect(cx - 3, cy + 2, 2, 2);
      ctx.fillRect(cx + 2, cy + 2, 2, 2);
    }
  }
  ctx.restore();
  }
  if (tile.wall) drawWall(ctx, x, y, w, h, tile.wall.t, time, i);
}

function drawWall(ctx, x, y, w, h, life, time, i) {
  const fade = Math.min(1, life / 0.6);
  ctx.save();
  const bx = x + 8;
  const by = y + 10;
  const bw = w - 16;
  const bh = h - 18;
  ctx.fillStyle = `rgba(55,42,32,${0.95 * fade})`;
  ctx.fillRect(bx, by, bw, bh);
  const rows = 4;
  const cols = 3;
  const brickH = Math.floor(bh / rows);
  const brickW = Math.floor(bw / cols);
  for (let row = 0; row < rows; row++) {
    const off = row % 2 ? Math.floor(brickW / 2) : 0;
    for (let col = -1; col <= cols; col++) {
      const rx = bx + off + col * brickW;
      const ry = by + row * brickH;
      if (rx + 2 >= bx + bw || rx < bx) continue;
      const shade = 140 + Math.floor(hash(i, row * 7 + col + 3) * 40);
      ctx.fillStyle = `rgba(${shade},${shade - 25},${shade - 45},${0.95 * fade})`;
      const ww = Math.min(brickW - 2, bx + bw - rx - 1);
      if (ww > 2) ctx.fillRect(rx + 1, ry + 1, ww, brickH - 2);
    }
  }
  ctx.strokeStyle = `rgba(30,20,12,${0.9 * fade})`;
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, bw, bh);
  ctx.restore();
}

function drawFlames(ctx, { x, y, w, h }, i, time, fade) {
  const base = y + h - 4;
  // Retro 3-tone fire columns with stepped flicker (no soft gradients).
  for (let k = 0; k < 6; k++) {
    const fx = Math.round(x + w * (0.1 + 0.15 * k) + ((Math.floor(time * 12 + k) % 3) - 1) * 2);
    const fh = Math.round((16 + 16 * hash(i, k)) * (0.65 + 0.35 * ((Math.floor(time * 10 + k * 1.7) % 3) / 2)) * fade);
    const colors = ['#ff2a08', '#ff8c14', '#ffe45a'];
    for (let layer = 0; layer < 3; layer++) {
      const hw = 6 - layer;
      const hh = Math.round(fh * (1 - layer * 0.3));
      ctx.fillStyle = colors[layer];
      ctx.fillRect(fx - hw, base - hh, hw * 2, hh);
      // stepped tip
      ctx.fillRect(fx - Math.max(1, hw - 2), base - hh - 4, Math.max(2, (hw - 2) * 2), 4);
    }
  }
  // ember sparks
  for (let k = 0; k < 4; k++) {
    const ph = (time * 1.8 + hash(i, k + 40)) % 1;
    ctx.fillStyle = `rgba(255,220,80,${(1 - ph) * fade})`;
    ctx.fillRect(Math.round(x + w * hash(i, k + 50)), Math.round(base - ph * h * 0.9), 3, 3);
  }
}

function gasInfo(game, kind) {
  if (!kind) return null;
  return game?.pack?.gases?.[kind] || GASES[kind] || null;
}

function drawGas(ctx, { x, y, w, h }, i, gas, time, game) {
  const g = gasInfo(game, gas.kind);
  if (!g) return;
  const fade = Math.min(1, gas.t / 0.6);
  for (let k = 0; k < 22; k++) {
    const px = Math.round(x + w * hash(i, k) + Math.sin(time * 1.2 + k) * 4);
    const py = Math.round(y + h * hash(i, k + 9) + Math.cos(time * 0.9 + k) * 3 - 8);
    const s = 4 + Math.floor(hash(i, k + 20) * 6);
    ctx.fillStyle = alpha(g.color, g.alpha * fade * (0.55 + 0.45 * hash(i, k + 3)));
    ctx.fillRect(px, py, s, s);
    ctx.fillStyle = alpha('#ffffff', 0.12 * fade);
    ctx.fillRect(px + 1, py + 1, Math.max(1, s - 3), Math.max(1, Math.floor(s / 3)));
  }
}

function drawGlitch(ctx, { x, y, w, h }, i, glitch, time, game) {
  const table = game?.pack?.glitches || {};
  const g = table[glitch.kind];
  if (!g) return;
  const fade = Math.min(1, glitch.t / 0.6);
  const jitter = Math.sin(time * 30 + i) * 2;
  ctx.save();
  ctx.globalAlpha = (g.alpha || 0.4) * fade;
  ctx.fillStyle = g.color;
  ctx.fillRect(x + 2 + jitter, y + 2, w - 4, 3);
  ctx.fillRect(x + 2 - jitter, y + h - 5, w - 4, 3);
  for (let k = 0; k < 6; k++) {
    const py = y + 8 + ((hash(i, k) + time * 2) % 1) * (h - 16);
    ctx.fillStyle = alpha(g.color, 0.55 + 0.45 * hash(i, k + 3));
    ctx.fillRect(x + 4 + (k % 2) * 2 + jitter, Math.round(py), w - 10, 2);
  }
  // RGB split bars
  ctx.globalAlpha = 0.35 * fade;
  ctx.fillStyle = '#ff4d6a';
  ctx.fillRect(x + 1 + jitter, y + h * 0.3, w - 2, 2);
  ctx.fillStyle = '#4dffe0';
  ctx.fillRect(x + 1 - jitter, y + h * 0.6, w - 2, 2);
  ctx.restore();
}

function recipeOf(game, id) {
  if (!id) return null;
  return game?.pack?.RECIPE_BY_ID?.[id] || RECIPE_BY_ID[id] || null;
}

// Marks the tile "4 ahead" of a human player: where their aimed recipes land.
function drawAim(ctx, p, time) {
  if (p.hp <= 0 || p.offBoard) return;
  const { x, y, w, h } = tileRect(p.col + (p.side === 0 ? HALF : -HALF), p.row);
  const color = playerColor(p.id);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const grow = 2 * Math.sin(time * 4);
  ctx.strokeStyle = alpha(color, 0.85);
  ctx.lineWidth = 2;
  const rx = Math.round(20 + grow);
  const ry = Math.round(12 + grow * 0.5);
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * rx, cy + sy * (ry - 7));
    ctx.lineTo(cx + sx * rx, cy + sy * ry);
    ctx.lineTo(cx + sx * (rx - 8), cy + sy * ry);
    ctx.stroke();
  }
  ctx.fillStyle = alpha(color, 0.9);
  ctx.fillRect(Math.round(cx - 2), Math.round(cy - 2), 4, 4);
}

// Slow crest: a tall leading lip with a short wash behind it.
function drawAcidWave(ctx, b, ix) {
  const tile = tileRect(Math.max(0, Math.min(COLS - 1, Math.floor(b.x))), b.row);
  const dir = viewDir(b.dir);
  const lip = '#eaffc4';
  const body = BOLT_COLOR.acid;
  for (let t = 4; t >= 0; t--) {
    const px = ix - dir * t * 16;
    const inset = t * 5;
    ctx.fillStyle = alpha(t === 0 ? lip : body, t === 0 ? 0.95 : 0.72 - t * 0.12);
    ctx.fillRect(px - 8, Math.round(tile.y + 6 + inset), 16, Math.round(tile.h - 12 - inset * 2));
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(ix + dir * 6 - 2, Math.round(tile.y + tile.h * 0.38), 4, 12);
}

// A ring over a chemist's head for each pot that is mid-reaction, so both
// players can read what is coming and when.
function drawBrewing(ctx, p, pos) {
  if (p.hp <= 0) return;
  const brewing = p.pots.filter((pot) => pot.state === 'reacting' && pot.total > 0);
  brewing.forEach((pot, k) => {
    const x = Math.round(pos.x + (k - (brewing.length - 1) / 2) * 48);
    const y = Math.round(pos.y - TILE_H - 28);
    const frac = Math.min(1, pot.t / pot.total);
    // Pixel cast meter
    ctx.fillStyle = '#0a1018';
    ctx.fillRect(x - 24, y - 12, 48, 24);
    ctx.fillStyle = '#2a3650';
    ctx.fillRect(x - 24, y - 12, 48, 2);
    ctx.fillRect(x - 24, y - 12, 2, 24);
    ctx.strokeStyle = '#4a5a78';
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 23.5, y - 11.5, 47, 23);
    ctx.fillStyle = '#060a13';
    ctx.fillRect(x - 20, y + 6, 40, 4);
    ctx.fillStyle = pot.recipe ? playerColor(p.id) : '#8b97ad';
    ctx.fillRect(x - 20, y + 6, Math.round(40 * frac), 4);
    // segment ticks on meter
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let s = 1; s < 4; s++) ctx.fillRect(x - 20 + s * 10, y + 6, 1, 4);
    const label = pot.recipe ? pot.recipe.label : '?';
    const long = label.length > 5;
    text(ctx, long ? `${Math.ceil(pot.total - pot.t)}` : label, x, y, {
      size: long ? 11 : label.length > 4 ? 8 : 10, color: '#ffffff', align: 'center', baseline: 'middle',
    });
    if (long) text(ctx, label, x, y - 20, { size: 9, color: '#ffffff', align: 'center', baseline: 'middle' });
  });
}
