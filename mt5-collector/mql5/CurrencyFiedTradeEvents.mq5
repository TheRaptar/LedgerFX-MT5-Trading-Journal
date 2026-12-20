// CurrencyFied: a read-only, credential-free transaction notification EA.
// Attach ONE instance to the investor-only terminal. No order or HTTP calls.
#property strict
#property version "1.01"

const string SIGNAL_FILE = "CurrencyFied.trade-signal";
long revision = 0;
bool ready = false;
bool pending = false;
bool warned = false;

bool InvestorSessionReady()
{
   // A false trade flag alone is not proof of an Investor Password login.
   // Operator must verify that login directly in the terminal.
   return TerminalInfoInteger(TERMINAL_CONNECTED)
      && AccountInfoInteger(ACCOUNT_LOGIN) > 0
      && !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED);
}

void NotifyCollector()
{
   // Only a local notification, with no account identifiers or secrets.
   // Close the tiny binary file promptly; Python observes the filesystem event.
   // Never call history APIs or network services from the transaction handler.
   if(!pending || !InvestorSessionReady())
      return;
   int handle = FileOpen(SIGNAL_FILE, FILE_WRITE | FILE_BIN | FILE_SHARE_READ);
   uint written = 0;
   if(handle != INVALID_HANDLE)
   {
      written = FileWriteLong(handle, ++revision);
      FileClose(handle);
   }
   if(written == 8)
   {
      pending = false;
      warned = false;
   }
   else if(!warned)
   {
      Print("CurrencyFied signal unavailable; will retry the local notification.");
      warned = true;
   }
}

void CheckConnection()
{
   bool connected = InvestorSessionReady();
   if(!connected)
   {
      ready = false;
      return;
   }
   // On a reconnect, request one catch-up; no repeated history reads while idle.
   if(!ready)
   {
      ready = true;
      pending = true;
   }
   NotifyCollector();
}

int OnInit()
{
   // The managed terminal may start before Python supplies its read-only login.
   // Remain inert while disconnected; never emit a marker for trading-enabled sessions.
   if(TerminalInfoInteger(TERMINAL_CONNECTED) && AccountInfoInteger(ACCOUNT_TRADE_ALLOWED))
   {
      Print("CurrencyFied refuses a trading-enabled session.");
      return INIT_FAILED;
   }
   // This timer only notices reconnects/retries failed local marker writes.
   // It does NOT scan trade history or trigger periodic trade sync.
   if(!EventSetTimer(5))
      return INIT_FAILED;
   CheckConnection();
   return INIT_SUCCEEDED;
}

void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   // A request acknowledgement alone need not mean history changed.
   if(trans.type == TRADE_TRANSACTION_REQUEST)
      return;
   if(!InvestorSessionReady())
   {
      ready = false;
      return;
   }
   ready = true;
   pending = true;
   NotifyCollector();
}

void OnTimer()
{
   CheckConnection();
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

