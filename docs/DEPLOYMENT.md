# LedgerFX deployment and operating guide

The core journal, sync and backup setup can run on free tiers. Optional identity and email services have their own eligibility, fees and limits.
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
It prints `CREDENTIAL_ENCRYPTION_KEY`, `SESSION_SIGNING_SECRET`, `WORKER_TOKEN` (sync runner) and `BACKUP_TOKEN` (backup job only), and (if `age` is installed) creates `backup-private.key`.
Save all of them in a password manager. **If `CREDENTIAL_ENCRYPTION_KEY` is lost, stored MT5 passwords cannot be decrypted** (users would have to reconnect). Keep `backup-private.key` offline; without it backups cannot be read, and anyone who finds only the backups cannot read them either.

### 2.2 Cloudflare (reason: the app refuses to start without its keys, on purpose)
```bash
npx wrangler secret put CREDENTIAL_ENCRYPTION_KEY
npx wrangler secret put SESSION_SIGNING_SECRET
npx wrangler secret put WORKER_TOKEN
npx wrangler secret put BACKUP_TOKEN
```
Paste each value when asked. They are stored by Cloudflare, not in Git. Do this **before merging the pull request**: the deploy workflow publishes on merge, and until the first two secrets exist the site answers "503, missing secrets".
To let Cloudflare start sync runs itself (recommended; it saves GitHub minutes), also set `GH_REPO` (`TheRaptar/LedgerFX-MT5-Trading-Journal`, a plain variable) and the secret `GH_DISPATCH_TOKEN`: a *fine-grained* GitHub token limited to this one repository with only *Actions: Read and write*, 90-day expiry. Without it, the 6-hourly GitHub fallback schedule is used.
Optional: set both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` for the signup bot check. Keep the secret on the server. `REGISTER_LIMIT_PER_HOUR` defaults to 5 per network address per hour. New registrations are off by default; see section 2.7.

### 2.3 GitHub (reason: the free Windows runner needs to know where to sync)
Repository Settings, Secrets and variables, Actions:
- Secrets `LEDGERFX_URL` = `https://currencyfied.com` and `WORKER_TOKEN` = the same value as in 2.2. This is one operator secret for the whole service, not one per user. It lets the runner claim due accounts **including their decrypted passwords**, so treat repository write access as sensitive: anyone who can edit workflows can read it. It cannot export backups (that needs `BACKUP_TOKEN`, which is never put in GitHub). Users' MT5 passwords are never in GitHub.
- Variable `MT5_SYNC_ENABLED` = `true` to turn on the hourly schedule. You can always run the workflow by hand.
- Remove the old per-account `MT5_LOGIN`, `MT5_PASSWORD`, `MT5_SERVER` secrets. They are no longer used.

#### Which GitHub secrets are actually needed
| Secret | Needed? | Used by |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Yes | Deploy workflow (publishes the site) |
| `OWNER_PASSCODE` | Yes, while the deploy workflow lists it | Deploy workflow passes it to the Worker; only used to claim the original single-owner journal |
| `LEDGERFX_URL` | Yes | MT5 Managed Sync workflow (where to claim due accounts) |
| `WORKER_TOKEN` | Yes | MT5 Managed Sync workflow (same value as the Worker secret) |
| `MT5_LOGIN`, `MT5_SERVER`, `MT5_INVESTOR_PASSWORD` | **No, remove** | Old single-account sync. No workflow reads them. Each user's MT5 password is stored encrypted by the app, never in GitHub |
| `LEDGERFX_INGEST_TOKEN`, `LEDGERFX_INGEST_URL` | **No, remove** | Old collector-in-Actions setup. The collector reads its token from the user's own PC |

Keeping unused passwords in GitHub only adds risk (anyone with write access to the repository can read secrets through a workflow), so delete the "No" rows.

#### Near-real-time sync
The cloud runner installs MetaTrader 5 on each run, so managed sync remains a scheduled/manual fallback. The preferred near-real-time pilot is the [event-triggered collector](../mt5-collector/README.md#event-triggered-live-sync-pilot): one continuously running Investor Password MT5 terminal, a small `OnTradeTransaction()` EA, native filesystem notifications and the existing incremental read-only HTTPS ingest. No fixed-interval trade polling for this pilot. The Accounts page provides a URL and scoped token. Test the real Oracle/Wine host before promising unattended latency; browser refresh and broker/network delays are separate. The legacy polling mode is still available for existing installations, but is not the planned Oracle method.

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
The script prints a *public* deploy key. Add it at GitHub, repository Settings, Deploy keys (read-only). Then edit `/opt/ledgerfx/deploy/oracle/.env` (copy of `.env.example`): fill `BACKUP_TOKEN`, `BACKUP_AGE_RECIPIENT` (the `age1...` public key line) and `OCI_NAMESPACE`, then:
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

### 2.7 Optional public accounts, Google/Apple and recovery email

Keep registration closed until the owner approves and publishes the Terms of Service and Privacy Policy. Set distinct, public HTTPS URLs in `AUTH_TERMS_URL` and `AUTH_PRIVACY_URL`; use version-specific paths so a material policy change gets a new URL. Both the email and social registration routes require the user to accept those exact links. Set `REGISTRATION_OPEN=true` only after verifying that the published links work. An unset value, `false`, missing links, or partial Turnstile setup keeps signups closed without disabling existing sign-in or recovery codes. No policies are provided by this repository.

For browser redirects and email links, set `PUBLIC_APP_ORIGIN=https://currencyfied.com` (HTTPS origin only, no path/query/hash), or the public HTTPS origin of the environment you are setting up. Use that exact hostname in the browser. These settings apply to both the Worker and Node standby. Supply Cloudflare settings as deployment-managed vars or Worker bindings; `npx wrangler secret put NAME` can set any binding interactively, including non-sensitive auth settings, without committing it. For Node, use its private environment file. Do not put client secrets or email keys in Git, chat, browser code, or `VITE_*` variables.

| Feature | Operator setup |
| --- | --- |
| Google | Create a Web application OAuth client and set its consent screen in Google Cloud. Register the exact callback `https://currencyfied.com/api/auth/oauth/google/callback` (GET). Set `GOOGLE_OAUTH_CLIENT_ID` and the server secret `GOOGLE_OAUTH_CLIENT_SECRET`. Enable production access only after any required Google consent-screen steps. See [Google OpenID Connect](https://developers.google.com/identity/openid-connect/reference). |
| Apple | Set up Sign in with Apple, its primary App ID and web Services ID in Apple Developer. Register the website domain and exact return URL `https://currencyfied.com/api/auth/oauth/apple/callback` (Apple submits a form POST). Set `APPLE_OAUTH_CLIENT_ID` to the Services ID and `APPLE_OAUTH_CLIENT_SECRET` to the operator-generated Apple client-secret JWT, **not** the private signing key. Rotate that secret before it expires. See [Apple web setup](https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms) and [token configuration](https://developer.apple.com/documentation/SigninwithAppleRESTAPI/Generate-and-validate-tokens). |
| Email verification and password reset | Verify a transactional sender domain in Resend, turn off click/open tracking, and set `RESET_EMAIL_FROM` to a plain address at that domain. Create a domain-scoped sending key and store it as `RESEND_API_KEY`. After approving the mail service and its data handling, set `EMAIL_RECOVERY_ENABLED=1`. For Apple Hide My Email addresses, register the outgoing mail source with [Apple Private Email Relay](https://developer.apple.com/help/account/capabilities/configure-private-email-relay-service/). See [Resend domain setup](https://resend.com/docs/dashboard/domains/introduction). |

Provider accounts are identified by the provider and its stable subject, not by their email address. If a local account already uses the same email, the app does not automatically link or replace it. Keep the same provider client ID when rotating credentials or restoring provider accounts. On standby, either use an approved callback for the standby hostname with the same client IDs or leave the provider disabled there. A provider account can use its saved recovery code to set an email password later if desired.

Email resets only work for verified addresses. A provider's authoritative email assertion can verify the address at signup; other users can follow the verification link while signed in to the same account, or ask for a fresh link in Settings. Existing unverified addresses have not been silently enrolled. Reset links are one-use, expire in 20 minutes, and revoke existing sessions and rotate the recovery code after a successful change. If email recovery is not configured, saved recovery codes still work without an email service.

Test each enabled feature against an isolated HTTPS staging deployment before allowing public signup. Verify both providers' signup and repeat sign-in, a verification and reset with a test mailbox, and the recovery-code flow. Keep the staging database, provider settings and test mail separate from production. The ordinary local test suite uses synthetic policies and mocked provider/email calls.

## 3. Your first run
1. Open a pull request review, merge when you are satisfied (the Cloudflare deploy runs from `main`).
2. After setting up approved policies and opening signup (section 2.7), open `https://currencyfied.com` and choose *Create an account*. If you have an original vault, use email registration and enter its existing password under *Original journal password* to move the journal into the account (possible once). Save the displayed recovery code.
3. Accounts, Connect MT5 account: enter login, server and the **Investor** password. The status goes *Verifying login*, then *Connected* after the next runner pass (run the workflow by hand with `mode = queue` for an immediate pass).

## 4. Day-to-day operation
- **Sync**: each account has its own schedule (hourly to daily). A failing account never blocks others; the user sees the reason and what to do. Failures that retrying cannot fix (wrong password, expired account) pause that account until the user reconnects.
- **Users**: sign-up, sign-in, password change, delete account (erases all of that user's data, screenshots and stored passwords) are self-service. Lost password: use the saved recovery code, or use email recovery if it is enabled and your address is verified.
- **Logs**: Cloudflare dashboard, Workers, Logs. GitHub: Actions, *MT5 Managed Sync* run summary shows synced/failed counts. Passwords are redacted and never logged.
- **Rotating secrets**: `WORKER_TOKEN`: set the new value in Cloudflare and GitHub. `BACKUP_TOKEN`: Cloudflare and the VM `.env`. `SESSION_SIGNING_SECRET`: sign everyone out. `CREDENTIAL_ENCRYPTION_KEY`: do not rotate casually; stored MT5 passwords become unreadable and users must reconnect.

## 5. Backups and recovery
- **Nightly** at the VM: every user is exported, compressed, encrypted with your public age key and uploaded to `ledgerfx-backups/daily/`. The last 30 days are kept (about a few MB per user; the 20 GB free allowance is very large for this).
- **What a backup contains**: trades, journals, screenshots, settings, hashed passwords, and MT5 credentials *still encrypted with your Worker key*. It does not contain plaintext passwords.
- **Restore everything** (on your computer, with `age`, `jq`, `curl` and the backup file downloaded from the Oracle console):
  ```bash
  export LEDGERFX_URL=https://currencyfied.com BACKUP_TOKEN=<your backup token>
  bash deploy/oracle/backup/restore.sh ledgerfx-20260101T000000Z.tgz.age backup-private.key            # all users
  bash deploy/oracle/backup/restore.sh <file> backup-private.key <store_name>                        # one user
  ```
  Restored users sign in with their old password, and automatic sync resumes because credentials are restored under the same store name. Restoring into a different Worker with a different `CREDENTIAL_ENCRYPTION_KEY` keeps the data but users must reconnect their MT5 accounts.
- **Practice it**: the procedure was rehearsed (back up, delete user, restore, sign in, credential usable) against a local server.
- Cloudflare also keeps point-in-time recovery for SQLite Durable Objects, but it is per database and not wired into an operator tool here; the nightly export is the supported path.

## 6. Free-tier limits and what happens at the edge
Figures below come from the vendors' documentation as of this review; confirm them before the service grows.

**GitHub Actions** (the only allowance that can realistically run out). GitHub Free includes $12 of compute a month for private repositories; Linux costs $0.006 a minute and Windows $0.010. How the design stays inside it:
- Cloudflare's free hourly Cron Trigger checks the queue and starts the Windows run **only when an account is due**. Nothing runs, and nothing is billed, when nothing is due.
- Every account syncs on fixed UTC slots (6-hourly, twice a day (default) or daily, nothing more frequent), so all users due in a slot share **one** Windows run. Failed accounts retry on the hourly grid with backoff, and accounts that need the user to act are paused instead of retried.
- "Sync now" and new accounts also start a run, capped at 12 per day.
- Estimate (not yet measured; the MT5 install step is the unknown): about 8 minutes per Windows run, about $0.08. Twice-a-day slots are about 60 runs a month, about $5, leaving room for extra runs. Check the real figure after the first week under GitHub Settings, Billing and usage, and look at the run duration. If it is higher, move users to daily.
- Keep GitHub's budget/spending limit at $0 (Billing, Budgets and alerts) so the worst case is that syncing pauses until next month, never a charge. A public repository would make standard runners free, but only do that if no secrets or private data are in the code history.

**Cloudflare free plan** (exceeding a limit returns errors for that operation; it does not bill): Workers 100,000 requests a day and 10 ms CPU per request (the Worker only routes and checks signatures; password hashing runs inside each user's Durable Object, whose limit is 30 s); Durable Objects 100,000 requests, 100,000 rows written and 5,000,000 rows read per day, and 5 GB stored in total. Rows written and read are the limits to watch:
- Sessions are touched at most once a minute, and the dashboard refreshes every 2 minutes only while the tab is visible.
- Each dashboard load reads the user's full history. A user with 5,000 trades who keeps the tab open all day reads roughly 5,000 rows x 700 refreshes = 3.5 million, i.e. **a few such users could use the day's read allowance**. This is fine for a handful of users and the main reason this design is not meant for hundreds of active users on the free plan. If limits are hit, users see errors until 00:00 UTC. Mitigations, in order: raise the refresh interval, add a lightweight status endpoint, or (only with your approval) move to Workers Paid at $5 a month.
- 20 MB of screenshots per user: 5 GB covers about 250 users at the cap.

**Oracle Always Free**: stay inside the Always Free shapes. 50,000 Object Storage requests a month is far above one nightly upload plus pruning. The backup VM may be reclaimed if idle.

Allowances change. Re-check GitHub, Cloudflare and Oracle pricing pages quarterly.

## 7. Security model
- Passwords: users' own passwords are salted, slow-hashed; sessions are HttpOnly, SameSite=Strict, Secure cookies with CSRF protection; signup and email requests use registry-backed limits; existing password sign-in and worker limits are per instance. Turnstile can add a signup bot check.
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


**Move to email-only recovery safely.** The public signup page no longer prompts
for the original journal password; it remains an operator migration path until
the email-only cutover. Password resets completed by verified email never issue
a new recovery code, and invalidate the previous code and all sessions.

1. Verify real Resend delivery to an isolated test address; test a complete
   signup, mailbox verification, forgot-password and login with the new password.
   Test Google OAuth signup/signin separately with the configured exact callback.
2. Authenticate as the existing backup operator (do not put its token in chat)
   and inspect the **counts only** at
   `GET /api/worker/backup/email-recovery-readiness?offset=0`. Follow each
   `nextOffset` until null; do not proceed if any page reports
   `unverifiedLegacy` or `unreadable` above zero. Ask existing unverified users
   to sign in and verify their own mailbox; never mark them verified manually.
   Resolve any unclaimed original journal separately.
3. Only then set `EMAIL_ONLY_RECOVERY_ENABLED=1` alongside working
   `EMAIL_RECOVERY_ENABLED=1`, sender and secret. This removes recovery-code
   issuance from new signup, hides the alternate code flow and disables
   `/api/auth/recover` (HTTP 410). New code-less password accounts and
   non-authoritative OAuth email accounts must verify the mailbox before accessing
   any journal data, including after a config rollback. Old, unverified journals
   cannot be reset by an unverified email. Verified legacy hashes are retired
   when the user signs in and checks auth status; previously retained encrypted
   backups age out normally. If mail credentials become unavailable, new signup
   closes rather than silently issuing old codes.
   This change does not unlock social login until valid OAuth credentials are
   configured with the provider; no automatic linking on matching email alone.

