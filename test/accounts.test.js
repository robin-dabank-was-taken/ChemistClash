import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../src/net/accounts.js';
import { isAdminUnlocked, listSelectable, setAdminAccess } from '../src/characters.js';

async function store() {
  const dir = await mkdtemp(join(tmpdir(), 'clash-accounts-'));
  const accounts = createAccounts(join(dir, 'accounts.json'), { scryptN: 1024 });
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

test('the reserved username admin gets admin rights when registered', async () => {
  const { accounts, close } = await store();
  try {
    const made = await accounts.register({ username: 'admin', password: 'reserved-pass-1', name: 'Anyone' });
    assert.equal(made.user.admin, true);
    const plain = await accounts.register({ username: 'ada_1', password: 'another-password', name: 'Ada' });
    assert.equal(plain.user.admin, false);
  } finally {
    await close();
  }
});

test('admin account is seeded once and is the only Sidor gate', async () => {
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

    const second = await accounts.ensureAdmin({
      username: 'admin',
      password: 'ADifferentPassword',
      name: 'Admin',
    });
    assert.equal(second.playerId, first.playerId);
    const still = await accounts.login({ username: 'admin', password: 'admin-test-password' });
    assert.equal(still.user.admin, true);
    await assert.rejects(
      () => accounts.login({ username: 'admin', password: 'ADifferentPassword' }),
      (err) => err.status === 401,
    );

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
