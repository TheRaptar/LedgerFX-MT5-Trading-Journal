# LedgerFX — Standalone Periodic MT5 Data Collector (Windows)

A standalone, strictly read-only Windows Python collector that reads account details, open positions, historical deals, and historical orders from your **already running MetaTrader 5 desktop terminal** via the official MetaQuotes `MetaTrader5` Python package, and exports CSV files locally for direct import into LedgerFX.

---

## Security & Scope Guarantees

- **Zero Password Handling:** Never prompts for, stores, transmits, or logs your MT5 Master Password or Investor Password. It attaches solely to the currently signed-in MT5 desktop session via `mt5.initialize()`.
- **Manual Session Verification Gate:** Before reading real account data, the collector prints your detected Account Login, Broker Server, Currency, and `trade_allowed` status, warns that `trade_allowed` alone does **not** guarantee Investor Password access, and requires you to type `YES` to confirm.
- **Strictly Read-Only:** Only calls `initialize`, `shutdown`, `last_error`, `terminal_info`, `account_info`, `positions_get`, `history_deals_get`, and `history_orders_get`. Contains zero trading, order placement, modification, copying, or EA logic.
- **100% Local Only:** Makes zero external network requests, cloud uploads, or automatic transmissions.
- **Strict Account/Server Separation:** Exports and checkpoints are isolated under `exports/<broker_server>__<account_login>/` and `state/<broker_server>__<account_login>/`.
- **Non-Destructive Writes:** Every export uses a unique timestamped filename (never silently overwriting previous exports), and every checkpoint update first copies the previous `checkpoint.json` into `state/<broker_server>__<account_login>/backups/`.

---

## Prerequisites (Windows)

1. **Windows 10 / 11 (64-bit)** with the **MetaTrader 5 Desktop Terminal** installed.
2. **Python 3.10+ (64-bit)** installed (`python --version`).
3. **Log into MT5 with your Read-Only Investor Password:**
   - Open MetaTrader 5 on Windows.
   - Go to **File → Login to Trade Account**.
   - Enter your account login, your **read-only Investor Password** (never your Master trading password), and your broker server (e.g. FundingPips server name).
   - Open the **Toolbox → History** tab, right-click inside History, and select **All History** so MT5 loads full broker history locally.

---

## Installation (Windows PowerShell or Command Prompt)

From inside the `mt5-collector` folder:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

*(If using Command Prompt `cmd.exe`, activate with `.venv\Scripts\activate.bat` instead.)*

---

## Running the Collector

### 1. First Local Collection (Full Historical Export)

Run a full historical pull on your first collection to establish your local checkpoint:

```powershell
.\run_collector.bat --mode full
```

Review the session verification banner, confirm inside MetaTrader 5 that you are signed in with your **Investor Password**, and type `YES` when prompted.

### 2. Periodic Incremental Collection (New Deals Only)

Subsequent runs pull only deals with a ticket higher than your saved checkpoint (with a 3-day safety overlap deduplicated by `DEAL_TICKET`):

```powershell
.\run_collector.bat --mode incremental
```

### 3. Useful Optional Flags

- Specify a custom MT5 installation path (if you run multiple MT5 terminals):
  ```powershell
  .\run_collector.bat --mode full --terminal-path "C:\Program Files\MetaTrader 5\terminal64.exe"
  ```
- Export a specific date range:
  ```powershell
  .\run_collector.bat --mode full --from-date 2026-01-01 --to-date 2026-11-21
  ```
- Regenerate synthetic sample files (no MT5 connection):
  ```powershell
  python collect_mt5.py --generate-sample
  ```

---

## Importing Exported Deals into LedgerFX

1. Open your **LedgerFX** web portal and go to the **Accounts** tab.
2. Click **Import CSV** on your linked account card.
3. Upload the exported file listed as `LedgerFX Deals CSV` in the collector report:
   `mt5-collector\exports\<broker_server>__<account_login>\deals_<broker_server>_<account_login>_<mode>_<timestamp>.csv`
4. Click **Import Deals (Duplicate-Safe)**. LedgerFX automatically skips duplicate deal tickets, groups partial entries and partial exits by `DEAL_POSITION_ID`, calculates weighted entry/exit prices and R-multiples (using the SL/TP enriched from order history), and preserves your existing journal notes.

---

## Free automatic sync (recommended)

Run `powershell -ExecutionPolicy Bypass -File .\install_auto_sync.ps1` once. It asks for the LedgerFX ingest URL and token, saves the token in a file only your Windows user can read, and schedules a sync every 15 minutes and at each sign-in. Costs nothing. It syncs whenever this PC is on and MT5 is open and signed in with the Investor password; anything missed while it was off is caught up automatically on the next run. Remove it with `uninstall_auto_sync.ps1`.

## Optional: Periodic Local Runs via Windows Task Scheduler

If you want Windows to run incremental exports periodically while your MT5 desktop terminal is open in an Investor Password session:

1. Verify manually first that MT5 is signed in with your **read-only Investor Password** (`account.trade_allowed` is `False`).
2. Open **Task Scheduler → Create Basic Task**.
3. Set your preferred trigger (e.g. Daily or every 4 hours while logged in).
4. Set Action to **Start a program**:
   - **Program/script:** `C:\path\to\mt5-collector\run_collector.bat`
   - **Add arguments:** `--mode incremental --confirm-investor-session`
   - **Start in:** `C:\path\to\mt5-collector`
5. Note: `--confirm-investor-session` will still automatically **abort** if MT5 reports `account.trade_allowed = True`.

---

## Running Automated Tests (Synthetic Data Only)

These tests use 100% synthetic data and never connect to MetaTrader 5:

```powershell
# Python unit & security guardrail tests
python -m unittest discover -s tests -v

# LedgerFX CSV importer compatibility test (from repository root)
npx tsx mt5-collector/tests/verify_ledgerfx_import.ts
```

## Push straight into LedgerFX (recommended)

Instead of exporting CSVs by hand, the collector can send the history directly to your own LedgerFX server. No MT5 password is involved: you sign in to MT5 with the Investor password inside the terminal, and the collector authenticates to LedgerFX with a revocable per-account **ingest token**.

1. In LedgerFX → Accounts, link the account with connection type **Windows Read-Only Collector**, and pick the broker clock (`MT5/EET-US-DST` is right for most brokers: GMT+2 winter / GMT+3 during US DST).
2. Copy the token shown once (it is stored only as a SHA-256 hash; "Rotate Collector Token" revokes the old one).
3. Run (PowerShell):

   ```powershell
   $env:LEDGERFX_INGEST_TOKEN = "<token>"
   python collect_mt5.py --mode full --push-url "https://your-ledgerfx/api/ingest/<accountId>" --no-csv
   ```

   Use `--token-file path` instead of the env var if you prefer. Plain HTTP is refused except for localhost. The server must see the same login and server name as the linked account and refuses sessions where trading is enabled.
4. Re-run any time (`--mode incremental`). Records are upserted by (account, ticket), so nothing is duplicated; the checkpoint only advances after the server accepts the data.

A balance-mismatch warning means the imported history does not add up to the broker-reported balance (usually history older than the fetched range: run `--mode full`).

Server settings: `APP_URL` (public base URL used in the ingest URL), `SEED_DEMO_DATA=true` (opt-in demo data; off by default).


## Brokers and prop firms without an Investor password

By default the collector refuses any session that can trade. If your broker or prop firm issues no Investor password:

- Windows: run `collect_mt5.py ... --session-policy allow_trading_session`.
- GitHub Actions: add secret `MT5_PASSWORD` (instead of `MT5_INVESTOR_PASSWORD`) and set repository variable
  `MT5_SESSION_POLICY` to `allow_trading_session` (or choose it when running the workflow by hand).

The collector never places or modifies orders (a unit test fails if order-sending code is ever added), but the credential
itself can trade, so keep it only in encrypted secrets, prefer demo/challenge accounts, and rotate it if exposed.
Set repository variable `MT5_SYNC_ENABLED=true` to turn on the 3-hourly scheduled sync.


## Event-triggered live sync pilot

This option uses the MQL5 `OnTradeTransaction()` callback. It does not poll deals every 30 seconds. The small read-only EA only emits a local marker; it has no MT5 password, ingest token, trade request, web request or account data in the marker. The existing Python collector uses native Windows filesystem notifications (no polling fallback) to run a serial incremental import through the existing scoped HTTPS API.

1. On the dedicated Windows terminal (or the approved x86 Wine pilot), manually confirm an Investor Password login, with account trading disabled.
2. Inside MT5 choose File → Open Data Folder. Copy `mql5/CurrencyFiedTradeEvents.mq5` from this repository into that terminal's `MQL5/Experts` directory. Open it in MetaEditor and compile, review its source, and attach **one** instance to a chart. Do not enable trading permissions, DLLs or WebRequest. Verify that `MQL5/Files/CurrencyFied.trade-signal` appears. The marker is terminal-local, not in the shared Common folder.
3. In the same Windows Python environment, from the collector folder, install `python -m pip install -r requirements-events.txt` (for Wine use x64 Windows Python in that exact Wine prefix).
4. Generate a scoped collector token and HTTPS ingest URL for a **test** account in the isolated CurrencyFied environment. Save the token privately in a file readable by this operator only. Substitute actual Windows paths for the marker and terminal, and the staging ingest URL:

   ```powershell
   python collect_mt5.py --watch-events "C:\path\to\terminal-data\MQL5\Files\CurrencyFied.trade-signal" --terminal-path "C:\path\to\terminal64.exe" --confirm-investor-session --session-policy investor_only --push-url "https://your-staging-host/api/ingest/<accountId>" --token-file "C:\private\ingest-token.txt" --no-csv
   ```

5. It catches up once at startup, then waits for a transaction event. An event burst can cause one import; events arriving during a read request another catch-up. Failed imports retry with bounded backoff; the existing checkpoint and server deduplication protect repeats. A connection-only EA timer signals after reconnect and retries an unsuccessful marker write; it does not repeatedly import. Candles can refresh at a later actual event, not on a fixed interval. The website's display-refresh time is separate.
6. Verify that an actual incident-free investor session delivers naturally occurring broker transactions (open/close, partial fills, corrections as supported by existing ingest). Do not place test trades; observe natural events on an authorized test account. Test idle, reconnect, restart, failure backoff and duplicate safety. If native events cannot work under Wine, stop and keep managed sync; do not silently start a timed live loop. Existing ingest upserts records; broker-side deal deletion/reconstruction is not guaranteed by this pilot.

**Not validated on real MT5/Wine yet.** Python tests simulate the signals/MT5 client. MetaEditor compilation, investor-session callback delivery and native Windows notifications under Wine are mandatory live pilot gates. No fixed end-to-end latency is promised. One terminal must remain running for each test/account. Keep the scheduled managed collector active until validation.

## Legacy polling mode (optional compatibility only, not the Oracle event pilot)

`python collect_mt5.py --watch 30 --confirm-investor-session --push-url "<ingest url>" --no-csv`

Keeps running and checks MT5 every 30 seconds (minimum 15), pushing only new deals and the current open positions with the same revocable ingest token. Chart candles refresh about every 10 minutes. A failed cycle (MT5 closed, no internet) is retried with a growing delay up to 5 minutes and never stops the loop; press Ctrl+C to stop. To start it automatically at sign-in: `powershell -ExecutionPolicy Bypass -File .\install_auto_sync.ps1 -Live` (remove with `uninstall_auto_sync.ps1`). MT5 must stay open and signed in with the Investor password on that PC. The collector never trades: sessions that could trade are refused.
