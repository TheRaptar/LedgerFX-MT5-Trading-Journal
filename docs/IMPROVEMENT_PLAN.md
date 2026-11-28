# LedgerFX improvement plan

Written alongside the platform-upgrade pull request. Sections: what was found, what changed, what is next.

## 1. MT5 login and authentication

**Problem.** The collector refused every session that could trade (correct for a read-only journal), but prop firms
such as FundingPips often hand out only a trading password, so the workflow failed with no way forward. Failures also
surfaced as a bare `IPC timeout`, with no hint of the cause.

**Changes**
- `--session-policy` / `LEDGERFX_SESSION_POLICY`: `investor_only` (default, unchanged behaviour) or
  `allow_trading_session` (explicit opt-in for brokers with no Investor password). The collector still contains no
  order-sending code (enforced by a static test), prints a warning, and records the session type in its report.
- The refusal message now explains both fixes (use the Investor password, or opt in for prop firms).
- MT5 error codes are translated into actionable text (`-6` authorisation failed, `-10005` IPC timeout, ...).
- GitHub workflow: secret `MT5_INVESTOR_PASSWORD` (preferred) or `MT5_PASSWORD` (brokers without investor access);
  repository variable `MT5_SESSION_POLICY`; a per-run summary with a plain-English verdict; scheduled sync every 3 hours
  that only runs when repository variable `MT5_SYNC_ENABLED=true` (manual runs always work).

**Security stance.** Investor password first. A trading-capable credential is accepted only by explicit opt-in, is stored
only as an encrypted GitHub secret, is never printed, and is never written to disk (the startup config is deleted).
Use a demo or challenge account where possible and rotate the password if it is ever exposed.

## 2. Bugs fixed

| Bug | Fix |
| --- | --- |
| Daily Journal opened on a hard-coded date (2026-11-18) | Defaults to today in the display time zone |
| Calendar opened on November 2026 and new events defaulted to 2026-11-21 | Opens on the current month, events default to today |
| Weekly review defaulted to "Week 47 (16-22 Nov 2026)" | Current ISO week, label generated |
| Reports date range and presets were literal Oct-Nov 2026 / "2026 Annual" | Presets computed from today (this month, this year) |
| "Sync Data" on collector/CSV accounts did nothing useful | Becomes "Refresh": fetches pushed data and reports how fresh it is |
| Pushed data only appeared after a manual reload | Quiet auto-refresh every 2 minutes while the tab is visible |
| Active tab lost on reload, no back button | Tabs live in the URL hash and set the page title |
| Large single JavaScript bundle | Views are code-split and load on demand |

All date logic lives in `src/shared/dateUtils.ts` with unit tests.

## 3. Dashboard and analytics

New, test-covered analytics in `src/shared/insights.ts`, shown on a redesigned dashboard:
today / this week / this month snapshots, per-account data freshness, equity curve with drawdown view and 1M/3M/6M/All
ranges, outcome mix with long/short split, daily P/L, rolling 20-trade win rate, weekday x hour heat map, R-multiple
distribution, top instruments, and a behaviour panel (winning days, best/worst day, streaks, hold time of winners vs
losers, journal completeness). A Ctrl/Cmd+K quick switcher jumps to any page or action.

## 4. Competitor research: what leading journals do and where LedgerFX stands

Sources: [journal comparison](https://takeprofitapp.com/en/learn/trade-journal-apps-comparison),
[dashboard guide](https://journalplus.co/learn/guides/trading-performance-dashboard-guide).

| Idea from the market | Status |
| --- | --- |
| Equity curve with drawdown overlay (Edgewonk, TraderSync) | Done |
| Time-of-day / day-of-week analysis (Edgewonk, Journal+) | Done (heat map) |
| Rolling win rate to catch edge decay (Journal+) | Done |
| R-multiple histogram, expectancy (Edgewonk) | Done (expectancy already existed) |
| Streaks, best/worst day, hold-time analysis (Edgewonk) | Done |
| Per-setup / strategy analytics (TraderVue playbook) | Existing strategy breakdown; playbook UI is backlog |
| Psychology and emotion tracking (Edgewonk) | Existing (daily journal mood/discipline, trade emotions) |
| Auto-sync (TraderSync plugin, MyFXBook) | Done via GitHub Actions or the Windows task, both free |
| Trade replay, screenshots per trade (TraderVue, Edgewonk) | Backlog: needs file storage |
| Prop-firm rules tracker (daily loss, max drawdown, profit target) | Backlog: high value for FundingPips-style accounts |
| Sharing / mentor view (TraderVue, MyFXBook) | Backlog: read-only share links |

## 5. Backlog (not in this pull request)

1. Prop-firm rule tracker: daily loss limit, max drawdown, profit target and consistency rule, with live headroom.
2. Playbook: define setups with checklists and track adherence versus results.
3. Screenshots and chart attachments per trade (R2 object storage on Cloudflare, free tier).
4. Read-only share links for a mentor or accountability partner.
5. Smaller API payloads: every save currently returns the whole data set; move to incremental updates.
6. Multi-currency aware totals when accounts use different currencies.
7. Email or push alert when a sync has been stale for more than 24 hours.
