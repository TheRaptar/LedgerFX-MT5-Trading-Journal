# Oracle / Linux host probe for MT5 under Wine

`mt5_host_probe.sh` is a **read-only** check that answers one question: can this Linux machine
realistically host one MT5 terminal under Wine?

It installs nothing, uses no `sudo`, reads no passwords or tokens and sends no data anywhere.
The only network traffic is two HTTP HEAD requests, to the MetaQuotes and WineHQ download hosts,
to confirm they are reachable.

```bash
# on the Oracle VM
curl -fsSLO https://raw.githubusercontent.com/TheRaptar/LedgerFX-MT5-Trading-Journal/main/mt5-collector/oracle/mt5_host_probe.sh
less mt5_host_probe.sh      # read it first
bash mt5_host_probe.sh
```

The full report includes process and container names. For a minimal report, run `bash mt5_host_probe.sh --summary` instead: this skips process/container names and external connectivity checks. Share only architecture, CPU sample, memory/swap, disk capacity and verdict. No passwords or tokens.

## Oracle pilot update

Wine Staging 11.22 (Noble, amd64 and i386) in a separate directory with
a refreshed Windows 11 prefix and WINEDLLOVERRIDES=mscoree,mshtml=
started terminal build 6416 on the Micro. MetaEditor compiled the event
EA cleanly. Embedded Windows Python 3.12 received a synthetic file change
through WindowsApiObserver in a disposable clone without a Z: mapping.
Signed-out initialization still returned -10005. The
[Oracle demo test](https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal/actions/runs/50668973079/attempts/4)
verified the demo investor identity, fresh eight-byte startup notification,
and read-only history access. Actual transaction delivery, accepted journal
ingest, and sustained capacity remain unverified. Keep public activation off.

For isolated demo staging only, CF_DEMO_STARTUP=1 enables the verified
MetaQuotes-Demo startup sequence. It briefly writes the login configuration
to a private tmpfs directory. Swap may contain memory pages. The terminal
does not save the password between connections. All other accounts still use
the Python bridge without an INI password.
The host has 952 MiB RAM. Keep capacity at one for testing.

## Earlier validation on 20 December 2026

The Oracle x86 Micro ran Wine 11 after a prefix repair. The disposable
win64 prefix had a populated System32 and an empty SysWOW64. A normal
command failed with c0000135. Resetting the disposable prefix's
`.update-timestamp` to 0 and letting Wine refresh under Xvfb with optional
Mono and Gecko prompts disabled populated SysWOW64. Both `cmd /c ver`
and a registry query passed after restarting Wine. The official MT5
installer then displayed a debugger warning, as on Wine 9. No terminal
was installed in that test prefix. Keep the live supervisor disabled.

[Native Windows run 50654145793](https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal/actions/runs/50654145793)
compiled the EA cleanly. Python initialization timed out with -10005.
The revised validation workflow tests native file delivery using a synthetic
marker, then starts a writable portable terminal before attaching Python.
[Run 50659680544](https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal/actions/runs/50659680544)
timed out even with a 120-second timeout and a responsive portable terminal.
[Run 50660057476](https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal/actions/runs/50660057476)
passed the two-directory native marker isolation test. Closing the first-run
account wizard did not resolve -10005.
[Run 50660396256](https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal/actions/runs/50660396256)
timed out in both default and portable modes, but Python returned a version
response after portable initialization failed. This is diagnostic only.
The host still requires successful initialization, the assigned investor
identity, an active connection and an EA marker. With no previous account on these
runners, these results cannot establish whether an assigned investor login
would work. Keep scheduled sync and backups active. Never use production
credentials in this diagnostic.

## One-terminal pilot (not yet validated on Oracle)

The Ubuntu image size is not the VM's free disk space. Use the `Disk` and
`Memory and swap` sections of the host probe. On the 1 GB x86 Micro, keep
the current managed collector running and treat the Wine terminal as a trial,
not as a replacement. Do not stop backups or add a second terminal to make the
trial pass. A 500 MB available-memory warning in the probe is a heuristic.

1. Run the host probe while the VM is doing its usual work. If already short
   on RAM or regularly swapping, stop here. Do not install anything just to run
   the host probe.
2. Only after a healthy preflight, set up one isolated Wine prefix with the
   broker's MT5 desktop and x64 Windows Python. MetaQuotes publishes
   [Linux installation guidance](https://www.metatrader5.com/en/terminal/help/start_advanced/install_linux).
   Use Windows Python in that same prefix for the collector requirements, not
   Ubuntu Python. Open MT5 on the same Wine user/display and sign in with an
   Investor Password directly in MT5. Never paste MT5 or ingest credentials
   into an issue, terminal command or chat.
3. Run the credential-free IPC gate with the same prefix and display. For
   example, in Bash from the collector checkout, substitute the actual paths:

   ```bash
   export WINEPREFIX="$HOME/.mt5-pilot"
   PYTHON_EXE="$WINEPREFIX/drive_c/path/to/python.exe"
   MT5_EXE='C:\Program Files\MetaTrader 5\terminal64.exe'
   wine "$PYTHON_EXE" "$(winepath -w "$PWD/mt5-collector/oracle/wine_ipc_probe.py")" \
     --terminal-path "$MT5_EXE"
   ```

   This can start the named terminal, but does not send orders, read history,
   export account details, or push records. If it fails, keep managed sync.
   A passing result reports a disabled trading flag, not proof of the password
   type; confirm the Investor Password in the MT5 UI before continuing.
4. With manual investor confirmation, follow the [event-triggered collector guide](../README.md#event-triggered-live-sync-pilot). Compile the read-only CurrencyFiedTradeEvents EA in MT5, attach one copy to a chart and start Windows Python with `--watch-events` pointing to the terminal-local marker. The EA uses `OnTradeTransaction()` to notify the collector; native file events wake it, rather than periodic trade polling. Startup and reconnect catch-up, plus retries of failed imports, preserve the existing duplicate-safe ingest. Its small connection-check timer does not read trade history.
5. Use a separate test account and staging ingest URL/token. Confirm the EA can run under an actual Investor Password, notification delivery under Wine, IPC, idle no-history-fetch behaviour, and latency from a **naturally occurring** account event to the journal. Do not place orders for testing. Observe memory, swap and CPU, verify no duplicates after restart, and check reconnect recovery. If native notifications, EA events or resource headroom fail, stop this trial; do not silently revert it to 30-second polling. Keep scheduled managed sync as an independent fallback. Roll back by stopping the pilot collector and removing its EA/terminal only.

## If the pilot is too tight

- Keep scheduled managed sync as the no-PC fallback; it is not real time.
- If available within your Always Free quota and storage, an isolated second
  x86 Micro can separate the pilot from backups, but it still has 1 GB RAM.
  Use Ampere A1 for native ARM services if helpful, not as a drop-in Wine host
  for Windows x86 MT5.
- If your broker provides supported read-only deal events or a streaming API
  for your account, evaluate that before writing an EA or buying Windows
  hosting. An event-driven EA also still needs a reliably running terminal.

## Local check (no terminal or broker)

```bash
python3 -m unittest discover -s mt5-collector/oracle -p 'test_*.py' -v
```

The IPC tests use a fake MT5 module. A passing test suite does not validate a
real Wine installation or live broker connection.


## Website-managed live fleet (pilot, disabled by default)

This is the production-code path for users who do **not** install anything.
A user stores their Investor password in CurrencyFied, then enables
**Near-real-time sync** in Accounts. The registry admits at most the configured
number of leases (one per tenant), each with a distinct account-only ingest
capability. An Oracle supervisor creates a separate disposable Wine prefix per
lease, logs in with the Investor password via the MT5 Python bridge, and starts
the transaction EA automatically. Idle lease heartbeats check process/account
health, **not** trade history. MT5 deal collection happens on startup, native
`OnTradeTransaction()` notifications, reconnect and failure catch-up only.
Scheduled sync is disabled. Users without a live slot can use manual sync.

### Staging and operator setup (one time, NOT per customer)

1. Use an **isolated staging** CurrencyFied deployment with disposable test
   users and a separate database. Do not set the enable flag in production
   until all acceptance tests below pass. Generate a new 32-byte base64url
   secret (43 characters); never reuse the scheduled worker, backup or session
   signing secret. Put it in the staging Worker's secret
   `LIVE_SYNC_HOST_TOKEN`; set `LIVE_SYNC_ENABLED=true` and
   `LIVE_SYNC_MAX_SESSIONS=1` in staging only. Set the same secret in an
   operator-owned 0600 file on the Oracle host. Do not put it in the repo,
   chat, command-line arguments, or logs.
2. Run as a dedicated unprivileged Linux operator/service account, on a private
   Xvfb display (no public VNC or X11). Leave scheduled sync and backups off.
   Prepare a clean **portable** Wine template:
   - MT5 executable: `drive_c/CurrencyFied/MT5/terminal64.exe`
   - x64 Windows Python: `drive_c/CurrencyFied/Python/python.exe`
   - compiled EA: `drive_c/CurrencyFied/MT5/MQL5/Experts/CurrencyFiedTradeEvents.ex5`
     (compile current .mq5 in MetaEditor).
   - Install `requirements-events.txt` with that Windows Python, in the
     template prefix. Prepare an MT5 profile with one chart; startup INI
     attaches the EA to its first chart (MetaQuotes [startup documentation](https://www.metatrader5.com/en/terminal/help/start_advanced/start)).
     The EA stays inert until a connected read-only account is present.
   - Do the manual demo/IPC/native-event gate above first. Use an Investor
     password only; validate that startup and login create the expected
     marker, then that natural trade transactions wake the collector.
     Remove all demo credentials, account databases, broker data/logs and
     markers from the template; confirm it cannot log in without credentials.
     Quit MT5 and stop wineserver for this prefix. The template must contain
     **no** saved credentials, other EAs or other users' data. Only then create
     the operator-owned empty marker `.currencyfied-template-validated`.
3. From a trusted repo checkout, in the dedicated service account, start the
   staging supervisor with paths appropriate for that machine:

   ```bash
   export CF_ORIGIN='https://YOUR-ISOLATED-STAGING-HOST'
   export CF_LIVE_HOST_TOKEN_FILE="$HOME/.config/currencyfied/live-host-token"
   python3 mt5-collector/oracle/live_supervisor.py \
     --template "$HOME/.currencyfied-template" \
     --state "$HOME/.currencyfied-sessions" --display :97 --capacity 1
   ```

   Use a private display with the appropriate XAUTHORITY. Run under a service
   manager with a dedicated user, restart policy and control-group termination
   (including Wine children) only after the manual pilot passes. No public
   inbound port is required. The host requires HTTPS, at least 400 MB available
   RAM and 6 GiB free disk before admitting new sessions; the registry also
   caps sessions. Prefixes are private to the non-root service user and never
   reused across accounts. This is process/data separation on a trusted host,
   not a hostile-code sandbox. Do not allow arbitrary EAs, uploads or customer
   code on the server. Consider per-slot OS identities before public activation.

### Acceptance and rollout gates

- Verify single demo-account startup, native notifications under Wine, account
  identity and disabled trading flag. The host will not report live on a fresh
  session before accepted ingest. If the broker's chart/profile won't start
  the EA, use manual sync; repair the template and re-test.
- Test offline/restart recovery; verify replay is duplicate-safe and there is
  no history polling when idle. Measure end-to-end latency from naturally
  occurring demo events; do not place orders for testing.
- Attempt two separate demo users **only** if memory/CPU/swap and disk
  measurements allow. Raise both staging registry and host limits to 2 for
  that trial. Confirm each token fails against the other account, revocation
  stops renew/ingest, prefixes are removed, and a third user remains queued.
- The existing 1 GB Micro is not a promise of even one successful MT5 session,
  much less two. Default capacity is one; never increase on assumption.
  Always Free capacity, quotas and uptime are not unlimited; monitor usage.
- Do not activate the public production flag until the operator approves
  actual measured capacity, privacy/credential isolation, and reliability.
  Rollback: stop the supervisor and remove the enable flag; leave scheduled sync
  disabled. Pending live leases expire after three minutes and old
  capability tokens are revoked on disable, disconnect, credential replacement,
  or expiry.
