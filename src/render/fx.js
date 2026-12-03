// Attack and ult effects. Strikes, bolts and leaps carry an `fx` tag (recipe id,
// `skill-<char>` or `ult-<char>`), so each one gets its own look: what is incoming
// over the telegraphed tiles, what lands, its bolt sprite, and its leap trail.
// Also draws the shared "danger tile" style used by every damaging telegraph.
import { COLS, ROWS, HALF, GASES } from '../data.js';
import { colOf, rowOf } from '../sim/world.js';
import {
  AQUA_FINALE_T, GRANITE_ROWS, SPLASH_T, SCYTHE_SUMMON, SCYTHE_SWING, SCYTHE_HIT,
} from '../sim/ults.js';
import { tileRect, tileCenter, viewDir, W, H, FIELD_Y, FIELD_BOTTOM, TILE_H } from './layout.js';
import { alpha, hash, text } from './draw.js';

const TAU = Math.PI * 2;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeIn = (t) => t * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const rand = () => Math.random();

const RIN_REVEAL_T = 1.2;

// ---------------------------------------------------------------- geometry

function tilesBox(tiles) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const i of tiles) {
    const r = tileRect(colOf(i), rowOf(i));
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  if (!Number.isFinite(x0)) return { x0: W / 2, y0: H / 2, x1: W / 2, y1: H / 2, cx: W / 2, cy: H / 2, w: 0, h: 0 };
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

function tc(i) {
  return tileCenter(colOf(i), rowOf(i));
}

function anchorOf(view, pid) {
  const f = view?.pos?.[pid];
  return f ? { x: f.x, y: f.y - 56 } : { x: W / 2, y: FIELD_Y };
}

function gasColor(game, kind) {
  return (game?.pack?.gases?.[kind] || GASES[kind])?.color || '#d6e86a';
}

export function boltPos(b) {
  const row = tileCenter(0, b.row).y - 26;
  const whole = Math.max(0, Math.min(COLS - 1, Math.floor(b.x)));
  const next = Math.min(COLS - 1, whole + 1);
  const x0 = tileCenter(whole, b.row).x;
  const x = x0 + (tileCenter(next, b.row).x - x0) * Math.max(0, Math.min(1, b.x - whole));
  return { x: Math.round(x), y: Math.round(row) };
}

// ---------------------------------------------------------------- primitives

function disc(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.5, r), 0, TAU);
  ctx.fill();
}

function sq(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x - s / 2), Math.round(y - s / 2), Math.round(s), Math.round(s));
}

function line(ctx, x0, y0, x1, y1, w, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function ellipseStroke(ctx, x, y, rx, ry, w, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(1, rx), Math.max(1, ry), 0, 0, TAU);
  ctx.stroke();
}

function shadow(ctx, x, y, rx, a) {
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(1, rx), Math.max(1, rx * 0.4), 0, 0, TAU);
  ctx.fill();
}

function hexPath(ctx, cx, cy, r, rot) {
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = rot + k * (TAU / 6);
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.62;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawHexRing(ctx, cx, cy, r, rot, color, { label = null, aromatic = true, glow = 1 } = {}) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 16 * glow;
  hexPath(ctx, cx, cy, r, rot);
  ctx.strokeStyle = '#0a0d16';
  ctx.lineWidth = Math.max(5, r * 0.2);
  ctx.stroke();
  hexPath(ctx, cx, cy, r, rot);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(3, r * 0.1);
  ctx.stroke();
  ctx.shadowBlur = 0;
  if (aromatic) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.55, r * 0.55 * 0.62, 0, 0, TAU);
    ctx.strokeStyle = alpha('#ffffff', 0.8);
    ctx.lineWidth = Math.max(2, r * 0.06);
    ctx.stroke();
  }
  if (label) {
    const a = rot - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * 0.62;
    disc(ctx, x, y, Math.max(7, r * 0.22), '#1b2a66');
    text(ctx, label, x, y + 1, { size: Math.max(10, Math.round(r * 0.3)), color: '#ffffff', align: 'center', baseline: 'middle' });
  }
  ctx.restore();
}

function jagged(ctx, x0, y0, x1, y1, seed, segs, amp, w, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  for (let k = 1; k < segs; k++) {
    const t = k / segs;
    const off = (hash(seed, k) - 0.5) * 2 * amp;
    ctx.lineTo(lerp(x0, x1, t) + off, lerp(y0, y1, t) + off * 0.3);
  }
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function rock(ctx, x, y, r, rot, seed, color = '#7a6d5c') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU;
    const rr = r * (0.7 + 0.3 * hash(seed, k));
    if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = '#1a140e';
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#1a140e';
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = alpha('#ffffff', 0.25);
  ctx.fillRect(-r * 0.4, -r * 0.5, r * 0.5, r * 0.25);
  ctx.restore();
}

// ---------------------------------------------------------------- lobbed props

function drawProp(ctx, kind, x, y, ang, s, color, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  if (kind === 'flask') {
    disc(ctx, 0, s * 0.25, s * 0.66, '#0a1018');
    ctx.fillRect(-s * 0.24, -s * 0.9, s * 0.48, s * 0.9);
    disc(ctx, 0, s * 0.25, s * 0.54, '#e8f4ff');
    ctx.fillStyle = '#e8f4ff';
    ctx.fillRect(-s * 0.15, -s * 0.82, s * 0.3, s * 0.8);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, s * 0.25, s * 0.46, -0.25, Math.PI + 0.25);
    ctx.fill();
    ctx.fillStyle = '#8a5a2a';
    ctx.fillRect(-s * 0.2, -s * 1.02, s * 0.4, s * 0.22);
    ctx.fillStyle = alpha('#ffffff', 0.8);
    ctx.fillRect(-s * 0.36, 0, s * 0.12, s * 0.28);
  } else if (kind === 'bottle') {
    ctx.fillStyle = '#0a1018';
    ctx.fillRect(-s * 0.42, -s * 0.62, s * 0.84, s * 1.3);
    ctx.fillStyle = '#7a4a1e';
    ctx.fillRect(-s * 0.34, -s * 0.54, s * 0.68, s * 1.14);
    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(-s * 0.34, -s * 0.12, s * 0.68, s * 0.34);
    ctx.fillStyle = color;
    ctx.fillRect(-s * 0.2, -s * 0.04, s * 0.4, s * 0.18);
    ctx.fillStyle = '#c99a62';
    ctx.fillRect(-s * 0.18, -s * 0.9, s * 0.36, s * 0.3);
  } else if (kind === 'canister') {
    ctx.fillStyle = '#0a1018';
    ctx.fillRect(-s * 0.5, -s * 0.8, s, s * 1.6);
    ctx.fillStyle = color;
    ctx.fillRect(-s * 0.42, -s * 0.72, s * 0.84, s * 1.44);
    ctx.fillStyle = '#1a1a1a';
    ctx.fillRect(-s * 0.42, -s * 0.12, s * 0.84, s * 0.24);
    ctx.fillStyle = '#ffd24a';
    for (let k = -2; k <= 2; k++) ctx.fillRect(k * s * 0.18 - s * 0.05, -s * 0.12, s * 0.09, s * 0.24);
    ctx.fillStyle = '#9aa7bd';
    ctx.fillRect(-s * 0.16, -s * 1.02, s * 0.32, s * 0.3);
    ctx.fillStyle = alpha('#ffffff', 0.35);
    ctx.fillRect(-s * 0.36, -s * 0.66, s * 0.12, s * 0.5);
  } else if (kind === 'tank') {
    ctx.fillStyle = '#0a1018';
    ctx.fillRect(-s * 0.95, -s * 0.5, s * 1.9, s);
    disc(ctx, -s * 0.95, 0, s * 0.5, '#0a1018');
    disc(ctx, s * 0.95, 0, s * 0.5, '#0a1018');
    ctx.fillStyle = '#dfe6ee';
    ctx.fillRect(-s * 0.95, -s * 0.42, s * 1.9, s * 0.84);
    disc(ctx, -s * 0.95, 0, s * 0.42, '#dfe6ee');
    disc(ctx, s * 0.95, 0, s * 0.42, '#dfe6ee');
    ctx.fillStyle = color;
    ctx.fillRect(-s * 0.3, -s * 0.42, s * 0.6, s * 0.84);
    ctx.fillStyle = '#4a5468';
    ctx.fillRect(-s * 0.14, -s * 0.72, s * 0.28, s * 0.32);
  } else if (kind === 'bomb') {
    disc(ctx, 0, 0, s * 0.72, '#0a1018');
    disc(ctx, 0, 0, s * 0.62, '#2a2f3c');
    disc(ctx, -s * 0.2, -s * 0.22, s * 0.16, alpha('#ffffff', 0.5));
    ctx.fillStyle = '#6a6f7c';
    ctx.fillRect(-s * 0.16, -s * 0.86, s * 0.32, s * 0.24);
    line(ctx, 0, -s * 0.86, s * 0.3, -s * 1.2, 3, '#c99a62');
    const f = 0.6 + 0.4 * Math.abs(Math.sin(time * 30));
    disc(ctx, s * 0.32, -s * 1.24, s * 0.16 * f + 2, '#ffd24a');
    disc(ctx, s * 0.32, -s * 1.24, s * 0.08 * f + 1, '#ffffff');
    ctx.fillStyle = color;
    ctx.fillRect(-s * 0.4, s * 0.05, s * 0.8, s * 0.18);
  }
  ctx.restore();
}

function lob(ctx, e, k, kind, color, scale = 1) {
  const a = e.from;
  const b = { x: e.box.cx, y: e.box.cy - 8 };
  const h = 160 * scale;
  const x = lerp(a.x, b.x, k);
  const y = lerp(a.y, b.y, k) - h * 4 * k * (1 - k);
  shadow(ctx, b.x, e.box.cy + 10, 10 + 26 * k * scale, 0.12 + 0.3 * k);
  for (let t = 1; t <= 4; t++) {
    const kk = Math.max(0, k - t * 0.04);
    const tx = lerp(a.x, b.x, kk);
    const ty = lerp(a.y, b.y, kk) - h * 4 * kk * (1 - kk);
    sq(ctx, tx, ty, 6 - t, alpha(color, 0.5 - t * 0.1));
  }
  drawProp(ctx, kind, x, y, k * 9 * e.dir, 16 * scale, color, e.time);
}

// ---------------------------------------------------------------- Andrographolide

// Skeletal andrographolide (C20H30O5) in the standard depiction: decalin at the bottom,
// the C9 side chain rising to the lactone on top. Labdane numbering: rings A (C1-C5, C10)
// and B (C5-C10); 3-OH; C4 carries the C18 methyl and C19 CH2OH; C20 methyl on C10;
// C17 methylene on C8; C11, C12=C13 into the lactone C13-C14(OH)-C15-O-C16(=O).
// Screen-space units (y down), origin at C10. Bond kinds: 1, 2 (second line on the
// left of a->b), '2c' (centred pair), 'w' wedge and 'h' hash (narrow end at a).
const ANDRO = (() => {
  const s = Math.sqrt(3) / 2;
  const atoms = {
    c10: [0, 0], c1: [-s, -0.5], c2: [-2 * s, 0], c3: [-2 * s, 1], c4: [-s, 1.5], c5: [0, 1],
    c9: [s, -0.5], c8: [2 * s, 0], c7: [2 * s, 1], c6: [s, 1.5],
    c17: [3 * s, -0.5], c20: [0, -1], h5: [0, 1.95, 'H'], h9: [2 * s, -1, 'H'],
    o3: [-3 * s, 1.5, 'HO'], c18: [-s - 0.5, 1.5 + s], c19: [-s + 0.5, 1.5 + s], o19: [-s + 1.6, 1.5 + s, 'OH'],
    c11: [s, -1.5], c12: [2 * s, -2], c13: [2 * s, -3],
    c14: [s, -3.5], o14: [s - 0.95, -3, 'HO'], c15: [s, -4.5], o15: [2.58, -4.5, 'O'],
    c16: [2.58, -3.5], o16: [2.58 + s, -3, 'O'],
  };
  const bonds = [
    ['c10', 'c1'], ['c1', 'c2'], ['c2', 'c3'], ['c3', 'c4'], ['c4', 'c5'], ['c5', 'c10'],
    ['c10', 'c9'], ['c9', 'c8'], ['c8', 'c7'], ['c7', 'c6'], ['c6', 'c5'],
    ['c8', 'c17', '2c'], ['c10', 'c20', 'h'], ['c5', 'h5', 'w'], ['c9', 'h9', 'w'],
    ['c3', 'o3', 'h'], ['c4', 'c18', 'w'], ['c4', 'c19', 'h'], ['c19', 'o19'],
    ['c9', 'c11'], ['c11', 'c12'], ['c13', 'c12', 2],
    ['c13', 'c14'], ['c14', 'o14', 'h'], ['c14', 'c15'], ['c15', 'o15'], ['o15', 'c16'], ['c16', 'c13'],
    ['c16', 'o16', '2c'],
  ];
  return { atoms, bonds };
})();

// Unit coordinates centred on their bounding box.
const ANDRO_UNIT = (() => {
  const pts = {};
  for (const [id, [x, y, label]] of Object.entries(ANDRO.atoms)) pts[id] = { x, y, label: label || null };
  const xs = Object.values(pts).map((p) => p.x);
  const ys = Object.values(pts).map((p) => p.y);
  const mx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const my = (Math.min(...ys) + Math.max(...ys)) / 2;
  for (const p of Object.values(pts)) {
    p.x -= mx;
    p.y -= my;
  }
  return { pts, halfH: (Math.max(...ys) - Math.min(...ys)) / 2 };
})();

function androPoints(cx, cy, L) {
  const map = {};
  const atoms = [];
  for (const [id, u] of Object.entries(ANDRO_UNIT.pts)) {
    const p = { x: cx + u.x * L, y: cy + u.y * L, label: u.label };
    map[id] = p;
    atoms.push(p);
  }
  const bonds = ANDRO.bonds.map(([a, b, order]) => [map[a], map[b], order || 1]);
  return { atoms, bonds };
}

const BOND_INK = '#e9ffd0';
const BOND_BACK = '#06140a';

// Splits each bond into the strokes it is drawn with; `w` is the stroke width.
function androStrokes(bonds, L) {
  const lines = [];
  const wedges = [];
  const hashes = [];
  for (const [p, q, kind] of bonds) {
    const end = q.label === 'H' ? 0.72 : 1;
    const x1 = p.x + (q.x - p.x) * end;
    const y1 = p.y + (q.y - p.y) * end;
    const dx = x1 - p.x;
    const dy = y1 - p.y;
    const n = Math.hypot(dx, dy) || 1;
    const nx = -dy / n;
    const ny = dx / n;
    if (kind === 'w') wedges.push([p.x, p.y, x1, y1, nx, ny]);
    else if (kind === 'h') hashes.push([p.x, p.y, x1, y1, nx, ny]);
    else if (kind === '2c') {
      const o = L * 0.1;
      lines.push([p.x + nx * o, p.y + ny * o, x1 + nx * o, y1 + ny * o]);
      lines.push([p.x - nx * o, p.y - ny * o, x1 - nx * o, y1 - ny * o]);
    } else {
      lines.push([p.x, p.y, x1, y1]);
      if (kind === 2) {
        const o = L * 0.2;
        lines.push([p.x + nx * o + dx * 0.14, p.y + ny * o + dy * 0.14, x1 + nx * o - dx * 0.14, y1 + ny * o - dy * 0.14]);
      }
    }
  }
  return { lines, wedges, hashes };
}

function drawAndro(ctx, cx, cy, L, glow = 1) {
  const { atoms, bonds } = androPoints(cx, cy, L);
  const { lines, wedges, hashes } = androStrokes(bonds, L);
  const wide = L * 0.16;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = '#b6ff5a';
  ctx.shadowBlur = 28 * glow;
  for (const [x0, y0, x1, y1] of lines) line(ctx, x0, y0, x1, y1, L * 0.24, BOND_BACK);
  for (const [x0, y0, x1, y1] of [...wedges, ...hashes]) line(ctx, x0, y0, x1, y1, L * 0.42, BOND_BACK);
  ctx.shadowBlur = 0;
  for (const [x0, y0, x1, y1] of lines) line(ctx, x0, y0, x1, y1, L * 0.1, BOND_INK);
  ctx.fillStyle = BOND_INK;
  for (const [x0, y0, x1, y1, nx, ny] of wedges) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1 + nx * wide, y1 + ny * wide);
    ctx.lineTo(x1 - nx * wide, y1 - ny * wide);
    ctx.closePath();
    ctx.fill();
  }
  for (const [x0, y0, x1, y1, nx, ny] of hashes) {
    for (let t = 1; t <= 6; t++) {
      const u = t / 6;
      const x = lerp(x0, x1, u);
      const y = lerp(y0, y1, u);
      const r = Math.max(L * 0.03, wide * u);
      line(ctx, x - nx * r, y - ny * r, x + nx * r, y + ny * r, L * 0.07, BOND_INK);
    }
  }
  for (const a of atoms) {
    if (!a.label) continue;
    if (a.label === 'H') {
      disc(ctx, a.x, a.y, L * 0.24, alpha(BOND_BACK, 0.85));
      text(ctx, 'H', a.x, a.y + 1, { size: Math.round(L * 0.36), color: BOND_INK, align: 'center', baseline: 'middle' });
      continue;
    }
    disc(ctx, a.x, a.y, L * 0.36, BOND_BACK);
    disc(ctx, a.x, a.y, L * 0.3, '#ff5b50');
    text(ctx, a.label, a.x, a.y + 1, { size: Math.round(L * 0.3), color: '#ffffff', align: 'center', baseline: 'middle' });
  }
  ctx.restore();
}

const ANDRO_L = 42;
const ANDRO_CRASH = 0.85;

// Flat side-on descent: fixed size, no tilt. It lowers steadily, then drops for the crash.
function androFall(ctx, e, k) {
  const L = ANDRO_L;
  const half = ANDRO_UNIT.halfH * L + L * 0.4;
  const top = -half - 24;
  const land = e.box.cy;
  const drop = k < ANDRO_CRASH
    ? (k / ANDRO_CRASH) * 0.8
    : 0.8 + easeIn((k - ANDRO_CRASH) / (1 - ANDRO_CRASH)) * 0.2;
  const y = lerp(top, land, drop);
  const crash = clamp01((k - ANDRO_CRASH) / (1 - ANDRO_CRASH));
  const { atoms } = androPoints(e.box.cx, y, L);
  ctx.save();
  for (let s = 0; s < atoms.length; s += 2) {
    const a = atoms[s];
    const len = (40 + 70 * hash(s, 3)) * (1 + 2.5 * crash);
    const y1 = a.y - L * 0.4;
    line(ctx, a.x, y1 - len, a.x, y1, 2 + 2 * crash, alpha('#e9ffd0', 0.12 + 0.35 * crash));
  }
  ctx.restore();
  drawAndro(ctx, e.box.cx, y, L, 0.6 + k);
  const labelY = y - half - 18;
  if (labelY > 14 && crash < 1) {
    text(ctx, 'C₂₀H₃₀O₅', e.box.cx, labelY, {
      size: 22, color: alpha('#e9ffd0', (0.5 + 0.5 * k) * (1 - crash)), align: 'center', baseline: 'middle',
    });
  }
}

// ---------------------------------------------------------------- incoming

function dart(ctx, e, k, core, glow) {
  const tx = e.box.cx;
  const ty = e.box.cy;
  const sx = tx - e.dir * 160;
  const sy = ty - 240;
  const t = easeIn(k);
  const x = lerp(sx, tx, t);
  const y = lerp(sy, ty, t);
  const ang = Math.atan2(ty - sy, tx - sx);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.shadowColor = glow;
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#0a1018';
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(-26, -7);
  ctx.lineTo(-26, 7);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.moveTo(11, 0);
  ctx.lineTo(-22, -4);
  ctx.lineTo(-22, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  for (let s = 1; s < 6; s++) sq(ctx, x - Math.cos(ang) * s * 9, y - Math.sin(ang) * s * 9, 6 - s, alpha(glow, 0.7 - s * 0.1));
}

function rainOn(ctx, tiles, k, color, time, cloud = '#56604a') {
  for (const i of tiles) {
    const r = tileRect(colOf(i), rowOf(i));
    for (let p = 0; p < 4; p++) {
      disc(ctx, r.x + r.w * (0.2 + p * 0.2), r.y - 34 + Math.sin(time * 2 + p) * 2, 16 + 6 * hash(i, p), alpha(cloud, 0.35 + 0.4 * k));
    }
    for (let j = 0; j < 6; j++) {
      const ph = (time * 2.4 + hash(i, j)) % 1;
      const x = r.x + 10 + hash(j, i) * (r.w - 20) - ph * 10;
      const y = r.y - 24 + ph * (r.h * 0.6 + 24);
      line(ctx, x + 5, y - 12, x, y, 2, alpha(color, 0.35 + 0.6 * k));
    }
  }
}

function shardsOn(ctx, tiles, k, time) {
  for (const i of tiles) {
    const c = tc(i);
    const kk = clamp01(k * 1.35 - rowOf(i) * 0.1);
    const y = lerp(FIELD_Y - 170, c.y, easeIn(kk));
    for (let s = -1; s <= 1; s++) {
      const x = c.x + s * 22;
      const yy = y - Math.abs(s) * 12;
      ctx.fillStyle = '#0a1830';
      ctx.beginPath();
      ctx.moveTo(x - 9, yy - 30);
      ctx.lineTo(x + 9, yy - 30);
      ctx.lineTo(x, yy + 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = s === 0 ? '#f4fbff' : '#bfe9ff';
      ctx.beginPath();
      ctx.moveTo(x - 6, yy - 28);
      ctx.lineTo(x + 6, yy - 28);
      ctx.lineTo(x, yy + 3);
      ctx.closePath();
      ctx.fill();
    }
    if (rand() < 0.3) sq(ctx, c.x + (hash(i, time) - 0.5) * 60, y - 30 - rand() * 30, 3, alpha('#ffffff', 0.8));
  }
}

function pelletsOn(ctx, tiles, k) {
  for (const i of tiles) {
    const c = tc(i);
    const kk = clamp01((k - hash(i, 2) * 0.35) / 0.65);
    if (kk <= 0) continue;
    const y = lerp(FIELD_Y - 120, c.y, easeIn(kk));
    const x = c.x + (hash(i, 5) - 0.5) * 20;
    for (let s = 1; s < 6; s++) disc(ctx, x, y - s * 9, 5 - s * 0.6, alpha('#f4f7fb', 0.45 - s * 0.07));
    disc(ctx, x, y, 9, alpha('#fff6c8', 0.45));
    disc(ctx, x, y, 5, '#ffffff');
    shadow(ctx, c.x, c.y + 18, 6 + 12 * kk, 0.1 + 0.25 * kk);
  }
}

function fallingHex(ctx, e, k, r, color, label, aromatic = true) {
  const y = lerp(FIELD_Y - 230, e.box.cy, easeIn(k));
  shadow(ctx, e.box.cx, e.box.cy + 10, r * (0.3 + 0.7 * k), 0.1 + 0.3 * k);
  drawHexRing(ctx, e.box.cx, y, r * lerp(0.7, 1, k), e.time * 2.4, color, { label, aromatic, glow: 0.6 + k });
}

function flameFront(ctx, s, k, e) {
  for (const i of s.tiles) {
    const r = tileRect(colOf(i), rowOf(i));
    const base = r.y + r.h - 6;
    for (let f = 0; f < 5; f++) {
      const fh = (8 + 26 * k) * (0.6 + 0.4 * Math.abs(Math.sin(e.time * 9 + f + i)));
      const x = r.x + r.w * (0.12 + f * 0.19);
      ctx.fillStyle = alpha('#ff5a1a', 0.35 + 0.45 * k);
      ctx.fillRect(x - 5, base - fh, 10, fh);
      ctx.fillStyle = alpha('#ffd24a', 0.3 + 0.5 * k);
      ctx.fillRect(x - 3, base - fh * 0.6, 6, fh * 0.6);
    }
  }
}

function blackHole(ctx, e, k) {
  const x = e.box.cx;
  const y = e.box.cy - 10;
  const r = 10 + 46 * easeOut(k);
  ctx.save();
  for (let p = 0; p < 40; p++) {
    const a = hash(p, 1) * TAU + e.time * (2 + hash(p, 2) * 3);
    const d = r + (1 - ((e.time * 0.8 + hash(p, 3)) % 1)) * 180;
    sq(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.55, 3, alpha(p % 3 ? '#9fd0ff' : '#ffd24a', 0.6));
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(e.time * 3);
  ctx.scale(1, 0.4);
  for (let s = 0; s < 18; s++) {
    const a = (s / 18) * TAU;
    ctx.fillStyle = s % 2 ? '#ffb23c' : '#fff1b8';
    ctx.fillRect(Math.cos(a) * r * 1.7 - 4, Math.sin(a) * r * 1.7 - 4, 8, 8);
  }
  ctx.restore();
  disc(ctx, x, y, r * 1.15, alpha('#c9a2ff', 0.25));
  disc(ctx, x, y, r, '#000000');
  ellipseStroke(ctx, x, y, r + 2, r + 2, 2, alpha('#ffffff', 0.7));
  ctx.restore();
}

function storm(ctx, e, k, color = '#9fd0ff') {
  const x = e.box.cx;
  const y = e.box.y0 - 46;
  for (let p = 0; p < 5; p++) disc(ctx, x + (p - 2) * 22, y + Math.sin(e.time * 3 + p) * 3, 20, alpha('#2a3242', 0.5 + 0.4 * k));
  if (Math.floor(e.time * 24) % 3 === 0) jagged(ctx, x, y + 10, x + (rand() - 0.5) * 40, y + 50 + k * 40, Math.floor(e.time * 24), 5, 10, 2, color);
}

function boulder(ctx, e, k, n = 1, seed = 0) {
  for (let s = 0; s < n; s++) {
    const kk = clamp01((k - s * 0.12) / (1 - s * 0.12));
    if (kk <= 0) continue;
    const tx = e.box.cx + (n > 1 ? (hash(seed, s) - 0.5) * e.box.w * 0.7 : 0);
    const ty = e.box.cy + (n > 1 ? (hash(s, seed) - 0.5) * e.box.h * 0.6 : 0);
    const y = lerp(FIELD_Y - 200, ty, easeIn(kk));
    shadow(ctx, tx, ty + 14, 8 + 20 * kk, 0.1 + 0.3 * kk);
    rock(ctx, tx, y, n > 1 ? 16 : 26, kk * 6, s + seed);
    for (let t = 1; t < 4; t++) line(ctx, tx - 10 + t * 6, y - 30 - t * 6, tx - 10 + t * 6, y - 60 - t * 14, 2, alpha('#ffe6a8', 0.4));
  }
}

function annihilate(ctx, e, k) {
  const d = (1 - easeIn(k)) * 150;
  const y = e.box.cy - 30;
  for (const [sx, color] of [[-1, '#5db8ff'], [1, '#ff5b6b']]) {
    const x = e.box.cx + sx * d;
    disc(ctx, x, y, 18, alpha(color, 0.35));
    disc(ctx, x, y, 11, color);
    disc(ctx, x, y, 5, '#ffffff');
    for (let t = 1; t < 6; t++) sq(ctx, x + sx * t * 10, y + Math.sin(e.time * 20 + t) * 3, 7 - t, alpha(color, 0.6 - t * 0.1));
  }
}

function redBeam(ctx, e, k) {
  const x = e.box.cx;
  const w = lerp(40, 10, k);
  const color = k < 0.5 ? '#86a8ff' : '#ff5b50';
  ctx.fillStyle = alpha(color, 0.25 + 0.4 * k);
  ctx.fillRect(x - w / 2, 0, w, e.box.cy);
  ctx.fillStyle = alpha('#ffffff', 0.5 + 0.5 * k);
  ctx.fillRect(x - 1, 0, 2, e.box.cy);
}

function qubits(ctx, e, k) {
  for (let p = 0; p < 14; p++) {
    const a = hash(p, 9) * TAU + e.time * 4;
    const d = (1 - k) * 90 + 6;
    const x = e.box.cx + Math.cos(a) * d;
    const y = e.box.cy - 10 + Math.sin(a) * d * 0.5;
    sq(ctx, x, y, 6, p % 2 ? '#4dffe0' : '#ff4d6a');
  }
}

function blueprint(ctx, tiles, k, color) {
  for (const i of tiles) {
    const r = tileRect(colOf(i), rowOf(i));
    const h = (r.h - 12) * easeOut(k);
    ctx.strokeStyle = alpha(color, 0.9);
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(r.x + 14, r.y + r.h - 6 - h, r.w - 28, h);
    ctx.setLineDash([]);
    ctx.fillStyle = alpha(color, 0.18);
    ctx.fillRect(r.x + 14, r.y + r.h - 6 - h, r.w - 28, h);
  }
}

const WALL_COLOR = {
  c2h3cl: '#dfe9f5', p2o5: '#f4efe2', c10h8: '#bfe8ff', c6h10o5: '#d8b47a',
  fluxwall: '#6ad8ff', lattice: '#9fe8ff', barrier: '#cfe0ff', magnetar: '#b88cff',
  'skill-yui': '#ffcf7a', 'skill-yerin': '#c4c8d2', 'ult-yui': '#ffb84a',
};

const GAS_LOB = new Set(['co', 'cl2', 'h2s', 'n2o', 'no2', 'ch4']);

const INCOMING = {
  hocl: (c, s, k, e) => dart(c, e, k, '#f4ffe0', '#9be33c'),
  so2: (c, s, k, e) => rainOn(c, s.tiles, k, '#d6ff6a', e.time),
  co2: (c, s, k, e) => shardsOn(c, s.tiles, k, e.time),
  hno3: (c, s, k, e) => rainOn(c, s.tiles, k, '#f0e14a', e.time, '#7a4a2a'),
  chcl3: (c, s, k, e) => lob(c, e, k, 'bottle', '#d9c2ff', 0.9),
  cocl: (c, s, k, e) => lob(c, e, k, 'canister', '#b8d24a'),
  c5h5n: (c, s, k, e) => fallingHex(c, e, k, 34, '#86a8ff', 'N'),
  p4: (c, s, k) => pelletsOn(c, s.tiles, k),
  h2so4: (c, s, k, e) => lob(c, e, k, 'flask', '#d6ff6a', 1.4),
  c3h8: (c, s, k, e) => lob(c, e, k, 'tank', '#ff5b50', 1.3),
  c6h6: (c, s, k, e) => fallingHex(c, e, k, 96, '#ff9ecf', null),
  c8h18: (c, s, k, e) => flameFront(c, s, k, e),
  nh4no3: (c, s, k, e) => lob(c, e, k, 'bomb', '#ffd24a', 1.6),
  c20h30o5: (c, s, k, e) => androFall(c, e, k),
  hawking: (c, s, k, e) => blackHole(c, e, k),
  coulomb: (c, s, k, e) => storm(c, e, k),
  impact: (c, s, k, e) => boulder(c, e, k),
  cascade: (c, s, k, e) => boulder(c, e, k, 3, 4),
  annihilation: (c, s, k, e) => annihilate(c, e, k),
  redshift: (c, s, k, e) => redBeam(c, e, k),
  decohere: (c, s, k, e) => qubits(c, e, k),
};

// ---------------------------------------------------------------- danger tiles

const DANGER_COLOR = {
  water: '#5db8ff', frost: '#9fe0ff', acid: '#b6ff3a', fire: '#ff7a2a', cyanide: '#c77dff', blast: '#ffb23c',
  knockout: '#c9a2ff', solvent: '#ff7ec4', trump: '#fff06a', base: '#6a9bff', spark: '#9fd0ff', poison: '#c77dff',
};
const SOFT_KINDS = new Set(['wall', 'gas']);

export function drawDanger(ctx, i, color, k, time, { solid = false } = {}) {
  const { x, y, w, h } = tileRect(colOf(i), rowOf(i));
  const u = clamp01(k);
  const blink = Math.floor(time * (5 + u * 16)) % 2;
  ctx.save();
  ctx.fillStyle = 'rgba(6, 8, 14, 0.45)';
  ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  ctx.fillStyle = alpha(color, 0.2 + 0.35 * u);
  ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
  ctx.beginPath();
  ctx.rect(x + 2, y + 2, w - 4, h - 4);
  ctx.clip();
  ctx.fillStyle = alpha(color, 0.3 + 0.25 * u);
  const off = (time * 46) % 26;
  for (let sx = x - h - 26 + off; sx < x + w; sx += 26) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + 10, y + h);
    ctx.lineTo(sx + 10 + h, y);
    ctx.lineTo(sx + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = '#05070c';
  ctx.lineWidth = 7;
  ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
  ctx.strokeStyle = blink ? '#ffffff' : color;
  ctx.lineWidth = 3;
  ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
  if (!solid) {
    const ix = (1 - u) * (w / 2 - 10);
    const iy = (1 - u) * (h / 2 - 8);
    ctx.strokeStyle = alpha('#ffffff', 0.95);
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 6 + ix, y + 6 + iy, Math.max(4, w - 12 - ix * 2), Math.max(4, h - 12 - iy * 2));
  }
  ctx.fillStyle = '#ffffff';
  for (const [cx, cy, dx, dy] of [[x + 6, y + 6, 1, 1], [x + w - 6, y + 6, -1, 1], [x + 6, y + h - 6, 1, -1], [x + w - 6, y + h - 6, -1, -1]]) {
    ctx.fillRect(Math.min(cx, cx + dx * 12), cy - (dy < 0 ? 2 : 0), 12, 2);
    ctx.fillRect(cx - (dx < 0 ? 2 : 0), Math.min(cy, cy + dy * 12), 2, 12);
  }
  if (u > 0.7 && blink) {
    text(ctx, '!', x + w / 2, y + h / 2 + 1, { size: 22, color: '#ffffff', align: 'center', baseline: 'middle' });
  }
}

function drawSoft(ctx, i, color, k, time) {
  const { x, y, w, h } = tileRect(colOf(i), rowOf(i));
  ctx.fillStyle = alpha(color, 0.14 + 0.2 * k);
  ctx.fillRect(x + 3, y + 3, w - 6, h - 6);
  ctx.strokeStyle = alpha(color, 0.9);
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 6]);
  ctx.lineDashOffset = -time * 30;
  ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
}

export function drawStrikeDanger(ctx, s, time, game) {
  const k = clamp01(s.t / s.delay);
  if (SOFT_KINDS.has(s.kind)) {
    const color = s.kind === 'gas' ? gasColor(game, s.gas) : '#e8dcc8';
    for (const i of s.tiles) drawSoft(ctx, i, color, k, time);
    return;
  }
  const color = DANGER_COLOR[s.kind] || '#ff5c5c';
  for (const i of s.tiles) drawDanger(ctx, i, color, k, time);
}

export function drawStrikeIncoming(ctx, game, view, time) {
  for (const s of game.strikes) {
    const k = clamp01(s.t / s.delay);
    const box = tilesBox(s.tiles);
    const from = anchorOf(view, s.owner);
    const e = { box, from, time, game, dir: Math.sign(box.cx - from.x) || 1 };
    const fn = INCOMING[s.fx];
    if (fn) fn(ctx, s, k, e);
    else if (GAS_LOB.has(s.fx)) lob(ctx, e, k, 'canister', gasColor(game, s.gas));
    else if (WALL_COLOR[s.fx]) blueprint(ctx, s.tiles, k, WALL_COLOR[s.fx]);
  }
}

// ---------------------------------------------------------------- ult telegraphs

const ULT_COLOR = {
  sora: '#3d7bff', akari: '#b6ff3a', rin: '#ff6a1a', kuro: '#b04dff', yui: '#ffb84a', yerin: '#d6d8de',
};

function columnTiles(c) {
  const out = [];
  for (let r = 0; r < ROWS; r++) out.push(r * COLS + c);
  return out;
}

export function drawUltDanger(ctx, game, time, humans = []) {
  const sc = game.scythe;
  if (sc && !sc.reaped && sc.t >= SCYTHE_SUMMON - 0.15) {
    const k = clamp01((sc.t - SCYTHE_SUMMON + 0.15) / (SCYTHE_HIT - SCYTHE_SUMMON + 0.15));
    for (const i of scytheGeom(game, sc.pid).tiles) drawDanger(ctx, i, '#ff1f44', k, time, { solid: true });
  }
  const d = game.domain;
  if (d?.kind === 'sora' && d.ripple) {
    for (const i of d.highlight || []) drawDanger(ctx, i, ULT_COLOR.sora, d.ripple.t / 0.7, time);
  }
  if (d?.kind === 'akari') {
    if (d.finale) {
      const k = clamp01(1 - d.t / AQUA_FINALE_T);
      for (const i of d.pools || []) {
        if (game.tiles[i].surf === 'acid') drawDanger(ctx, i, ULT_COLOR.akari, k, time, { solid: true });
      }
    }
    for (const w of d.tides || []) {
      for (const i of w.tiles) drawDanger(ctx, i, ULT_COLOR.akari, 1 - w.t / w.dur, time);
    }
    if (d.pour) {
      for (const i of d.pour.tiles) drawDanger(ctx, i, '#ffd24a', 1 - d.pour.t / d.pour.dur, time);
    }
  }
  if (d?.kind === 'rin') {
    for (const a of d.arrows || []) drawDanger(ctx, a.i, ULT_COLOR.rin, 1 - a.t / a.dur, time);
    const cols = d.lockCols || [d.lock, d.lock + 1];
    // Her last arrow and its columns are only drawn for her. The other player never sees them.
    if (humans.includes(d.caster) && d.reveal) {
      for (const c of cols) for (const i of columnTiles(c)) drawDanger(ctx, i, '#ff3b1a', 1 - d.t / RIN_REVEAL_T, time);
    } else if (humans.includes(d.caster)) {
      for (const c of cols) {
        const top = tileRect(c, 0);
        const bottom = tileRect(c, ROWS - 1);
        ctx.strokeStyle = d.locked ? '#ff6a1a' : alpha('#ffb23c', 0.6 + 0.4 * Math.abs(Math.sin(time * 6)));
        ctx.lineWidth = 3;
        ctx.setLineDash(d.locked ? [] : [10, 6]);
        ctx.strokeRect(top.x + 2, top.y + 2, top.w - 4, bottom.y + bottom.h - top.y - 4);
        ctx.setLineDash([]);
      }
    }
  }
  if (d?.kind === 'kuro') {
    for (let i = 0; i < game.tiles.length; i++) {
      if (game.tiles[i].gas?.kind === 'miasma') drawDanger(ctx, i, ULT_COLOR.kuro, 1, time, { solid: true });
    }
  }
  const beam = game.ultBeams;
  if (beam?.tiles) {
    const dur = beam.dur || 0.35;
    for (const i of beam.tiles) drawDanger(ctx, i, ULT_COLOR.yui, 1 - beam.t / dur, time);
  }
  for (const p of game.players) {
    const gb = p.graniteBeam;
    if (!gb) continue;
    const lo = p.side === 0 ? HALF : 0;
    for (let r = gb.r0; r < gb.r0 + GRANITE_ROWS; r++) {
      for (let c = lo; c < lo + HALF; c++) drawDanger(ctx, r * COLS + c, ULT_COLOR.yerin, 1, time, { solid: true });
    }
  }
}

function drawFireArrow(ctx, x, y, ang, s, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  for (let f = 0; f < 8; f++) {
    const fx = -s * 0.4 - f * s * 0.32;
    const fy = Math.sin(time * 30 + f) * s * 0.08;
    disc(ctx, fx, fy, s * (0.28 - f * 0.025), f % 2 ? alpha('#ff5a1a', 0.7) : alpha('#ffd24a', 0.7));
  }
  ctx.shadowColor = '#ff6a1a';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#1a0a04';
  ctx.fillRect(-s * 1.6, -s * 0.1, s * 1.8, s * 0.2);
  ctx.fillStyle = '#ffe6a8';
  ctx.fillRect(-s * 1.5, -s * 0.05, s * 1.6, s * 0.1);
  ctx.fillStyle = '#ff6a1a';
  ctx.beginPath();
  ctx.moveTo(s * 0.6, 0);
  ctx.lineTo(s * 0.05, -s * 0.28);
  ctx.lineTo(s * 0.05, s * 0.28);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff6c8';
  ctx.beginPath();
  ctx.moveTo(s * 0.4, 0);
  ctx.lineTo(s * 0.12, -s * 0.12);
  ctx.lineTo(s * 0.12, s * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBlaster(ctx, x, y, ang, k, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.scale(1.6, 1.6);
  const open = 4 + k * 10;
  ctx.fillStyle = '#1a1006';
  ctx.fillRect(-22, -18, 30, 36);
  ctx.fillStyle = '#ffb84a';
  ctx.fillRect(-20, -16, 26, 12 - open * 0.3);
  ctx.fillRect(-20, 4 + open * 0.3, 26, 12 - open * 0.3);
  ctx.fillStyle = '#1a1006';
  ctx.fillRect(-14, -10, 6, 5);
  ctx.fillRect(-4, -10, 6, 5);
  disc(ctx, 10, 0, 4 + k * 9 * (0.8 + 0.2 * Math.sin(time * 40)), alpha('#ffffff', 0.5 + 0.5 * k));
  ctx.restore();
}

// A tile about to dissolve: etched cracks spread and acid seethes up through them.
function drawSeethe(ctx, i, k, time) {
  const { x, y, w, h } = tileRect(colOf(i), rowOf(i));
  ctx.fillStyle = alpha('#9be33c', 0.1 + 0.3 * k);
  ctx.fillRect(x + 6, y + 6, w - 12, h - 12);
  ctx.strokeStyle = alpha('#eaffc4', 0.3 + 0.6 * k);
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let s = 0; s < 4; s++) {
    const ox = x + w * (0.2 + 0.6 * hash(i, s));
    const oy = y + h * (0.25 + 0.5 * hash(s, i + 7));
    const len = 8 + 22 * k;
    const a = hash(i + s, 3) * TAU;
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + Math.cos(a) * len * 0.5 + 3, oy + Math.sin(a) * len * 0.3);
    ctx.lineTo(ox + Math.cos(a) * len, oy + Math.sin(a) * len * 0.6);
  }
  ctx.stroke();
  const n = 3 + Math.floor(k * 6);
  for (let b = 0; b < n; b++) {
    const ph = (time * (1.2 + hash(i, b)) + hash(b, i)) % 1;
    const bx = x + 12 + (w - 24) * hash(i * 3 + b, 11);
    const by = y + h - 10 - ph * (h * 0.5 + 18 * k);
    disc(ctx, bx, by, (2 + 4 * k) * (1 - ph * 0.5), alpha('#d6ff6a', 0.8 * (1 - ph)));
  }
}

function flaskPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(-9, -48);
  ctx.lineTo(9, -48);
  ctx.lineTo(9, -20);
  ctx.lineTo(32, 22);
  ctx.quadraticCurveTo(34, 32, 24, 32);
  ctx.lineTo(-24, 32);
  ctx.quadraticCurveTo(-34, 32, -32, 22);
  ctx.lineTo(-9, -20);
  ctx.closePath();
}

// Royal Pour: a giant flask of aqua regia tips over the cross and empties onto it.
function drawPour(ctx, pour, k, time) {
  const c = tileCenter(pour.c, pour.r);
  const side = pour.c < COLS / 2 ? 1 : -1;
  const S = 1.35;
  const fx = c.x - side * 84;
  const fy = Math.max(100, c.y - 160);
  const tilt = side * lerp(0.15, 2.1, easeOut(clamp01(k / 0.55)));
  shadow(ctx, c.x, c.y + 14, 14 + 34 * k, 0.12 + 0.3 * k);

  const mx = fx + Math.sin(tilt) * 48 * S;
  const my = fy - Math.cos(tilt) * 48 * S;
  if (k > 0.4) {
    const s = clamp01((k - 0.4) / 0.45);
    const cx = c.x - side * 8;
    const pts = [];
    for (let t = 0; t <= 12; t++) {
      const u = (t / 12) * s;
      pts.push([
        (1 - u) * (1 - u) * mx + 2 * u * (1 - u) * cx + u * u * c.x,
        (1 - u) * (1 - u) * my + 2 * u * (1 - u) * my + u * u * c.y,
      ]);
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [lw, color] of [[16, '#05070c'], [11, '#9be33c'], [4, alpha('#eaffc4', 0.9)]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lw * (0.8 + 0.2 * Math.sin(time * 30));
      ctx.beginPath();
      pts.forEach(([px, py], n) => (n ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
    }
    ctx.restore();
    for (let b = 0; b < 4; b++) {
      const ph = (time * 3 + b / 4) % 1;
      disc(ctx, c.x + Math.sin(b * 2.3 + time * 9) * 14 * ph, c.y - 6 - ph * 26, 4 * (1 - ph), alpha('#d6ff6a', 0.8 * (1 - ph)));
    }
  }

  ctx.save();
  ctx.translate(fx, fy);
  ctx.rotate(tilt);
  ctx.scale(S, S);
  ctx.save();
  flaskPath(ctx);
  ctx.clip();
  ctx.fillStyle = alpha('#dff7ff', 0.16);
  ctx.fillRect(-60, -60, 120, 120);
  ctx.rotate(-tilt);
  const level = lerp(0, 44, easeIn(k));
  ctx.fillStyle = '#7fd02c';
  ctx.beginPath();
  ctx.moveTo(-70, 80);
  for (let t = -70; t <= 70; t += 10) ctx.lineTo(t, level + Math.sin(t * 0.15 + time * 12) * 3);
  ctx.lineTo(70, 80);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = alpha('#eaffc4', 0.5);
  ctx.fillRect(-70, level - 2, 140, 3);
  ctx.restore();
  flaskPath(ctx);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#05070c';
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = alpha('#eaffff', 0.95);
  ctx.stroke();
  ctx.fillStyle = '#eaffff';
  ctx.fillRect(-12, -52, 24, 5);
  ctx.fillStyle = alpha('#ffffff', 0.5);
  ctx.fillRect(-20, 4, 5, 18);
  ctx.restore();
}

// ---------------------------------------------------------------- DeathScythe

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

// Blade outline in shaft units: x runs along the blade (times the facing side), y down the shaft.
const SCY = {
  spine: [[0.05, 1.05], [0.46, 1.24], [0.88, 0.72]],
  edge: [[0.88, 0.72], [0.47, 1.0], [0.05, 0.92]],
  bevel: [[0.86, 0.74], [0.47, 1.05], [0.06, 0.965]],
  vein: [[0.1, 1.0], [0.46, 1.12], [0.8, 0.78]],
};

function qp([p0, c, p1], u) {
  const v = 1 - u;
  return [v * v * p0[0] + 2 * u * v * c[0] + u * u * p1[0], v * v * p0[1] + 2 * u * v * c[1] + u * u * p1[1]];
}

function qtan([p0, c, p1], u) {
  return [2 * (1 - u) * (c[0] - p0[0]) + 2 * u * (p1[0] - c[0]), 2 * (1 - u) * (c[1] - p0[1]) + 2 * u * (p1[1] - c[1])];
}

// The obsidian reaper's scythe from Sidor's splash, hanging from (x, y) and rotated by `ang`.
// `s` is the side the blade faces (+1 right).
function drawScythe(ctx, x, y, ang, L, s, a = 1, time = 0) {
  if (a <= 0) return;
  const P = ([u, v]) => [s * u * L, v * L];
  const curve = (c, first) => {
    const [p0, cc, p1] = c.map(P);
    if (first) ctx.moveTo(p0[0], p0[1]);
    ctx.quadraticCurveTo(cc[0], cc[1], p1[0], p1[1]);
  };
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.lineJoin = 'round';

  // Shaft: black haft with crimson runes, wrapped grips and a spiked pommel.
  const top = -L * 0.12;
  const bot = L * 0.97;
  const haft = ctx.createLinearGradient(-7, 0, 7, 0);
  haft.addColorStop(0, '#05070c');
  haft.addColorStop(0.45, '#2c1c32');
  haft.addColorStop(1, '#05070c');
  ctx.fillStyle = '#05070c';
  ctx.fillRect(-9, top - 2, 18, bot - top + 4);
  ctx.fillStyle = haft;
  ctx.fillRect(-6, top, 12, bot - top);
  ctx.beginPath();
  ctx.moveTo(-9, top);
  ctx.lineTo(0, top - L * 0.1);
  ctx.lineTo(9, top);
  ctx.closePath();
  ctx.fillStyle = '#15101c';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#05070c';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#6a5a78';
  ctx.stroke();
  for (const g of [0.3, 0.62]) {
    const gy = L * g;
    const gh = L * 0.08;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(-10, gy - 2, 20, gh + 4);
    ctx.fillStyle = '#1d1424';
    ctx.fillRect(-8, gy, 16, gh);
    ctx.strokeStyle = '#4a3656';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let w = 0; w < gh; w += 7) {
      ctx.moveTo(-8, gy + w);
      ctx.lineTo(8, gy + w + 5);
    }
    ctx.stroke();
  }
  ctx.save();
  ctx.shadowColor = '#ff1f44';
  ctx.shadowBlur = 8;
  ctx.lineWidth = 2;
  for (let k = 0; k < 6; k++) {
    const ry = L * (0.06 + k * 0.145);
    if (ry > L * 0.29 && ry < L * 0.39) continue;
    if (ry > L * 0.61 && ry < L * 0.71) continue;
    ctx.strokeStyle = alpha('#ff2a4a', 0.55 + 0.45 * Math.sin(time * 6 + k * 1.7));
    ctx.beginPath();
    ctx.moveTo(0, ry - 7);
    ctx.lineTo(0, ry + 7);
    ctx.moveTo(-3, ry - 3 + (k % 2) * 6);
    ctx.lineTo(3, ry + 1 - (k % 2) * 6);
    ctx.stroke();
  }
  ctx.restore();

  // Back hook opposite the blade.
  ctx.beginPath();
  curve([[-0.02, 0.96], [-0.15, 0.95], [-0.2, 0.83]], true);
  curve([[-0.2, 0.83], [-0.13, 1.0], [-0.02, 1.04]]);
  ctx.closePath();
  ctx.fillStyle = '#07040a';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#05070c';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#8a7aa8';
  ctx.stroke();

  // Blade body with a red aura, spine spikes, then the silver cutting edge and glowing veins.
  const body = () => {
    ctx.beginPath();
    curve(SCY.spine, true);
    curve(SCY.edge);
    ctx.closePath();
  };
  ctx.save();
  ctx.shadowColor = '#ff1f44';
  ctx.shadowBlur = 28;
  body();
  ctx.fillStyle = '#07040a';
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#07040a';
  for (const u of [0.26, 0.48, 0.68]) {
    const [px, py] = qp(SCY.spine, u);
    const [tx, ty] = qtan(SCY.spine, u);
    const m = Math.hypot(tx, ty);
    const t = [tx / m, ty / m];
    const n = t[0] > 0 ? [-t[1], t[0]] : [t[1], -t[0]];
    const base0 = P([px - t[0] * 0.04, py - t[1] * 0.04]);
    const base1 = P([px + t[0] * 0.04, py + t[1] * 0.04]);
    const tip = P([px + n[0] * 0.1 - t[0] * 0.06, py + n[1] * 0.1 - t[1] * 0.06]);
    ctx.beginPath();
    ctx.moveTo(base0[0], base0[1]);
    ctx.lineTo(tip[0], tip[1]);
    ctx.lineTo(base1[0], base1[1]);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#05070c';
    ctx.stroke();
  }
  body();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#05070c';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = alpha('#8a7aa8', 0.8);
  ctx.stroke();

  ctx.beginPath();
  curve(SCY.edge, true);
  const [bp0, bc, bp1] = SCY.bevel.map(P);
  ctx.lineTo(bp1[0], bp1[1]);
  ctx.quadraticCurveTo(bc[0], bc[1], bp0[0], bp0[1]);
  ctx.closePath();
  const steel = ctx.createLinearGradient(0, L * 0.9, s * L * 0.8, L * 0.75);
  steel.addColorStop(0, '#8a8aa0');
  steel.addColorStop(0.5, '#f4f0ff');
  steel.addColorStop(1, '#b8b4cc');
  ctx.fillStyle = steel;
  ctx.fill();
  ctx.beginPath();
  curve(SCY.edge, true);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.save();
  ctx.shadowColor = '#ff1f44';
  ctx.shadowBlur = 10;
  ctx.strokeStyle = alpha('#ff2a4a', 0.7 + 0.3 * Math.sin(time * 5));
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let k = 0; k <= 10; k++) {
    const [vx, vy] = qp(SCY.vein, k / 10);
    const [px, py] = P([vx, vy + (k % 2 ? 0.018 : -0.018)]);
    if (k) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
    if (k % 3 === 1) {
      const [bx, by] = P([vx + 0.03, vy + 0.05]);
      ctx.lineTo(bx, by);
      ctx.moveTo(px, py);
    }
  }
  ctx.stroke();
  ctx.restore();

  // Spiked collar with Sidor's cyan core.
  const [cx, cy] = P([0, 1.0]);
  ctx.beginPath();
  for (let k = 0; k < 16; k++) {
    const r = (k % 2 ? 0.05 : 0.105) * L;
    const t = (k / 16) * TAU + 0.2;
    const px = cx + Math.cos(t) * r;
    const py = cy + Math.sin(t) * r;
    if (k) ctx.lineTo(px, py);
    else ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = '#15101c';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#05070c';
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#7a6a8c';
  ctx.stroke();
  const gem = L * 0.04;
  ctx.save();
  ctx.shadowColor = '#5ce1ff';
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.moveTo(cx, cy - gem);
  ctx.lineTo(cx + gem * 0.8, cy);
  ctx.lineTo(cx, cy + gem);
  ctx.lineTo(cx - gem * 0.8, cy);
  ctx.closePath();
  ctx.fillStyle = '#5ce1ff';
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = alpha('#eaffff', 0.9);
  ctx.fillRect(cx - gem * 0.25, cy - gem * 0.6, gem * 0.3, gem * 0.5);
  ctx.restore();

  // A tattered crimson ribbon tied under the collar, hanging in world space.
  const kx = x - Math.sin(ang) * L;
  const ky = y + Math.cos(ang) * L;
  ctx.save();
  ctx.globalAlpha *= a;
  ctx.lineCap = 'round';
  for (const [lw, color] of [[9, '#05070c'], [6, '#8a0f24'], [2, alpha('#ff5a70', 0.7)]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (let j = 0; j <= 6; j++) {
      const px = kx - s * j * 8 + Math.sin(time * 7 + j * 0.9) * j * 1.6;
      const py = ky + 8 + j * 11;
      if (j) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function scytheGeom(game, pid) {
  const foe = game.players[1 - pid];
  const tiles = [];
  for (let r = 0; r < ROWS; r++) for (let c = foe.side * HALF; c < foe.side * HALF + HALF; c++) tiles.push(r * COLS + c);
  const b = tilesBox(tiles);
  const me = game.players[pid];
  const s = Math.sign(b.cx - tileCenter(me.col, me.row).x) || 1;
  const L = 330;
  return { x: b.cx, y: FIELD_Y - 80, L, s, a0: s * 1.3, aw: s * 1.48, a1: -s * 1.3, box: b, tiles };
}

// u: 0 = raised over the caster's side, 0.5 = blade through the middle, 1 = follow-through.
function scytheAngle(g, u) {
  return lerp(g.aw, g.a1, easeInOut(clamp01(u)));
}

function drawScytheTrail(ctx, g, from, to, a) {
  if (a <= 0 || Math.abs(to - from) < 0.01) return;
  const p0 = Math.PI / 2 + from;
  const p1 = Math.PI / 2 + to;
  const ccw = to < from;
  ctx.save();
  ctx.beginPath();
  ctx.arc(g.x, g.y, g.L + 30, p0, p1, ccw);
  ctx.arc(g.x, g.y, g.L - 70, p1, p0, !ccw);
  ctx.closePath();
  ctx.fillStyle = alpha('#05070c', 0.55 * a);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(g.x, g.y, g.L + 18, p0, p1, ccw);
  ctx.lineWidth = 6;
  ctx.strokeStyle = alpha('#ff1f44', 0.85 * a);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = alpha('#ffffff', 0.9 * a);
  ctx.stroke();
  ctx.restore();
}

function drawScytheIncoming(ctx, game, time) {
  const sc = game.scythe;
  if (!sc || sc.reaped || sc.t < SCYTHE_SUMMON) return;
  const g = scytheGeom(game, sc.pid);
  const appear = clamp01((sc.t - SCYTHE_SUMMON) / 0.3);
  const swingAt = SCYTHE_HIT - SCYTHE_SWING / 2;
  const u = sc.t < swingAt ? 0 : ((sc.t - swingAt) / SCYTHE_SWING);
  const lift = sc.t < swingAt ? easeOut(clamp01((sc.t - SCYTHE_SUMMON) / (swingAt - SCYTHE_SUMMON))) : 1;
  const ang = sc.t < swingAt ? lerp(g.a0, g.aw, lift) : scytheAngle(g, u);
  for (let n = 0; n < 10; n++) {
    const k = (time * 0.8 + n / 10) % 1;
    const r = g.L * (0.2 + 0.8 * hash(n, 3));
    const px = g.x - Math.sin(ang) * r + Math.sin(time * 3 + n) * 24;
    const py = g.y + Math.cos(ang) * r - k * 40;
    disc(ctx, px, py, 18 + 22 * (1 - k), alpha('#1a0820', 0.45 * appear * (1 - k)));
  }
  if (u > 0) drawScytheTrail(ctx, g, g.aw, ang, 1);
  drawScythe(ctx, g.x, g.y, ang, g.L, g.s, appear, time);
}

export function drawUltIncoming(ctx, game, time, humans = []) {
  drawScytheIncoming(ctx, game, time);
  const d = game.domain;
  if (d?.kind === 'rin') {
    for (const a of d.arrows || []) {
      const k = clamp01(1 - a.t / a.dur);
      const c = tc(a.i);
      const t = easeIn(k);
      const sx = c.x - 150;
      const sy = c.y - 300;
      drawFireArrow(ctx, lerp(sx, c.x, t), lerp(sy, c.y - 10, t), Math.atan2(290, 150), 22, time);
    }
    if (d.reveal && humans.includes(d.caster)) {
      const cols = d.lockCols || [d.lock, d.lock + 1];
      const a = tileRect(cols[0], 0);
      const b = tileRect(cols[1], 0);
      const x = (a.x + b.x + b.w) / 2;
      const k = clamp01(1 - d.t / RIN_REVEAL_T);
      disc(ctx, x, FIELD_Y - 50, 30 + 40 * k, alpha('#ff6a1a', 0.25 + 0.3 * k));
      drawFireArrow(ctx, x, FIELD_Y - 60 - (1 - k) * 30, Math.PI / 2, 34 + 16 * k, time);
    }
  }
  if (d?.kind === 'akari') {
    for (const w of d.tides || []) {
      const k = clamp01(1 - w.t / w.dur);
      for (const i of w.tiles) drawSeethe(ctx, i, k, time);
    }
    if (d.pour) drawPour(ctx, d.pour, clamp01(1 - d.pour.t / d.pour.dur), time);
  }
  const beam = game.ultBeams;
  if (beam?.tiles) {
    const k = clamp01(1 - beam.t / (beam.dur || 0.35));
    const top = tileRect(beam.col, 0);
    drawBlaster(ctx, top.x + top.w / 2, FIELD_Y - 30, Math.PI / 2, k, time);
    const left = tileRect(0, beam.row);
    const right = tileRect(COLS - 1, beam.row);
    const leftX = Math.min(left.x, right.x) - 30;
    const rightX = Math.max(left.x + left.w, right.x + right.w) + 30;
    // The beam column is the foe's, so Yui (and her row blaster) sit on the other half.
    const yuiOnLeft = top.x + top.w / 2 > W / 2;
    if (yuiOnLeft) drawBlaster(ctx, leftX, left.y + left.h / 2, 0, k, time);
    else drawBlaster(ctx, rightX, left.y + left.h / 2, Math.PI, k, time);
  }
}

// ---------------------------------------------------------------- bolt sprites

const BOLT_STYLE = {
  poke: { shape: 'spark', core: '#e9f6ff', glow: '#9fd0ff', size: 7 },
  spark: { shape: 'spark', core: '#e9f6ff', glow: '#9fd0ff', size: 7 },
  h2: { shape: 'bubble', core: '#ffffff', glow: '#cfe9ff', size: 9, trail: '#dff2ff' },
  hcl: { shape: 'glob', core: '#eaffc4', glow: '#9be33c', size: 10, trail: '#9be33c', drip: true },
  acid: { shape: 'glob', core: '#eaffc4', glow: '#9be33c', size: 10, trail: '#9be33c', drip: true },
  c2h2: { shape: 'comet', core: '#fff1b8', glow: '#ff8a3c', size: 10, trail: '#ff8a3c' },
  rocket: { shape: 'comet', core: '#fff1b8', glow: '#ff8a3c', size: 10, trail: '#ff8a3c' },
  ch5n: { shape: 'orb', core: '#dbe6ff', glow: '#5d86ff', size: 9, trail: '#86a8ff', ring: true },
  base: { shape: 'orb', core: '#dbe6ff', glow: '#5d86ff', size: 9, trail: '#86a8ff', ring: true },
  cs2: { shape: 'orb', core: '#f0d6ff', glow: '#9b5cff', size: 9, trail: '#7a4aa8', smoke: true },
  poison: { shape: 'orb', core: '#f0d6ff', glow: '#9b5cff', size: 9, trail: '#7a4aa8', smoke: true },
  swarm: { shape: 'wisp', core: '#12081c', glow: '#c77dff', size: 11, trail: '#5a2a8a', smoke: true },
  'skill-rin': { shape: 'arrow', core: '#fff1b8', glow: '#ff6a1a', size: 11, trail: '#ff8a3c' },
  'skill-doyun': { shape: 'comet', core: '#fff1b8', glow: '#ff4a1a', size: 11, trail: '#ff6a2a' },
  'skill-yui': { shape: 'needle', core: '#ffe6a8', glow: '#ffb84a', size: 9, trail: '#ffcf7a' },
  'skill-hana': { shape: 'cross', core: '#ffffff', glow: '#ff7d96', size: 9, trail: '#ffb3c2' },
  'skill-sua': { shape: 'ring', core: '#e0fbff', glow: '#4ad8e8', size: 10, trail: '#7ae8f2' },
  'skill-yerin': { shape: 'shard', core: '#e6e8ee', glow: '#8a8e99', size: 11, trail: '#6f7380' },
  'skill-junseo': { shape: 'zigzag', core: '#ffffff', glow: '#7ab8ff', size: 9, trail: '#9fd0ff' },
  sparkbolt: { shape: 'zigzag', core: '#ffffff', glow: '#7ab8ff', size: 9, trail: '#9fd0ff' },
  photocannon: { shape: 'photon', core: '#ffffff', glow: '#ffe36a', size: 8, trail: '#fff1b8' },
  lorentz: { shape: 'helix', core: '#ffffff', glow: '#6ad8ff', size: 8, trail: '#9fe8ff' },
  plasma: { shape: 'comet', core: '#ffffff', glow: '#ff9a3c', size: 13, trail: '#ffb23c' },
  neutronjet: { shape: 'orb', core: '#e0fff6', glow: '#3ad6a8', size: 13, trail: '#7affd0', ring: true },
  synchrotron: { shape: 'beam', core: '#ffffff', glow: '#6ad8ff', size: 8, trail: '#9fe8ff' },
  'ult-junseo': { shape: 'orb', core: '#ffffff', glow: '#7ab8ff', size: 14, trail: '#9fd0ff', ring: true },
  'ult-doyun': { shape: 'comet', core: '#ffffff', glow: '#ff4a1a', size: 15, trail: '#ff6a2a' },
  'ult-sua': { shape: 'ring', core: '#e0fbff', glow: '#4ad8e8', size: 14, trail: '#7ae8f2' },
  'ult-baseline': { shape: 'spark', core: '#ffffff', glow: '#ffd24a', size: 11, trail: '#fff1b8' },
};

function styleOf(b) {
  return BOLT_STYLE[b.fx] || BOLT_STYLE[b.kind] || BOLT_STYLE.poke;
}

export function drawBoltSprite(ctx, b, time) {
  const { x, y } = boltPos(b);
  const st = styleOf(b);
  const d = viewDir(b.dir);
  const s = st.size;
  const vy = b.dy ? -b.dy * 0.5 : 0;
  ctx.save();
  switch (st.shape) {
    case 'bubble': {
      const wob = Math.sin(time * 20 + b.age * 10) * 1.5;
      disc(ctx, x, y, s + 3, alpha(st.glow, 0.25));
      ellipseStroke(ctx, x, y, s + wob, s - wob, 3, '#ffffff');
      sq(ctx, x - s * 0.35, y - s * 0.35, 3, '#ffffff');
      for (let t = 1; t < 5; t++) disc(ctx, x - d * t * 9, y + Math.sin(time * 14 + t) * 3, 3 - t * 0.5, alpha('#ffffff', 0.6 - t * 0.12));
      break;
    }
    case 'glob': {
      for (let t = 1; t < 6; t++) disc(ctx, x - d * t * 7, y + t * 1.2, s - t * 1.4, alpha(st.glow, 0.7 - t * 0.12));
      disc(ctx, x, y, s + 2, '#06140a');
      disc(ctx, x, y, s, st.glow);
      disc(ctx, x + d * 2 - 3, y - 3, s * 0.35, st.core);
      break;
    }
    case 'comet': {
      for (let t = 0; t < 9; t++) {
        const tx = x - d * t * 7;
        const ty = y + Math.sin(time * 28 + t) * (t * 0.5);
        disc(ctx, tx, ty, s * (1 - t * 0.09), alpha(t < 3 ? st.core : st.glow, 0.85 - t * 0.08));
      }
      disc(ctx, x, y, s * 0.6, '#ffffff');
      break;
    }
    case 'orb': {
      disc(ctx, x, y, s + 6, alpha(st.glow, 0.22));
      disc(ctx, x, y, s, st.glow);
      disc(ctx, x, y, s * 0.55, st.core);
      if (st.ring) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(time * 6);
        ellipseStroke(ctx, 0, 0, s + 6, (s + 6) * 0.35, 2, alpha('#ffffff', 0.8));
        ctx.restore();
      }
      break;
    }
    case 'wisp': {
      for (let t = 0; t < 7; t++) {
        const tx = x - d * t * 8;
        const ty = y + Math.sin(time * 12 + t * 1.3) * (2 + t);
        disc(ctx, tx, ty, s * (1 - t * 0.1), alpha(t % 2 ? st.glow : '#2a1040', 0.75 - t * 0.09));
      }
      disc(ctx, x, y, s, st.core);
      sq(ctx, x + d * 3 - 3, y - 2, 3, '#ff5bf0');
      sq(ctx, x + d * 3 + 3, y - 2, 3, '#ff5bf0');
      break;
    }
    case 'arrow': {
      drawFireArrow(ctx, x, y, d > 0 ? Math.atan2(vy, 1) : Math.PI - Math.atan2(vy, 1), s * 1.4, time);
      break;
    }
    case 'needle': {
      ctx.strokeStyle = alpha(st.glow, 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let t = 0; t < 12; t++) {
        const tx = x - d * t * 6;
        const ty = y + Math.sin(time * 16 - t * 0.8) * 4;
        if (t === 0) ctx.moveTo(tx, ty);
        else ctx.lineTo(tx, ty);
      }
      ctx.stroke();
      line(ctx, x - d * 12, y, x + d * 10, y, 5, '#1a1006');
      line(ctx, x - d * 11, y, x + d * 9, y, 3, st.core);
      break;
    }
    case 'cross': {
      disc(ctx, x, y, s + 5, alpha(st.glow, 0.3));
      ctx.fillStyle = '#2a0a12';
      ctx.fillRect(x - s * 0.9, y - s * 0.35, s * 1.8, s * 0.7);
      ctx.fillRect(x - s * 0.35, y - s * 0.9, s * 0.7, s * 1.8);
      ctx.fillStyle = st.glow;
      ctx.fillRect(x - s * 0.75, y - s * 0.22, s * 1.5, s * 0.44);
      ctx.fillRect(x - s * 0.22, y - s * 0.75, s * 0.44, s * 1.5);
      break;
    }
    case 'ring': {
      for (let t = 0; t < 3; t++) {
        const ph = (time * 3 + t / 3) % 1;
        ellipseStroke(ctx, x - d * ph * 14, y, s * (0.5 + ph), s * (0.9 + ph * 1.2), 2, alpha(st.glow, 1 - ph));
      }
      disc(ctx, x, y, s * 0.45, st.core);
      break;
    }
    case 'shard': {
      ctx.translate(x, y);
      ctx.rotate(time * 10);
      ctx.fillStyle = '#1f2127';
      ctx.beginPath();
      ctx.moveTo(0, -s - 2);
      ctx.lineTo(s * 0.7 + 2, 0);
      ctx.lineTo(0, s + 2);
      ctx.lineTo(-s * 0.7 - 2, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = st.core;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.7, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s * 0.7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#6f7380';
      ctx.fillRect(-2, -s * 0.5, 4, s);
      break;
    }
    case 'zigzag': {
      const seed = Math.floor(time * 30);
      jagged(ctx, x - d * 36, y, x + d * 6, y, seed, 6, 6, 5, alpha(st.glow, 0.6));
      jagged(ctx, x - d * 36, y, x + d * 6, y, seed, 6, 6, 2, '#ffffff');
      disc(ctx, x + d * 6, y, 5, '#ffffff');
      break;
    }
    case 'photon': {
      line(ctx, x - d * 46, y, x, y, 8, alpha(st.glow, 0.35));
      line(ctx, x - d * 40, y, x, y, 3, st.core);
      disc(ctx, x, y, s, alpha(st.glow, 0.6));
      disc(ctx, x, y, s * 0.5, '#ffffff');
      break;
    }
    case 'helix': {
      for (let t = 0; t < 10; t++) {
        const tx = x - d * t * 5;
        const a = time * 18 - t * 0.7;
        sq(ctx, tx, y + Math.sin(a) * 8, 4, alpha(st.glow, 1 - t * 0.08));
        sq(ctx, tx, y - Math.sin(a) * 8, 4, alpha('#ffffff', 1 - t * 0.08));
      }
      break;
    }
    case 'beam': {
      line(ctx, x - d * 90, y, x + d * 4, y, 12, alpha(st.glow, 0.3));
      line(ctx, x - d * 86, y, x + d * 4, y, 5, st.glow);
      line(ctx, x - d * 80, y, x + d * 4, y, 2, '#ffffff');
      break;
    }
    default: {
      for (let t = 0; t < 7; t++) {
        const px = x - d * t * 8;
        const sz = s + 1 - Math.floor(t / 2);
        sq(ctx, px, y, sz, alpha(st.glow, 1 - t * 0.12));
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 4, y - 2, 8, 4);
      ctx.fillRect(x - 2, y - 4, 4, 8);
      sq(ctx, x, y, 4, st.core);
    }
  }
  ctx.restore();
}

function boltTrail(view, b) {
  const st = styleOf(b);
  if (!st.trail || b.shape === 'wave') return;
  const { x, y } = boltPos(b);
  const d = viewDir(b.dir);
  view.parts.push({
    x: x - d * 10, y: y + (rand() - 0.5) * 6, vx: -d * (20 + rand() * 40), vy: (rand() - 0.5) * 30,
    life: 0.35, max: 0.35, size: 4 + rand() * 3, color: st.trail, gravity: st.drip ? 420 : 0,
  });
  if (st.smoke && rand() < 0.5) {
    view.parts.push({
      x: x - d * 14, y, vx: -d * 10, vy: -20, life: 0.6, max: 0.6, size: 8 + rand() * 4, color: st.glow, gravity: -40,
    });
  }
}

// ---------------------------------------------------------------- leaps

const LEAP_COLOR = {
  hcn: '#c77dff', n2h4: '#ff8a3c', ph3: '#9dffb0', momentum: '#ffd24a', tunnel: '#7ae8f2', fission: '#d6ff6a',
  'skill-kuro': '#b07dff', 'skill-minjae': '#ffd24a', 'skill-hajun': '#7ae8f2',
  'ult-sora': '#3d7bff', 'ult-minjae': '#ffb23c', 'ult-hajun': '#7ae8f2', leap: '#e9f6ff',
};

// ---------------------------------------------------------------- the layer

export class FxLayer {
  constructor(view) {
    this.view = view;
    this.items = [];
    this.flash = 0;
    this.flashColor = '#ffffff';
    this.trailT = 0;
  }

  add(item) {
    item.t = 0;
    item.delay = item.delay || 0;
    this.items.push(item);
    return item;
  }

  update(dt, game) {
    for (const it of this.items) {
      it.t += dt;
      if (it.step && it.t >= it.delay) it.step(dt, it);
    }
    this.items = this.items.filter((it) => it.t < it.delay + it.dur);
    this.flash = Math.max(0, this.flash - dt * 2.6);
    this.trailT += dt;
    if (this.trailT >= 1 / 40) {
      this.trailT = 0;
      for (const b of game.bolts) boltTrail(this.view, b);
    }
  }

  drawLayer(ctx, time, layer) {
    for (const it of this.items) {
      if ((it.layer || 'over') !== layer || it.t < it.delay) continue;
      const k = clamp01((it.t - it.delay) / it.dur);
      ctx.save();
      it.draw(ctx, k, it, time);
      ctx.restore();
    }
  }

  drawUnder(ctx, time) {
    this.drawLayer(ctx, time, 'under');
  }

  drawOver(ctx, time) {
    this.drawLayer(ctx, time, 'over');
  }

  drawFlash(ctx) {
    if (this.flash <= 0) return;
    ctx.fillStyle = alpha(this.flashColor, Math.min(0.85, this.flash));
    ctx.fillRect(-40, -40, W + 80, H + 80);
  }

  // ---- building blocks

  screenFlash(a, color = '#ffffff') {
    if (a >= this.flash) this.flashColor = color;
    this.flash = Math.max(this.flash, a);
  }

  shock(x, y, color, radius, dur = 0.4, width = 4, delay = 0) {
    return this.add({
      dur, delay,
      draw(ctx, k) {
        const r = radius * easeOut(k);
        ellipseStroke(ctx, x, y, r, r * 0.55, width * (1 - k) + 1, alpha('#05070c', 0.5 * (1 - k)));
        ellipseStroke(ctx, x, y, r, r * 0.55, Math.max(1, width * (1 - k * 0.7)), alpha(color, 1 - k));
      },
    });
  }

  pillar(x, top, bottom, w, color, dur = 0.5, delay = 0) {
    return this.add({
      dur, delay,
      draw(ctx, k) {
        const ww = w * (1 - k * 0.6);
        ctx.fillStyle = alpha(color, 0.55 * (1 - k));
        ctx.fillRect(x - ww / 2, top, ww, bottom - top);
        ctx.fillStyle = alpha('#ffffff', 0.8 * (1 - k));
        ctx.fillRect(x - ww * 0.15, top, ww * 0.3, bottom - top);
      },
    });
  }

  decal(x, y, rx, ry, color, dur = 1.4) {
    return this.add({
      dur, layer: 'under',
      draw(ctx, k) {
        ctx.fillStyle = alpha(color, 0.55 * (1 - k));
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
        ctx.fill();
      },
    });
  }

  debris(x, y, { color = '#ffffff', colors = null, n = 12, speed = 260, up = 120, size = 6, life = 0.9, gravity = 700, spin = 12, shape = 'rect' } = {}) {
    const parts = [];
    for (let k = 0; k < n; k++) {
      const a = rand() * TAU;
      const v = speed * (0.35 + rand() * 0.65);
      parts.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6 - up * (0.5 + rand()),
        r: rand() * TAU, vr: (rand() - 0.5) * spin, s: size * (0.6 + rand() * 0.8),
        c: colors ? colors[k % colors.length] : color,
      });
    }
    return this.add({
      dur: life, parts,
      step(dt, it) {
        for (const q of it.parts) {
          q.x += q.vx * dt;
          q.y += q.vy * dt;
          q.vy += gravity * dt;
          q.r += q.vr * dt;
        }
      },
      draw(ctx, k, it) {
        ctx.globalAlpha = 1 - k * k;
        for (const q of it.parts) {
          ctx.save();
          ctx.translate(q.x, q.y);
          ctx.rotate(q.r);
          ctx.fillStyle = q.c;
          if (shape === 'drop') {
            ctx.beginPath();
            ctx.arc(0, 0, q.s / 2, 0, TAU);
            ctx.fill();
          } else ctx.fillRect(-q.s / 2, -q.s / 4, q.s, shape === 'shard' ? q.s / 5 : q.s / 2);
          ctx.restore();
        }
      },
    });
  }

  smoke(x, y, color, { n = 6, spread = 30, rise = 60, size = 18, dur = 1.2, delay = 0 } = {}) {
    const puffs = Array.from({ length: n }, () => ({
      dx: (rand() - 0.5) * spread * 2, dy: (rand() - 0.5) * spread * 0.5, s: size * (0.6 + rand() * 0.8), d: rand() * 0.25,
    }));
    return this.add({
      dur, delay,
      draw(ctx, k) {
        for (const p of puffs) {
          const kk = clamp01((k * dur - p.d) / Math.max(0.01, dur - p.d));
          if (kk <= 0) continue;
          disc(ctx, x + p.dx * (0.6 + kk), y + p.dy - rise * kk, p.s * (0.6 + kk), alpha(color, 0.5 * (1 - kk)));
        }
      },
    });
  }

  fireball(x, y, scale = 1) {
    this.add({
      dur: 0.6,
      draw(ctx, k) {
        const r = (18 + 56 * easeOut(k)) * scale;
        const a = 1 - k;
        disc(ctx, x, y, r, alpha('#ff3a0a', 0.75 * a));
        disc(ctx, x, y - r * 0.08, r * 0.72, alpha('#ff9a1a', 0.85 * a));
        disc(ctx, x, y - r * 0.14, r * 0.42, alpha('#fff1b8', a));
      },
    });
    this.smoke(x, y - 10, '#3a3640', { n: 8, spread: 36 * scale, rise: 80 * scale, size: 22 * scale, dur: 1.3 });
    this.shock(x, y, '#ffd24a', 120 * scale, 0.45, 5);
    this.debris(x, y, { colors: ['#ffb23c', '#ff5a1a', '#fff1b8'], n: 14, speed: 300 * scale, size: 5 });
    this.decal(x, y + 10, 56 * scale, 22 * scale, '#140a06', 1.6);
  }

  splashCrown(x, y, color, n = 12, scale = 1) {
    this.debris(x, y, { color, n, speed: 160 * scale, up: 200 * scale, size: 6 * scale, life: 0.7, gravity: 900, shape: 'drop' });
    this.shock(x, y + 6, color, 46 * scale, 0.35, 3);
  }

  sticks(points, color, { speed = 1.6, up = 260, life = 1.4, width = 6 } = {}) {
    const [cx, cy] = points.center;
    const parts = points.bonds.map(([p, q]) => {
      const mx = (p.x + q.x) / 2;
      const my = (p.y + q.y) / 2;
      return {
        x: mx, y: my, len: Math.hypot(q.x - p.x, q.y - p.y), r: Math.atan2(q.y - p.y, q.x - p.x),
        vx: (mx - cx) * speed + (rand() - 0.5) * 80, vy: (my - cy) * speed - up * (0.5 + rand()), vr: (rand() - 0.5) * 10,
      };
    });
    const atoms = (points.atoms || []).filter((a) => a.label).map((a) => ({
      x: a.x, y: a.y, label: a.label, vx: (a.x - cx) * speed * 1.2 + (rand() - 0.5) * 60, vy: (a.y - cy) * speed - up * (0.6 + rand()),
    }));
    return this.add({
      dur: life, parts, atoms,
      step(dt, it) {
        for (const q of [...it.parts, ...it.atoms]) {
          q.x += q.vx * dt;
          q.y += q.vy * dt;
          q.vy += 640 * dt;
          if (q.vr) q.r += q.vr * dt;
        }
      },
      draw(ctx, k, it) {
        ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
        ctx.lineCap = 'round';
        for (const q of it.parts) {
          const dx = Math.cos(q.r) * q.len * 0.5;
          const dy = Math.sin(q.r) * q.len * 0.5;
          line(ctx, q.x - dx, q.y - dy, q.x + dx, q.y + dy, width + 4, '#06140a');
          line(ctx, q.x - dx, q.y - dy, q.x + dx, q.y + dy, width, color);
        }
        for (const a of it.atoms) {
          disc(ctx, a.x, a.y, 14, '#06140a');
          disc(ctx, a.x, a.y, 11, '#ff5b50');
          text(ctx, a.label, a.x, a.y + 1, { size: 12, color: '#ffffff', align: 'center', baseline: 'middle' });
        }
      },
    });
  }

  glitchBits(x, y, { n = 14, spread = 50, dur = 0.5 } = {}) {
    const bits = Array.from({ length: n }, () => ({ dx: (rand() - 0.5) * spread * 2, dy: (rand() - 0.5) * spread, s: 4 + rand() * 8, c: rand() < 0.5 ? '#4dffe0' : '#ff4d6a' }));
    return this.add({
      dur,
      draw(ctx, k, it, time) {
        for (const b of bits) {
          if (hash(b.dx, Math.floor(time * 30)) < 0.3) continue;
          sq(ctx, x + b.dx * (1 + k), y + b.dy * (1 + k), b.s * (1 - k * 0.5), alpha(b.c, 1 - k));
        }
      },
    });
  }

  floatText(x, y, str, color, size) {
    this.view.float(x, y, str, color, size);
  }

  // ---- event hooks; each returns true when it fully handled the event

  strike(game, ev) {
    const fn = IMPACT[ev.fx] || (GAS_LOB.has(ev.fx) ? IMPACT.gas : WALL_COLOR[ev.fx] ? IMPACT.wall : null);
    if (!fn) return false;
    fn(this, ev, tilesBox(ev.tiles), game);
    return true;
  }

  boltHit(ev) {
    const st = BOLT_STYLE[ev.fx] || BOLT_STYLE[ev.kind];
    if (!st) return false;
    const c = tc(ev.i);
    const y = c.y - 26;
    if (st.shape === 'comet' || st.shape === 'arrow') {
      this.fireball(c.x, y, st.size > 12 ? 0.8 : 0.5);
    } else if (st.shape === 'glob') {
      this.splashCrown(c.x, y, st.glow, 10);
    } else if (st.shape === 'zigzag' || st.shape === 'beam' || st.shape === 'photon') {
      for (let k = 0; k < 3; k++) {
        const a = rand() * TAU;
        const seed = rand() * 100;
        this.add({ dur: 0.2, draw: (ctx, kk) => jagged(ctx, c.x, y, c.x + Math.cos(a) * 46, y + Math.sin(a) * 30, seed, 4, 8, 2, alpha('#ffffff', 1 - kk)) });
      }
      this.shock(c.x, y, st.glow, 50, 0.3, 3);
    } else if (st.shape === 'wisp') {
      this.smoke(c.x, y, '#5a2a8a', { n: 6, spread: 18, rise: 30, size: 12, dur: 0.7 });
      this.shock(c.x, y, st.glow, 44, 0.35, 3);
    } else if (st.shape === 'cross' || st.shape === 'ring') {
      this.shock(c.x, y, st.glow, 50, 0.4, 3);
      this.shock(c.x, y, '#ffffff', 30, 0.3, 2, 0.08);
    } else if (st.shape === 'shard') {
      this.debris(c.x, y, { colors: ['#d6d8de', '#6f7380', '#4a4e58'], n: 10, speed: 200, size: 7, shape: 'shard' });
    } else {
      this.debris(c.x, y, { colors: [st.glow, st.core], n: 10, speed: 200, size: 5, life: 0.5 });
      this.shock(c.x, y, st.glow, 40, 0.3, 3);
    }
    return true;
  }

  leap(game, ev) {
    const from = tileCenter(ev.fromC, ev.fromR);
    const to = tc(ev.i);
    const color = LEAP_COLOR[ev.fx] || LEAP_COLOR.leap;
    const h = 90;
    this.add({
      dur: 0.45,
      draw(ctx, k) {
        for (let s = 0; s < 10; s++) {
          const t = s / 9;
          const x = lerp(from.x, to.x, t);
          const y = lerp(from.y, to.y, t) - h * 4 * t * (1 - t) - 20;
          const a = (1 - k) * (0.25 + 0.75 * t);
          sq(ctx, x, y, 14 - s * 0.6, alpha(color, a * 0.7));
          sq(ctx, x, y, 5, alpha('#ffffff', a));
        }
      },
    });
    const x = to.x;
    const y = to.y + 6;
    switch (ev.fx) {
      case 'hcn':
        this.smoke(x, y - 20, '#c77dff', { n: 9, spread: 36, rise: 40, size: 18, dur: 1.0 });
        this.shock(x, y, '#c77dff', 80, 0.4, 4);
        break;
      case 'n2h4':
        this.fireball(x, y - 16, 0.8);
        for (let s = 1; s < 6; s++) {
          const t = s / 6;
          this.smoke(lerp(from.x, to.x, t), lerp(from.y, to.y, t) - 90 * 4 * t * (1 - t) - 20, '#ff8a3c', { n: 2, spread: 8, rise: 20, size: 10, dur: 0.5 });
        }
        break;
      case 'ph3':
        this.smoke(x, y - 24, '#9dffb0', { n: 8, spread: 30, rise: 70, size: 14, dur: 1.1 });
        this.shock(x, y, '#9dffb0', 70, 0.45, 3);
        break;
      case 'momentum':
      case 'skill-minjae':
        this.shock(x, y, '#ffd24a', 90, 0.35, 6);
        this.debris(x, y, { colors: ['#ffd24a', '#ffffff'], n: 10, speed: 260, size: 5 });
        this.add({ dur: 0.3, draw: (ctx, k) => { for (let s = 0; s < 6; s++) line(ctx, x - 70, y - 40 + s * 12, x - 20 - s * 6, y - 40 + s * 12, 2, alpha('#ffffff', 1 - k)); } });
        break;
      case 'tunnel':
      case 'skill-hajun':
      case 'ult-hajun':
        this.glitchBits(from.x, from.y - 20, { n: 14, spread: 30 });
        this.glitchBits(x, y - 20, { n: 18, spread: 40 });
        this.shock(x, y, '#7ae8f2', 70, 0.35, 3);
        break;
      case 'fission':
        this.screenFlash(0.25, '#eaffc4');
        this.pillar(x, y - 160, y, 40, '#d6ff6a', 0.5);
        this.shock(x, y, '#d6ff6a', 140, 0.5, 5);
        break;
      case 'skill-kuro':
        this.smoke(x, y - 16, '#2a1040', { n: 9, spread: 40, rise: 30, size: 16, dur: 0.9 });
        this.shock(x, y, '#b07dff', 70, 0.4, 3);
        break;
      case 'ult-sora':
        this.shock(x, y, '#141820', 120, 0.45, 6);
        this.shock(x, y, '#3d7bff', 90, 0.4, 4, 0.06);
        break;
      case 'ult-minjae':
        this.view.shake = Math.max(this.view.shake, 14);
        this.decal(x, y + 6, 70, 26, '#140a06', 2.0);
        this.shock(x, y, '#ffb23c', 170, 0.5, 7);
        this.debris(x, y, { colors: ['#7a6d5c', '#4a4038', '#ffb23c'], n: 22, speed: 340, size: 9, up: 220 });
        this.smoke(x, y - 10, '#b8a890', { n: 10, spread: 50, rise: 50, size: 20, dur: 1.2 });
        break;
      default:
        this.shock(x, y, color, 60, 0.3, 3);
        this.debris(x, y, { color: '#c9bfa8', n: 6, speed: 120, size: 4, life: 0.5 });
    }
    return true;
  }

  wall(game, ev) {
    const color = WALL_COLOR[ev.fx];
    if (!color) return false;
    wallRise(this, ev.i, color);
    return true;
  }

  ultHit(game, ev) {
    const fn = ULT_IMPACT[ev.fx];
    if (fn) fn(this, ev, tilesBox(ev.tiles), game);
  }

  ult(game, ev) {
    const fn = ULT_CAST[ev.ult];
    if (fn) fn(this, ev, game);
  }

  domain(game, ev) {
    const color = { sora: '#9fd0ff', akari: '#9be33c', rin: '#ff6a1a', kuro: '#c77dff' }[ev.kind] || '#ffffff';
    const from = this.view.pos?.[ev.pid] || { x: W / 2, y: H / 2 };
    const L = this;
    const hold = 1.2;
    this.add({
      dur: 0.08,
      delay: hold,
      flashed: false,
      step(_dt, it) {
        if (it.flashed) return;
        it.flashed = true;
        L.screenFlash(0.22, color);
      },
      draw() {},
    });
    this.add({
      dur: 0.75,
      delay: hold,
      draw(ctx, k) {
        const r = 30 + easeOut(k) * 980;
        ctx.fillStyle = alpha(color, 0.32 * (1 - k));
        ctx.beginPath();
        ctx.moveTo(from.x, from.y - r * 0.55);
        ctx.lineTo(from.x + r, from.y);
        ctx.lineTo(from.x, from.y + r * 0.55);
        ctx.lineTo(from.x - r, from.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = alpha('#ffffff', 0.55 * (1 - k));
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.strokeStyle = alpha('#05070c', 0.7 * (1 - k));
        ctx.lineWidth = 8;
        ctx.stroke();
      },
    });
    this.shock(from.x, from.y - 30, color, 240, 0.55, 6, hold);
    this.shock(from.x, from.y - 30, '#ffffff', 120, 0.4, 3, hold + 0.08);
  }
}

// ---------------------------------------------------------------- recipe impacts

function perTile(tiles, fn) {
  for (const i of tiles) fn(tc(i), i);
}

function wallRise(L, i, color) {
  const r = tileRect(colOf(i), rowOf(i));
  L.add({
    dur: 0.35,
    draw(ctx, k) {
      const h = (r.h - 8) * easeOut(Math.min(1, k * 1.6));
      ctx.fillStyle = alpha(color, 0.75 * (1 - k * 0.6));
      ctx.fillRect(r.x + 8, r.y + r.h - 4 - h, r.w - 16, h);
      ctx.fillStyle = alpha('#ffffff', 0.8 * (1 - k));
      ctx.fillRect(r.x + 8, r.y + r.h - 4 - h, r.w - 16, 3);
    },
  });
  L.debris(r.x + r.w / 2, r.y + r.h - 6, { colors: [color, '#8a7d68'], n: 8, speed: 140, up: 80, size: 5, life: 0.5 });
}

function iceSpikes(L, c, i) {
  const spikes = [0, 1, 2, 3].map((s) => ({ dx: (s - 1.5) * 20 + (hash(i, s) - 0.5) * 8, h: 22 + hash(s, i) * 22 }));
  L.add({
    dur: 0.9,
    draw(ctx, k) {
      const g = easeOut(Math.min(1, k * 3));
      const a = k > 0.6 ? (1 - k) / 0.4 : 1;
      for (const s of spikes) {
        const x = c.x + s.dx;
        const base = c.y + 18;
        ctx.fillStyle = alpha('#0a1830', a);
        ctx.beginPath();
        ctx.moveTo(x - 9, base);
        ctx.lineTo(x + 9, base);
        ctx.lineTo(x, base - s.h * g - 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = alpha('#dff4ff', a);
        ctx.beginPath();
        ctx.moveTo(x - 6, base - 2);
        ctx.lineTo(x + 6, base - 2);
        ctx.lineTo(x, base - s.h * g);
        ctx.closePath();
        ctx.fill();
      }
    },
  });
  L.smoke(c.x, c.y + 6, '#dff4ff', { n: 5, spread: 30, rise: 20, size: 14, dur: 0.9 });
}

function skull(L, x, y, color) {
  L.add({
    dur: 0.9,
    draw(ctx, k) {
      const yy = y - 40 * k;
      ctx.globalAlpha = 1 - k;
      ctx.fillStyle = '#0a1018';
      ctx.fillRect(x - 13, yy - 13, 26, 24);
      ctx.fillStyle = color;
      ctx.fillRect(x - 11, yy - 11, 22, 16);
      ctx.fillRect(x - 7, yy + 5, 14, 5);
      ctx.fillStyle = '#0a1018';
      ctx.fillRect(x - 7, yy - 6, 5, 5);
      ctx.fillRect(x + 2, yy - 6, 5, 5);
      ctx.fillRect(x - 1, yy + 1, 2, 3);
      ctx.fillRect(x - 4, yy + 6, 2, 4);
      ctx.fillRect(x + 2, yy + 6, 2, 4);
    },
  });
}

function zzz(L, x, y) {
  for (let s = 0; s < 3; s++) {
    L.add({
      dur: 1.1, delay: s * 0.18,
      draw(ctx, k) {
        text(ctx, 'Z', x + s * 10 + Math.sin(k * 6) * 6, y - 30 * k - s * 10, {
          size: 14 + s * 4, color: alpha('#e8dcff', 1 - k), align: 'center', baseline: 'middle',
        });
      },
    });
  }
}

function waveSweep(L, ev, b) {
  const from = L.view.pos?.[ev.owner];
  const dir = from ? Math.sign(b.cx - from.x) || 1 : 1;
  const x0 = dir > 0 ? b.x0 - 30 : b.x1 + 30;
  const x1 = dir > 0 ? b.x1 + 20 : b.x0 - 20;
  L.add({
    dur: 0.5,
    step(dt, it) {
      if (rand() < 0.7) {
        const x = lerp(x0, x1, easeOut(clamp01(it.t / it.dur)));
        L.view.parts.push({ x, y: b.y0 + 10, vx: dir * 60 + (rand() - 0.5) * 60, vy: -160 - rand() * 120, life: 0.5, max: 0.5, size: 5, color: '#dff2ff', gravity: 700 });
      }
    },
    draw(ctx, k) {
      const x = lerp(x0, x1, easeOut(k));
      const top = b.y0 - 6;
      const bottom = b.y1 + 4;
      ctx.fillStyle = alpha('#5db8ff', 0.25 * (1 - k));
      ctx.fillRect(Math.min(x0, x), top + 18, Math.abs(x - x0), bottom - top - 18);
      for (let s = 0; s < 5; s++) {
        const bx = x - dir * s * 12;
        const hh = (bottom - top) * (1 - s * 0.14);
        ctx.fillStyle = alpha(s === 0 ? '#f4fbff' : '#5db8ff', 0.85 - s * 0.12);
        ctx.fillRect(bx - 6, bottom - hh, 12, hh);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - dir * 4 - 8, top - 4, 16, 8);
      ctx.fillRect(x + dir * 6 - 4, top + 2, 8, 8);
    },
  });
}

function flameSweep(L, ev, b) {
  const from = L.view.pos?.[ev.owner];
  const dir = from ? Math.sign(b.cx - from.x) || 1 : 1;
  const x0 = dir > 0 ? b.x0 : b.x1;
  const x1 = dir > 0 ? b.x1 : b.x0;
  L.add({
    dur: 0.7,
    draw(ctx, k, it, time) {
      const front = lerp(x0, x1, easeOut(Math.min(1, k * 1.4)));
      const fade = k > 0.6 ? (1 - k) / 0.4 : 1;
      for (let x = x0; dir > 0 ? x < front : x > front; x += dir * 12) {
        const near = Math.abs(front - x) < 40 ? 1.4 : 1;
        for (let r = 0; r < Math.round(b.h / (TILE_H + 6)); r++) {
          const base = b.y0 + (r + 1) * (TILE_H + 6) - 8;
          const fh = (26 + 22 * hash(x, r + Math.floor(time * 12))) * near;
          ctx.fillStyle = alpha('#ff3a0a', 0.8 * fade);
          ctx.fillRect(x - 6, base - fh, 12, fh);
          ctx.fillStyle = alpha('#ffb23c', 0.85 * fade);
          ctx.fillRect(x - 4, base - fh * 0.7, 8, fh * 0.7);
          ctx.fillStyle = alpha('#fff1b8', 0.9 * fade);
          ctx.fillRect(x - 2, base - fh * 0.35, 4, fh * 0.35);
        }
      }
    },
  });
}

function bigSplash(L, b, color) {
  L.splashCrown(b.cx, b.cy, color, 22, 1.6);
  L.debris(b.cx, b.cy - 10, { colors: ['#e8f4ff', '#9fd0ff', '#ffffff'], n: 16, speed: 320, up: 180, size: 10, shape: 'shard', spin: 20 });
  L.decal(b.cx, b.cy + 6, b.w * 0.45, b.h * 0.35, '#1c3a08', 2.0);
  L.smoke(b.cx, b.cy - 10, '#c8f06a', { n: 10, spread: b.w * 0.3, rise: 60, size: 20, dur: 1.3 });
  L.shock(b.cx, b.cy, color, b.w * 0.7, 0.5, 5);
}

function megaBlast(L, b) {
  L.view.shake = Math.max(L.view.shake, 20);
  L.screenFlash(0.55, '#fff1b8');
  L.fireball(b.cx, b.cy, 1.9);
  L.shock(b.cx, b.cy, '#ffffff', b.w * 1.1, 0.6, 8, 0.05);
  L.add({
    dur: 1.6,
    draw(ctx, k) {
      const top = b.cy - 60 - 160 * easeOut(k);
      const a = k > 0.5 ? (1 - k) / 0.5 : 1;
      ctx.fillStyle = alpha('#4a3a34', 0.7 * a);
      ctx.fillRect(b.cx - 14, top, 28, b.cy - top);
      for (let s = 0; s < 7; s++) {
        const ax = b.cx + Math.cos((s / 7) * TAU) * 50 * (0.6 + k);
        const ay = top + Math.sin((s / 7) * TAU) * 18;
        disc(ctx, ax, ay, 26 + 20 * k, alpha(s % 2 ? '#6a5048' : '#ff8a3c', 0.65 * a));
      }
      disc(ctx, b.cx, top, 34 + 18 * k, alpha('#ffb23c', 0.6 * a));
    },
  });
}

function androCrash(L, ev, b) {
  const v = L.view;
  v.shake = Math.max(v.shake, 30);
  L.screenFlash(0.55, '#fffbe6');
  const pts = androPoints(b.cx, b.cy, ANDRO_L);
  pts.atoms = pts.atoms.filter((a) => a.label !== 'H');
  pts.center = [b.cx, b.cy];
  L.sticks(pts, '#e9ffd0', { speed: 2.4, up: 340, life: 1.9, width: 7 });
  L.pillar(b.cx, 0, b.y1, 220, '#fff6c8', 0.7);
  L.shock(b.cx, b.cy, '#fff06a', b.w * 1.0, 0.8, 10);
  L.shock(b.cx, b.cy, '#9be33c', b.w * 0.8, 1.0, 6, 0.12);
  L.shock(b.cx, b.cy, '#ffffff', b.w * 1.4, 1.1, 4, 0.25);
  L.decal(b.cx, b.cy + 4, b.w * 0.55, b.h * 0.48, '#141008', 2.6);
  perTile(ev.tiles, (c, i) => {
    L.smoke(c.x, c.y + 4, '#d8d0b0', { n: 3, spread: 24, rise: 60, size: 16, dur: 1.4, delay: hash(i, 1) * 0.2 });
    L.debris(c.x, c.y + 8, { colors: ['#7a6d5c', '#4a4038', '#c9bfa8'], n: 5, speed: 160, up: 220, size: 7, life: 1.0 });
  });
  v.float(b.cx, b.y0 - 18, 'ANDROGRAPHOLIDE!', '#fff06a', 30);
}

function hawkingCollapse(L, ev, b) {
  L.view.shake = Math.max(L.view.shake, 24);
  L.add({
    dur: 0.4,
    draw(ctx, k) {
      for (let p = 0; p < 50; p++) {
        const a = hash(p, 4) * TAU + k * 4;
        const d = (1 - easeIn(k)) * (60 + hash(p, 5) * 260);
        sq(ctx, b.cx + Math.cos(a) * d, b.cy + Math.sin(a) * d * 0.55, 4, p % 2 ? '#9fd0ff' : '#ffd24a');
      }
      disc(ctx, b.cx, b.cy, 60 * (1 - k) + 8, '#000000');
    },
  });
  L.add({ dur: 0.1, delay: 0.38, draw: () => {}, step: () => L.screenFlash(0.8, '#e6dcff') });
  L.shock(b.cx, b.cy, '#c9a2ff', b.w * 1.2, 0.8, 10, 0.4);
  L.shock(b.cx, b.cy, '#000000', b.w * 0.8, 0.7, 14, 0.42);
  L.view.float(b.cx, b.y0 - 18, 'EVENT HORIZON', '#c9a2ff', 26);
}

function lightning(L, c, color = '#9fd0ff') {
  const seed = rand() * 1000;
  L.add({
    dur: 0.3,
    draw(ctx, k) {
      const a = 1 - k;
      jagged(ctx, c.x + 20, FIELD_Y - 150, c.x, c.y, seed, 8, 22, 10, alpha(color, 0.5 * a));
      jagged(ctx, c.x + 20, FIELD_Y - 150, c.x, c.y, seed, 8, 22, 3, alpha('#ffffff', a));
    },
  });
  L.screenFlash(0.25, '#dff2ff');
  L.shock(c.x, c.y, color, 70, 0.35, 4);
  L.debris(c.x, c.y, { colors: ['#ffffff', color], n: 12, speed: 260, size: 4, life: 0.45 });
}

const IMPACT = {
  hocl: (L, ev, b) => {
    L.splashCrown(b.cx, b.cy, '#9be33c', 14);
    L.smoke(b.cx, b.cy, '#eaffc4', { n: 4, spread: 16, rise: 30, size: 10, dur: 0.7 });
  },
  h2o: (L, ev, b) => waveSweep(L, ev, b),
  co2: (L, ev) => perTile(ev.tiles, (c, i) => iceSpikes(L, c, i)),
  so2: (L, ev) => perTile(ev.tiles, (c) => L.splashCrown(c.x, c.y, '#c8f06a', 8, 0.8)),
  hno3: (L, ev) => perTile(ev.tiles, (c) => {
    L.splashCrown(c.x, c.y, '#f0e14a', 6, 0.8);
    L.smoke(c.x, c.y - 4, '#c45a2a', { n: 4, spread: 20, rise: 60, size: 12, dur: 1.1 });
  }),
  chcl3: (L, ev, b) => {
    L.debris(b.cx, b.cy - 10, { colors: ['#7a4a1e', '#f4f7fb'], n: 8, speed: 200, size: 7, shape: 'shard' });
    L.smoke(b.cx, b.cy - 6, '#d9c2ff', { n: 8, spread: 30, rise: 30, size: 16, dur: 1.2 });
    zzz(L, b.cx + 10, b.cy - 30);
  },
  nh4oh: (L, ev) => perTile(ev.tiles, (c) => L.shock(c.x, c.y, '#6a9bff', 56, 0.4, 4)),
  'skill-sora': (L, ev) => perTile(ev.tiles, (c) => L.shock(c.x, c.y, '#86a8ff', 40, 0.3, 3)),
  c5h5n: (L, ev, b) => {
    L.add({ dur: 0.45, draw: (ctx, k) => drawHexRing(ctx, b.cx, b.cy, 34 + 60 * k, 0, alpha('#86a8ff', 1 - k), { label: 'N', glow: 1 - k }) });
    perTile(ev.tiles, (c) => L.splashCrown(c.x, c.y, '#86a8ff', 6, 0.8));
  },
  cocl: (L, ev, b) => {
    L.smoke(b.cx, b.cy - 6, '#b8d24a', { n: 10, spread: 30, rise: 40, size: 18, dur: 1.2 });
    L.shock(b.cx, b.cy, '#b8d24a', 70, 0.4, 4);
    skull(L, b.cx, b.cy - 30, '#e6f0c8');
  },
  p4: (L, ev) => {
    L.screenFlash(0.2, '#fff6c8');
    perTile(ev.tiles, (c, i) => {
      L.add({ dur: 0.35, delay: hash(i, 8) * 0.15, draw: (ctx, k) => disc(ctx, c.x, c.y, 10 + 30 * k, alpha('#ffffff', 0.9 * (1 - k))) });
      L.smoke(c.x, c.y - 6, '#f4f7fb', { n: 3, spread: 20, rise: 70, size: 14, dur: 1.3, delay: hash(i, 8) * 0.15 });
    });
  },
  h2so4: (L, ev, b) => bigSplash(L, b, '#b6ff3a'),
  c3h8: (L, ev, b) => {
    L.debris(b.cx, b.cy - 10, { colors: ['#dfe6ee', '#ff5b50', '#4a5468'], n: 10, speed: 360, size: 9, shape: 'shard', spin: 18 });
    L.fireball(b.cx, b.cy, 1.4);
  },
  c6h6: (L, ev, b) => {
    const pts = { atoms: [], bonds: [], center: [b.cx, b.cy] };
    const r = 96;
    const corners = [];
    for (let k = 0; k < 6; k++) corners.push({ x: b.cx + Math.cos((k / 6) * TAU) * r, y: b.cy + Math.sin((k / 6) * TAU) * r * 0.62 });
    for (let k = 0; k < 6; k++) pts.bonds.push([corners[k], corners[(k + 1) % 6]]);
    L.sticks(pts, '#ff9ecf', { speed: 2.2, up: 200, life: 1.0, width: 8 });
    L.shock(b.cx, b.cy, '#ff9ecf', 180, 0.5, 6);
    perTile(ev.tiles, (c) => L.splashCrown(c.x, c.y, '#ff9ecf', 5, 0.7));
  },
  c8h18: (L, ev, b) => flameSweep(L, ev, b),
  nh4no3: (L, ev, b) => megaBlast(L, b),
  c20h30o5: (L, ev, b) => androCrash(L, ev, b),
  hawking: (L, ev, b) => hawkingCollapse(L, ev, b),
  coulomb: (L, ev, b) => lightning(L, { x: b.cx, y: b.cy }),
  impact: (L, ev, b) => {
    L.view.shake = Math.max(L.view.shake, 10);
    const seed = rand() * 100;
    L.add({ dur: 0.9, layer: 'under', draw: (ctx, k) => jagged(ctx, b.cx, b.y0 + 6, b.cx, b.y1 - 6, seed, 10, 14, 5, alpha('#140a06', 1 - k)) });
    perTile(ev.tiles, (c) => L.debris(c.x, c.y + 6, { colors: ['#7a6d5c', '#4a4038'], n: 6, speed: 180, up: 240, size: 8 }));
    L.smoke(b.cx, b.y1 - 10, '#b8a890', { n: 8, spread: 30, rise: 40, size: 18, dur: 1.0 });
  },
  cascade: (L, ev, b) => {
    L.view.shake = Math.max(L.view.shake, 12);
    perTile(ev.tiles, (c) => L.debris(c.x, c.y + 6, { colors: ['#7a6d5c', '#4a4038', '#c9bfa8'], n: 5, speed: 180, up: 200, size: 8 }));
    L.shock(b.cx, b.cy, '#ffd24a', b.w * 0.8, 0.45, 6);
    L.smoke(b.cx, b.cy, '#b8a890', { n: 10, spread: b.w * 0.3, rise: 40, size: 20, dur: 1.1 });
  },
  annihilation: (L, ev, b) => {
    L.view.shake = Math.max(L.view.shake, 16);
    L.screenFlash(0.6, '#ffffff');
    L.shock(b.cx, b.cy, '#ffffff', b.w, 0.55, 10);
    L.shock(b.cx, b.cy, '#5db8ff', b.w * 0.7, 0.5, 5, 0.05);
    L.shock(b.cx, b.cy, '#ff5b6b', b.w * 0.55, 0.5, 5, 0.1);
    L.debris(b.cx, b.cy, { colors: ['#5db8ff', '#ff5b6b', '#ffffff'], n: 26, speed: 420, size: 5, life: 0.7 });
  },
  redshift: (L, ev, b) => {
    L.pillar(b.cx, 0, b.cy, 30, '#ff5b50', 0.4);
    perTile(ev.tiles, (c, i) => iceSpikes(L, c, i));
  },
  decohere: (L, ev, b) => {
    L.glitchBits(b.cx, b.cy - 10, { n: 22, spread: 50, dur: 0.6 });
    L.shock(b.cx, b.cy, '#4dffe0', 70, 0.35, 3);
  },
  gas: (L, ev, b, game) => {
    const color = gasColor(game, ev.gas);
    L.debris(b.cx, b.cy - 10, { colors: ['#4a5468', color], n: 6, speed: 160, size: 6 });
    L.smoke(b.cx, b.cy, color, { n: 12, spread: b.w * 0.35, rise: 20, size: 24, dur: 1.0 });
    L.shock(b.cx, b.cy, color, b.w * 0.6, 0.45, 3);
  },
  wall: (L, ev) => {
    const color = WALL_COLOR[ev.fx] || '#e8dcc8';
    perTile(ev.tiles, (_c, i) => wallRise(L, i, color));
    if (ev.fx === 'c10h8') perTile(ev.tiles, (c) => L.debris(c.x, c.y - 10, { colors: ['#ffffff', '#bfe8ff'], n: 6, speed: 120, up: 120, size: 4, shape: 'shard' }));
  },
};

// ---------------------------------------------------------------- ult impacts

const ULT_IMPACT = {
  'sora-wave': (L, ev, b) => {
    if (ev.wave === 0) {
      L.pillar(b.cx, FIELD_Y - 60, b.cy, 50, '#3d7bff', 0.4);
      L.shock(b.cx, b.cy, '#141820', 110, 0.45, 8);
      L.shock(b.cx, b.cy, '#3d7bff', 80, 0.4, 5, 0.05);
      L.view.shake = Math.max(L.view.shake, 8);
    } else {
      perTile(ev.tiles, (c) => {
        L.shock(c.x, c.y, '#141820', 60, 0.4, 5);
        L.debris(c.x, c.y, { colors: ['#141820', '#3d7bff'], n: 5, speed: 160, size: 5, life: 0.5 });
      });
    }
  },
  'sidor-scythe': (L, ev, b, game) => {
    const g = scytheGeom(game, ev.pid);
    L.view.shake = Math.max(L.view.shake, 26);
    L.screenFlash(0.6, '#ff1f44');
    L.add({
      dur: 0.8,
      draw(ctx, k, _it, time) {
        const ang = scytheAngle(g, 0.5 + 0.5 * easeOut(clamp01(k / 0.35)));
        const fade = k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6;
        drawScytheTrail(ctx, g, g.aw, ang, fade);
        drawScythe(ctx, g.x, g.y, ang, g.L, g.s, fade, time);
      },
    });
    L.add({
      dur: 0.55,
      draw(ctx, k) {
        const y = b.cy + 10;
        const w = (b.w + 120) * easeOut(Math.min(1, k * 3));
        const x = g.s > 0 ? b.x0 - 60 : b.x1 + 60 - w;
        ctx.fillStyle = alpha('#ff1f44', 0.6 * (1 - k));
        ctx.fillRect(x, y - 9 * (1 - k) - 2, w, 18 * (1 - k) + 4);
        ctx.fillStyle = alpha('#ffffff', 1 - k);
        ctx.fillRect(x, y - 2, w, 4);
      },
    });
    const foe = game.players[1 - ev.pid];
    const f = L.view.pos?.[foe.id] || tileCenter(foe.col, foe.row);
    L.debris(f.x, f.y - 30, { colors: ['#05070c', '#ff1f44', '#3a2440'], n: 26, speed: 340, up: 220, size: 8, life: 1.1, shape: 'shard' });
    L.smoke(f.x, f.y - 20, '#1a0820', { n: 10, spread: 60, rise: 90, size: 28, dur: 1.4 });
    L.shock(f.x, f.y, '#ff1f44', 200, 0.5, 6);
  },
  'akari-tide': (L, ev) => {
    perTile(ev.tiles, (c) => {
      L.shock(c.x, c.y, '#b6ff3a', 54, 0.35, 3);
      L.debris(c.x, c.y, { colors: ['#9be33c', '#d6ff6a', '#3a4a30'], n: 6, speed: 110, up: 120, size: 5, life: 0.6, shape: 'drop' });
      L.smoke(c.x, c.y, '#d6ff6a', { n: 4, spread: 22, rise: 46, size: 13, dur: 0.9 });
    });
  },
  'akari-pour': (L, ev, b) => {
    L.view.shake = Math.max(L.view.shake, 7);
    L.splashCrown(b.cx, b.cy, '#b6ff3a', 22, 1.6);
    L.shock(b.cx, b.cy, '#eaffc4', 150, 0.45, 5);
    perTile(ev.tiles, (c) => L.smoke(c.x, c.y, '#9be33c', { n: 3, spread: 22, rise: 40, size: 15, dur: 0.9 }));
  },
  'akari-dissolve': (L, ev) => {
    L.view.shake = Math.max(L.view.shake, 16);
    L.screenFlash(0.45, '#b6ff3a');
    perTile(ev.tiles, (c, i) => {
      const delay = hash(i, 5) * 0.18;
      L.pillar(c.x, c.y - 150, c.y + 12, 44, '#9be33c', 0.7, delay);
      L.shock(c.x, c.y, '#d6ff6a', 70, 0.5, 4, delay);
      L.debris(c.x, c.y, { colors: ['#b6ff3a', '#eaffc4'], n: 5, speed: 140, up: 260, size: 6, life: 0.8, shape: 'drop' });
      L.smoke(c.x, c.y - 20, '#9be33c', { n: 3, spread: 24, rise: 70, size: 18, dur: 1.2, delay });
    });
  },
  'rin-arrow': (L, ev, b) => {
    L.fireball(b.cx, b.cy - 6, 0.7);
    L.debris(b.cx, b.cy, { colors: ['#ffd24a', '#ff6a1a'], n: 10, speed: 200, up: 160, size: 4, life: 0.7 });
  },
  'rin-finisher': (L, ev) => {
    L.view.shake = Math.max(L.view.shake, 22);
    L.screenFlash(0.6, '#ffb070');
    for (const c of ev.cols || []) {
      const top = tileRect(c, 0);
      const x = top.x + top.w / 2;
      L.add({
        dur: 1.1,
        draw(ctx, k, it, time) {
          const a = k > 0.6 ? (1 - k) / 0.4 : 1;
          for (let s = 0; s < 9; s++) {
            const fx = top.x + 8 + s * ((top.w - 16) / 8);
            const fh = (FIELD_BOTTOM - 20) * (0.6 + 0.4 * hash(s, Math.floor(time * 14))) * easeOut(Math.min(1, k * 3));
            ctx.fillStyle = alpha('#ff2a08', 0.8 * a);
            ctx.fillRect(fx - 7, FIELD_BOTTOM - fh, 14, fh);
            ctx.fillStyle = alpha('#ff9a1a', 0.85 * a);
            ctx.fillRect(fx - 5, FIELD_BOTTOM - fh * 0.75, 10, fh * 0.75);
            ctx.fillStyle = alpha('#fff1b8', 0.9 * a);
            ctx.fillRect(fx - 2, FIELD_BOTTOM - fh * 0.45, 4, fh * 0.45);
          }
        },
      });
      L.pillar(x, 0, FIELD_BOTTOM, 90, '#ff6a1a', 0.6);
    }
    perTile(ev.tiles, (c) => L.debris(c.x, c.y, { colors: ['#ffd24a', '#ff6a1a', '#ffffff'], n: 6, speed: 220, up: 260, size: 5, life: 0.9 }));
  },
  'yui-beam': (L, ev) => {
    L.view.shake = Math.max(L.view.shake, 6);
    const top = tileRect(ev.col, 0);
    const bottom = tileRect(ev.col, ROWS - 1);
    const left = tileRect(0, ev.row);
    const right = tileRect(COLS - 1, ev.row);
    L.add({
      dur: 0.35,
      draw(ctx, k) {
        const a = 1 - k;
        const w = 50 * (1 - k * 0.5);
        const cx = top.x + top.w / 2;
        ctx.fillStyle = alpha('#ffb84a', 0.55 * a);
        ctx.fillRect(cx - w / 2, FIELD_Y - 40, w, bottom.y + bottom.h - FIELD_Y + 46);
        ctx.fillStyle = alpha('#ffffff', 0.9 * a);
        ctx.fillRect(cx - w / 6, FIELD_Y - 40, w / 3, bottom.y + bottom.h - FIELD_Y + 46);
        const cy = left.y + left.h / 2;
        const x0 = Math.min(left.x, right.x) - 30;
        const x1 = Math.max(left.x + left.w, right.x + right.w) + 30;
        ctx.fillStyle = alpha('#ffb84a', 0.55 * a);
        ctx.fillRect(x0, cy - w * 0.4, x1 - x0, w * 0.8);
        ctx.fillStyle = alpha('#fff1b8', 0.9 * a);
        ctx.fillRect(x0, cy - w * 0.12, x1 - x0, w * 0.24);
        ctx.fillStyle = alpha('#ffffff', 0.7 * a);
        for (let n = 0; n < 8; n++) {
          const px = x0 + ((n * 97 + Math.floor(k * 40)) % Math.max(8, x1 - x0));
          ctx.fillRect(px, cy - 3 + (n % 3) * 2, 10, 2);
          ctx.fillRect(cx - 3, FIELD_Y + n * 28, 2, 14);
        }
      },
    });
  },
  'yui-stamp': (L, ev) => {
    L.view.shake = Math.max(L.view.shake, 10);
    perTile(ev.tiles, (c, i) => {
      wallRise(L, i, '#ffb84a');
      L.smoke(c.x, c.y + 10, '#d8c8a8', { n: 4, spread: 30, rise: 20, size: 14, dur: 0.8 });
    });
  },
  'kuro-tag': (L, ev, b) => {
    L.view.shake = Math.max(L.view.shake, 12);
    L.smoke(b.cx, b.cy - 10, '#1a0a26', { n: 12, spread: 40, rise: 40, size: 20, dur: 1.0 });
    L.shock(b.cx, b.cy, '#b04dff', 120, 0.45, 6);
    L.debris(b.cx, b.cy, { colors: ['#b04dff', '#12081c'], n: 16, speed: 300, size: 6, shape: 'shard' });
    L.view.float(b.cx, b.y0 - 10, 'CAUGHT!', '#d49bff', 20);
  },
};

// Cast flourishes land just as the splash starts to fade.
const AFTER_SPLASH = SPLASH_T - 0.4;

const ULT_CAST = {
  junseo: (L, ev, game) => {
    const foe = game.players[1 - ev.pid];
    const tiles = [];
    for (let r = 0; r < ROWS; r++) for (let c = foe.side * (COLS / 2); c < foe.side * (COLS / 2) + COLS / 2; c++) tiles.push(r * COLS + c);
    const b = tilesBox(tiles);
    L.screenFlash(0.3, '#cfe6ff');
    for (let s = 0; s < 3; s++) L.shock(b.cx, b.cy, '#7ab8ff', b.w * (0.6 + s * 0.25), 0.5, 5, s * 0.12);
    for (let s = 0; s < 5; s++) {
      const i = tiles[Math.floor(rand() * tiles.length)];
      const seed = rand() * 100;
      const c = tc(i);
      L.add({ dur: 0.3, delay: s * 0.06, draw: (ctx, k) => jagged(ctx, c.x, FIELD_Y - 80, c.x, c.y, seed, 6, 14, 3, alpha('#ffffff', 1 - k)) });
    }
  },
  doyun: (L, ev, game) => {
    const foe = game.players[1 - ev.pid];
    const f = L.view.pos?.[foe.id];
    if (f) L.shock(f.x, f.y - 20, '#ff6a2a', 220, 0.6, 6, AFTER_SPLASH);
    L.add({
      dur: 0.08, delay: AFTER_SPLASH, flashed: false,
      step(_dt, it) {
        if (it.flashed) return;
        it.flashed = true;
        L.screenFlash(0.2, '#ffb070');
      },
      draw() {},
    });
  },
  sua: (L, ev) => {
    const f = L.view.pos?.[ev.pid];
    if (!f) return;
    for (let s = 0; s < 4; s++) L.shock(f.x, f.y - 30, '#4ad8e8', 90 + s * 40, 0.55, 4, AFTER_SPLASH + s * 0.08);
    const bits = L.debris(f.x, f.y - 30, { colors: ['#7affd0', '#ffffff'], n: 16, speed: 120, up: 200, size: 4, gravity: -100, life: 1.0 });
    bits.delay = AFTER_SPLASH;
  },
  hajun: (L, ev, game) => {
    const foe = game.players[1 - ev.pid];
    const f = L.view.pos?.[foe.id];
    if (!f) return;
    const bits = L.glitchBits(f.x, f.y - 30, { n: 30, spread: 90, dur: 0.8 });
    bits.delay = AFTER_SPLASH;
  },
  yerin: (L, ev) => {
    const f = L.view.pos?.[ev.pid];
    if (!f) return;
    L.add({
      dur: 0.08, delay: AFTER_SPLASH, flashed: false,
      step(_dt, it) {
        if (it.flashed) return;
        it.flashed = true;
        L.screenFlash(0.22, '#e6e8ee');
      },
      draw() {},
    });
    const bits = L.debris(f.x, f.y - 30, { colors: ['#d6d8de', '#6f7380', '#4a4e58'], n: 18, speed: 260, up: 60, size: 8, shape: 'shard' });
    bits.delay = AFTER_SPLASH;
  },
  yui: (L, ev) => {
    const f = L.view.pos?.[ev.pid];
    if (!f) return;
    L.shock(f.x, f.y - 30, '#ffb84a', 180, 0.55, 5, AFTER_SPLASH);
    L.shock(f.x, f.y - 30, '#ffffff', 80, 0.35, 3, AFTER_SPLASH + 0.07);
    L.add({
      dur: 0.45,
      delay: AFTER_SPLASH,
      draw(ctx, k) {
        const a = 1 - k;
        ctx.strokeStyle = alpha('#ffb84a', a);
        ctx.lineWidth = 4;
        ctx.strokeRect(f.x - 70 * (0.4 + k), f.y - 90, 8, 70);
        ctx.strokeRect(f.x + 70 * (0.4 + k) - 8, f.y - 90, 8, 70);
        ctx.strokeStyle = alpha('#ffffff', a);
        ctx.strokeRect(f.x - 46, f.y - 70 - k * 20, 92, 8);
      },
    });
  },
  hana: (L, ev, game) => {
    const foe = game.players[1 - ev.pid];
    const self = L.view.pos?.[ev.pid];
    const f = L.view.pos?.[foe.id];
    if (f) L.shock(f.x, f.y - 30, '#ff4f6d', 100, 0.5, 4, AFTER_SPLASH);
    if (self && f) {
      L.add({
        dur: 0.55,
        delay: AFTER_SPLASH,
        draw(ctx, k) {
          const x = lerp(self.x, f.x, Math.min(1, k * 1.4));
          const y = lerp(self.y - 40, f.y - 40, Math.min(1, k * 1.4));
          ctx.strokeStyle = alpha('#ff4f6d', 1 - k);
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(self.x, self.y - 40);
          ctx.quadraticCurveTo((self.x + x) / 2, y + 30, x, y);
          ctx.stroke();
          ctx.fillStyle = alpha('#ffd6de', 1 - k);
          ctx.fillRect(x - 4, y - 4, 8, 8);
        },
      });
    }
  },
  kuro: (L, ev) => {
    const f = L.view.pos?.[ev.pid];
    if (!f) return;
    L.smoke(f.x, f.y - 20, '#2a1040', { n: 10, spread: 30, rise: 50, size: 16, dur: 1.2 });
    L.shock(f.x, f.y - 30, '#c77dff', 110, 0.5, 4);
  },
};
