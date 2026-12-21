/** Match CurrencyFiedDirect.OnInit's UTF-8, four-line file format. */
export function buildDirectConfig(
  account: { id: string; accountLogin: string; brokerServer: string },
  issued: { accountId: string; ingestUrl: string; token: string },
): string | null {
  const { accountId, ingestUrl, token } = issued;
  const { accountLogin, brokerServer } = account;
  const path = /^https:\/\/currencyfied\.com\/api\/ingest\/[A-Za-z0-9_-]{1,100}\/([A-Za-z0-9_-]{1,100})$/.exec(ingestUrl);
  if (!path || path[1] !== accountId || accountId !== account.id ||
      !/^lfx_ing_[A-Za-z0-9_-]{43}$/.test(token) || !/^[1-9]\d*$/.test(accountLogin) ||
      !brokerServer?.trim() || /[\x00-\x1f\x7f]/.test(brokerServer)) return null;
  return [ingestUrl, token, accountLogin, brokerServer, ''].join('\r\n');
}

export function downloadMt5File(name: string, content: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
