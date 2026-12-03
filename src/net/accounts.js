// Account store. Passwords are scrypt hashes; sessions are random tokens stored only
// as a hash. The browser keeps the raw token.
//
// Storage is injected: `{ read(): Promise<object|null>, write(data): Promise<void> }`.
// Node uses a file (accountsFile.js) and the Cloudflare Worker uses Durable Object storage,
// so this module only needs `node:crypto`.
import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';

const USER_RE = /^[a-z0-9_]{3,16}$/;
const NAME_RE = /^[A-Za-z0-9 _.-]{1,18}$/;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const FAIL_WINDOW_MS = 60 * 1000;
const FAIL_LIMIT = 8;

function sha256(s) {
  return createHash('sha256').update(s).digest('hex');
}

function hashPassword(password, salt, N) {
  return scryptSync(password, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function publicUser(user) {
  return {
    username: user.username,
    name: user.name,
    playerId: user.playerId,
    created: user.created,
    admin: !!user.admin,
  };
}

function needPassword(password) {
  const pass = String(password || '');
  if (pass.length < 8 || pass.length > 64) {
    const err = new Error('Password must be 8–64 characters.');
    err.status = 400;
    throw err;
  }
  return pass;
}

export function createAccounts(storage, { scryptN = 16384, now = () => Date.now() } = {}) {
  const users = new Map();
  const sessions = new Map(); // tokenHash -> { username, expires }
  const fails = new Map(); // username -> { n, at }
  let dummy = null;

  function dummyHash() {
    if (!dummy) dummy = hashPassword('dummy-password', randomBytes(16), scryptN);
    return dummy;
  }

  function keyOf(username) {
    return String(username || '').trim().toLowerCase();
  }

  async function load() {
    const data = (await storage.read()) || {};
    users.clear();
    sessions.clear();
    for (const user of data.users || []) users.set(keyOf(user.username), user);
    for (const s of data.sessions || []) sessions.set(s.hash, { username: s.username, expires: s.expires });
  }

  async function save() {
    const t = now();
    for (const [hash, s] of sessions) if (s.expires <= t) sessions.delete(hash);
    await storage.write({
      users: [...users.values()],
      sessions: [...sessions.entries()].map(([hash, s]) => ({ hash, username: s.username, expires: s.expires })),
    });
  }

  function checkPassword(user, password) {
    const salt = Buffer.from(user.salt, 'base64');
    const expect = Buffer.from(user.hash, 'base64');
    const got = hashPassword(password, salt, scryptN);
    dummyHash();
    if (got.length !== expect.length) return false;
    return timingSafeEqual(got, expect);
  }

  function noteFail(key) {
    const t = now();
    const row = fails.get(key);
    if (!row || t - row.at > FAIL_WINDOW_MS) fails.set(key, { n: 1, at: t });
    else row.n += 1;
  }

  function locked(key) {
    const row = fails.get(key);
    return !!row && now() - row.at <= FAIL_WINDOW_MS && row.n >= FAIL_LIMIT;
  }

  function cleanName(name, fallback) {
    const clean = String(name || '').trim().slice(0, 18);
    if (!clean) return fallback;
    if (!NAME_RE.test(clean)) {
      const err = new Error('Display name can use letters, numbers, spaces, and ._-');
      err.status = 400;
      throw err;
    }
    return clean;
  }

  function userFromToken(token) {
    if (!token) return null;
    const row = sessions.get(sha256(token));
    if (!row) return null;
    if (row.expires <= now()) {
      sessions.delete(sha256(token));
      return null;
    }
    return users.get(keyOf(row.username)) || null;
  }

  return {
    load,
    async register({ username, password, name }) {
      const key = keyOf(username);
      if (!USER_RE.test(key)) {
        const err = new Error('Username must be 3–16 letters, numbers, or underscores.');
        err.status = 400;
        throw err;
      }
      const pass = needPassword(password);
      if (users.has(key)) {
        const err = new Error('That username is taken.');
        err.status = 409;
        throw err;
      }
      const display = cleanName(name, key);
      const salt = randomBytes(16);
      const user = {
        username: key,
        name: display,
        playerId: randomUUID(),
        salt: salt.toString('base64'),
        hash: hashPassword(pass, salt, scryptN).toString('base64'),
        created: now(),
      };
      users.set(key, user);
      const token = this.issue(user);
      await save();
      return { token, user: publicUser(user) };
    },
    issue(user) {
      const token = randomBytes(32).toString('hex');
      sessions.set(sha256(token), { username: user.username, expires: now() + SESSION_MS });
      return token;
    },
    async login({ username, password }) {
      const key = keyOf(username);
      if (locked(key)) {
        const err = new Error('Too many tries. Wait a minute and try again.');
        err.status = 429;
        throw err;
      }
      const user = users.get(key);
      const pass = String(password || '');
      const ok = user ? checkPassword(user, pass) : (hashPassword(pass || 'x', randomBytes(16), scryptN), false);
      if (!ok) {
        noteFail(key);
        const err = new Error('Wrong username or password.');
        err.status = 401;
        throw err;
      }
      fails.delete(key);
      const token = this.issue(user);
      await save();
      return { token, user: publicUser(user) };
    },
    async logout(token) {
      if (token) sessions.delete(sha256(token));
      await save();
    },
    me(token) {
      const user = userFromToken(token);
      return user ? publicUser(user) : null;
    },
    // The configured password is the source of truth for this account: if the stored
    // password differs, it is replaced and the account is signed out everywhere.
    async ensureAdmin({ username = 'admin', password, name = 'Admin' }) {
      const key = keyOf(username);
      const existing = users.get(key);
      if (existing) {
        existing.admin = true;
        if (password && !checkPassword(existing, String(password))) {
          const pass = needPassword(password);
          const salt = randomBytes(16);
          existing.salt = salt.toString('base64');
          existing.hash = hashPassword(pass, salt, scryptN).toString('base64');
          for (const [hash, s] of sessions) if (keyOf(s.username) === key) sessions.delete(hash);
        }
        await save();
        return publicUser(existing);
      }
      const created = await this.register({ username, password, name });
      const user = users.get(key);
      user.admin = true;
      await save();
      return { ...created.user, admin: true };
    },
    async rename(token, name) {
      const user = userFromToken(token);
      if (!user) {
        const err = new Error('Sign in again.');
        err.status = 401;
        throw err;
      }
      user.name = cleanName(name, user.username);
      await save();
      return publicUser(user);
    },
  };
}

/** Token from an `Authorization: Bearer ...` header value. */
export function bearerValue(header) {
  const m = /^Bearer\s+([A-Za-z0-9]+)$/.exec(String(header || ''));
  return m ? m[1] : '';
}

/** Token from a Node request. */
export function bearer(req) {
  return bearerValue(req.headers.authorization || req.headers.Authorization);
}
