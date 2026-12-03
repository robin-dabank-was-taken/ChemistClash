// Full-width cut-in band centred over the field. Two pose frames crossfade.
// Words sit on soft scrims at the edges of the picture. Presentation only.
import { W, H, FIELD_Y, FIELD_BOTTOM, playerColor, viewSlot } from './layout.js';
import { font, alpha } from './draw.js';
import { getCharacter } from '../characters.js';
import { SPLASH_T } from '../sim/ults.js';

const BW = W;
const BAND_H = 232;
// Pose frames are drawn at this fraction of the band width, so more of each picture shows.
const FRAME_FIT = 0.8;
// Single-frame splashes: no pose swap. The whole picture is shown in a taller band.
const STATIC_SPLASH = new Set(['yerin']);
const STATIC_BAND_H = 320;
const HOLD = 0.58;
const BLEND = 0.2;

const frames = new Map();

function frameSrc(id, phase, index) {
  const name = phase === 'b' ? `${id}-b-${index}` : `${id}-${index}`;
  return new URL(`../../assets/ults/${name}.jpg?v=splash5`, import.meta.url).href;
}

function frameImage(id, phase, index) {
  const key = `${id}:${phase}:${index}`;
  let img = frames.get(key);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.src = frameSrc(id, phase, index);
    frames.set(key, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

// Centre of each face (between the eyes and the chin) in the 1280x720 frames, keyed by
// frame file name. The thin band is cropped around it and the words sit on the far side.
const FACE = {
  'akari-1': [560, 215], 'akari-2': [870, 223], 'doyun-1': [640, 224], 'doyun-2': [640, 224],
  'hajun-1': [480, 215], 'hajun-2': [480, 215], 'hana-1': [600, 249], 'hana-2': [750, 241],
  'junseo-1': [820, 250], 'junseo-2': [820, 250], 'kuro-1': [600, 200], 'kuro-2': [640, 250],
  'minjae-1': [620, 249], 'minjae-2': [620, 249], 'rin-1': [560, 195], 'rin-2': [560, 195],
  'rin-b-1': [680, 300], 'rin-b-2': [250, 220], 'sora-1': [610, 259], 'sora-2': [620, 253],
  'sua-1': [530, 294], 'sua-2': [530, 294], 'yerin-1': [420, 325], 'yui-1': [860, 283], 'yui-2': [600, 268],
  'sidor-1': [740, 190], 'sidor-2': [460, 170],
};

function faceOf(id, phase, index) {
  return FACE[phase === 'b' ? `${id}-b-${index}` : `${id}-${index}`] || [640, 216];
}

function faceY(id, phase, index, img) {
  return faceOf(id, phase, index)[1] * (img.height / 720);
}

// Draws the picture at `scale`, centred across the band with the face line near the middle
// and never exposing a top or bottom edge. Any band left uncovered at the sides is filled
// with a blurred, dimmed copy, and the picture's side edges are feathered into it.
function drawFramed(ctx, img, x, y, w, h, scale, face) {
  const s = Math.max(scale, h / img.height);
  const dw = img.width * s;
  const dh = img.height * s;
  const dx = x + (w - dw) / 2;
  const dy = Math.max(y + h - dh, Math.min(y, y + h * 0.54 - face * s));
  if (dw < w) {
    const cs = Math.max(w / img.width, h / img.height) * 1.1;
    const saved = ctx.globalAlpha;
    ctx.globalAlpha = saved * 0.55;
    ctx.filter = 'blur(14px)';
    ctx.drawImage(img, x + (w - img.width * cs) / 2, y + (h - img.height * cs) / 2, img.width * cs, img.height * cs);
    ctx.filter = 'none';
    ctx.globalAlpha = saved;
  }
  ctx.drawImage(img, dx, dy, dw, dh);
  if (dw < w) {
    const f = Math.min(70, dw * 0.12);
    for (const [from, to] of [[dx, dx + f], [dx + dw, dx + dw - f]]) {
      const g = ctx.createLinearGradient(from, 0, to, 0);
      g.addColorStop(0, 'rgba(10,8,12,0.75)');
      g.addColorStop(1, 'rgba(10,8,12,0)');
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(from, to), y, f, h);
    }
  }
}

function drawTracked(ctx, str, y, { size, color, appear, from }) {
  const gap = size * 0.14;
  ctx.font = font(size, 700);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const chars = [...str];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, chars.length - 1);
  let x = -total / 2;
  chars.forEach((ch, i) => {
    const k = Math.max(0, Math.min(1, appear * (chars.length + 1) - i));
    if (k <= 0) {
      x += widths[i] + gap;
      return;
    }
    ctx.globalAlpha *= k;
    ctx.fillStyle = 'rgba(4,6,12,0.85)';
    ctx.fillText(ch, x + 2, y + (1 - k) * from + 2);
    ctx.fillStyle = color;
    ctx.fillText(ch, x, y + (1 - k) * from);
    ctx.globalAlpha /= k;
    x += widths[i] + gap;
  });
}

function scrim(ctx, y, h, down) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  if (down) {
    g.addColorStop(0, 'rgba(4,6,12,0.78)');
    g.addColorStop(1, 'rgba(4,6,12,0)');
  } else {
    g.addColorStop(0, 'rgba(4,6,12,0)');
    g.addColorStop(1, 'rgba(4,6,12,0.82)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(-BW / 2, y, BW, h);
}

// Darkens the outer half of the band behind the words, clear of the face.
function sideScrim(ctx, top, bh, side) {
  const edge = (side * BW) / 2;
  const g = ctx.createLinearGradient(edge, 0, 0, 0);
  g.addColorStop(0, 'rgba(4,6,12,0.7)');
  g.addColorStop(0.55, 'rgba(4,6,12,0.45)');
  g.addColorStop(1, 'rgba(4,6,12,0)');
  ctx.fillStyle = g;
  ctx.fillRect(Math.min(edge, 0), top, BW / 2, bh);
}

function edgeSparks(ctx, accent, age, top, bh) {
  const saved = ctx.globalAlpha;
  for (let i = 0; i < 16; i++) {
    const along = (age * 0.22 + i / 16) % 1;
    const x = -BW / 2 + along * BW;
    const upper = i % 2 === 0;
    const y = upper ? top + 14 + Math.sin(age * 5 + i) * 6 : top + bh - 18 + Math.sin(age * 4 + i) * 5;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(age * 7 + i * 1.7));
    ctx.globalAlpha = saved * tw * 0.85;
    ctx.fillStyle = i % 3 === 0 ? '#ffffff' : accent;
    const w = i % 2 ? 14 : 6;
    ctx.fillRect(x, y, w, 2);
    if (i % 4 === 0) ctx.fillRect(x + w / 2 - 1, y - 4, 2, 10);
  }
  ctx.globalAlpha = saved;
}

const warmed = new WeakSet();

// Start fetching both pose frames for the match's casters before anyone casts.
function warm(game) {
  if (warmed.has(game)) return;
  warmed.add(game);
  for (const p of game.players || []) {
    const id = p.characterId;
    if (!id || id === 'baseline') continue;
    frameImage(id, 'a', 1);
    if (!STATIC_SPLASH.has(id)) frameImage(id, 'a', 2);
  }
}

export function drawUltSplash(ctx, game) {
  warm(game);
  const s = game.ultSplash;
  if (!s) return;
  const dur = s.dur || SPLASH_T;
  const age = dur - s.t;
  const who = game.players[s.pid];
  const ch = getCharacter(who?.characterId || s.id);
  const accent = ch?.accent || '#ffd24a';
  const title = s.title || ['ULTIMATE', ''];
  const phase = s.phase || 'a';
  const side = viewSlot(s.pid);

  let open = 1;
  if (age < 0.16) open = age / 0.16;
  open = 1 - (1 - open) * (1 - open);
  let fade = 1;
  if (s.t < 0.24) fade = Math.max(0, s.t / 0.24);

  const isStatic = STATIC_SPLASH.has(s.id);
  const imgA = frameImage(s.id, phase, 1);
  const imgB = isStatic ? null : frameImage(s.id, phase, 2);
  const blend = !isStatic && age >= HOLD ? Math.max(0, Math.min(1, (age - HOLD) / BLEND)) : 0;
  const bh = isStatic ? STATIC_BAND_H : BAND_H;
  const top = Math.round((FIELD_Y + FIELD_BOTTOM - bh) / 2);

  ctx.save();
  ctx.fillStyle = `rgba(4, 6, 12, ${0.36 * fade})`;
  ctx.fillRect(0, 0, W, H);

  ctx.globalAlpha = fade;
  ctx.translate(W / 2, 0);

  ctx.beginPath();
  ctx.rect((-BW / 2) * open, top, BW * open, bh);
  ctx.clip();

  ctx.fillStyle = '#10080c';
  ctx.fillRect(-BW / 2, top, BW, bh);

  if (imgA) {
    const fit = (img) => (isStatic ? bh / img.height : (BW * FRAME_FIT) / img.width);
    const zoomA = 1.05 - Math.min(age, 0.56) * 0.09;
    const showB = imgB && blend > 0;
    ctx.save();
    ctx.globalAlpha *= showB ? 1 - blend : 1;
    drawFramed(ctx, imgA, -BW / 2, top, BW, bh, fit(imgA) * zoomA, faceY(s.id, phase, 1, imgA));
    ctx.restore();
    if (showB) {
      ctx.save();
      ctx.globalAlpha *= blend;
      drawFramed(ctx, imgB, -BW / 2, top, BW, bh, fit(imgB) * (1.03 - blend * 0.03), faceY(s.id, phase, 2, imgB));
      ctx.restore();
    }
  }

  const vig = ctx.createLinearGradient(-BW / 2, 0, BW / 2, 0);
  vig.addColorStop(0, 'rgba(4,6,12,0.55)');
  vig.addColorStop(0.18, 'rgba(4,6,12,0)');
  vig.addColorStop(0.82, 'rgba(4,6,12,0)');
  vig.addColorStop(1, 'rgba(4,6,12,0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(-BW / 2, top, BW, bh);

  scrim(ctx, top, 30, true);
  scrim(ctx, top + bh - 30, 30, false);

  const rail = playerColor(side);
  ctx.fillStyle = rail;
  const railX = side === 1 ? BW / 2 - 8 : -BW / 2;
  ctx.fillRect(railX, top, 8, bh);
  ctx.fillStyle = accent;
  ctx.fillRect(-BW / 2, top, BW, 3);
  ctx.fillRect(-BW / 2, top + bh - 3, BW, 3);

  const sweep = Math.max(0, Math.min(1, (age - 0.05) / 0.36));
  if (sweep > 0 && sweep < 1) {
    const sx = -BW / 2 + sweep * BW;
    ctx.fillStyle = alpha('#ffffff', 0.22 * Math.sin(sweep * Math.PI));
    ctx.fillRect(sx - 18, top, 10, bh);
    ctx.fillStyle = alpha(accent, 0.28 * Math.sin(sweep * Math.PI));
    ctx.fillRect(sx + 8, top, 36, bh);
  }

  if (!isStatic) edgeSparks(ctx, accent, age, top, bh);

  const faceX = (faceOf(s.id, phase, 1)[0] + (isStatic ? faceOf(s.id, phase, 1) : faceOf(s.id, phase, 2))[0]) / 2;
  const textSide = faceX >= W / 2 ? -1 : 1;
  sideScrim(ctx, top, bh, textSide);
  const appear = Math.max(0, Math.min(1, (age - 0.05) / 0.22));
  const name = (ch?.name || s.id || '').toUpperCase();
  const mid = top + bh / 2;
  ctx.translate(textSide * BW * 0.3, 0);
  drawTracked(ctx, name, mid - 40, { size: 14, color: accent, appear, from: -8 });
  drawTracked(ctx, title[0] || '', mid - 6, { size: 36, color: '#ffffff', appear, from: -12 });
  drawTracked(ctx, title[1] || '', mid + 32, { size: 22, color: accent, appear, from: 10 });
  ctx.restore();
}
