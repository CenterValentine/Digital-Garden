# n8n behind the garden: owner setup

Every step the owner runs for the garden-gated n8n (design: `work-tracking/N8N-FOR-USERS-PLAN.md` §0). Part 1 is needed **now**, for the spike. Part 2 can be done any time. Part 3 is for **deploy day**, when the PR is ready. Part 4 is cleanup after the spike.

**Never paste a key, secret or password into a chat.** Put it in a file (`.env.local`, Vercel, Coolify, `wrangler secret`) and say "done".

The home server: `chrome-x-debian`, Coolify, n8n stack "N8N With Postgresql" (`HOME-SERVER.md`). It is reached as `n8n.thinketh.is` and `n8n.davidvalentine.org`, both on the `home-coolify` tunnel.

---

## Part 1 — Now: what the spike needs (about 15 minutes)

### 1.1 A spike-only n8n API key

1. Open `https://n8n.thinketh.is` and sign in (Cloudflare Access, then your n8n owner login).
2. Bottom-left: your name → **Settings** → **n8n API**.
   - No **n8n API** entry? The public API is switched off. In Coolify, remove `N8N_PUBLIC_API_DISABLED` from the n8n service's environment variables and redeploy.
3. **Create an API key**:
   - Label: `garden-spike-2026-12`
   - Expiration: **7 days**, if the form offers it (otherwise the shortest choice, and delete it in Part 4)
4. Copy the key. It is shown once.

This key has your full owner powers (free n8n keys have no scopes). It exists only for the spike and is deleted afterwards. Production keeps its own key in Vercel.

### 1.2 A spike-only Cloudflare Access service token

The garden's server can't answer Access's login page. It gets through with a service token until Access comes off (Part 3).

1. Cloudflare dashboard → **Zero Trust** → **Access** → **Service auth** → **Service Tokens** → **Create Service Token**.
2. Name: `garden-spike`. Duration: the **shortest** offered.
3. Copy the **Client ID** and **Client Secret**. The secret is shown once.
4. Allow the token through: **Access** → **Applications** → the application covering `n8n.thinketh.is` → **Policies** → **Add a policy**:
   - Action **Service Auth**
   - Include → **Service Token** → `garden-spike`
   - Save.

### 1.3 Put them in the garden's `.env.local`

Open `/Users/davidvalentine/Code/Digital-Garden/.env.local` in your editor and add four lines:

```
N8N_BASE_URL=https://n8n.thinketh.is
N8N_API_KEY=<the key from 1.1>
CF_ACCESS_CLIENT_ID=<Client ID from 1.2>
CF_ACCESS_CLIENT_SECRET=<Client Secret from 1.2>
```

Save, then tell Claude "spike keys are in". Claude copies `.env.local` into the build worktree and only ever prints setting names.

The spike will:
- read n8n's version and settings
- create and then delete **test member accounts** (allowed until 2026-12-19)
- check login, the browser-id binding, invite acceptance, API-key expiry and member isolation

It changes nothing else.

---

## Part 2 — Any time (worth doing now)

### 2.1 Two-factor on your n8n owner account

n8n → **Settings** → **Personal** → **Security** → **Enable two-factor authentication**. Scan the QR code with your authenticator, then save the recovery codes in your password manager. The spike uses the API key, so this doesn't affect it.

### 2.2 Back up n8n's encryption key

Every credential stored in n8n is encrypted with `N8N_ENCRYPTION_KEY`. A database backup without the key is useless.

- Find it in Coolify → the n8n service → **Environment Variables**. If it isn't set there, it lives in the n8n data volume at `/home/node/.n8n/config`.
- Store it in your password manager.
- **Never change it** (`HOME-SERVER.md` gotcha 1: a different key crash-loops n8n).
- If the garden's `.env.local` holds a copy (it has an `N8N_ENCRYPTION_KEY` line no code uses), move it to the password manager and delete the line. Make sure it is **not** set in Vercel.

### 2.3 Router

Your router should forward **no** ports to the home server: not 80, 443 or 5678. The tunnel needs no inbound ports.

---

## Part 3 — Deploy day (when the PR is ready)

Do these **in order**. The PR repeats any exact command that depends on the code (the Worker's folder, the migration script). Where a name below differs from the PR, the PR wins.

### 3.1 Generate the gate's keys (on your Mac)

From the repo root:

```
pnpm n8n:gate:keys ~/n8n-gate-keys
```

It writes one file per value (mode 600) and prints file names only. It refuses to overwrite an existing folder.

| File | What it is | Goes to |
|---|---|---|
| `garden/N8N_TICKET_SIGNING_KEY` | Signs the garden's entry tickets (private) | Vercel only |
| `garden/N8N_TICKET_KID` = `worker/TICKET_KID` | The signing key's id | Vercel and the Worker |
| `garden/N8N_WORKER_ENC_PUBLIC_KEY` | Encrypts a member's n8n password to the Worker | Vercel |
| `garden/N8N_SECRETS_KEYS` | Encrypts users' n8n passwords and keys at rest (`v1:<hex>`; separate from `STORAGE_ENCRYPTION_KEY`) | Vercel only |
| `garden/N8N_GARDEN_GATE_SECRET` = `worker/GARDEN_GATE_SECRET` | The header only the garden's servers send | Vercel and the Worker |
| `worker/TICKET_PUBLIC_JWK` | Verifies tickets (public) | the Worker |
| `worker/ENC_PRIVATE_JWK` | Opens the password inside a ticket | the Worker only |
| `worker/GATE_COOKIE_SECRET` | Signs the gate cookie | the Worker only |

When 3.2 and 3.5 are done, keep copies in your password manager and delete the folder.

### 3.2 Vercel environment (Production and Preview)

From the repo root (`vercel env add` reads each value from its file, so it never appears on screen):

```
for n in N8N_TICKET_SIGNING_KEY N8N_TICKET_KID N8N_WORKER_ENC_PUBLIC_KEY N8N_SECRETS_KEYS N8N_GARDEN_GATE_SECRET; do vercel env add $n production < ~/n8n-gate-keys/garden/$n; vercel env add $n preview < ~/n8n-gate-keys/garden/$n; done
```

Production's existing `N8N_BASE_URL` and `N8N_API_KEY` stay (the owner key, now used only to create accounts and for your own flows). Set `N8N_BASE_URL=https://n8n.thinketh.is` if it still points at the davidvalentine host. That URL is server-to-server only; browsers get the n8n host matching the garden domain they're on.

**Rotating `N8N_SECRETS_KEYS` later:** put a new `v2:<64 hex>` FIRST, keep `v1:…` after it (`v2:…,v1:…`). Each account re-seals itself on its next use; drop `v1` once no `N8nAccount.secretsKeyId` says `v1`.

### 3.3 A send-only Resend key for n8n

Resend dashboard → **API Keys** → **Create API Key**:
- Name: `n8n-smtp`
- Permission: **Sending access**
- Domain: `notify.thinketh.is`

Copy it once, for 3.4.

### 3.4 Coolify: the n8n service

Coolify → the n8n stack → **n8n** service.

**a. Bind the port to the box only.** Today it is `0.0.0.0:5678`, which lets every device on your home network reach n8n directly, past any gate. Go to **Edit Compose File**, and in the n8n service change:

```
ports:
  - "127.0.0.1:5678:5678"
```

The tunnel (`cloudflared`, a host service) still reaches `localhost:5678`.

**b. Pin the version.** In the same compose file, set `image: n8nio/n8n:<version>` and `n8nio/runners:<version>` to the version the spike reports (exact tags in the PR). Upgrade on purpose, then run the smoke script (3.9).

**c. Remove the sslip.io address.** **General** → **Domains**: delete the auto-assigned `…sslip.io` entry, leaving it empty. The tunnel is the only way in.

**d. Check the compose file mounts nothing from the host** except n8n's own data volume. In particular: no `/var/run/docker.sock`, and no host folders.

**e. Environment variables** (**Environment Variables** tab; add or replace):

```
N8N_HOST=n8n.thinketh.is
N8N_PROTOCOL=https
N8N_EDITOR_BASE_URL=https://n8n.thinketh.is/
WEBHOOK_URL=https://n8n.thinketh.is/
N8N_PROXY_HOPS=1
N8N_SECURE_COOKIE=true
N8N_BLOCK_ENV_ACCESS_IN_NODE=true
NODES_EXCLUDE=["n8n-nodes-base.executeCommand","n8n-nodes-base.readWriteFile","n8n-nodes-base.localFileTrigger"]
N8N_EMAIL_MODE=smtp
N8N_SMTP_HOST=smtp.resend.com
N8N_SMTP_PORT=465
N8N_SMTP_SSL=true
N8N_SMTP_USER=resend
N8N_SMTP_PASS=<the n8n-smtp key from 3.3>
N8N_SMTP_SENDER=<the same value as the garden's EMAIL_FROM in Vercel>
```

Leave `N8N_ENCRYPTION_KEY` exactly as it is. The email-template variables and their file mounts come with the PR: the templates are rendered from the garden's email layout.

**f. Block n8n from your home network.** n8n workflows can make HTTP requests, so other users' workflows shouldn't reach your router, NAS or other devices. This is a host firewall rule. The exact commands for this box come with the PR, checked against its Docker network.

**g. Redeploy**, then check from **another device on your home network**: `curl -m 5 http://<server-LAN-IP>:5678` must fail.

### 3.5 Cloudflare: deploy the Worker

The Worker lives in `workers/n8n-gate/` (its own `package.json`; routes for both n8n hosts are in `wrangler.toml`). First put the key id into `wrangler.toml` (`TICKET_KID = "<the contents of worker/TICKET_KID>"`; it isn't secret). Then:

```
cd /Users/davidvalentine/Code/Digital-Garden/workers/n8n-gate
pnpm install --ignore-workspace
npx wrangler login
for n in TICKET_PUBLIC_JWK ENC_PRIVATE_JWK GATE_COOKIE_SECRET GARDEN_GATE_SECRET; do npx wrangler secret put $n < ~/n8n-gate-keys/worker/$n; done
npx wrangler deploy
```

The Worker uses a Durable Object for single-use tickets (SQLite-backed, available on the Workers Free plan). If your account asks for Workers Paid, that's $5/month.

### 3.6 Cloudflare: take Access off the n8n hosts (only after 3.5)

1. Zero Trust → **Access** → **Applications**: delete the applications for `n8n.thinketh.is` and `n8n.davidvalentine.org`.
2. Run the probe the PR provides (`pnpm n8n:gate:probe`). Every hostname must refuse a request that has no ticket or cookie.
3. Delete the old service tokens (`garden-spike`, and the one production used), then remove `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` from Vercel.

The Worker is already gating when Access comes off, so there is no unprotected window.

### 3.7 Database migration

Merge, then run the migration script the PR hands you (`npx prisma migrate deploy` against production). It adds the per-user n8n account table.

### 3.8 Desktop app

```
cd /Users/davidvalentine/Code/Digital-Garden/desktop && npm run dist
```

Open the `.dmg` it builds and replace the app. On first launch it opens `thinketh.is`; sign in once.

### 3.9 Turn it on and check

1. Admin → **Users**: set the role to **member** for each person who should have the editor. Guests see "Ask the owner for access". You are excluded from automatic setup and keep your own n8n login with two-factor.
2. Smoke test, from both `thinketh.is` and `davidvalentine.org`:
   - Open an n8n Flow as a member. The editor opens with no n8n login (at most "Opening editor…").
   - Open one as a guest. You see the access message.
   - Demote the test member. Their editor stops working.
3. After any n8n upgrade, run `pnpm n8n:gate:probe`, then open a flow as a test member: it must open with no n8n login, and n8n's user list must show only that member.

---

## Part 4 — After the spike

1. n8n → Settings → **n8n API** → delete `garden-spike-2026-12`.
2. Zero Trust → Service Tokens → delete `garden-spike`.
3. Remove the four Part 1 lines from `.env.local`.
4. Claude confirms that every test member account it created was deleted. You can double-check in n8n → Settings → **Users**.
