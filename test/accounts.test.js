import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../src/net/accounts.js';
import { fileStorage } from '../src/net/accountsFile.js';
import { accountRoute } from '../src/net/accountApi.js';
import { isAdminUnlocked, listSelectable, setAdminAccess } from '../src/characters.js';

async function store() {
  const dir = await mkdtemp(join(tmpdir(), 'clash-accounts-'));
  const accounts = createAccounts(fileStorage(join(dir, 'accounts.json')), { scryptN: 1024 });
  await accounts.load();
  return {
    accounts,
    async close() { await rm(dir, { recursive: true, force: true }); },
  };
}

test('register, login, rename, and logout', async () => {
  const { accounts, close } = await store();
  try {
    const created = await accounts.register({
      username: 'Ada_1',
      password: 'long-password',
      name: 'Ada',
    });
    assert.equal(created.user.username, 'ada_1');
    assert.equal(created.user.name, 'Ada');
    assert.equal(created.user.admin, false);
    assert.ok(created.token);
    assert.equal(accounts.me(created.token).playerId, created.user.playerId);

    await assert.rejects(
      () => accounts.register({ username: 'ada_1', password: 'another-password', name: 'Other' }),
      (err) => err.status === 409,
    );

    await assert.rejects(
      () => accounts.login({ username: 'ada_1', password: 'wrong-password' }),
      (err) => err.status === 401,
    );

    const again = await accounts.login({ username: 'Ada_1', password: 'long-password' });
    assert.equal(again.user.playerId, created.user.playerId);

    const renamed = await accounts.rename(again.token, 'Ada Lovelace');
    assert.equal(renamed.name, 'Ada Lovelace');
    assert.equal(accounts.me(again.token).name, 'Ada Lovelace');

    await accounts.logout(again.token);
    assert.equal(accounts.me(again.token), null);
  } finally {
    await close();
  }
});

test('registering the name admin gives no admin rights', async () => {
  const { accounts, close } = await store();
  try {
    const made = await accounts.register({ username: 'admin', password: 'reserved-pass-1', name: 'Anyone' });
    assert.equal(made.user.admin, false);
  } finally {
    await close();
  }
});

test('admin account is seeded, follows its configured password, and is the only Sidor gate', async () => {
  const { accounts, close } = await store();
  try {
    const first = await accounts.ensureAdmin({
      username: 'admin',
      password: 'admin-test-password',
      name: 'Admin',
    });
    assert.equal(first.admin, true);
    const signed = await accounts.login({ username: 'admin', password: 'admin-test-password' });
    assert.equal(signed.user.admin, true);
    assert.equal(signed.user.playerId, first.playerId);

    // Same password again: nothing changes and sessions survive.
    const same = await accounts.ensureAdmin({ username: 'admin', password: 'admin-test-password' });
    assert.equal(same.playerId, first.playerId);
    assert.ok(accounts.me(signed.token));

    // A new configured password replaces the old one and signs the admin out everywhere.
    const second = await accounts.ensureAdmin({ username: 'admin', password: 'ADifferentPassword' });
    assert.equal(second.playerId, first.playerId);
    assert.equal(accounts.me(signed.token), null);
    await assert.rejects(
      () => accounts.login({ username: 'admin', password: 'admin-test-password' }),
      (err) => err.status === 401,
    );
    const rotated = await accounts.login({ username: 'admin', password: 'ADifferentPassword' });
    assert.equal(rotated.user.admin, true);

    setAdminAccess(false);
    assert.equal(listSelectable().some((c) => c.id === 'sidor'), false);
    setAdminAccess(signed.user.admin);
    assert.equal(isAdminUnlocked(), true);
    assert.equal(listSelectable().some((c) => c.id === 'sidor'), true);
    setAdminAccess(false);
  } finally {
    await close();
  }
});

test('eight bad passwords lock the account for a minute', async () => {
  const { accounts, close } = await store();
  try {
    await accounts.register({ username: 'ada', password: 'long-password', name: 'Ada' });
    for (let i = 0; i < 8; i++) {
      await assert.rejects(
        () => accounts.login({ username: 'ada', password: 'wrong-password' }),
        (err) => err.status === 401,
      );
    }
    await assert.rejects(
      () => accounts.login({ username: 'ada', password: 'long-password' }),
      (err) => err.status === 429,
    );
  } finally {
    await close();
  }
});

test('account API routes answer like the HTTP server', async () => {
  const { accounts, close } = await store();
  try {
    const call = (method, path, body, token = '') =>
      accountRoute(accounts, { method, path, token, readBody: async () => body || {} });

    const reg = await call('POST', '/api/register', { username: 'ada', password: 'long-password', name: 'Ada' });
    assert.equal(reg.status, 200);
    const token = reg.body.token;

    assert.equal((await call('GET', '/api/me', null, token)).body.user.username, 'ada');
    assert.equal((await call('GET', '/api/me')).status, 401);
    assert.equal((await call('POST', '/api/me', { name: 'Ada L' }, token)).body.user.name, 'Ada L');
    assert.equal((await call('POST', '/api/register', { username: 'ada', password: 'long-password' })).status, 409);
    assert.equal((await call('POST', '/api/login', { username: 'ada', password: 'nope-nope-1' })).status, 401);
    assert.equal((await call('POST', '/api/login', { username: 'ada', password: 'long-password' })).status, 200);
    assert.equal((await call('POST', '/api/logout', null, token)).status, 200);
    assert.equal((await call('GET', '/api/me', null, token)).status, 401);
    assert.equal((await call('GET', '/api/nope')).status, 404);

    const broken = await accountRoute(accounts, {
      method: 'POST', path: '/api/login', token: '',
      readBody: async () => { throw Object.assign(new Error('Expected JSON.'), { status: 400 }); },
    });
    assert.equal(broken.status, 400);
  } finally {
    await close();
  }
});

test('storage is pluggable and expired sessions are pruned on save', async () => {
  let saved = null;
  let clock = 1_000;
  const storage = { read: async () => saved, write: async (d) => { saved = JSON.parse(JSON.stringify(d)); } };
  const accounts = createAccounts(storage, { scryptN: 1024, now: () => clock });
  await accounts.load();
  const a = await accounts.register({ username: 'ada', password: 'long-password', name: 'Ada' });
  assert.equal(saved.sessions.length, 1);
  clock += 1000 * 60 * 60 * 24 * 365;
  await accounts.login({ username: 'ada', password: 'long-password' });
  assert.equal(saved.sessions.length, 1);
  assert.equal(accounts.me(a.token), null);

  const reborn = createAccounts(storage, { scryptN: 1024, now: () => clock });
  await reborn.load();
  assert.equal((await reborn.login({ username: 'ada', password: 'long-password' })).user.username, 'ada');
});
