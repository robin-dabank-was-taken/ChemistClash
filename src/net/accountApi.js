// The account HTTP API, shared by the Node server and the Cloudflare Worker.
// Callers parse nothing themselves: pass the method, path, bearer token, and a lazy
// `readBody()` that resolves to the parsed JSON body. The reply is `{ status, body }`.

export function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export async function accountRoute(accounts, { method, path, token, readBody }) {
  try {
    if (path === '/api/me' && method === 'GET') {
      const user = accounts.me(token);
      if (!user) return { status: 401, body: { error: 'Sign in again.' } };
      return { status: 200, body: { user } };
    }
    if (path === '/api/me' && method === 'POST') {
      const body = await readBody();
      return { status: 200, body: { user: await accounts.rename(token, body.name) } };
    }
    if (path === '/api/logout' && method === 'POST') {
      await accounts.logout(token);
      return { status: 200, body: { ok: true } };
    }
    if (path === '/api/register' && method === 'POST') {
      return { status: 200, body: await accounts.register(await readBody()) };
    }
    if (path === '/api/login' && method === 'POST') {
      return { status: 200, body: await accounts.login(await readBody()) };
    }
    return { status: 404, body: { error: 'Not found.' } };
  } catch (err) {
    const status = err.status || 500;
    return { status, body: { error: status === 500 ? 'Account server error.' : err.message } };
  }
}
