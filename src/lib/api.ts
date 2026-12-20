import type {
  AIInsightsResponse,
  BootstrapPayload,
  CalendarEventMarker,
  DailyJournalEntry,
  PeriodicReview,
  TradeJournalEntry,
  UserSettings,
} from '../shared/types.ts';
import type { BaseTimeframe, CandleCoverageRow, CandlesResponse } from '../shared/marketTypes.ts';

// Session token is held strictly in JS memory (never localStorage or sessionStorage)
let inMemoryToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedHandler = fn;
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers ?? {});
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  // Multi-user mode authenticates with an HttpOnly cookie; this header is the CSRF guard it requires on writes.
  headers.set('x-ledgerfx-csrf', '1');

  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));

  const authPaths = ['/api/auth/login', '/api/auth/status', '/api/auth/register', '/api/auth/recover', '/api/auth/oauth/start', '/api/auth/oauth/complete', '/api/auth/forgot-password', '/api/auth/reset-password', '/api/auth/verify-email'];
  if (res.status === 401 && !authPaths.includes(url)) {
    inMemoryToken = null;
    if (onUnauthorizedHandler) onUnauthorizedHandler();
  }

  if (!res.ok) {
    const errMsg = typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`;
    const error = new Error(errMsg) as Error & { payload?: BootstrapPayload; status?: number };
    error.status = res.status;
    if (data?.payload) error.payload = data.payload;
    throw error;
  }

  if (typeof data?.wake === 'string') publishWake(data.wake as WakeStatus);
  return data as T;
}

/** Result of asking the sync worker to start right away (see server/wake.ts). */
export type WakeStatus = 'dispatched' | 'throttled' | 'daily_limit' | 'not_configured' | 'failed';
let lastWake: { status: WakeStatus; at: number } | null = null;
const wakeListeners = new Set<() => void>();
function publishWake(status: WakeStatus) {
  lastWake = { status, at: Date.now() };
  wakeListeners.forEach((l) => l());
}
export function getLastWake() { return lastWake; }
export function subscribeWake(fn: () => void): () => void {
  wakeListeners.add(fn);
  return () => { wakeListeners.delete(fn); };
}

export type OAuthProvider = 'google' | 'apple';

export interface AuthStatusResponse {
  initialized: boolean;
  envProtected: boolean;
  authenticated: boolean;
  sessionTimeoutMinutes: number;
  /** Present when the server runs in multi-user mode (email + password accounts, cookie sessions). */
  multiUser?: boolean;
  user?: { email: string; displayName: string; emailVerified?: boolean; emailVerificationRequired?: boolean } | null;
  registrationOpen?: boolean;
  turnstile?: boolean;
  turnstileSiteKey?: string;
  auth?: {
    termsUrl?: string;
    privacyUrl?: string;
    providers: Partial<Record<OAuthProvider, true>>;
    emailRecovery: boolean;
    emailOnlyRecovery?: boolean;
  };
  legacyJournalAvailable?: boolean;
  masterConsent?: { version: string; text: string };
}

export interface ScreenshotMeta { id: string; mime: string; bytes: number; caption: string; createdAtUtc: string }

export type PasswordType = 'investor' | 'master';

export interface ConnectBody {
  accountLogin: string;
  brokerServer: string;
  friendlyName?: string;
  brokerName?: string;
  environment?: 'live' | 'demo';
  password: string;
  passwordType: PasswordType;
  mode: 'stored' | 'once';
  masterConsent?: boolean;
}

export interface ServerDetection {
  firm: string | null;
  kind: string | null;
  confidence: 'exact' | 'prefix' | 'none';
  guidance: string;
}

export const api = {
  // Historical broker candles (read-only, exported by the MT5 collector) and per-instrument chart drawings.
  marketCoverage: () => apiRequest<{ coverage: CandleCoverageRow[] }>('/api/market/coverage'),
  marketCandles: (q: { accountId: string; symbol: string; tf: BaseTimeframe; from: number; to: number }) =>
    apiRequest<CandlesResponse>(
      `/api/market/candles?accountId=${encodeURIComponent(q.accountId)}&symbol=${encodeURIComponent(q.symbol)}&tf=${q.tf}&from=${Math.floor(q.from)}&to=${Math.floor(q.to)}`,
    ),
  getChartDrawings: (symbol: string) => apiRequest<{ drawings: unknown[] }>(`/api/chart/drawings?symbol=${encodeURIComponent(symbol)}`),
  getChartDrawingSummary: () => apiRequest<{ summary: Array<{ symbol: string; count: number; updatedAt: string }> }>('/api/chart/drawings'),
  saveChartDrawings: (symbol: string, drawings: unknown[]) =>
    apiRequest<{ ok: boolean }>('/api/chart/drawings', { method: 'PUT', body: JSON.stringify({ symbol, drawings }) }),

  getAuthStatus: () => apiRequest<AuthStatusResponse>('/api/auth/status'),
  setupVault: (password: string) =>
    apiRequest<{ token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  login: (password: string) =>
    apiRequest<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // ---- multi-user accounts ----
  register: (body: { email: string; password: string; displayName: string; turnstileToken?: string; policyAccepted: true; termsUrl: string; privacyUrl: string }) =>
    apiRequest<{ user: { email: string; displayName: string }; recoveryCode?: string; claimedExistingJournal: boolean }>(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  loginWithEmail: (email: string, password: string) =>
    apiRequest<{ user: { email: string; displayName: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  recover: (body: { email: string; recoveryCode: string; newPassword: string }) =>
    apiRequest<{ recoveryCode: string }>('/api/auth/recover', { method: 'POST', body: JSON.stringify(body) }),
  startOAuth: (body: { provider: OAuthProvider; intent: 'signin' | 'signup'; policyAccepted?: true; termsUrl?: string; privacyUrl?: string; turnstileToken?: string }) =>
    apiRequest<{ authorizationUrl: string }>('/api/auth/oauth/start', { method: 'POST', body: JSON.stringify(body) }),
  completeOAuthSignup: () =>
    apiRequest<{ recoveryCode?: string }>('/api/auth/oauth/complete', { method: 'POST', body: '{}' }),
  verifyEmail: (token: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) }),
  requestEmailVerification: () =>
    apiRequest<{ ok: boolean }>('/api/auth/request-email-verification', { method: 'POST', body: '{}' }),
  forgotPassword: (email: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ ok: true }>('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, newPassword }) }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  deleteAccount: (password: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/delete-account', { method: 'POST', body: JSON.stringify({ password }) }),

  // ---- managed MT5 connection ----
  detectServer: (server: string) =>
    apiRequest<ServerDetection>('/api/server-detect', { method: 'POST', body: JSON.stringify({ server }) }),
  connectAccount: (body: ConnectBody) =>
    apiRequest<BootstrapPayload & { accountId: string }>('/api/accounts/connect', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  saveCredentials: (id: string, body: Omit<ConnectBody, 'accountLogin' | 'brokerServer'>) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}/credentials`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  disconnectAccount: (id: string) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}/credentials`, { method: 'DELETE' }),
  syncNow: (id: string) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}/sync-now`, { method: 'POST' }),
  setLiveSync: async (id: string, enabled: boolean) => {
    await apiRequest<{ ok: boolean }>('/api/auth/live-sync',{method:'POST',body:JSON.stringify({accountId:id,enabled})});
    return apiRequest<BootstrapPayload>('/api/bootstrap');
  },
  setSyncInterval: (id: string, minutes: number) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}/sync-interval`, {
      method: 'PATCH',
      body: JSON.stringify({ minutes }),
    }),

  bootstrap: () => apiRequest<BootstrapPayload>('/api/bootstrap'),
  syncPulse: () => apiRequest<{ pulse: string }>('/api/sync-pulse'),

  linkAccount: (body: {
    friendlyName: string;
    accountLogin: string;
    brokerName: string;
    brokerServer: string;
    environment: 'live' | 'demo';
    accountMode: 'hedging' | 'netting';
    currency: string;
    leverage: number;
    serverTimeZone: string;
    serverUtcOffsetLabel: string;
    connectionType: 'collector' | 'bridge_https' | 'mt5_sandbox' | 'csv_import';
    bridgeUrl?: string;
    emptyHistory?: boolean;
  }) =>
    apiRequest<BootstrapPayload>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  createIngestToken: (id: string) =>
    apiRequest<{ token: string; ingestUrl: string; payload: BootstrapPayload }>(
      `/api/accounts/${encodeURIComponent(id)}/ingest-token`,
      { method: 'POST' },
    ),

  updateAccount: (
    id: string,
    body: {
      friendlyName?: string;
      leverage?: number;
      bridgeUrl?: string;
      serverTimeZone?: string;
      serverUtcOffsetLabel?: string;
    },
  ) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  unlinkAccount: (id: string) =>
    apiRequest<BootstrapPayload>(`/api/accounts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  syncAccount: (
    id: string,
    options?: { mode?: 'incremental' | 'reimport'; simulatePartialFailure?: boolean },
  ) =>
    apiRequest<{ importedDealsCount: number; message: string; payload: BootstrapPayload }>(
      `/api/accounts/${encodeURIComponent(id)}/sync`,
      {
        method: 'POST',
        body: JSON.stringify(options ?? {}),
      },
    ),

  importCsv: (id: string, csvText: string) =>
    apiRequest<{
      newDeals: number;
      newOps: number;
      warnings: string[];
      payload: BootstrapPayload;
    }>(`/api/accounts/${encodeURIComponent(id)}/import-csv`, {
      method: 'POST',
      body: JSON.stringify({ csvText }),
    }),

  saveTradeJournal: (
    accountId: string,
    positionId: number,
    entry: Omit<TradeJournalEntry, 'accountId' | 'positionId' | 'updatedAtUtc'>,
  ) =>
    apiRequest<BootstrapPayload>(
      `/api/trades/${encodeURIComponent(accountId)}/${encodeURIComponent(String(positionId))}/journal`,
      {
        method: 'PUT',
        body: JSON.stringify(entry),
      },
    ),

  saveDailyJournal: (date: string, entry: Omit<DailyJournalEntry, 'date' | 'updatedAtUtc'>) =>
    apiRequest<BootstrapPayload>(`/api/daily-journal/${encodeURIComponent(date)}`, {
      method: 'PUT',
      body: JSON.stringify(entry),
    }),

  savePeriodicReview: (id: string, review: Omit<PeriodicReview, 'id' | 'updatedAtUtc'>) =>
    apiRequest<BootstrapPayload>(`/api/reviews/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(review),
    }),

  addCalendarEvent: (event: Omit<CalendarEventMarker, 'id'>) =>
    apiRequest<BootstrapPayload>('/api/calendar-events', {
      method: 'POST',
      body: JSON.stringify(event),
    }),

  deleteCalendarEvent: (id: string) =>
    apiRequest<BootstrapPayload>(`/api/calendar-events/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  saveSettings: (settings: Partial<UserSettings>) =>
    apiRequest<BootstrapPayload>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  generateAiInsights: (accountId: string, focusArea?: string) =>
    apiRequest<AIInsightsResponse>('/api/ai/insights', {
      method: 'POST',
      body: JSON.stringify({ accountId, focusArea }),
    }),

  exportBackup: () =>
    apiRequest<{ exportedAtUtc: string; schemaVersion: number; note: string; data: BootstrapPayload }>(
      '/api/backup/export',
    ),

  restoreBackup: (backupEnvelope: { data: BootstrapPayload }) =>
    apiRequest<BootstrapPayload>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify(backupEnvelope),
    }),

  listScreenshots: (accountId: string, positionId: number) =>
    apiRequest<{ screenshots: ScreenshotMeta[] }>(
      `/api/trades/${encodeURIComponent(accountId)}/${encodeURIComponent(String(positionId))}/screenshots`,
    ),
  getScreenshot: (id: string) => apiRequest<{ id: string; mime: string; data: string }>(`/api/screenshots/${encodeURIComponent(id)}`),
  uploadScreenshot: (accountId: string, positionId: number, body: { mime: string; data: string; caption?: string }) =>
    apiRequest<ScreenshotMeta>(
      `/api/trades/${encodeURIComponent(accountId)}/${encodeURIComponent(String(positionId))}/screenshots`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  deleteScreenshot: (id: string) => apiRequest<{ ok: boolean }>(`/api/screenshots/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  eraseAllData: () =>
    apiRequest<BootstrapPayload>('/api/data/erase-all', {
      method: 'DELETE',
    }),
};


