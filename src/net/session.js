// Browser calls for the account API (local server, or the Cloudflare Worker when public).
import { applyAccount, getAccount } from './identity.js';
import { apiBase } from './config.js';

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(apiBase() + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error(
      apiBase() === '' || /^https?:\/\/(localhost|127\.0\.0\.1)/.test(apiBase())
        ? 'Cannot reach the account server. Start it with npm start.'
        : 'Cannot reach the account server. Try again in a moment.',
    );
    err.status = 0;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed.');
    err.status = res.status;
    throw err;
  }
  return data;
}

function storeSession(token, user) {
  return applyAccount({ token, ...user });
}

export function registerAccount({ username, password, name }) {
  return request('/api/register', {
    method: 'POST',
    body: { username, password, name },
  }).then((data) => storeSession(data.token, data.user));
}

export function loginAccount({ username, password }) {
  return request('/api/login', {
    method: 'POST',
    body: { username, password },
  }).then((data) => storeSession(data.token, data.user));
}

export async function logoutAccount() {
  const token = getAccount()?.token;
  applyAccount(null);
  if (!token) return;
  try {
    await request('/api/logout', { method: 'POST', token });
  } catch { /* already signed out locally */ }
}

export async function renameAccount(name) {
  const token = getAccount()?.token;
  if (!token) {
    const err = new Error('Sign in again.');
    err.status = 401;
    throw err;
  }
  const data = await request('/api/me', { method: 'POST', body: { name }, token });
  return storeSession(token, data.user);
}

/** Confirm the saved token. Network failure keeps the cached account. */
export async function refreshAccount() {
  const saved = getAccount();
  if (!saved?.token) return null;
  let res;
  try {
    res = await fetch(`${apiBase()}/api/me`, { headers: { Authorization: `Bearer ${saved.token}` } });
  } catch {
    return saved;
  }
  if (res.status === 401) {
    applyAccount(null);
    return null;
  }
  if (!res.ok) return saved;
  const data = await res.json().catch(() => null);
  if (!data?.user) return saved;
  return storeSession(saved.token, data.user);
}
