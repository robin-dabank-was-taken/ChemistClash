// Full-screen layers: backdrop, main menu, how-to-play, recipe book, and the
// overlays shown during a match (countdown, pause, result).
import { ELEMENTS, ELEMENT_ORDER, RECIPES, TRUMP_ID } from '../data.js';
import { getPack, DEFAULT_PACK_ID } from '../packs/index.js';
import {
  CHARACTERS, PHYSICS_CHARACTERS, ADMIN_CHARACTER, listSelectable, isAdminUnlocked, getCharacter,
} from '../characters.js';
import { SOLO_BIND_ROWS, codeLabel } from '../controls.js';
import { drawPortrait } from './chemist.js';
import { W, H, FIELD_Y, FIELD_BOTTOM, PLAYER_COLORS, playerColor } from './layout.js';
import { rr, circle, hash, alpha, text, font, wrap, formula, keycap } from './draw.js';
import { useScroll, paintScrollbar } from './scroll.js';

const INK = '#dbe6f7';
const DIM = '#7f8da6';
const AIM_LABEL = { row: 'YOUR ROW', mirror: '4 AHEAD', self: 'SELF', field: 'ENEMY SIDE' };
const TAG_COLOR = { attack: '#ff8f7a', zone: '#c9a5ff', wall: '#c4b49a', shield: '#7fdcff', heal: '#7dffa0', support: '#ffe169', nuke: '#ffd24a' };

let backdrop = null;

function paintBottle(b, x, y, w, h, liquid, cap) {
  b.fillStyle = 'rgba(190,210,225,0.35)';
  b.fillRect(x, y, w, h);
  b.fillStyle = liquid;
  b.fillRect(x + 1, y + Math.floor(h * 0.35), w - 2, Math.floor(h * 0.55));
  b.fillStyle = 'rgba(255,255,255,0.35)';
  b.fillRect(x + 1, y + 2, Math.max(1, Math.floor(w * 0.28)), h - 4);
  b.fillStyle = cap;
  b.fillRect(x + Math.floor(w * 0.2), y - 5, Math.max(2, Math.floor(w * 0.6)), 5);
  b.fillStyle = 'rgba(255,255,255,0.2)';
  b.fillRect(x + Math.floor(w * 0.25), y - 4, Math.max(1, Math.floor(w * 0.3)), 2);
}

export function drawBackdrop(ctx) {
  if (!backdrop) {
    backdrop = document.createElement('canvas');
    backdrop.width = W;
    backdrop.height = H;
    const b = backdrop.getContext('2d');
    // Photoreal-leaning lab room painted once and cached.
    const ceil = b.createLinearGradient(0, 0, 0, 150);
    ceil.addColorStop(0, '#232830');
    ceil.addColorStop(0.55, '#343c46');
    ceil.addColorStop(1, '#3f4752');
    b.fillStyle = ceil;
    b.fillRect(0, 0, W, 150);

    // acoustic ceiling tiles
    b.strokeStyle = 'rgba(0,0,0,0.18)';
    b.lineWidth = 1;
    for (let row = 0; row < 4; row++) {
      const y = 18 + row * 28;
      b.beginPath();
      b.moveTo(0, y);
      b.lineTo(W, y);
      b.stroke();
      for (let col = 0; col < 12; col++) {
        b.strokeRect(col * 110 + 8, y, 104, 26);
      }
    }
    // conduit / pipes along the ceiling
    b.fillStyle = '#6a7380';
    b.fillRect(0, 8, W, 6);
    b.fillStyle = '#8a94a0';
    b.fillRect(0, 8, W, 2);
    b.fillStyle = '#4a5562';
    b.fillRect(220, 0, 14, 150);
    b.fillRect(920, 0, 10, 150);
    b.fillStyle = 'rgba(255,255,255,0.08)';
    b.fillRect(222, 0, 3, 150);

    // plaster back wall with warm daylight wash
    const wall = b.createLinearGradient(0, 140, 0, 420);
    wall.addColorStop(0, '#5a6572');
    wall.addColorStop(0.4, '#4a5563');
    wall.addColorStop(1, '#343c48');
    b.fillStyle = wall;
    b.fillRect(0, 140, W, 285);
    for (let i = 0; i < 3200; i++) {
      const x = Math.random() * W;
      const y = 145 + Math.random() * 275;
      b.fillStyle = `rgba(${200 + Math.random() * 40},${205 + Math.random() * 30},${210},${0.012 + Math.random() * 0.02})`;
      b.fillRect(x, y, 1 + Math.random() * 2.5, 1);
    }
    // painted wainscot band
    b.fillStyle = '#2f3742';
    b.fillRect(0, 360, W, 52);
    b.fillStyle = 'rgba(255,255,255,0.06)';
    b.fillRect(0, 360, W, 2);
    b.fillStyle = 'rgba(0,0,0,0.2)';
    b.fillRect(0, 410, W, 2);

    // fluorescent fixtures with soft pools of light
    for (const lx of [160, 430, 700, 980, 1180]) {
      b.fillStyle = '#1a2028';
      b.fillRect(lx - 78, 22, 156, 16);
      b.fillStyle = 'rgba(245,248,250,0.95)';
      b.fillRect(lx - 72, 26, 144, 8);
      const glow = b.createRadialGradient(lx, 55, 6, lx, 110, 160);
      glow.addColorStop(0, 'rgba(255,248,220,0.28)');
      glow.addColorStop(0.45, 'rgba(255,248,220,0.08)');
      glow.addColorStop(1, 'rgba(255,248,220,0)');
      b.fillStyle = glow;
      b.fillRect(lx - 170, 20, 340, 220);
    }

    // exterior windows with city-lab daylight and blinds
    for (const [wx, wy] of [[70, 168], [1000, 168]]) {
      b.fillStyle = '#161c24';
      b.fillRect(wx - 10, wy - 10, 230, 148);
      const sky = b.createLinearGradient(wx, wy, wx + 40, wy + 130);
      sky.addColorStop(0, '#6f9fc4');
      sky.addColorStop(0.35, '#a8c5da');
      sky.addColorStop(0.7, '#d5e2ec');
      sky.addColorStop(1, '#eef3f6');
      b.fillStyle = sky;
      b.fillRect(wx, wy, 210, 128);
      // distant building silhouettes
      b.fillStyle = 'rgba(40,60,80,0.22)';
      b.fillRect(wx + 20, wy + 70, 40, 58);
      b.fillRect(wx + 70, wy + 50, 28, 78);
      b.fillRect(wx + 130, wy + 62, 50, 66);
      for (let bx = 0; bx < 4; bx++) {
        for (let by = 0; by < 3; by++) {
          b.fillStyle = 'rgba(255,220,140,0.18)';
          b.fillRect(wx + 26 + bx * 9, wy + 78 + by * 12, 5, 7);
        }
      }
      // mullions + frame
      b.strokeStyle = '#2a3340';
      b.lineWidth = 4;
      b.strokeRect(wx, wy, 210, 128);
      b.beginPath();
      b.moveTo(wx + 105, wy);
      b.lineTo(wx + 105, wy + 128);
      b.moveTo(wx, wy + 64);
      b.lineTo(wx + 210, wy + 64);
      b.stroke();
      // blinds
      b.strokeStyle = 'rgba(30,40,50,0.18)';
      b.lineWidth = 1;
      for (let i = 0; i < 10; i++) {
        b.beginPath();
        b.moveTo(wx + 4, wy + 8 + i * 12);
        b.lineTo(wx + 206, wy + 8 + i * 12);
        b.stroke();
      }
      // glass sheen
      b.fillStyle = 'rgba(255,255,255,0.14)';
      b.beginPath();
      b.moveTo(wx + 6, wy + 6);
      b.lineTo(wx + 78, wy + 6);
      b.lineTo(wx + 34, wy + 120);
      b.lineTo(wx + 6, wy + 120);
      b.fill();
      // sill
      b.fillStyle = '#4a5562';
      b.fillRect(wx - 14, wy + 128, 238, 10);
      b.fillStyle = 'rgba(255,255,255,0.12)';
      b.fillRect(wx - 14, wy + 128, 238, 2);
    }

    // whiteboard with marker notes
    b.fillStyle = '#e4e9ef';
    b.fillRect(340, 170, 600, 118);
    b.strokeStyle = '#5a6572';
    b.lineWidth = 5;
    b.strokeRect(340, 170, 600, 118);
    b.fillStyle = 'rgba(50,60,70,0.4)';
    b.font = 'bold 18px sans-serif';
    b.fillText('LAB 2B  ·  SAFETY FIRST', 360, 200);
    b.fillStyle = 'rgba(50,70,90,0.28)';
    b.font = '14px sans-serif';
    b.fillText('H₂O  ·  gloves  ·  goggles  ·  no open flame', 360, 228);
    for (let line = 0; line < 3; line++) {
      b.fillStyle = 'rgba(40,50,60,0.18)';
      b.fillRect(360, 248 + line * 12, 240 + (line % 2) * 90, 3);
    }
    b.fillStyle = '#3a4450';
    b.fillRect(352, 280, 576, 10);
    for (const [mx, mc] of [[370, '#1a1a1a'], [400, '#2a6a9a'], [430, '#8a2a2a']]) {
      b.fillStyle = mc;
      b.fillRect(mx, 282, 18, 6);
    }

    // fume hood behind the duel stage
    b.fillStyle = '#2a323c';
    b.fillRect(455, 295, 370, 118);
    b.fillStyle = '#181e26';
    b.fillRect(470, 312, 340, 78);
    const sash = b.createLinearGradient(470, 312, 470, 390);
    sash.addColorStop(0, 'rgba(150,190,210,0.22)');
    sash.addColorStop(1, 'rgba(60,80,100,0.14)');
    b.fillStyle = sash;
    b.fillRect(470, 312, 340, 78);
    b.strokeStyle = 'rgba(210,220,230,0.22)';
    b.lineWidth = 2;
    b.strokeRect(470, 312, 340, 78);
    for (let v = 0; v < 6; v++) {
      b.fillStyle = 'rgba(0,0,0,0.4)';
      b.fillRect(488 + v * 52, 300, 34, 7);
    }
    // hood work lights
    b.fillStyle = 'rgba(255,240,180,0.35)';
    b.fillRect(490, 318, 40, 4);
    b.fillRect(750, 318, 40, 4);

    // wall clock + extinguisher + outlet for lived-in detail
    b.fillStyle = '#e8eef4';
    b.beginPath();
    b.arc(310, 210, 18, 0, Math.PI * 2);
    b.fill();
    b.strokeStyle = '#3a4450';
    b.lineWidth = 3;
    b.stroke();
    b.beginPath();
    b.moveTo(310, 210);
    b.lineTo(310, 198);
    b.moveTo(310, 210);
    b.lineTo(320, 214);
    b.stroke();
    b.fillStyle = '#b03028';
    b.fillRect(960, 300, 18, 52);
    b.fillStyle = '#d0d4d8';
    b.fillRect(964, 294, 10, 8);
    b.fillStyle = '#8a9098';
    b.fillRect(250, 340, 16, 22);
    b.fillStyle = '#1a2028';
    b.fillRect(253, 345, 4, 4);
    b.fillRect(259, 345, 4, 4);

    // side benches with shelves, glassware, sinks
    const liquids = ['rgba(60,160,120,0.7)', 'rgba(180,90,50,0.7)', 'rgba(70,120,190,0.7)', 'rgba(200,180,60,0.65)', 'rgba(140,70,160,0.65)'];
    for (const side of [0, 1]) {
      const x0 = side ? W - 92 : 0;
      const face = b.createLinearGradient(x0, 280, x0 + 92, 280);
      face.addColorStop(0, side ? '#1e252e' : '#2a323c');
      face.addColorStop(1, side ? '#2a323c' : '#1e252e');
      b.fillStyle = face;
      b.fillRect(x0, 280, 92, 260);
      // laminate countertop
      b.fillStyle = '#6a7582';
      b.fillRect(x0, 280, 92, 16);
      b.fillStyle = 'rgba(255,255,255,0.16)';
      b.fillRect(x0, 280, 92, 3);
      b.fillStyle = 'rgba(0,0,0,0.25)';
      b.fillRect(x0, 294, 92, 2);
      // sink
      b.fillStyle = '#3a4652';
      b.fillRect(x0 + 18, 286, 40, 8);
      b.fillStyle = '#8a98a6';
      b.fillRect(x0 + 22, 288, 32, 4);
      b.fillStyle = '#c0cad4';
      b.fillRect(x0 + 36, 282, 4, 8);
      for (let shelf = 0; shelf < 4; shelf++) {
        const sy = 330 + shelf * 46;
        b.fillStyle = '#141a22';
        b.fillRect(x0 + 10, sy, 72, 6);
        b.fillStyle = 'rgba(255,255,255,0.07)';
        b.fillRect(x0 + 10, sy, 72, 1);
        for (let n = 0; n < 4; n++) {
          const bx = x0 + 14 + n * 17;
          const tall = 12 + ((n + shelf) % 3) * 5;
          paintBottle(b, bx, sy - tall, 9 + (n % 2), tall, liquids[(n + shelf + side) % liquids.length], n % 2 ? '#d0d6dc' : '#3a3030');
        }
      }
      // lower cupboards
      b.fillStyle = '#222a34';
      b.fillRect(x0 + 8, 510, 36, 28);
      b.fillRect(x0 + 48, 510, 36, 28);
      b.strokeStyle = 'rgba(255,255,255,0.1)';
      b.strokeRect(x0 + 8, 510, 36, 28);
      b.strokeRect(x0 + 48, 510, 36, 28);
      b.fillStyle = 'rgba(210,215,220,0.35)';
      b.fillRect(x0 + 36, 520, 3, 8);
      b.fillRect(x0 + 76, 520, 3, 8);
    }

    // linoleum floor with perspective + specular wash
    const floorTop = 420;
    const floor = b.createLinearGradient(0, floorTop, 0, H);
    floor.addColorStop(0, '#4a5360');
    floor.addColorStop(0.35, '#343c48');
    floor.addColorStop(1, '#1a1f26');
    b.fillStyle = floor;
    b.fillRect(0, floorTop, W, H - floorTop);
    b.strokeStyle = 'rgba(0,0,0,0.22)';
    b.lineWidth = 1;
    for (let row = 0; row < 16; row++) {
      const t = row / 16;
      const y = floorTop + t * t * (H - floorTop);
      b.beginPath();
      b.moveTo(0, y);
      b.lineTo(W, y);
      b.stroke();
    }
    for (let col = -7; col <= 7; col++) {
      b.beginPath();
      b.moveTo(W / 2 + col * 26, floorTop);
      b.lineTo(W / 2 + col * 120, H);
      b.stroke();
    }
    // alternating tile tint for linoleum read
    for (let row = 0; row < 10; row++) {
      const t0 = row / 10;
      const t1 = (row + 1) / 10;
      const y0 = floorTop + t0 * t0 * (H - floorTop);
      const y1 = floorTop + t1 * t1 * (H - floorTop);
      if (row % 2 === 0) {
        b.fillStyle = 'rgba(255,255,255,0.03)';
        b.fillRect(0, y0, W, Math.max(1, y1 - y0));
      }
    }
    const sheen = b.createRadialGradient(W / 2, 540, 30, W / 2, 580, 460);
    sheen.addColorStop(0, 'rgba(255,255,255,0.09)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.03)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    b.fillStyle = sheen;
    b.fillRect(0, floorTop, W, H - floorTop);

    // baseboard
    b.fillStyle = '#12161c';
    b.fillRect(0, 412, W, 10);
    b.fillStyle = 'rgba(255,255,255,0.08)';
    b.fillRect(0, 412, W, 2);

    // vignette keeps the board readable without crushing the room
    const vig = b.createRadialGradient(W / 2, H * 0.42, 200, W / 2, H * 0.46, W * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.38)');
    b.fillStyle = vig;
    b.fillRect(0, 0, W, H);
  }
  ctx.drawImage(backdrop, 0, 0);
}

function shade(ctx, a = 0.72) {
  ctx.fillStyle = `rgba(5,8,15,${a})`;
  ctx.fillRect(0, 0, W, H);
}

function titleTiles(ctx, word, y, time, offset) {
  const tw = 62;
  const th = 70;
  const gap = 8;
  let x = (W - (word.length * tw + (word.length - 1) * gap)) / 2;
  [...word].forEach((ch, k) => {
    const el = ELEMENTS[ELEMENT_ORDER[(k + offset) % ELEMENT_ORDER.length]];
    const bob = Math.sin(time * 2 + (k + offset) * 0.6) * 3;
    rr(ctx, x, y + bob + 4, tw, th, 10);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fill();
    rr(ctx, x, y + bob, tw, th, 10);
    ctx.fillStyle = el.color;
    ctx.fill();
    text(ctx, String(k + offset + 1), x + 7, y + bob + 15, { size: 10, color: alpha(el.ink, 0.65) });
    text(ctx, ch, x + tw / 2, y + bob + th * 0.58, { size: 40, color: el.ink, align: 'center', baseline: 'middle' });
    x += tw + gap;
  });
}

export const MENU = ['bot', 'local', 'online', 'book', 'controls', 'howto', 'account'];
const MENU_LABEL = {
  bot: 'PLAY VS COMPUTER',
  local: '2 PLAYERS, ONE KEYBOARD',
  online: 'ONLINE · QUICK MATCH',
  book: 'RECIPE BOOK',
  controls: 'CONTROLS · REBIND',
  howto: 'HOW TO PLAY',
  account: 'ACCOUNT',
};

// Returns the clickable rectangle of every item so the mouse works too.
export function drawMenu(ctx, menu, levels, time) {
  // drifting atoms
  for (let k = 0; k < 16; k++) {
    const el = ELEMENTS[ELEMENT_ORDER[k % ELEMENT_ORDER.length]];
    const x = hash(k, 1) * W + Math.sin(time * 0.3 + k) * 30;
    const y = ((hash(k, 2) * H - time * (8 + hash(k, 3) * 14)) % (H + 80) + H + 80) % (H + 80) - 40;
    circle(ctx, x, y, 10 + hash(k, 4) * 16);
    ctx.fillStyle = alpha(el.color, 0.1);
    ctx.fill();
  }
  titleTiles(ctx, 'CHEMIST', 70, time, 0);
  titleTiles(ctx, 'CLASH', 156, time, 7);
  text(ctx, 'Mix real molecules. Win the lab.', W / 2, 272, { size: 17, color: DIM, align: 'center', weight: 400 });

  const rects = [];
  MENU.forEach((id, k) => {
    const w = 470;
    const h = 36;
    const x = (W - w) / 2;
    const y = 300 + k * 42;
    const on = menu.index === k;
    rr(ctx, x, y, w, h, 12);
    ctx.fillStyle = on ? alpha(PLAYER_COLORS[0], 0.2) : 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = on ? PLAYER_COLORS[0] : '#2a3650';
    ctx.lineWidth = on ? 2 : 1;
    ctx.stroke();
    const label = id === 'account' && menu.accountName
      ? `ACCOUNT · ${menu.accountName}`
      : MENU_LABEL[id];
    text(ctx, label, x + 22, y + h / 2 + 1, { size: 16, color: on ? '#ffffff' : INK, baseline: 'middle' });
    if (id === 'bot') {
      text(ctx, `◀  ${levels[menu.level].toUpperCase()}  ▶`, x + w - 22, y + h / 2 + 1, {
        size: 14, color: on ? PLAYER_COLORS[0] : DIM, align: 'right', baseline: 'middle',
      });
    }
    rects.push({ id, k, x, y, w, h });
  });
  text(ctx, 'W / S choose   ·   A / D difficulty   ·   ENTER select   ·   M mute', W / 2, 680, { size: 12, color: DIM, align: 'center' });
  return rects;
}

function fieldBox(ctx, label, value, x, y, w, focused, secret, time) {
  text(ctx, label, x, y, { size: 12, color: DIM, weight: 400 });
  rr(ctx, x, y + 18, w, 40, 8);
  ctx.fillStyle = focused ? 'rgba(61,139,253,0.16)' : 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.strokeStyle = focused ? PLAYER_COLORS[0] : '#2a3650';
  ctx.lineWidth = focused ? 2 : 1;
  ctx.stroke();
  const shown = secret ? '•'.repeat(value.length) : value;
  const caret = focused && Math.floor(time * 2) % 2 === 0 ? '▌' : '';
  text(ctx, (shown || '') + caret, x + 14, y + 39, { size: 16, color: '#ffffff', baseline: 'middle', weight: 400 });
  return { x, y: y + 18, w, h: 40 };
}

export function drawAccount(ctx, account, time) {
  shade(ctx, 0.55);
  rr(ctx, (W - 560) / 2, 48, 560, 580, 18);
  ctx.fillStyle = 'rgba(7, 11, 20, 0.94)';
  ctx.fill();
  ctx.strokeStyle = '#2a3650';
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, 'ACCOUNT', W / 2, 86, { size: 30, color: '#ffffff', align: 'center' });
  account.rects = [];
  const boxW = 460;
  const x = (W - boxW) / 2;
  if (account.user) {
    text(ctx, account.user.admin ? 'Admin account · Sidor is on the select screen' : 'Signed in', W / 2, 108, {
      size: 14, color: account.user.admin ? '#5ce1ff' : DIM, align: 'center', weight: 400,
    });
    text(ctx, account.user.username, W / 2, 150, { size: 22, color: PLAYER_COLORS[0], align: 'center' });
    const name = fieldBox(ctx, 'DISPLAY NAME', account.fields.name || '', x, 190, boxW, account.focus === 'name', false, time);
    account.rects.push({ id: 'name', ...name });
    text(ctx, account.elo != null ? `Ranked Elo  ${account.elo}` : 'Ranked Elo  —', W / 2, 290, {
      size: 16, color: INK, align: 'center', weight: 400,
    });
    const actions = [
      { id: 'save', label: 'SAVE NAME' },
      { id: 'logout', label: 'LOG OUT' },
    ];
    actions.forEach((action, i) => {
      const y = 330 + i * 58;
      const on = account.focus === action.id;
      rr(ctx, x, y, boxW, 46, 10);
      ctx.fillStyle = on ? alpha(PLAYER_COLORS[0], 0.2) : 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.strokeStyle = on ? PLAYER_COLORS[0] : '#2a3650';
      ctx.lineWidth = on ? 2 : 1;
      ctx.stroke();
      text(ctx, action.label, W / 2, y + 24, { size: 16, color: on ? '#ffffff' : INK, align: 'center', baseline: 'middle' });
      account.rects.push({ id: action.id, x, y, w: boxW, h: 46 });
    });
    text(ctx, '↑↓ move   ·   type a name   ·   ENTER confirm   ·   ESC back', W / 2, 660, {
      size: 12, color: DIM, align: 'center',
    });
  } else {
    text(ctx, account.mode === 'register' ? 'Create an account' : 'Sign in', W / 2, 108, {
      size: 16, color: DIM, align: 'center', weight: 400,
    });
    const modes = [
      { id: 'login', label: 'LOG IN' },
      { id: 'register', label: 'REGISTER' },
    ];
    modes.forEach((mode, i) => {
      const w = 210;
      const mx = x + i * 250;
      const on = account.mode === mode.id;
      rr(ctx, mx, 132, w, 40, 8);
      ctx.fillStyle = on ? alpha(PLAYER_COLORS[0], 0.22) : 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.strokeStyle = on ? PLAYER_COLORS[0] : '#2a3650';
      ctx.lineWidth = on ? 2 : 1;
      ctx.stroke();
      text(ctx, mode.label, mx + w / 2, 153, { size: 15, color: on ? '#ffffff' : INK, align: 'center', baseline: 'middle' });
      account.rects.push({ id: mode.id, x: mx, y: 132, w, h: 40 });
    });
    const userBox = fieldBox(ctx, 'USERNAME', account.fields.username || '', x, 196, boxW, account.focus === 'username', false, time);
    account.rects.push({ id: 'username', ...userBox });
    const passBox = fieldBox(ctx, 'PASSWORD', account.fields.password || '', x, 268, boxW, account.focus === 'password', true, time);
    account.rects.push({ id: 'password', ...passBox });
    let submitY = 360;
    if (account.mode === 'register') {
      const nameBox = fieldBox(ctx, 'DISPLAY NAME', account.fields.name || '', x, 340, boxW, account.focus === 'name', false, time);
      account.rects.push({ id: 'name', ...nameBox });
      submitY = 432;
    }
    const onSubmit = account.focus === 'submit';
    rr(ctx, x, submitY, boxW, 46, 10);
    ctx.fillStyle = onSubmit ? alpha(PLAYER_COLORS[0], 0.22) : 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = onSubmit ? PLAYER_COLORS[0] : '#2a3650';
    ctx.lineWidth = onSubmit ? 2 : 1;
    ctx.stroke();
    text(ctx, account.busy ? 'WORKING…' : (account.mode === 'register' ? 'CREATE ACCOUNT' : 'SIGN IN'), W / 2, submitY + 24, {
      size: 16, color: onSubmit ? '#ffffff' : INK, align: 'center', baseline: 'middle',
    });
    account.rects.push({ id: 'submit', x, y: submitY, w: boxW, h: 46 });
    text(ctx, 'Guest play still works. Ranked Elo is stored on the account.', W / 2, 560, {
      size: 13, color: DIM, align: 'center', weight: 400,
    });
    text(ctx, '← → log in / register   ·   ↑↓ field   ·   ENTER submit   ·   ESC back', W / 2, 660, {
      size: 12, color: DIM, align: 'center',
    });
  }
  if (account.error) {
    ctx.font = font(14);
    wrap(ctx, account.error, 520).forEach((line, i) => {
      text(ctx, line, W / 2, 600 + i * 20, { size: 14, color: '#ff8f7a', align: 'center', weight: 400 });
    });
  }
}

function keyRow(ctx, x, y, caps, label) {
  let cx = x;
  for (const cap of caps) {
    const w = Math.max(26, cap.length * 9 + 12);
    keycap(ctx, cap, cx, y, w, 24);
    cx += w + 5;
  }
  text(ctx, label, x + 150, y + 13, { size: 13, color: INK, weight: 400, baseline: 'middle' });
}

const TRUMP = RECIPES.find((r) => r.id === TRUMP_ID);
const RULES = [
  'Pick Chemistry or Physics on character select. Chemists mix atoms (H, C, N…); physicists mix quanta (e, p, γ, q, n, B, ℏ, T) into different reactions.',
  'Each scientist buffs one family and weakens another. Chemistry nuke is Andrographolide; Physics nuke is Hawking Collapse.',
  'Online rooms use the same bindings as versus the computer. Two players on one keyboard: P1 is WASD with C for the skill, and P2 is the card on the right.',
  'Each character has a unique basic skill (E, 5s) and an ultimate (R). The ultimate meter fills only from damage you deal. After 5 seconds without being hit, you regain 1 HP every 2 seconds.',
  'Online: Quick Match pairs nearby Elo (starts at 1000). Or host/join a private room code — private games do not change rating.',
  'Your hotbar always holds 5 pieces. The moment you throw one, a new one takes its place.',
  'Throw pieces into the active pot to build a formula, then confirm to react. Pots hold as many as you like.',
  'Chemistry zones are gas clouds; Physics zones are glitch fields. Walls block movement and bolts.',
  'Lab temperature matters. Burning tiles on your side speed reactions up; frost slows them down.',
  `Chemistry nuke: ${TRUMP.chem} (${TRUMP.label}). Physics nuke: Hawking Collapse (e₈p₆n₄ℏ₂).`,
];

export function drawControls(ctx, controls) {
  shade(ctx, 0.55);
  text(ctx, 'CONTROLS', W / 2, 42, { size: 28, color: '#ffffff', align: 'center' });
  text(ctx, 'Solo & online room-code bindings  ·  Enter to rebind  ·  R reset  ·  Esc back', W / 2, 72, {
    size: 12, color: DIM, align: 'center', weight: 400,
  });
  const binds = controls.binds;
  const cols = 2;
  const perCol = Math.ceil(SOLO_BIND_ROWS.length / cols);
  controls.rects = [];
  for (let i = 0; i < SOLO_BIND_ROWS.length; i++) {
    const row = SOLO_BIND_ROWS[i];
    const col = Math.floor(i / perCol);
    const ri = i % perCol;
    const x = 80 + col * 560;
    const y = 100 + ri * 34;
    const on = controls.index === i;
    const listening = controls.listening === row.id;
    rr(ctx, x, y, 520, 30, 8);
    ctx.fillStyle = listening ? alpha('#ffb23c', 0.2) : on ? alpha(PLAYER_COLORS[0], 0.18) : 'rgba(255,255,255,0.03)';
    ctx.fill();
    ctx.strokeStyle = listening ? '#ffb23c' : on ? PLAYER_COLORS[0] : '#2a3650';
    ctx.lineWidth = on || listening ? 2 : 1;
    ctx.stroke();
    text(ctx, row.label, x + 14, y + 16, { size: 14, color: INK, baseline: 'middle', weight: 400 });
    const cap = listening ? '…' : codeLabel(binds[row.id]);
    keycap(ctx, cap, x + 420, y + 4, Math.max(36, cap.length * 10 + 16), 22, { lit: listening || on });
    controls.rects.push({ i, id: row.id, x, y, w: 520, h: 30 });
  }
  if (controls.flash) {
    text(ctx, controls.flash, W / 2, H - 36, { size: 13, color: '#7dffa0', align: 'center', weight: 400 });
  }
}

function cardHeight(card) {
  return 40 + card.rows.length * 26 + (card.note ? 22 : 14);
}

export function drawHowTo(ctx, scroll = { y: 0 }) {
  shade(ctx, 0.55);
  text(ctx, 'HOW TO PLAY', W / 2, 36, { size: 28, color: '#ffffff', align: 'center' });
  const cards = [
    {
      x: 56, title: 'VS COMPUTER', color: PLAYER_COLORS[0],
      rows: [
        [['↑', '←', '↓', '→'], 'Move one tile'],
        [['A', '…', 'G'], 'Throw that hotbar atom into the active pot'],
        [['Q'], 'Select pot A'],
        [['W'], 'Select pot B'],
        [['E'], 'Character skill (5s cooldown)'],
        [['R'], 'Ultimate (fills from damage dealt)'],
        [['C'], 'Confirm reaction (domain fire while your ult is up)'],
        [['C'], 'Confirm reaction'],
        [['V'], 'Empty the active pot'],
        [['SPACE'], 'Fire bolt (2 dmg)'],
        [['SHIFT'], 'Refresh hotbar (new atoms)'],
      ],
    },
    {
      x: 650, title: '2 PLAYERS (P2)', color: PLAYER_COLORS[1],
      rows: [
        [['I', 'J', 'K', 'L'], 'Move (arrows also work)'],
        [['6', '…', '0'], 'Throw that hotbar atom into the active pot'],
        [['U'], 'Switch pot'],
        [['O'], 'Confirm reaction'],
        [[','], 'Empty the active pot'],
        [['.'], 'Character skill (5s cooldown)'],
      ],
      note: 'P1: WASD, Q toggle, E, X, C skill.',
    },
  ];
  const view = { x: 40, y: 64, w: W - 80, h: H - 64 - 32 };
  ctx.font = font(15, 400);
  const ruleLines = RULES.map((rule) => wrap(ctx, rule, view.w - 90));
  const cardsH = Math.max(...cards.map(cardHeight));
  let contentH = cardsH + 18;
  for (const lines of ruleLines) contentH += lines.length * 22 + 12;
  const offset = useScroll(scroll, contentH, view.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.x, view.y, view.w - 18, view.h);
  ctx.clip();
  ctx.translate(0, view.y - offset);
  for (const c of cards) {
    const h = cardHeight(c);
    rr(ctx, c.x, 0, 540, h, 14);
    ctx.fillStyle = 'rgba(13,20,36,0.94)';
    ctx.fill();
    ctx.strokeStyle = alpha(c.color, 0.5);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    text(ctx, c.title, c.x + 22, 22, { size: 16, color: c.color });
    c.rows.forEach((row, i) => keyRow(ctx, c.x + 22, 36 + i * 26, row[0], row[1]));
    if (c.note) text(ctx, c.note, c.x + 22, 36 + c.rows.length * 26 + 4, { size: 11, color: DIM, weight: 400 });
  }
  let y = cardsH + 22;
  ruleLines.forEach((lines) => {
    circle(ctx, 56, y - 5, 3.5);
    ctx.fillStyle = PLAYER_COLORS[0];
    ctx.fill();
    for (const line of lines) {
      text(ctx, line, 72, y, { size: 15, color: INK, weight: 400 });
      y += 22;
    }
    y += 12;
  });
  ctx.restore();
  paintScrollbar(ctx, view.x + view.w - 12, view.y, 10, view.h, scroll);
  const hint = scroll.max > 0
    ? 'Wheel or ↑↓ to scroll   ·   TAB opens the recipe book   ·   ESC back'
    : 'TAB opens the recipe book at any time   ·   ESC back';
  text(ctx, hint, W / 2, H - 16, { size: 12, color: DIM, align: 'center' });
}

export function bookPagesFor(packId = DEFAULT_PACK_ID) {
  const pack = getPack(packId);
  const recipes = pack.recipes;
  const zoneTitle = pack.id === 'physics'
    ? 'GLITCHES, WALLS, SHIELDS, HEALS AND THE HAWKING NUKE'
    : 'CLOUDS, WALLS, SHIELDS, HEALS AND THE ANDRO NUKE';
  return [
    { title: 'ATTACKS', recipes: recipes.filter((r) => r.tag === 'attack') },
    { title: zoneTitle, recipes: recipes.filter((r) => r.tag !== 'attack') },
  ];
}

/** @deprecated prefer bookPagesFor(packId); kept for menu-book length */
export const BOOK_PAGES = bookPagesFor(DEFAULT_PACK_ID).length;

export function drawBook(ctx, pageIndex, packId = DEFAULT_PACK_ID, scroll = { y: 0 }) {
  const pages = bookPagesFor(packId);
  const page = pages[pageIndex % pages.length];
  const pack = getPack(packId);
  shade(ctx, 0.92);
  text(ctx, 'RECIPE BOOK', 45, 36, { size: 26, color: '#ffffff' });
  text(ctx, `${pack.name} · ${page.title}   ·   page ${(pageIndex % pages.length) + 1} of ${pages.length}`, 45, 58, {
    size: 12, color: PLAYER_COLORS[0],
  });
  const view = { x: 28, y: 74, w: W - 48, h: H - 74 - 28 };
  const cw = 390;
  const ch = 96;
  const rows = Math.ceil(page.recipes.length / 3) || 1;
  const contentH = rows * (ch + 9);
  const offset = useScroll(scroll, contentH, view.h);
  const nav = scroll.max > 0
    ? 'Wheel or ↑↓ scroll   ·   A / D page   ·   Q / W pack   ·   TAB / ESC close'
    : 'A / D page   ·   Q chemistry / W physics   ·   TAB / ESC close';
  text(ctx, nav, W - 36, 36, { size: 12, color: DIM, align: 'right' });
  text(ctx, 'Times are at normal lab temperature', W - 36, 58, { size: 12, color: DIM, align: 'right', weight: 400 });
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.x, view.y, view.w - 16, view.h);
  ctx.clip();
  ctx.translate(0, view.y - offset);
  page.recipes.forEach((r, n) => {
    const x = 36 + (n % 3) * (cw + 10);
    const y = Math.floor(n / 3) * (ch + 9);
    const nuke = r.tag === 'nuke';
    rr(ctx, x, y, cw, ch, 10);
    ctx.fillStyle = nuke ? 'rgba(52,42,14,0.96)' : 'rgba(19,29,50,0.96)';
    ctx.fill();
    ctx.strokeStyle = nuke ? TAG_COLOR.nuke : '#2a3650';
    ctx.lineWidth = nuke ? 2 : 1;
    ctx.stroke();
    formula(ctx, r.parts, x + 12, y + 32, r.parts.length > 3 ? 15 : 20, { tokens: pack.tokens });
    text(ctx, r.chem, x + 12, y + 52, { size: 11, color: DIM, weight: 400 });
    text(ctx, r.time ? `${r.time.toFixed(1)} s` : 'instant', x + 12, y + 72, { size: 12, color: r.time ? '#ffd27a' : '#9fe8ff' });
    text(ctx, `${r.atoms} atoms`, x + 12, y + 87, { size: 10, color: DIM, weight: 400 });
    text(ctx, r.name, x + 128, y + 26, { size: 15, color: '#ffffff' });
    text(ctx, `${r.tag.toUpperCase()} · ${AIM_LABEL[r.aim]}`, x + cw - 12, y + 25, { size: 10, color: TAG_COLOR[r.tag], align: 'right' });
    ctx.font = font(12.5, 400);
    wrap(ctx, r.desc, cw - 142).slice(0, 4).forEach((line, k) => {
      text(ctx, line, x + 128, y + 46 + k * 15, { size: 12.5, color: '#c5d2e6', weight: 400 });
    });
  });
  ctx.restore();
  paintScrollbar(ctx, view.x + view.w - 10, view.y, 10, view.h, scroll);
}

export function drawCountdown(ctx, game) {
  const cy = (FIELD_Y + FIELD_BOTTOM) / 2;
  if (game.phase === 'countdown') {
    const n = Math.ceil(game.countdown);
    const k = game.countdown - Math.floor(game.countdown);
    ctx.globalAlpha = Math.min(1, k * 2.5);
    text(ctx, String(n), W / 2, cy, { size: 110 + k * 50, color: '#ffffff', align: 'center', baseline: 'middle' });
    ctx.globalAlpha = 1;
  } else if (game.phase === 'playing' && game.time < 0.7) {
    ctx.globalAlpha = 1 - game.time / 0.7;
    text(ctx, 'REACT!', W / 2, cy, { size: 96 + game.time * 60, color: '#ffe169', align: 'center', baseline: 'middle' });
    ctx.globalAlpha = 1;
  }
}

function dialog(ctx, title, color, lines) {
  shade(ctx, 0.6);
  const w = 520;
  const h = 130 + lines.length * 30;
  const x = (W - w) / 2;
  const y = (H - h) / 2 - 20;
  rr(ctx, x, y, w, h, 16);
  ctx.fillStyle = 'rgba(13,20,36,0.97)';
  ctx.fill();
  ctx.strokeStyle = alpha(color, 0.7);
  ctx.lineWidth = 2;
  ctx.stroke();
  text(ctx, title, W / 2, y + 64, { size: 38, color, align: 'center' });
  // Keycaps are right-aligned against one column so the labels line up.
  const capW = (cap) => Math.max(26, cap.length * 9 + 14);
  const colW = Math.max(...lines.map(([cap]) => capW(cap)));
  const left = W / 2 - (colW + 12 + 110) / 2;
  lines.forEach(([cap, label], k) => {
    const ly = y + 100 + k * 30;
    keycap(ctx, cap, left + colW - capW(cap), ly, capW(cap), 22);
    text(ctx, label, left + colW + 12, ly + 12, { size: 14, color: INK, weight: 400, baseline: 'middle' });
  });
}


export function drawSelect(ctx, select, time) {
  shade(ctx, 0.55);
  const who = select.picking;
  const online = select.mode === 'online';
  const title = online
    ? 'CHOOSE YOUR SCIENTIST'
    : who === 0 ? 'CHOOSE YOUR SCIENTIST' : (select.mode === 'bot' ? 'COMPUTER PICKS…' : 'PLAYER 2 — CHOOSE');
  text(ctx, title, W / 2, 40, { size: 26, color: '#ffffff', align: 'center' });
  const sub = online
    ? (select.onlineRole === 'host' ? 'Online host' : 'Online join')
    : select.mode === 'bot' ? 'Play vs computer' : 'Local two players';
  text(ctx, sub, W / 2, 68, { size: 13, color: DIM, align: 'center', weight: 400 });

  const roster = listSelectable();
  const c = roster[select.cursor] || roster[0];
  if (!c) return;
  drawPortrait(ctx, c, W / 2, 190, 150, time);
  text(ctx, c.name, W / 2, 290, { size: 30, color: c.accent, align: 'center' });
  text(ctx, c.title, W / 2, 318, { size: 14, color: INK, align: 'center', weight: 400 });
  text(ctx, c.blurb, W / 2, 340, { size: 13, color: DIM, align: 'center', weight: 400 });
  const packLabel = c.admin ? 'ADMIN' : c.pack === 'physics' ? 'PHYSICS' : 'CHEMISTRY';
  const packColor = c.admin ? '#5ce1ff' : c.pack === 'physics' ? '#9ad0ff' : '#9be33c';
  text(ctx, packLabel, W / 2, 360, {
    size: 11, color: packColor, align: 'center', weight: 400,
  });

  const cell = 88;
  const admin = isAdminUnlocked();
  const rows = [
    { label: 'CHEMISTRY', color: '#9be33c', list: CHARACTERS, y: admin ? 372 : 390 },
    { label: 'PHYSICS', color: '#9ad0ff', list: PHYSICS_CHARACTERS, y: admin ? 480 : 520 },
  ];
  if (admin) {
    rows.push({ label: 'ADMIN', color: '#5ce1ff', list: [ADMIN_CHARACTER], y: 588 });
  }
  select.rects = [];
  rows.forEach((row) => {
    text(ctx, row.label, W / 2, row.y - 8, { size: 11, color: row.color, align: 'center', weight: 400 });
    const stripW = row.list.length * cell;
    const sx = (W - stripW) / 2;
    row.list.forEach((ch, k) => {
      const i = roster.findIndex((x) => x.id === ch.id);
      const on = i === select.cursor;
      const x = sx + k * cell;
      const y = row.y;
      rr(ctx, x, y, cell - 10, 68, 10);
      ctx.fillStyle = on ? alpha(ch.accent, 0.25) : 'rgba(255,255,255,0.04)';
      ctx.fill();
      ctx.strokeStyle = on ? ch.accent : '#2a3650';
      ctx.lineWidth = on ? 2.5 : 1;
      ctx.stroke();
      drawPortrait(ctx, ch, x + (cell - 10) / 2, y + 34, 54, time);
      text(ctx, ch.name, x + (cell - 10) / 2, y + 84, {
        size: 11, color: on ? '#ffffff' : DIM, align: 'center',
      });
      select.rects.push({ i, x, y, w: cell - 10, h: 92 });
    });
  });

  const footY = admin ? 678 : 650;
  if (select.picks[0]) {
    text(ctx, `P1: ${getCharacter(select.picks[0]).name}`, 40, footY, { size: 14, color: PLAYER_COLORS[0] });
  }
  if (select.picks[1]) {
    text(ctx, `P2: ${getCharacter(select.picks[1]).name}`, W - 40, footY, { size: 14, color: PLAYER_COLORS[1], align: 'right' });
  }
  text(ctx, 'A / D browse   ·   W / S rows   ·   ENTER lock in   ·   ESC back', W / 2, admin ? 702 : 690, {
    size: 12, color: DIM, align: 'center',
  });
}

export function drawOnlineGate(ctx, online) {
  shade(ctx, 0.55);
  text(ctx, 'ONLINE DUEL', W / 2, 70, { size: 34, color: '#ffffff', align: 'center' });
  text(ctx, 'Ranked quick match · private rooms · Elo starts at 1000', W / 2, 108, {
    size: 14, color: DIM, align: 'center', weight: 400,
  });
  if (online.netLabel) {
    text(ctx, online.netLabel, W / 2, 136, { size: 13, color: online.netOk ? '#7dffa0' : '#ffb23c', align: 'center', weight: 400 });
  }
  if (online.elo != null) {
    text(ctx, `Your Elo  ${online.elo}`, W / 2, 162, {
      size: 18, color: PLAYER_COLORS[0], align: 'center',
    });
  }
  const items = [
    { id: 'queue', label: 'QUICK MATCH (ELO)' },
    { id: 'host', label: 'HOST A ROOM' },
    { id: 'join', label: 'JOIN WITH CODE' },
  ];
  online.rects = [];
  items.forEach((it, k) => {
    const w = 420;
    const h = 52;
    const x = (W - w) / 2;
    const y = 196 + k * 68;
    const on = online.index === k;
    rr(ctx, x, y, w, h, 12);
    ctx.fillStyle = on ? alpha(PLAYER_COLORS[0], 0.2) : 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = on ? PLAYER_COLORS[0] : '#2a3650';
    ctx.lineWidth = on ? 2 : 1;
    ctx.stroke();
    text(ctx, it.label, W / 2, y + h / 2 + 1, { size: 17, color: on ? '#ffffff' : INK, align: 'center', baseline: 'middle' });
    online.rects.push({ id: it.id, k, x, y, w, h });
  });
  if (online.hint) {
    ctx.font = font(13);
    wrap(ctx, online.hint, 560).forEach((line, i) => {
      text(ctx, line, W / 2, 430 + i * 22, { size: 13, color: DIM, align: 'center', weight: 400 });
    });
  }
  if (online.error) {
    ctx.font = font(14);
    wrap(ctx, online.error, 600).forEach((line, i) => {
      text(ctx, line, W / 2, 520 + i * 22, { size: 14, color: '#ff8f7a', align: 'center', weight: 400 });
    });
  }
  text(ctx, 'W / S choose   ·   ENTER   ·   ESC back', W / 2, 640, { size: 12, color: DIM, align: 'center' });
}

export function drawOnlineQueue(ctx, online, time) {
  shade(ctx, 0.55);
  text(ctx, 'QUICK MATCH', W / 2, 90, { size: 32, color: '#ffffff', align: 'center' });
  const pack = online.packId === 'physics' ? 'PHYSICS' : 'CHEMISTRY';
  const packColor = online.packId === 'physics' ? '#9ad0ff' : '#9be33c';
  text(ctx, `Science  ${pack}`, W / 2, 140, { size: 16, color: packColor, align: 'center' });
  text(ctx, 'A / D change science before searching', W / 2, 168, {
    size: 12, color: DIM, align: 'center', weight: 400,
  });

  const dots = '.'.repeat(1 + (Math.floor(time * 2) % 3));
  if (online.searching) {
    text(ctx, `Searching${dots}`, W / 2, 260, { size: 28, color: PLAYER_COLORS[0], align: 'center' });
    text(ctx, `Elo ${online.elo ?? '—'}   ·   range ±${online.range ?? 100}   ·   ${online.waiting || 1} in queue`, W / 2, 310, {
      size: 15, color: INK, align: 'center', weight: 400,
    });
    if (online.opponent) {
      text(ctx, `Matched vs ${online.opponent.name} (${online.opponent.elo})`, W / 2, 360, {
        size: 16, color: '#7dffa0', align: 'center',
      });
    }
  } else {
    text(ctx, 'Press ENTER to search', W / 2, 270, { size: 22, color: INK, align: 'center' });
    if (online.elo != null) {
      text(ctx, `Your Elo  ${online.elo}`, W / 2, 320, { size: 18, color: PLAYER_COLORS[0], align: 'center' });
    }
  }
  if (online.error) {
    text(ctx, online.error, W / 2, 420, { size: 14, color: '#ff8f7a', align: 'center', weight: 400 });
  }
  if (online.status) {
    text(ctx, online.status, W / 2, 460, { size: 14, color: INK, align: 'center', weight: 400 });
  }
  text(ctx, 'ESC cancel', W / 2, 640, { size: 12, color: DIM, align: 'center' });
}

export function drawOnlineJoin(ctx, online) {
  shade(ctx, 0.55);
  text(ctx, 'ENTER ROOM CODE', W / 2, 120, { size: 30, color: '#ffffff', align: 'center' });
  const code = (online.code || '').padEnd(4, '_');
  text(ctx, code.split('').join('  '), W / 2, 260, { size: 56, color: PLAYER_COLORS[0], align: 'center' });
  text(ctx, 'Type 4 characters   ·   ENTER join   ·   BACKSPACE erase   ·   ESC back', W / 2, 360, {
    size: 13, color: DIM, align: 'center', weight: 400,
  });
  if (online.error) {
    text(ctx, online.error, W / 2, 420, { size: 14, color: '#ff8f7a', align: 'center', weight: 400 });
  }
  if (online.status) {
    text(ctx, online.status, W / 2, 460, { size: 14, color: INK, align: 'center', weight: 400 });
  }
}

export function drawOnlineLobby(ctx, online) {
  shade(ctx, 0.55);
  const ranked = !!online.ranked;
  text(ctx, ranked ? 'RANKED LOBBY' : 'ROOM LOBBY', W / 2, 70, { size: 30, color: '#ffffff', align: 'center' });
  text(ctx, ranked ? 'Elo match — both lock in a scientist' : 'Share this code with your opponent', W / 2, 108, {
    size: 14, color: DIM, align: 'center', weight: 400,
  });
  text(ctx, online.code || '----', W / 2, 190, { size: 64, color: PLAYER_COLORS[0], align: 'center' });

  const seats = online.seats || [null, null];
  for (let i = 0; i < 2; i++) {
    const seat = seats[i];
    const x = i === 0 ? W / 2 - 260 : W / 2 + 40;
    const y = 280;
    rr(ctx, x, y, 220, 160, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.strokeStyle = PLAYER_COLORS[i];
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, ranked ? `PLAYER ${i + 1}` : (i === 0 ? 'HOST' : 'GUEST'), x + 110, y + 28, {
      size: 12, color: DIM, align: 'center',
    });
    if (seat) {
      const ch = seat.characterId ? getCharacter(seat.characterId) : null;
      text(ctx, seat.name || ch?.name || 'Player', x + 110, y + 64, {
        size: 20, color: PLAYER_COLORS[i], align: 'center',
      });
      if (seat.elo != null) {
        text(ctx, `Elo ${seat.elo}`, x + 110, y + 90, {
          size: 13, color: INK, align: 'center', weight: 400,
        });
      }
      text(ctx, ch ? ch.title : 'Picking…', x + 110, y + 112, {
        size: 13, color: INK, align: 'center', weight: 400,
      });
      text(ctx, seat.ready ? 'READY' : 'NOT READY', x + 110, y + 138, {
        size: 14, color: seat.ready ? '#7dffa0' : '#ffb23c', align: 'center',
      });
    } else {
      text(ctx, 'Waiting…', x + 110, y + 90, { size: 18, color: DIM, align: 'center' });
    }
  }

  if (online.status) {
    text(ctx, online.status, W / 2, 500, { size: 15, color: INK, align: 'center', weight: 400 });
  }
  if (online.error) {
    text(ctx, online.error, W / 2, 540, { size: 14, color: '#ff8f7a', align: 'center', weight: 400 });
  }
  text(ctx, 'ENTER pick chemist   ·   match starts when both are READY   ·   ESC leave', W / 2, 640, {
    size: 12, color: DIM, align: 'center',
  });
}

export function drawPause(ctx) {
  dialog(ctx, 'PAUSED', '#ffffff', [['ESC', 'Resume'], ['TAB', 'Recipe book'], ['R', 'Restart match'], ['BACKSPACE', 'Quit to menu']]);
}

export function drawResult(ctx, game, eloResult = null, localPlayerId = null) {
  const draw = game.winner === -1;
  const title = draw ? 'DOUBLE KNOCKOUT' : `${game.players[game.winner].name.toUpperCase()} ${game.players[game.winner].name === 'You' ? 'WIN' : 'WINS'}!`;
  const color = draw ? '#ffffff' : playerColor(game.winner);
  dialog(ctx, title, color, [['ENTER', 'Rematch'], ['ESC', 'Back to menu']]);
  if (eloResult?.players?.length) {
    const mine = localPlayerId
      ? eloResult.players.find((p) => p.playerId === localPlayerId)
      : eloResult.players[0];
    if (mine) {
      const sign = mine.delta > 0 ? `+${mine.delta}` : `${mine.delta}`;
      text(ctx, `Elo ${mine.before} → ${mine.elo}  (${sign})`, W / 2, H / 2 + 120, {
        size: 16, color: mine.delta >= 0 ? '#7dffa0' : '#ff8f7a', align: 'center',
      });
    }
  }
}
