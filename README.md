# Chemist Clash

A real-time grid duel where you mix chemical formulas instead of playing cards.

(P.S. The Physicists are being beta tested right now)

## Play locally

```bash
npm start
```

## Online multiplayer (room codes)

Uses an **authoritative** sim (`act` / `step` on the server). Clients send inputs and paint snapshots.

### Local (two browsers)

1. `npm start`
2. **Online · Room Code** → one **Host**, one **Join** with the 4-letter code.

### Public (GitHub Pages + Cloudflare PartyServer)

The old `*.partykit.dev` host is shut down. Rooms now run as a **Cloudflare Worker** (free plan) via [PartyServer](https://github.com/cloudflare/partykit/tree/main/packages/partyserver).

```bash
npm install
npx wrangler login          # browser login to Cloudflare
npm run party:deploy        # prints something like chemist-clash.<account>.workers.dev
```

1. Copy that host into [`src/net/config.js`](src/net/config.js) as `PARTYKIT_HOST` (no `https://`).
2. Commit and push so GitHub Pages picks up the config.
3. Hard-refresh https://robin-dabank-was-taken.github.io/ChemistClash/

Quick test without editing the file:

`?net=chemist-clash.YOURACCOUNT.workers.dev`

### Accounts on the public site

Accounts live in the same Worker (a `ChemistAccounts` Durable Object), so one login works on every device. Passwords are scrypt hashes; the browser only keeps a session token.

The admin account (which unlocks Sidor) is created from a Cloudflare secret, never from the repo:

```bash
npx wrangler secret put ADMIN_PASSWORD   # prompts for the password, 8–64 characters
npm run party:deploy
```

Sign in as `admin` with that password. Changing the secret and redeploying resets the admin password and signs the admin out everywhere. Locally, `ADMIN_PASSWORD=... npm start` does the same against `.data/accounts.json`.

The Worker only accepts account calls from the GitHub Pages origin and `localhost`; edit `ALLOWED_ORIGINS` in [`party/server.js`](party/server.js) if the site moves.

## Modes

| Mode | Notes |
|------|--------|
| Play vs Computer | Solo controls (arrows move, A–G throw, Space bolt) |
| 2 Players | One keyboard |
| Online | Host/join with a short room code |

## Tests

```bash
npm test
```
## Acknowledgements

THANK YOU ONE STEP FROM EDEN FOR THE INSPIRATION
IF YOU WANT IT DOWN I CAN DO THAT
