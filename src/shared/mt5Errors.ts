// Turns raw MT5 login failures into a cause + fixes a user can act on.
// MT5 reports "authorization failed (Invalid account)" for several different mistakes, so we only claim what the
// evidence supports and otherwise list the possible causes honestly.

export type SyncErrorCode =
  | 'invalid_credentials'
  | 'server_not_found'
  | 'no_connection'
  | 'ipc_timeout'
  | 'terminal_unavailable'
  | 'account_disabled'
  | 'trade_session_refused'
  | 'ingest_rejected'
  | 'unknown';

export interface SyncErrorInfo {
  code: SyncErrorCode;
  title: string;
  /** What we know or can infer. */
  cause: string;
  fixes: string[];
  /** Retrying later without any change can succeed. */
  retryable: boolean;
  /** The user must change something (password, server...) before a retry can work. */
  needsUserAction: boolean;
}

export const SYNC_ERROR_CODES: SyncErrorCode[] = [
  'invalid_credentials', 'server_not_found', 'no_connection', 'ipc_timeout', 'terminal_unavailable',
  'account_disabled', 'trade_session_refused', 'ingest_rejected', 'unknown',
];

export function isSyncErrorCode(v: unknown): v is SyncErrorCode {
  return typeof v === 'string' && (SYNC_ERROR_CODES as string[]).includes(v);
}

/** Classify a failed worker login from the MT5 error code and the terminal's own log text. */
export function classifyMt5Failure(input: { mt5Code?: number | null; terminalLog?: string | null }): SyncErrorCode {
  const log = (input.terminalLog ?? '').toLowerCase();
  if (/account (is )?disabled|account (has )?expired|account (is )?blocked/.test(log)) return 'account_disabled';
  if (/invalid account|invalid password|wrong password|authorization failed/.test(log) && !/no connection/.test(log)) {
    return 'invalid_credentials';
  }
  if (/no connection|network problem|connection (failed|refused)|server .*not found|unknown server/.test(log)) {
    return /not found|unknown server/.test(log) ? 'server_not_found' : 'no_connection';
  }
  switch (input.mt5Code) {
    case -6: return 'invalid_credentials';
    case -10005: return 'ipc_timeout';
    case -10003:
    case -10004:
    case -2: return 'terminal_unavailable';
    default: return 'unknown';
  }
}

export function describeSyncError(code: SyncErrorCode, ctx: { passwordType?: 'investor' | 'master' | string } = {}): SyncErrorInfo {
  const pw = ctx.passwordType === 'master' ? 'Master password' : 'Investor password';
  switch (code) {
    case 'invalid_credentials':
      return {
        code, retryable: false, needsUserAction: true,
        title: 'MT5 rejected the login',
        cause: `The server refused the login number or the ${pw}. MT5 uses the same message ("Invalid account") for a wrong login number, a wrong password, and using a password type the account does not accept, so it cannot say which.`,
        fixes: [
          'Check the login number against the email or dashboard from your broker or prop firm.',
          'Use the Investor (read-only) password, not the trading password, unless you chose Master on purpose.',
          'Reset the password in your broker or prop-firm dashboard and enter it again.',
          'If the account was breached, closed or expired, the login stops working; import a CSV instead.',
        ],
      };
    case 'server_not_found':
      return {
        code, retryable: false, needsUserAction: true,
        title: 'Server name not recognised',
        cause: 'The MT5 terminal could not find a trade server with that exact name.',
        fixes: ['Copy the server name exactly as your broker shows it (for example "FundingPips-SIM1").', 'Pick it from the server list instead of typing it.'],
      };
    case 'no_connection':
      return {
        code, retryable: true, needsUserAction: false,
        title: 'Could not reach the broker server',
        cause: 'The sync worker could not open a connection to the trade server. It may be down for maintenance, or block data-centre addresses.',
        fixes: ['CurrencyFied will retry automatically.', 'If it keeps failing for a day, the broker may block cloud IP ranges; use the Windows collector or CSV import.'],
      };
    case 'ipc_timeout':
      return {
        code, retryable: true, needsUserAction: false,
        title: 'The MT5 terminal did not respond in time',
        cause: 'The terminal started but did not finish logging in before the timeout (-10005). This is usually temporary.',
        fixes: ['CurrencyFied will retry automatically.'],
      };
    case 'terminal_unavailable':
      return {
        code, retryable: true, needsUserAction: false,
        title: 'Sync worker problem',
        cause: 'The MT5 terminal could not be started on the sync worker. This is not caused by your account details.',
        fixes: ['CurrencyFied will retry automatically; the operator has been flagged in the worker log.'],
      };
    case 'account_disabled':
      return {
        code, retryable: false, needsUserAction: true,
        title: 'Account disabled or expired',
        cause: 'The broker reports this account as disabled, blocked or expired.',
        fixes: ['Check the account status with your broker or prop firm.', 'Import its history with a CSV file; you do not need a live connection for that.'],
      };
    case 'trade_session_refused':
      return {
        code, retryable: false, needsUserAction: true,
        title: 'Trading-enabled login refused',
        cause: 'This password gives trading rights, and you have not approved storing a Master password for this account.',
        fixes: ['Use the Investor password instead.', 'Or reconnect and tick the Master-password consent box, knowing the risks explained there.'],
      };
    case 'ingest_rejected':
      return {
        code, retryable: false, needsUserAction: false,
        title: 'History was fetched but could not be saved',
        cause: 'The data failed CurrencyFied validation and nothing was changed.',
        fixes: ['Try Sync now again; if it repeats, contact the operator with the time shown.'],
      };
    default:
      return {
        code: 'unknown', retryable: true, needsUserAction: false,
        title: 'Sync failed for an unknown reason',
        cause: 'The worker reported an error CurrencyFied does not recognise yet.',
        fixes: ['CurrencyFied will retry automatically.', 'If it keeps failing, check the login details or use CSV import.'],
      };
  }
}
