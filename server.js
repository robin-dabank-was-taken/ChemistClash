// Static file server + WebSocket room host for local online play (`/net`).
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './src/net/room.js';
import { Matchmaker } from './src/net/matchmaker.js';
import { makeRoomCode, normalizeCode, isValidCode } from './src/net/config.js';
import { bearer, createAccounts } from './src/net/accounts.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5173;
const ELO_PATH = join(ROOT, '.data', 'elo.json');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const rooms = new Map();
let eloStore = {};
const accounts = createAccounts(join(ROOT, '.data', 'accounts.json'));

function loadEloFile() {
  try {
    if (existsSync(ELO_PATH)) {
      eloStore = JSON.parse(readFileSync(ELO_PATH, 'utf8')) || {};
    }
  } catch {
    eloStore = {};
  }
}

async function saveEloFile() {
  try {
    await mkdir(join(ROOT, '.data'), { recursive: true });
    await writeFile(ELO_PATH, JSON.stringify(eloStore), 'utf8');
  } catch {
    /* ignore disk errors in local dev */
  }
}

loadEloFile();

const matchmaker = new Matchmaker({
  load: (key) => eloStore[key],
  save: async (key, value) => {
    eloStore[key] = value;
    await saveEloFile();
  },
  createCode: () => {
    let code = makeRoomCode();
    while (rooms.has(code)) code = makeRoomCode();
    getRoom(code); // pre-create so both clients land in the same room
    return code;
  },
});

function getRoom(code) {
  const c = normalizeCode(code);
  if (!isValidCode(c)) return null;
  let room = rooms.get(c);
  if (!room) {
    room = new Room(c, {
      onEmpty: () => { rooms.delete(c); },
      reportRankedResult: (payload) => matchmaker.handleResultRequest(payload),
      identify: (token) => accounts.me(token),
    });
    rooms.set(c, room);
  }
  return room;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (chunk) => {
      n += chunk.length;
      if (n > 100_000) {
        reject(Object.assign(new Error('Body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(Object.assign(new Error('Expected JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

async function handleAccount(req, res, url) {
  const token = bearer(req);
  if (url.pathname === '/api/me' && req.method === 'GET') {
    const user = accounts.me(token);
    if (!user) return sendJson(res, 401, { error: 'Sign in again.' });
    return sendJson(res, 200, { user });
  }
  if (url.pathname === '/api/me' && req.method === 'POST') {
    const body = await readBody(req);
    const user = await accounts.rename(token, body.name);
    return sendJson(res, 200, { user });
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') {
    await accounts.logout(token);
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === '/api/register' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await accounts.register(body));
  }
  if (url.pathname === '/api/login' && req.method === 'POST') {
    const body = await readBody(req);
    return sendJson(res, 200, await accounts.login(body));
  }
  return sendJson(res, 404, { error: 'Not found.' });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      try {
        await handleAccount(req, res, url);
      } catch (err) {
        const status = err.status || 500;
        if (!res.headersSent) {
          sendJson(res, status, { error: status === 500 ? 'Account server error.' : err.message });
        }
      }
      return;
    }
    if (url.pathname === '/net/create' && req.method === 'POST') {
      let code = makeRoomCode();
      while (rooms.has(code)) code = makeRoomCode();
      getRoom(code);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code }));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/net') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

let nextId = 1;
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const conn = {
    id: String(nextId++),
    send: (data) => {
      if (ws.readyState === 1) ws.send(data);
    },
    close: () => ws.close(),
  };

  if (url.searchParams.get('queue') === '1') {
    matchmaker.onConnect(conn);
    ws.on('message', (buf) => { void matchmaker.onMessage(conn, buf.toString()); });
    ws.on('close', () => matchmaker.onClose(conn));
    return;
  }

  let code = normalizeCode(url.searchParams.get('code') || '');
  if (!isValidCode(code)) {
    code = makeRoomCode();
    while (rooms.has(code)) code = makeRoomCode();
  }
  const room = getRoom(code);
  room.onConnect(conn);
  ws.on('message', (buf) => room.onMessage(conn, buf.toString()));
  ws.on('close', () => room.onClose(conn));
});

await accounts.load();
// The admin account is seeded from ADMIN_PASSWORD at startup. No password lives in the code.
if (process.env.ADMIN_PASSWORD) {
  await accounts.ensureAdmin({
    username: 'admin',
    password: process.env.ADMIN_PASSWORD,
    name: 'Admin',
  });
} else {
  console.log('ADMIN_PASSWORD is not set; the admin account is disabled.');
}

server.listen(PORT, () => {
  console.log(`Chemist Clash is running at http://localhost:${PORT}`);
  console.log(`Online rooms: ws://localhost:${PORT}/net?code=ABCD`);
  console.log(`Ranked queue: ws://localhost:${PORT}/net?queue=1`);
});
