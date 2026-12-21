# Direct MT5 event uploads

This optional collector uses a running desktop MetaTrader 5 terminal on a trusted host
that supports HTTPS WebRequest and terminal-local files. No Python service, GitHub job
or PC at home needs to stay active if that terminal is already hosted elsewhere.
It does not provide a host. Budget one persistent investor terminal per active account.
Do not use shared terminal profiles, the master password, a trading-enabled session,
or a VPS that requires giving the broker password to an untrusted operator.

## Install in a private demo terminal first

1. Use an isolated OS user and terminal data directory. Log in with an Investor
   Password. Confirm the broker and account number. Keep algorithmic trading,
   DLL imports, signal copying and unrelated EAs disabled.
2. Compile [CurrencyFiedDirect.mq5](CurrencyFiedDirect.mq5) in MetaEditor
   under MQL5/Experts. The Windows compile check also produces an EX5 artifact.
3. In MT5 Tools > Options > Expert Advisors, allow WebRequest for
   `https://currencyfied.com`. No other destination is needed.
4. In CurrencyFied Accounts, turn off Automatic MT5 sync for this account before
   switching. Choose Set up direct MT5 sync or Rotate collector token.
   This replaces its previous token. Do not use the platform-wide worker token.
   Use File > Open Data Folder in MT5. Move the downloaded private file to
   `MQL5/Files/CurrencyFied.txt`. Alternatively create it manually
   as plain UTF-8 with Windows line endings, one value per line in this order.

   ```text
   https://currencyfied.com/api/ingest/STORE_ID/ACCOUNT_ID
   ACCOUNT_INGEST_TOKEN
   MT5_LOGIN_NUMBER
   EXACT_BROKER_SERVER
   ```

   Copy the full URL from the collector setup, including both IDs.
   The token grants write access to this journal. Restrict the file to its user,
   keep it out of source control and shared folders, and never include an MT5 password.
5. Attach one instance to a chart. Check the Experts log for an accepted import,
   confirm the journal matches MT5, restart and check for duplicates. Test reconnect
   and a naturally occurring transaction. Do not place trades for testing.
   A startup import alone does not establish transaction delivery or uptime.
6. Remove the EA to stop. Rotate the collector token in CurrencyFied to revoke
   the previous one and remove its private configuration file.

## Coverage and limits

Startup covers the last 30 days. Use a full historical import first for older data.
A transaction sets a pending flag. The timer handles network calls, reconnects
and bounded retry backoff, with a three-day overlap since the last accepted batch.
Idle timers never scan history. Accepted deal tickets are upserted and the final
batch replaces open positions. The sender covers buy/sell deals, balance, credit,
charge and correction entries. It does not remove deleted historical trades, load
candles or backfill older order metadata. Run one collector per account.
