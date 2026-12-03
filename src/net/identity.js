// Persistent local player id + display name. A signed-in account replaces both,
// so ranked Elo follows the account instead of the browser.

const ID_KEY = 'chemistPlayerId';
const NAME_KEY = 'chemistPlayerName';
const ACCOUNT_KEY = 'chemistAccount.v1';

let account = null;

function randomId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getAccount() {
  return account;
}

export function loadStoredAccount() {
  if (typeof localStorage === 'undefined') {
    account = null;
    return null;
  }
  try {
    const raw = localStorage.getItem(ACCOUNT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    account = parsed && parsed.token && parsed.playerId ? parsed : null;
  } catch {
    account = null;
  }
  return account;
}

export function applyAccount(next) {
  account = next && next.token && next.playerId ? {
    token: next.token,
    username: next.username,
    name: next.name,
    playerId: next.playerId,
    admin: !!next.admin,
  } : null;
  if (typeof localStorage !== 'undefined') {
    try {
      if (account) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
      else localStorage.removeItem(ACCOUNT_KEY);
    } catch { /* private mode */ }
  }
  return account;
}

export function getPlayerId() {
  if (account?.playerId) return account.playerId;
  if (typeof localStorage === 'undefined') return randomId();
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = randomId();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export function getPlayerName() {
  if (account?.name) return account.name;
  if (typeof localStorage === 'undefined') return 'Challenger';
  const n = (localStorage.getItem(NAME_KEY) || '').trim();
  return n || 'Challenger';
}

export function setPlayerName(name) {
  const clean = String(name || '').trim().slice(0, 18);
  if (typeof localStorage !== 'undefined') {
    if (clean) localStorage.setItem(NAME_KEY, clean);
    else localStorage.removeItem(NAME_KEY);
  }
  return clean || 'Challenger';
}
