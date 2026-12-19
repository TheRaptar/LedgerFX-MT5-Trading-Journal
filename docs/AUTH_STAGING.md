# CurrencyFied — email signup and password recovery launch checklist

For Mathesh: the existing production code supports these flows. The gate is closed until Terms and Privacy pages are approved; email recovery is disabled until an email sender is connected. **This document and PR do not activate production.** Google and Apple can be set up later, independently.

## 1. Isolate the test site

These instructions are for an approved operator signed into Cloudflare, from a checkout of this branch. The separate `wrangler.staging.jsonc` deliberately names a different Worker (`ledgerfx-staging`), uses its own SQLite Durable Object classes, no production domain/route, no cron, no legacy journal and no backup or managed-sync credentials. Never copy production secrets or restore production data here.

```bash
npm install --legacy-peer-deps
npm run build
node scripts/build-auth-staging.mjs
npx wrangler deploy --config wrangler.staging.jsonc --dry-run
# Only after operator approval; this creates the dedicated staging Worker:
npx wrangler deploy --config wrangler.staging.jsonc
```

Open the new staging Worker in Cloudflare and protect its workers.dev address with Access limited to authorised testers (see [Cloudflare Workers Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)). Confirm an unauthenticated browser cannot enter. Registration initially stays closed. The two HTML fixtures are **not real or approved policies**, and are only in `dist-staging`. The production build remains unchanged.

Set fresh random **staging-only** values for `CREDENTIAL_ENCRYPTION_KEY` and `SESSION_SIGNING_SECRET` (32+ characters) privately with Cloudflare secrets or `npx wrangler secret put NAME --config wrangler.staging.jsonc`. Do not use production values. In the staging dashboard only, set these plain variables, using the actual staging origin printed by the deploy (not a made-up hostname):

| Setting | Value |
| --- | --- |
| APP_URL, PUBLIC_APP_ORIGIN | actual HTTPS staging origin |
| AUTH_TERMS_URL | staging origin + /__staging/terms.html |
| AUTH_PRIVACY_URL | staging origin + /__staging/privacy.html |
| EMAIL_RECOVERY_ENABLED | 0 |
| REGISTRATION_OPEN | true, only after Access protection and fixtures are verified |

Do not configure LEDGERFX_LEGACY_STORE, WORKER_TOKEN, BACKUP_TOKEN, GH_DISPATCH_TOKEN, GH_REPO, WORKER_WAKE_URL, production provider keys or real broker credentials there. Do not enable public access to staging. The staging config preserves operator-set variables; verify status after any redeploy. When finished, set REGISTRATION_OPEN=false and leave Access protection in place.

## 2. Test

Use the protected staging site in a browser: create a synthetic account, save the recovery code securely for this test, log out, sign in and recover with the code. Confirm the old password and old session no longer work. Verify a second test user sees none of the first user's journal. Delete synthetic accounts when done. Never use an existing real account or legacy journal as test data.

An automated recovery-code smoke test is available: set STAGING_URL to that exact ledgerfx-staging workers.dev origin and, through your private local environment, CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET for a service-token policy scoped to staging. In an authorised test window while registration is open and email recovery/Turnstile are off (Access protection must remain on), run `node scripts/smoke-auth-staging.mjs`. It refuses the production hostname and non-synthetic policies, checks login and code rotation, and removes its uniquely named test user. It must not be run against real customer data. A cleanup error needs operator inspection.

## 3. Connect email recovery

Use Resend's dashboard to verify a sending subdomain (proposed: `mail.currencyfied.com`). Copy only the DNS records shown in the provider dashboard; do not alter the site's existing routes, DNS or mail records. Check current free plan limits, obtain owner approval for the sender and processor, and do not upgrade. Disable both open and click tracking so login links are not tracked. Create a restricted sending-only key for that verified domain, and put it into the staging Worker secret store as RESEND_API_KEY. Set RESET_EMAIL_FROM to the actual verified sender address and EMAIL_RECOVERY_ENABLED=1.

Register a test account using a mailbox you control; follow the verification link while signed in to that same test account. Sign out, choose Forgot password, receive the reset email, reset the password, confirm the link cannot be reused, the old password fails, and the new password succeeds. Save the new recovery code during the test. No actual email is sent by the repo tests; this live mailbox test is mandatory before production.

## 4. Public signup release (separate approval)

Prepare distinct, versioned public Terms and Privacy pages after confirming legal operator identity/contact, actual providers, retention/deletion and data transfers. Publish only after owner review. Synthetic fixtures must never be used for production policy URLs. Verify both URLs unauthenticated. Only after successful staging tests and owner release approval, set the production public origin, approved policy links, verified sender (production-specific secret), recovery enablement, and finally REGISTRATION_OPEN=true. Use a deployment-managed setting or Worker secret binding for production settings so the next Wrangler deploy does not silently replace dashboard-only variables; don't commit credentials. Review the production auth status and confirm a controlled signup/verification/reset. Do not merge automatically: main deploys production.

Rollback: close only registration (REGISTRATION_OPEN=false) if signup misbehaves; existing sign-in and recovery codes stay available. Disable EMAIL_RECOVERY_ENABLED independently if email fails. Do not delete user data or rotate encryption keys as part of rollback.

## 5. Oracle near-real-time pilot

On the existing Oracle Ubuntu machine, not your PC, first run `uname -m; free -m; df -h /; vmstat 1 3`. This installs nothing. Share architecture, memory/swap, disk capacity and CPU sample, not host identifiers or secrets. The collector host probe now also has a minimal `--summary` option (no process/container names or outbound network checks).

The 1 GB Micro is constrained. Check headroom at normal load while backups run. Only if viable, follow the [Oracle pilot guide](../mt5-collector/oracle/README.md): single isolated Wine prefix, MT5 logged in with Investor Password, Windows Python and IPC probe, then the event-triggered collector (OnTradeTransaction EA and native filesystem notification) against a test account. Measure first-load memory, swap, end-to-end delay, idle no-history-fetch behaviour, duplicates and reconnection. No timed trade polling for this pilot. Stop if backups or the VM are threatened; keep managed sync as fallback. Do not execute trades as tests, provision paid services or change firewall/security settings without approval.
