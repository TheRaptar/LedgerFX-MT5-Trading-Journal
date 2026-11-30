# LedgerFX deployment and operating guide

Everything here runs on free tiers. Nothing in this guide needs a paid plan, a credit card top-up or a paid API.
Where an action can only be done by you in an account (Oracle, Cloudflare, GitHub, DNS), the exact steps and the reason are given.
**Never paste your Oracle password, API keys or any secret into GitHub issues, chat or commits.**

## 1. How the pieces fit

| Piece | Where it runs | Cost | What it does |
|---|---|---|---|
| App, API, auth, per-user database | Cloudflare Workers + SQLite Durable Objects (one database per user) | Free plan | `currencyfied.com`. Users, trades, journal, screenshots, encrypted MT5 credentials |
| Sync worker (logs in to MT5, reads history) | GitHub Actions Windows runner | Free minutes (see 6) | MT5's Python package only works on Windows. Runs only when an account is due |
| Backups and recovery | Oracle Always Free VM + Object Storage | Free | Nightly encrypted export of every user, kept 30 days |
| Optional standby site | Same Oracle VM, Docker + Caddy (automatic HTTPS) | Free | Emergency copy of the app at `standby.currencyfied.com` |

Why not run everything on Oracle? MT5 needs Windows and Oracle's free machines are Linux (Arm or tiny AMD). Running the app on Cloudflare also keeps it up when the Oracle VM is reclaimed or rebooted.
Why are screenshots not in R2 or Object Storage? They are shrunk in the browser (about 100-500 KB each) and stored in each user's own database. That needs no extra service and no card on file; the allowance is 20 MB per user (8 per trade).

Oracle Always Free limits used (checked against Oracle's documentation): 2 AMD micro VMs (1 GB), or Arm A1 up to 2 OCPU / 12 GB in total, 200 GB block storage, 20 GB Object Storage and 50,000 requests a month. Oracle may reclaim an Always Free VM that stays idle for 7 days (CPU, network and, for Arm, memory all below 20%). The backup VM is expected to be mostly idle, so **expect that it can be reclaimed**; the app does not depend on it. See 8.

## 2. One-time setup (about 30 minutes)

### 2.1 Create the secrets on your own computer
```bash
bash scripts/gen-secrets.sh
```
It prints `CREDENTIAL_ENCRYPTION_KEY`, `SESSION_SIGNING_SECRET` and `WORKER_TOKEN`, and (if `age` is installed) creates `backup-private.key`.
Save all of them in a password manager. **If `CREDENTIAL_ENCRYPTION_KEY` is lost, stored MT5 passwords cannot be decrypted** (users would have to reconnect). Keep `backup-private.key` offline; without it backups cannot be read, and anyone who finds only the backups cannot read them either.

### 2.2 Cloudflare (reason: the app refuses to start without its keys, on purpose)
```bash
npx wrangler secret put CREDENTIAL_ENCRYPTION_KEY
npx wrangler secret put SESSION_SIGNING_SECRET
npx wrangler secret put WORKER_TOKEN
```
Paste each value when asked. They are stored by Cloudflare, not in Git. Do this **before merging the pull request**: the deploy workflow publishes on merge, and until the three secrets exist the site answers "503, missing secrets".
Optional: `TURNSTILE_SECRET` (free bot check on sign-up), `REGISTRATION_OPEN=false` to close sign-ups, `REGISTER_LIMIT_PER_HOUR` to change the sign-up limit (default 5 per network per hour).

### 2.3 GitHub (reason: the free Windows runner needs to know where to sync)
Repository Settings, Secrets and variables, Actions:
- Secrets `LEDGERFX_URL` = `https://currencyfied.com` and `WORKER_TOKEN` = the same value as in 2.2. This is one operator secret for the whole service, not one per user. It lets the runner ask for due accounts; it is the only credential GitHub holds. Users' MT5 passwords are never in GitHub.
- Variable `MT5_SYNC_ENABLED` = `true` to turn on the hourly schedule. You can always run the workflow by hand.
- Remove the old per-account `MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER` secrets. They are no longer used.

### 2.4 Oracle Cloud (reason: only you can create resources in your tenancy)
In the Oracle console, using your own login in your own browser:
1. **Object Storage, Create bucket**: name `ledgerfx-backups`, Standard tier. Note your *Namespace* (shown on the bucket page).
2. **Compute, Create instance**: Ubuntu 24.04. Choose *Ampere A1 Flex, 1 OCPU / 6 GB* if capacity exists, otherwise the *AMD Micro*. Boot volume default. Add your SSH public key. Under *Advanced options*, paste `deploy/oracle/cloud-init.yaml` into *Cloud-init script*.
3. **Networking, your VCN, Security list**: allow ingress TCP 80 and 443 from 0.0.0.0/0 (needed only for the optional standby site).
4. **Identity, Dynamic group** named `ledgerfx-vm` with rule `ALL {instance.compartment.id = '<your compartment OCID>'}`.
5. **Identity, Policy**: `Allow dynamic-group ledgerfx-vm to manage objects in compartment <your compartment> where target.bucket.name='ledgerfx-backups'`.
   Steps 4 and 5 let the VM write backups with no API key stored on it.
6. Do **not** click *Upgrade* to Pay As You Go. Everything above stays in Always Free.

### 2.5 Prepare the VM
The repository is private, so copy the setup script from your computer and run it once:
```bash
scp deploy/oracle/setup-vm.sh ubuntu@<vm-public-ip>:/tmp/
ssh ubuntu@<vm-public-ip>
sudo bash /tmp/setup-vm.sh git@github.com:TheRaptar/LedgerFX-MT5-Trading-Journal.git
```
The script prints a *public* deploy key. Add it at GitHub, repository Settings, Deploy keys (read-only). Then edit `/opt/ledgerfx/deploy/oracle/.env` (copy of `.env.example`): fill `WORKER_TOKEN`, `BACKUP_AGE_RECIPIENT` (the `age1...` public key line) and `OCI_NAMESPACE`, then:
```bash
cd /opt/ledgerfx/deploy/oracle && sudo docker compose up -d --build
sudo docker compose logs -f backup      # first backup should say "uploaded daily/ledgerfx-....tgz.age"
```
From now on the VM checks `main` every 30 minutes and redeploys itself. Only code you merged into `main` is ever deployed.

### 2.6 Optional: standby site with HTTPS
1. Cloudflare DNS: add an `A` record `standby` pointing to the VM's public IP, **DNS only** (grey cloud), so Caddy can obtain its free certificate.
2. In the VM `.env`: set `ENABLE_STANDBY=1`, `CREDENTIAL_ENCRYPTION_KEY` and `SESSION_SIGNING_SECRET` (use the **same** values as the Worker if you want to restore users into it), `APP_URL=https://standby.currencyfied.com`.
3. `docker compose --profile standby up -d --build`. Caddy fetches and renews the certificate automatically.
The standby has its own empty database. To use it as a failover, restore a backup into it (see 5) and point users to it.

## 3. Your first run
1. Open a pull request review, merge when you are satisfied (the Cloudflare deploy runs from `main`).
2. Open `https://currencyfied.com`, choose *Create an account*, and in *Original journal password* enter your existing vault password to move the existing journal into your account (possible once). Save the recovery code shown.
3. Accounts, Connect MT5 account: enter login, server and the **Investor** password. The status goes *Verifying login*, then *Connected* after the next runner pass (run the workflow by hand with `mode = queue` for an immediate pass).

## 4. Day-to-day operation
- **Sync**: each account has its own schedule (hourly to daily). A failing account never blocks others; the user sees the reason and what to do. Failures that retrying cannot fix (wrong password, expired account) pause that account until the user reconnects.
- **Users**: sign-up, sign-in, password change, delete account (erases all of that user's data, screenshots and stored passwords) are self-service. Lost password: recovery code on the sign-in screen. There is no email service (free), so there are no reset emails.
- **Logs**: Cloudflare dashboard, Workers, Logs. GitHub: Actions, *MT5 Managed Sync* run summary shows synced/failed counts. Passwords are redacted and never logged.
- **Rotating secrets**: `WORKER_TOKEN`: set the new value in Cloudflare, GitHub and the VM `.env`. `SESSION_SIGNING_SECRET`: sign everyone out. `CREDENTIAL_ENCRYPTION_KEY`: do not rotate casually; stored MT5 passwords become unreadable and users must reconnect.

## 5. Backups and recovery
- **Nightly** at the VM: every user is exported, compressed, encrypted with your public age key and uploaded to `ledgerfx-backups/daily/`. The last 30 days are kept (about a few MB per user; the 20 GB free allowance is very large for this).
- **What a backup contains**: trades, journals, screenshots, settings, hashed passwords, and MT5 credentials *still encrypted with your Worker key*. It does not contain plaintext passwords.
- **Restore everything** (on your computer, with `age`, `jq`, `curl` and the backup file downloaded from the Oracle console):
  ```bash
  export LEDGERFX_URL=https://currencyfied.com WORKER_TOKEN=<your worker token>
  bash deploy/oracle/backup/restore.sh ledgerfx-20260101T000000Z.tgz.age backup-private.key            # all users
  bash deploy/oracle/backup/restore.sh <file> backup-private.key <store_name>                        # one user
  ```
  Restored users sign in with their old password, and automatic sync resumes because credentials are restored under the same store name. Restoring into a different Worker with a different `CREDENTIAL_ENCRYPTION_KEY` keeps the data but users must reconnect their MT5 accounts.
- **Practice it**: the procedure was rehearsed (back up, delete user, restore, sign in, credential usable) against a local server.
- Cloudflare also keeps point-in-time recovery for SQLite Durable Objects, but it is per database and not wired into an operator tool here; the nightly export is the supported path.

## 6. Free-tier limits and what happens at the edge
- **GitHub Actions**: private repositories get a monthly allowance of minutes, and Windows minutes count at a higher rate. The hourly pre-check is a short Linux job; the Windows job only starts when an account is due, and each user's schedule defaults to every 3 hours. If the allowance runs out, syncing pauses until the next month (or make the repository public, which makes Actions free, only if no secret or private data is in it). Check usage under GitHub Settings, Billing. Do not enable paid overage.
- **Cloudflare free plan**: Workers 100,000 requests a day; Durable Objects SQLite storage 5 GB per account. At 20 MB of screenshots per user plus trades, thousands of users fit in 5 GB only if few reach the screenshot cap; watch the Durable Objects storage graph.
- **Oracle**: stay inside Always Free. 50,000 Object Storage requests a month is far above one nightly upload plus pruning.
- Cloudflare's and GitHub's allowances can change. Re-check their pricing pages before the service grows.

## 7. Security model
- Passwords: users' own passwords are salted, slow-hashed; sessions are HttpOnly, SameSite=Strict, Secure cookies with CSRF protection; sign-in, sign-up and worker endpoints are rate-limited per instance (a burst can slip past across instances, so enable Turnstile if abuse appears).
- Isolation: each user has a separate database; the session cookie names the user's store and is signed; every request is checked against that user's own session table. Automated tests cover forged cookies, cross-user reads and writes, and deletion.
- MT5 credentials: encrypted with AES-256-GCM, a key derived per user, per account and per password type; the master key exists only as a Worker secret (never in the database, Git or the browser). Investor password is the default. A Master password is accepted only with explicit consent, is stored only if the user ticks that consent, and "import once" deletes it after the first successful import (or after 24 hours unused). A password labelled Investor that turns out to allow trading is refused and deleted.
- Read-only: LedgerFX never sends orders. The collector uses history and account-info calls only.
- **Honest limits**: the operator (you) can technically decrypt stored credentials, because the Worker must use them to sync. Users should prefer Investor passwords and a prop firm's own rules still apply; LedgerFX does not bypass any broker or prop-firm restriction. Each broker server must accept the login from GitHub's cloud addresses; a few prop firms block such logins and the user will see that reason. MT5 error codes are coarse, so the explanation is a best diagnosis from the code and the terminal log, not a certainty.

## 8. Troubleshooting
| Symptom | Likely cause | Fix |
|---|---|---|
| Site shows 503 "missing secrets" | A Worker secret is not set | Run the three `wrangler secret put` commands |
| Account stuck on *Verifying login* | Runner has not run yet | Run *MT5 Managed Sync* manually (mode `queue`), or enable `MT5_SYNC_ENABLED` |
| *The broker rejected the login* | Wrong login, password type or server | Reconnect with the Investor password and the exact server name from MT5 |
| *Server not found* | Server typed differently from MT5 (File, Open an Account) | Copy the name exactly |
| Backups missing | VM reclaimed or `.env` wrong | `docker compose logs backup`; recreate the VM from `cloud-init.yaml`, re-run 2.5 |
| Oracle VM was reclaimed | 7 days idle | Recreate it (steps 2.4 and 2.5). The app is unaffected; the previous backups remain in Object Storage |
| Sync stops at month end | GitHub free minutes used | Wait for reset, lower sync frequency |

## 9. Local development and tests
```bash
npm install --legacy-peer-deps
npm test                                   # app, worker protocol, multi-user, Python worker
npx wrangler dev                           # local Worker with Durable Objects
BASE_URL=http://localhost:8787 WORKER_TOKEN=... node scripts/smoke-multiuser.mjs
BASE_URL=http://localhost:3000 WORKER_TOKEN=... node scripts/e2e-multiuser-ui.mjs   # real browser, desktop + mobile
BASE_URL=http://localhost:3000 WORKER_TOKEN=... node scripts/e2e-tabs-ui.mjs
```
Run the app on one machine in Node mode with `LEDGERFX_MULTIUSER=1 CREDENTIAL_ENCRYPTION_KEY=... SESSION_SIGNING_SECRET=... WORKER_TOKEN=... npx tsx server.ts` (data in `./data`). Browser tests use three sign-ups per run, so restart the server between runs or set `REGISTER_LIMIT_PER_HOUR`.
