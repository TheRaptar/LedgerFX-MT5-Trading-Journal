> **Status (implemented).** The decisions in this proposal were revised for a zero-cost constraint: Cloudflare Workers + per-user SQLite Durable Objects host the app; the GitHub Actions Windows runner is the MT5 sync worker; the Oracle Always Free VM provides encrypted backups and an optional standby. See `docs/DEPLOYMENT.md` for the as-built design and operating guide.

# LedgerFX multi-user architecture proposal

Status: proposal, no code changed. Written after reviewing the repo (single-vault app: one password, one
Durable Object named `primary`, shared GitHub secrets for the MT5 collector).

## 1. What exists today

| Area | Today | Limitation for a multi-user product |
|---|---|---|
| Auth | One vault password (scrypt), bearer token kept in memory | No users, no registration, reload logs you out |
| Data | One `LedgerDO` Durable Object (`idFromName('primary')`) holding every table | Everything is one tenant |
| MT5 sync | GitHub Actions Windows runner, one set of secrets (`MT5_LOGIN`, password, server) | One account only; adding an account means editing secrets |
| Alternative sync | Per-account revocable ingest token (collector pushes, no password stored) | Needs a Windows PC the user runs |

## 2. Facts that shape the design

- The MT5 Python API only works with the Windows desktop terminal. `initialize()` takes `login`, `password`,
  `server`, `timeout`, `portable` and refers only to "the trading account password"; it has no way to say
  "investor" ([MQL5 docs](https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py)).
- Master password gives full rights; investor password is view-only ([MetaTrader 5 help](https://metatrader5.com/en/terminal/help/startworking/authorization)).
  A master-password session can place trades, so safety comes from our code never calling any order function
  and from the collector refusing trade-enabled sessions unless the user opted in (already implemented).
- There is no public API listing MT5 servers or telling us whether a server issues investor passwords. The only
  reliable test is a real login attempt. Server discovery therefore uses a curated catalogue plus free text.
- GitHub: standard runners in public repos are free; private repos include $12/month of compute and Windows
  costs $0.010/min vs $0.006/min Linux ([GitHub docs](https://docs.github.com/en/billing/concepts/product-billing/github-actions)).
- Cloudflare free plan, SQLite Durable Objects: 100k requests/day, 13,000 GB-s/day, 100k rows written/day, 5 GB
  total ([Cloudflare docs](https://developers.cloudflare.com/durable-objects/platform/pricing)).

## 3. Proposed architecture

```
Browser ──HTTPS, HttpOnly session cookie──▶ Worker (router)
                                              │ resolves session → userId
                          ┌───────────────────┴────────────────────┐
                          ▼                                        ▼
                  RegistryDO (one)                         UserDO (one per user)
                  email → userId, password hash,           accounts, deals, journals, settings,
                  sessions, rate limits, server            encrypted MT5 credentials,
                  catalogue stats                          sync jobs and status
                                                                  ▲
GitHub Actions Windows worker ──Bearer WORKER_TOKEN───────────────┘ (via Worker: claim → sync → report)
```

**Isolation by construction.** Every request is routed to `UserDO` named by the session's userId. A user's code
path has no way to name another user's object, and each object has its own SQLite database, so there is no
`WHERE user_id = ?` to forget. Tests assert that user A's token can never read, write or sync user B's account.

**Auth.** Email + password (scrypt, already in use), random 256-bit session tokens stored hashed, delivered as
`HttpOnly; Secure; SameSite=Strict` cookies (so reload keeps you signed in), login/registration throttling, and
Cloudflare Turnstile (free) against bot sign-ups. Account recovery uses one-time recovery codes shown at
sign-up, because no free transactional email is set up. The existing vault becomes user #1 with its data intact.

**Credential vault.** Per-account credentials are AES-256-GCM encrypted with a key derived (HKDF) from a Worker
secret plus userId and accountId, so a copied ciphertext cannot be decrypted under another row. Passwords never
reach logs, the frontend after submission, or Git. "Disconnect" overwrites and deletes the ciphertext.

**Password policy.**
1. Investor password (recommended): stored encrypted, syncs automatically.
2. Master password, "use once": imports history one time, never stored, no automatic sync.
3. Master password, "keep connected": only after an explicit consent screen explaining that this password can
   trade, stored encrypted, sync stays read-only by code. Off by default.
4. No password at all: Windows collector push (token) or statement/CSV import.

**Sync worker.** The GitHub workflow stops holding user credentials. Its only secret is `WORKER_TOKEN`.
Each run: `POST /api/worker/claim` returns a small batch of due accounts with credentials decrypted in memory
over TLS, the worker logs in to each sequentially in its own try/except, and `POST /api/worker/report` writes
status per account. One failure never blocks the others. The Worker triggers `workflow_dispatch` right after an
account is added, using a fine-grained token limited to Actions. The same protocol also works from a cheap
Windows VPS if free minutes run out.

**Honest limits.**
- Verification cannot be instant: the login happens on the Windows worker, so a new account shows
  "Verifying" for roughly 2 to 6 minutes before it turns Connected or Failed.
- MT5 returns coarse error codes; "Invalid account" covers a wrong login, wrong password or wrong password type.
  The worker will also read the terminal's own log lines to separate "invalid account", "no connection" and
  "timeout", and the UI will explain which fixes apply. A cause is stated only when the evidence supports it.
- Capacity: a private repo's included $12 buys about 1,200 Windows minutes a month, so batching accounts in one
  run (not one run per account) matters; expect a few dozen accounts at 3 to 6 hour intervals. A public repo
  (credentials are never in Git) or a small VPS lifts that.
- Anyone who operates LedgerFX can technically decrypt stored credentials. This is the trust model of any
  hosted journal; the investor-only default and the use-once mode exist to limit exposure.

## 4. Server detection

A searchable catalogue (FundingPips, FundedNext, Pepperstone, IC Markets and others) maps server name → firm,
typical password types and notes. Unknown servers are accepted as free text. Servers that verify successfully
are recorded as "known to work" so the catalogue improves. We never claim a server supports investor login
until a real attempt succeeds.

## 5. Delivery plan (separate PRs, each with tests and browser checks)

| # | Branch | Content |
|---|---|---|
| 13 | feat/prop-firm-tracker | Prop-firm rule tracker (open) |
| 14 | feat/multi-user-auth | RegistryDO + UserDO, registration/login, cookie sessions, vault migration, isolation tests |
| 15 | feat/account-connection | Credential vault, Add MT5 Account wizard, server catalogue, consent flow, status model |
| 16 | feat/sync-worker | claim/report API, workflow rewrite, per-account isolation, error taxonomy, dispatch on add |
| 17 | feat/analytics-history | Analytics, Trade History filters/sorting/detail, strategy analysis |
| 18 | feat/journal-settings | Journal (notes, screenshots, strategies, emotions, mistakes, reviews), Settings |
| 19 | feat/app-shell | Navigation, per-account dashboards, responsive polish |

Screenshots (journal) would use Cloudflare R2's free tier rather than Durable Object storage.
