// PartyServer (Cloudflare Durable Objects) — rooms, ranked matchmaker, and accounts.
// Deploy: npx wrangler login && npx wrangler secret put ADMIN_PASSWORD && npx wrangler deploy
import { DurableObject } from 'cloudflare:workers';
import { routePartykitRequest, Server } from 'partyserver';
import { Room } from '../src/net/room.js';
import { Matchmaker } from '../src/net/matchmaker.js';
import { makeRoomCode, normalizeCode } from '../src/net/config.js';
import { bearerValue, createAccounts } from '../src/net/accounts.js';
import { accountRoute, badRequest } from '../src/net/accountApi.js';

// Browsers allowed to call the account API (it uses bearer tokens, not cookies).
const ALLOWED_ORIGINS = new Set(['https://robin-dabank-was-taken.github.io']);
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const headers = { Vary: 'Origin' };
  if (ALLOWED_ORIGINS.has(origin) || LOCAL_ORIGIN.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

// One global Durable Object owns every account, so logins, sessions and the lockout
// counter are all in one place. Hashing runs here, not in the 10 ms-CPU edge Worker.
export class ChemistAccounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.accounts = createAccounts({
        read: () => ctx.storage.get('data'),
        write: (data) => ctx.storage.put('data', data),
      });
      await this.accounts.load();
      if (env.ADMIN_PASSWORD) {
        await this.accounts.ensureAdmin({ username: 'admin', password: env.ADMIN_PASSWORD, name: 'Admin' });
      }
    });
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const reply = await accountRoute(this.accounts, {
      method: request.method,
      path: url.pathname,
      token: bearerValue(request.headers.get('Authorization')),
      readBody: async () => {
        const text = await request.text();
        if (text.length > 100_000) throw badRequest('Body too large.', 413);
        if (!text) return {};
        try { return JSON.parse(text); } catch { throw badRequest('Expected JSON.'); }
      },
    });
    return Response.json(reply.body, { status: reply.status, headers: { 'Cache-Control': 'no-store' } });
  }
}

async function handleApi(request, env) {
  const cors = corsHeaders(request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const stub = env.Accounts.get(env.Accounts.idFromName('global'));
  const res = await stub.fetch(request);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

export class ChemistRoom extends Server {
  ensureMatch() {
    if (this.match) return this.match;
    const code = normalizeCode(this.name) || this.name;
    this.match = new Room(code, {
      onEmpty: () => {},
      reportRankedResult: (payload) => this.reportRanked(payload),
      identify: (token) => this.identify(token),
    });
    return this.match;
  }

  // Who owns this sign-in token? Asks the accounts object; null for guests.
  async identify(token) {
    if (!token || !this.env.Accounts) return null;
    try {
      const stub = this.env.Accounts.get(this.env.Accounts.idFromName('global'));
      const res = await stub.fetch('https://accounts/api/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      return (await res.json()).user || null;
    } catch {
      return null;
    }
  }

  async reportRanked(payload) {
    try {
      const id = this.env.Matchmaker.idFromName('global');
      const stub = this.env.Matchmaker.get(id);
      const res = await stub.fetch('https://matchmaker/result', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  wrap(conn) {
    return {
      id: conn.id,
      send: (data) => conn.send(data),
      close: () => conn.close(),
    };
  }

  onConnect(conn) {
    this.ensureMatch().onConnect(this.wrap(conn));
  }

  onMessage(conn, message) {
    this.ensureMatch().onMessage(this.wrap(conn), message);
  }

  onClose(conn) {
    this.match?.onClose(this.wrap(conn));
  }
}

export class ChemistMatchmaker extends Server {
  ensure() {
    if (this.mm) return this.mm;
    this.mm = new Matchmaker({
      load: (key) => this.ctx.storage.get(key),
      save: (key, value) => this.ctx.storage.put(key, value),
      createCode: () => makeRoomCode(),
      schedule: (delayMs) => {
        void this.ctx.storage.setAlarm(Date.now() + delayMs);
      },
    });
    return this.mm;
  }

  wrap(conn) {
    return {
      id: conn.id,
      send: (data) => conn.send(data),
      close: () => conn.close(),
    };
  }

  onConnect(conn) {
    this.ensure().onConnect(this.wrap(conn));
  }

  onMessage(conn, message) {
    void this.ensure().onMessage(this.wrap(conn), message);
  }

  onClose(conn) {
    this.ensure().onClose(this.wrap(conn));
  }

  // PartyServer owns DurableObject.alarm — use onAlarm(), not alarm().
  async onAlarm() {
    await this.ensure().tick();
  }

  async onRequest(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname.endsWith('/result')) {
      const body = await request.json().catch(() => ({}));
      const update = await this.ensure().handleResultRequest(body);
      return Response.json(update || {});
    }
    return new Response('Chemist Clash matchmaker', { status: 200 });
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) return handleApi(request, env);
    return (
      (await routePartykitRequest(request, env))
      || new Response('Chemist Clash multiplayer worker', { status: 200 })
    );
  },
};
