// CurrencyFied direct HTTPS collector. One private MT5 data directory per investor.
// Configuration in MQL5/Files/CurrencyFied.txt, never in EA input or log output.
#property strict
#property version "1.00"
const string PREFIX="https://currencyfied.com/api/ingest/";
string endpoint, bearer, login, server;
bool pending=true, online=false, stopped=false;
int failures=0;
ulong nextTry=0;
datetime checkpoint=0;

bool SafeId(string s)
{
   if(StringLen(s)<1 || StringLen(s)>100) return false;
   for(int i=0;i<StringLen(s);i++)
      if(StringFind("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-",StringSubstr(s,i,1))<0)
         return false;
   return true;
}

int OnInit()
{
   int f=FileOpen("CurrencyFied.txt",FILE_READ|FILE_TXT|FILE_ANSI,0,CP_UTF8);
   if(f==INVALID_HANDLE) return INIT_PARAMETERS_INCORRECT;
   endpoint=FileReadString(f);
   bearer=FileReadString(f);
   login=FileReadString(f);
   server=FileReadString(f);
   FileClose(f);
   string ids[];
   if(StringFind(endpoint,PREFIX)!=0 ||
      StringSplit(StringSubstr(endpoint,StringLen(PREFIX)),'/',ids)!=2 ||
      !SafeId(ids[0]) || !SafeId(ids[1]) || StringLen(bearer)!=51 ||
      StringFind(bearer,"lfx_ing_")!=0 || !SafeId(bearer) || login=="" || server=="")
      return INIT_PARAMETERS_INCORRECT;
   if(!EventSetTimer(1)) return INIT_FAILED;
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) { EventKillTimer(); }

bool Ready()
{
   return TerminalInfoInteger(TERMINAL_CONNECTED) &&
          AccountInfoInteger(ACCOUNT_LOGIN)>0 &&
          IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))==login &&
          AccountInfoString(ACCOUNT_SERVER)==server &&
          !AccountInfoInteger(ACCOUNT_TRADE_ALLOWED);
}

void OnTradeTransaction(const MqlTradeTransaction &tx,const MqlTradeRequest &request,const MqlTradeResult &result)
{
   if(tx.type!=TRADE_TRANSACTION_REQUEST) pending=true;
}

string Q(string s)
{
   string r="\"";
   for(int i=0;i<StringLen(s);i++)
   {
      ushort c=StringGetCharacter(s,i);
      if(c<32 || c=='"' || c=='\\' || c>126)
         r+=StringFormat("\\u%04X",(int)c);
      else r+=StringSubstr(s,i,1);
   }
   return r+"\"";
}

string N(double d) { return DoubleToString(d,10); }
string Stamp(long t) { return Q(TimeToString((datetime)t,TIME_DATE|TIME_SECONDS)); }

string Deal(ulong t,ENUM_DEAL_TYPE kind)
{
   return "{\"ticket\":"+(string)t+
          ",\"dealType\":"+Q(EnumToString(kind))+
          ",\"dealEntry\":"+Q(EnumToString((ENUM_DEAL_ENTRY)HistoryDealGetInteger(t,DEAL_ENTRY)))+
          ",\"orderId\":"+(string)HistoryDealGetInteger(t,DEAL_ORDER)+
          ",\"positionId\":"+(string)HistoryDealGetInteger(t,DEAL_POSITION_ID)+
          ",\"comment\":"+Q(StringSubstr(HistoryDealGetString(t,DEAL_COMMENT),0,200))+
          ",\"symbol\":"+Q(HistoryDealGetString(t,DEAL_SYMBOL))+
          ",\"volume\":"+N(HistoryDealGetDouble(t,DEAL_VOLUME))+
          ",\"price\":"+N(HistoryDealGetDouble(t,DEAL_PRICE))+
          ",\"sl\":"+N(HistoryDealGetDouble(t,DEAL_SL))+
          ",\"tp\":"+N(HistoryDealGetDouble(t,DEAL_TP))+
          ",\"profit\":"+N(HistoryDealGetDouble(t,DEAL_PROFIT))+
          ",\"commission\":"+N(HistoryDealGetDouble(t,DEAL_COMMISSION))+
          ",\"swap\":"+N(HistoryDealGetDouble(t,DEAL_SWAP))+
          ",\"magicNumber\":"+(string)HistoryDealGetInteger(t,DEAL_MAGIC)+
          ",\"serverTime\":"+Stamp(HistoryDealGetInteger(t,DEAL_TIME))+"}";
}

bool Positions(string &rows)
{
   int count=PositionsTotal();
   for(int i=0;i<count;i++)
   {
      ulong t=PositionGetTicket(i);
      if(t==0 || !PositionSelectByTicket(t)) return false;
      if(i>0) rows+=",";
      rows+="{\"ticket\":"+(string)t+
            ",\"comment\":"+Q(StringSubstr(PositionGetString(POSITION_COMMENT),0,200))+
            ",\"symbol\":"+Q(PositionGetString(POSITION_SYMBOL))+
            ",\"direction\":"+Q(PositionGetInteger(POSITION_TYPE)==POSITION_TYPE_BUY?"BUY":"SELL")+
            ",\"volume\":"+N(PositionGetDouble(POSITION_VOLUME))+
            ",\"openPrice\":"+N(PositionGetDouble(POSITION_PRICE_OPEN))+
            ",\"currentPrice\":"+N(PositionGetDouble(POSITION_PRICE_CURRENT))+
            ",\"sl\":"+N(PositionGetDouble(POSITION_SL))+
            ",\"tp\":"+N(PositionGetDouble(POSITION_TP))+
            ",\"profit\":"+N(PositionGetDouble(POSITION_PROFIT))+
            ",\"swap\":"+N(PositionGetDouble(POSITION_SWAP))+
            ",\"commission\":0,\"magicNumber\":"+(string)PositionGetInteger(POSITION_MAGIC)+
            ",\"serverTime\":"+Stamp(PositionGetInteger(POSITION_TIME))+"}";
   }
   return PositionsTotal()==count;
}

bool Send(string rows,bool finalBatch)
{
   if(!Ready()) return false;
   string body="{\"accountInfo\":{\"login\":"+Q(login)+",\"server\":"+Q(server)+
               ",\"tradeAllowed\":false,\"balance\":"+N(AccountInfoDouble(ACCOUNT_BALANCE))+
               ",\"equity\":"+N(AccountInfoDouble(ACCOUNT_EQUITY))+"},\"deals\":["+rows+"]";
   if(finalBatch)
   {
      string positions="";
      if(!Positions(positions)) return false;
      body+=",\"openPositions\":["+positions+"]";
   }
   char data[],reply[];
   int written=StringToCharArray(body+"}",data,0,WHOLE_ARRAY,CP_UTF8);
   if(written<=1 || ArrayResize(data,written-1)!=written-1 || !Ready()) return false;
   string headers="User-Agent: CurrencyFied/1.0 (+https://currencyfied.com)\r\nAuthorization: Bearer "+bearer+"\r\nContent-Type: application/json\r\n",returned;
   int code=WebRequest("POST",endpoint,headers,10000,data,reply,returned);
   if(code==401 || code==403 || code==404)
   {
      stopped=true;
      Print("CurrencyFied token or endpoint refused. Check settings and reattach.");
      return false;
   }
   if(code!=200) return false;
   string result=CharArrayToString(reply,0,WHOLE_ARRAY,CP_UTF8);
   return StringFind(result,"\"rejections\":[]")>=0;
}

// Re-read overlapping broker history on startup, reconnect, trade or failed upload.
// Deal tickets are idempotent. Only the last batch replaces the position snapshot.
bool ImportChanges()
{
   datetime now=TimeTradeServer();
   if(now<=0) return false;
   datetime start=checkpoint==0 ? now-30*86400 : checkpoint-3*86400;
   if(!HistorySelect(start,now+86400)) return false;
   int total=HistoryDealsTotal(),count=0;
   string rows="";
   for(int i=0;i<total;i++)
   {
      ulong ticket=HistoryDealGetTicket(i);
      if(ticket==0) return false;
      ENUM_DEAL_TYPE kind=(ENUM_DEAL_TYPE)HistoryDealGetInteger(ticket,DEAL_TYPE);
      if(kind!=DEAL_TYPE_BUY && kind!=DEAL_TYPE_SELL && kind!=DEAL_TYPE_BALANCE &&
         kind!=DEAL_TYPE_CREDIT && kind!=DEAL_TYPE_CHARGE && kind!=DEAL_TYPE_CORRECTION) continue;
      if(count==500)
      {
         if(!Send(rows,false)) return false;
         rows="";
         count=0;
      }
      if(count>0) rows+=",";
      rows+=Deal(ticket,kind);
      count++;
   }
   if(!Send(rows,true) || !Ready()) return false;
   checkpoint=now;
   return true;
}

void OnTimer()
{
   if(stopped) return;
   if(!Ready()) { online=false; return; }
   if(!online) { online=true; pending=true; }
   if(!pending || GetTickCount64()<nextTry) return;
   pending=false;
   if(ImportChanges())
   {
      failures=0;
      nextTry=0;
      Print("CurrencyFied accepted the read-only import.");
      return;
   }
   if(stopped) return;
   pending=true;
   if(failures==0) Print("CurrencyFied import pending. Check the HTTPS allowlist and connectivity.");
   if(failures<7) failures++;
   nextTry=GetTickCount64()+(ulong)MathMin(300000,5000*(1<<(failures-1)));
}
