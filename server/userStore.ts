import crypto from 'node:crypto';
import type { SyncDb } from './syncDb.ts';
import { appendAuditLog, createSessionRecord, deleteSessionRecord, getUserSettings, saveUserSettings, verifyAndTouchSession } from './db.ts';
import { generateSessionToken, hashPassword, hashSessionToken, timingSafeStringEqual, verifyPassword } from './crypto.ts';
import { credentialAad, openSecret, sealSecret } from './vault.ts';
import { processIngest, type IngestAccountRow } from './ingest.ts';
import { ingestCandles } from './candles.ts';
import { classifyMt5Failure, describeSyncError, isSyncErrorCode, type SyncErrorCode } from '../src/shared/mt5Errors.ts';

// Operations on ONE user's private store (their own SQLite file / Durable Object). Nothing here can see another
// user's data because each call receives only that user's database handle.

export const MASTER_CONSENT_VERSION = 'master-v1';
export const MASTER_CONSENT_TEXT =
  'I understand a Master password can place and close trades. CurrencyFied only reads history and never sends orders, but if this password leaks, someone could trade my account. I choose to store it encrypted so automatic sync works.';
export const DEFAULT_SYNC_INTERVAL_MIN = 720;
export const MIN_SYNC_INTERVAL_MIN = 360;

/** Next fixed UTC slot (multiples of `minutes` since the epoch) strictly after `from`.
 *  Everyone with the same interval syncs in the same slot, so one Windows run serves all users. */
export function nextSlot(from: Date, minutes: number): Date {
  const step = Math.max(1, minutes) * 60_000;
  return new Date((Math.floor(from.getTime() / step) + 1) * step);
}

export interface UserCtx { storeName: string }

/** Tells the registry which accounts are due. Set once at startup by the host (Node or Worker). */
type QueueNotifier = (storeName: string, accountId: string, nextDueUtc: string | null) => void | Promise<void>;
let queueNotifier: QueueNotifier = () => {};
export function setQueueNotifier(fn: QueueNotifier): void {
  queueNotifier = fn;
}
export async function notifyQueue(storeName: string, accountId: string, nextDueUtc: string | null): Promise<void> {
  await queueNotifier(storeName, accountId, nextDueUtc);
}

function newRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return chars.replace(/(.{4})(?=.)/g, '$1-');
}
const hashRecovery = (code: string) =>
  crypto.createHash('sha256').update(code.replace(/[^A-Z0-9]/gi, '').toUpperCase(), 'utf8').digest('hex');

export function sanitizeDetail(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 500);
  return cleaned || null;
}

export interface NewUserInput {
  userId: string; email: string; displayName: string; password: string;
  policy?: { termsUrl: string; privacyUrl: string };
  oauthIdentity?: string;
  emailVerified?: boolean;
  emailOnlyRecovery?: boolean;
}

function authMeta(db: SyncDb): { email_verified?: number; oauth_identity?: string | null } | undefined {
  return db.prepare('SELECT email_verified, oauth_identity FROM user_auth_meta WHERE id = 1').get();
}

function rotatePassword(db: SyncDb, newPassword: string, event: string, issueCode = true): { recoveryCode?: string } {
  const recoveryCode = issueCode ? newRecoveryCode() : undefined;
  db.prepare('UPDATE user_profile SET password_hash = ?, recovery_hash = ? WHERE id = 1')
    .run(hashPassword(newPassword), recoveryCode ? hashRecovery(recoveryCode) : '');
  db.exec("DELETE FROM user_auth_tokens WHERE purpose = 'reset'");
  db.exec('DELETE FROM auth_sessions');
  appendAuditLog(db, event, 'Auth', issueCode ? 'Password reset; recovery code rotated and all sessions ended.' : 'Password reset by email; legacy recovery code revoked and all sessions ended.');
  return recoveryCode ? { recoveryCode } : {};
}

function writeProfile(db: SyncDb, input: NewUserInput): string | undefined {
  const recoveryCode = input.emailOnlyRecovery ? undefined : newRecoveryCode();
  db.prepare(
    `INSERT INTO user_profile (id, user_id, email, display_name, password_hash, recovery_hash, created_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)`,
  ).run(input.userId, input.email, input.displayName, hashPassword(input.password), recoveryCode ? hashRecovery(recoveryCode) : '', new Date().toISOString());
  db.prepare(`INSERT OR REPLACE INTO user_auth_meta
    (id, email_verified, oauth_identity, policy_terms_url, policy_privacy_url, policy_accepted_at)
    VALUES (1, ?, ?, ?, ?, ?)`).run(input.emailVerified ? 1 : 0, input.oauthIdentity ?? null,
      input.policy?.termsUrl ?? null, input.policy?.privacyUrl ?? null, input.policy ? new Date().toISOString() : null);
  // Sessions last a week of inactivity by default for hosted accounts; the user can change it in Settings.
  saveUserSettings(db, { sessionTimeoutMinutes: 7 * 24 * 60 });
  return recoveryCode;
}

/** Code-less unverified accounts must prove mailbox ownership before using a private journal.
 *  The marker is per account, not a deployment flag, so rollback cannot bypass it. */
export function emailVerificationRequired(db: SyncDb): boolean {
  const row = db.prepare('SELECT recovery_hash FROM user_profile WHERE id=1').get() as { recovery_hash: string } | undefined;
  return row?.recovery_hash === '' && authMeta(db)?.email_verified !== 1;
}

function canResetByEmail(db: SyncDb): boolean {
  if (authMeta(db)?.email_verified === 1) return true;
  // The owner of an unverified email may recover a NEW, empty email-only password
  // signup. Never reset an older unverified journal or a provider-bound identity
  // merely because someone can receive mail at the address.
  if (!emailVerificationRequired(db) || authMeta(db)?.oauth_identity) return false;
  return !['mt5_accounts','mt5_deals','trade_journals','daily_journals','periodic_reviews','calendar_events','chart_drawings',
    'trade_screenshots','balance_operations','mt5_open_positions','mt5_credentials'].some(
      (table) => Boolean(db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()));
}

/** Everything a user owns, except live login sessions. Order matters little: no foreign keys are enforced on restore. */
export const BACKUP_TABLES = [
  'app_meta', 'user_profile', 'user_auth_meta', 'mt5_accounts', 'mt5_credentials', 'mt5_deals', 'mt5_open_positions', 'balance_operations',
  'trade_journals', 'daily_journals', 'periodic_reviews', 'calendar_events', 'audit_logs', 'trade_screenshots', 'chart_drawings',
] as const;

export const userOps = {
  profileInfo(db: SyncDb, _ctx: UserCtx) {
    const p = db.prepare('SELECT user_id, email, display_name, created_at, recovery_hash FROM user_profile WHERE id = 1').get() as any;
    return p ? { userId: String(p.user_id), email: String(p.email), displayName: String(p.display_name), createdAt: String(p.created_at), emailVerified: authMeta(db)?.email_verified === 1, emailVerificationRequired: emailVerificationRequired(db), hasRecoveryCode: Boolean(p.recovery_hash) } : null;
  },

  initUser(db: SyncDb, _ctx: UserCtx, input: NewUserInput): { recoveryCode?: string } {
    if (db.prepare('SELECT 1 FROM user_profile WHERE id = 1').get()) throw new Error('Store already belongs to a user.');
    return db.transaction(() => ({ recoveryCode: writeProfile(db, input) }))();
  },

  /** Turns the original single-owner journal into the first user, keeping all its data. */
  adoptLegacy(db: SyncDb, _ctx: UserCtx, input: NewUserInput, vaultPassword: string): { recoveryCode: string } | null {
    if (db.prepare('SELECT 1 FROM user_profile WHERE id = 1').get()) throw new Error('Store already belongs to a user.');
    const envPass = process.env.OWNER_PASSCODE?.trim();
    const stored = (db.prepare('SELECT value FROM app_meta WHERE key = ?').get('owner_password_hash') as any)?.value as string | undefined;
    const ok = envPass ? timingSafeStringEqual(vaultPassword, envPass) : stored ? verifyPassword(vaultPassword, stored) : false;
    if (!ok) return null;
    return db.transaction(() => {
      const recoveryCode = writeProfile(db, { ...input, emailOnlyRecovery: false })!;
      db.prepare("DELETE FROM app_meta WHERE key = 'owner_password_hash'").run();
      db.exec('DELETE FROM auth_sessions');
      appendAuditLog(db, 'LEGACY_ADOPTED', 'Auth', 'Original single-owner journal converted to a user account.');
      return { recoveryCode };
    })();
  },

  checkLogin(db: SyncDb, _ctx: UserCtx, password: string): { ok: boolean; displayName?: string } {
    const p = db.prepare('SELECT password_hash, display_name FROM user_profile WHERE id = 1').get() as any;
    if (!p) return { ok: false };
    return verifyPassword(password, String(p.password_hash)) ? { ok: true, displayName: String(p.display_name) } : { ok: false };
  },

  loginWithPassword(db: SyncDb, ctx: UserCtx, password: string): { token: string; displayName: string } | null {
    // Serialize password authentication with password reset/session revocation in this tenant.
    return db.transaction(() => {
      const checked = userOps.checkLogin(db, ctx, password);
      return checked.ok ? { ...userOps.startSession(db, ctx), displayName: checked.displayName ?? '' } : null;
    })();
  },

  startSession(db: SyncDb, _ctx: UserCtx): { token: string } {
    const token = generateSessionToken();
    createSessionRecord(db, hashSessionToken(token));
    appendAuditLog(db, 'LOGIN', 'Auth', 'Signed in.');
    return { token };
  },

  /** Validates (and touches) a session token against THIS user's store; returns the profile when valid. */
  verifySession(db: SyncDb, ctx: UserCtx, token: string) {
    const timeoutMs = Math.max(5, getUserSettings(db).sessionTimeoutMinutes || 60) * 60_000;
    if (!verifyAndTouchSession(db, hashSessionToken(token), timeoutMs)) return null;
    return userOps.profileInfo(db, ctx);
  },

  endSession(db: SyncDb, _ctx: UserCtx, token: string): void {
    deleteSessionRecord(db, hashSessionToken(token));
  },

  recover(db: SyncDb, _ctx: UserCtx, code: string, newPassword: string): { recoveryCode: string } | null {
    return db.transaction(() => {
      const p = db.prepare('SELECT recovery_hash FROM user_profile WHERE id = 1').get() as any;
      if (!p || !p.recovery_hash || !timingSafeStringEqual(hashRecovery(code), String(p.recovery_hash))) return null;
      return { recoveryCode: rotatePassword(db, newPassword, 'PASSWORD_RECOVERED').recoveryCode! };
    })();
  },

  retireRecoveryCode(db: SyncDb, _ctx: UserCtx): void {
    if (authMeta(db)?.email_verified === 1) db.prepare("UPDATE user_profile SET recovery_hash='' WHERE id=1").run();
  },

  oauthIdentity(db: SyncDb, _ctx: UserCtx): string | null {
    return authMeta(db)?.oauth_identity ?? null;
  },

  issueAuthToken(db: SyncDb, _ctx: UserCtx, purpose: 'reset' | 'verify', hash: string, expires: number): boolean {
    return db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM user_profile WHERE id = 1').get()) return false;
      if (purpose === 'reset' ? !canResetByEmail(db) : authMeta(db)?.email_verified === 1) return false;
      if (db.prepare('SELECT 1 FROM user_auth_tokens WHERE purpose = ? AND expires_at > ?').get(purpose, Date.now())) return false;
      db.prepare('INSERT OR REPLACE INTO user_auth_tokens (purpose, token_hash, expires_at) VALUES (?, ?, ?)').run(purpose, hash, expires);
      return true;
    })();
  },

  discardAuthToken(db: SyncDb, _ctx: UserCtx, purpose: 'reset' | 'verify', hash: string): void {
    db.prepare('DELETE FROM user_auth_tokens WHERE purpose = ? AND token_hash = ?').run(purpose, hash);
  },

  resetWithEmail(db: SyncDb, _ctx: UserCtx, hash: string, newPassword: string): { ok: true } | null {
    return db.transaction(() => {
      if (!canResetByEmail(db) || !db.prepare("SELECT 1 FROM user_auth_tokens WHERE purpose = 'reset' AND token_hash = ? AND expires_at > ?").get(hash, Date.now())) return null;
      db.prepare('INSERT INTO user_auth_meta (id, email_verified) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET email_verified = 1').run();
      db.exec("DELETE FROM user_auth_tokens WHERE purpose = 'verify'");
      rotatePassword(db, newPassword, 'PASSWORD_RESET_EMAIL', false);
      return { ok: true as const };
    })();
  },

  verifyEmail(db: SyncDb, ctx: UserCtx, hash: string, sessionToken: string, retireCode = false): boolean {
    return db.transaction(() => {
      if (!userOps.verifySession(db, ctx, sessionToken) ||
          !db.prepare("SELECT 1 FROM user_auth_tokens WHERE purpose = 'verify' AND token_hash = ? AND expires_at > ?").get(hash, Date.now())) return false;
      db.prepare('INSERT INTO user_auth_meta (id, email_verified) VALUES (1, 1) ON CONFLICT(id) DO UPDATE SET email_verified = 1').run();
      db.exec("DELETE FROM user_auth_tokens WHERE purpose = 'verify'");
      if (retireCode) db.prepare("UPDATE user_profile SET recovery_hash='' WHERE id=1").run();
      return true;
    })();
  },

  changePassword(db: SyncDb, ctx: UserCtx, current: string, next: string): boolean {
    return db.transaction(() => {
      if (!userOps.checkLogin(db, ctx, current).ok) return false;
      db.prepare('UPDATE user_profile SET password_hash = ? WHERE id = 1').run(hashPassword(next));
      db.exec("DELETE FROM user_auth_tokens WHERE purpose = 'reset'");
      db.exec('DELETE FROM auth_sessions');
      appendAuditLog(db, 'PASSWORD_CHANGED', 'Auth', 'Password changed; all sessions ended.');
      return true;
    })();
  },

  /** Permanently deletes everything this user stored, including encrypted credentials. */
  wipeUser(db: SyncDb, ctx: UserCtx, password: string): boolean {
    if (!userOps.checkLogin(db, ctx, password).ok) return false;
    for (const t of [
      'mt5_live_sync', 'mt5_credentials', 'trade_screenshots', 'mt5_deals', 'mt5_open_positions', 'balance_operations', 'trade_journals', 'daily_journals',
      'periodic_reviews', 'calendar_events', 'mt5_accounts', 'audit_logs', 'auth_sessions', 'user_profile', 'user_auth_tokens', 'user_auth_meta', 'app_meta',
    ]) {
      db.exec(`DELETE FROM ${t}`);
    }
    return true;
  },

  // ---- operator backup / restore (worker token only; the dump is encrypted by the backup job before it leaves) ----
  exportAll(db: SyncDb, _ctx: UserCtx): { version: 1; exportedAtUtc: string; tables: Record<string, unknown[]> } {
    const tables: Record<string, unknown[]> = {};
    for (const t of BACKUP_TABLES) tables[t] = db.prepare(`SELECT * FROM ${t}`).all();
    return { version: 1, exportedAtUtc: new Date().toISOString(), tables };
  },

  /** Replaces this store's content with a dump. Returns the accounts that need their sync queued again. */
  importAll(db: SyncDb, _ctx: UserCtx, dump: { version?: number; tables?: Record<string, Array<Record<string, unknown>>> }): Array<{ accountId: string; nextDueUtc: string }> {
    if (!dump || dump.version !== 1 || typeof dump.tables !== 'object' || !dump.tables) throw new Error('Not a CurrencyFied backup.');
    db.transaction(() => {
      db.exec('DELETE FROM user_auth_tokens');
      db.exec('DELETE FROM mt5_live_sync');
      for (const t of BACKUP_TABLES) db.exec(`DELETE FROM ${t}`);
      for (const t of BACKUP_TABLES) {
        for (const row of dump.tables![t] ?? []) {
          const cols = Object.keys(row);
          if (!cols.length || cols.some((c) => !/^[a-z_][a-z0-9_]*$/.test(c))) throw new Error(`Bad column name in ${t}.`);
          db.prepare(`INSERT OR REPLACE INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c] ?? null));
        }
      }
    })();
    const rows = db.prepare(
      `SELECT a.id AS id, a.next_sync_due_utc AS due FROM mt5_accounts a JOIN mt5_credentials c ON c.account_id = a.id WHERE a.next_sync_due_utc IS NOT NULL`,
    ).all() as Array<{ id: string; due: string }>;
    return rows.map((r) => ({ accountId: String(r.id), nextDueUtc: String(r.due) }));
  },

  // ---- managed MT5 connection (credentials) ----------------------------------------------------------------
  saveCredentials(
    db: SyncDb,
    ctx: UserCtx,
    input: { accountId: string; password: string; passwordType: 'investor' | 'master'; mode: 'stored' | 'once'; masterConsent?: boolean },
  ): { nextDueUtc: string } {
    const acc = db.prepare('SELECT id FROM mt5_accounts WHERE id = ?').get(input.accountId);
    if (!acc) throw new Error('MT5 account not found.');
    if (!input.password || input.password.length > 128) throw new Error('Enter the MT5 password (up to 128 characters).');
    if (input.passwordType === 'master' && input.masterConsent !== true) {
      throw new Error('Master password needs your explicit consent. Tick the consent box, or use the Investor password.');
    }
    const now = new Date();
    const sealed = sealSecret(input.password, credentialAad(ctx.storeName, input.accountId, input.passwordType));
    // "once" credentials expire if the worker has not used them within 24 hours.
    const expires = input.mode === 'once' ? new Date(now.getTime() + 24 * 3600_000).toISOString() : null;
    db.prepare(
      `INSERT OR REPLACE INTO mt5_credentials (account_id, password_type, store_mode, ciphertext, consent_at, consent_version, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.accountId, input.passwordType, input.mode, sealed,
      input.passwordType === 'master' ? now.toISOString() : null,
      input.passwordType === 'master' ? MASTER_CONSENT_VERSION : null,
      now.toISOString(), expires,
    );
    db.prepare('DELETE FROM mt5_live_sync WHERE account_id = ?').run(input.accountId);
    const nextDueUtc = now.toISOString();
    db.prepare(
      `UPDATE mt5_accounts SET connection_type = 'managed', sync_state = 'verifying', sync_error_code = NULL, sync_error_detail = NULL,
       consecutive_failures = 0, next_sync_due_utc = ?, sync_notice = ? WHERE id = ?`,
    ).run(nextDueUtc, 'Verifying the login with the broker. This usually takes a few minutes.', input.accountId);
    appendAuditLog(db, 'CREDENTIALS_SAVED', input.accountId, `Stored ${input.passwordType} password (${input.mode}) encrypted.${input.passwordType === 'master' ? ` Consent ${MASTER_CONSENT_VERSION}.` : ''}`);
    return { nextDueUtc };
  },

  clearCredentials(db: SyncDb, _ctx: UserCtx, accountId: string, reason = 'User disconnected the account.'): void {
    db.prepare('DELETE FROM mt5_live_sync WHERE account_id = ?').run(accountId);
    db.prepare('DELETE FROM mt5_credentials WHERE account_id = ?').run(accountId);
    db.prepare(
      `UPDATE mt5_accounts SET sync_state = 'disconnected', next_sync_due_utc = NULL, encrypted_credentials = NULL, sync_notice = ? WHERE id = ?`,
    ).run('Disconnected. Stored credentials were deleted; imported history is kept.', accountId);
    appendAuditLog(db, 'CREDENTIALS_DELETED', accountId, reason);
  },

  requestSyncNow(db: SyncDb, _ctx: UserCtx, accountId: string): string | null {
    const has = db.prepare('SELECT 1 FROM mt5_credentials WHERE account_id = ?').get(accountId);
    if (!has) return null;
    const due = new Date().toISOString();
    db.prepare('UPDATE mt5_accounts SET next_sync_due_utc = ? WHERE id = ?').run(due, accountId);
    return due;
  },

  /** Explicit account-owner opt-in. Master or once-only passwords are never eligible. */
  setLiveSync(db: SyncDb, _ctx: UserCtx, accountId: string, enabled: boolean): { generation: string | null } | null {
    if (!enabled) {
      db.prepare('DELETE FROM mt5_live_sync WHERE account_id=?').run(accountId);
      return { generation: null };
    }
    const credential = db.prepare(`SELECT c.account_id FROM mt5_credentials c JOIN mt5_accounts a ON a.id=c.account_id
      WHERE c.account_id=? AND c.password_type='investor' AND c.store_mode='stored' AND c.expires_at IS NULL`).get(accountId);
    if (!credential) return null;
    const previous = db.prepare('SELECT generation FROM mt5_live_sync WHERE account_id=?').get(accountId) as any;
    const generation = previous?.generation ?? crypto.randomUUID();
    db.prepare('INSERT OR IGNORE INTO mt5_live_sync (account_id,generation) VALUES (?,?)').run(accountId,generation);
    return { generation };
  },
  liveGrant(db: SyncDb, ctx: UserCtx, accountId: string, generation: string, hash: string, expires: number) {
    const row = db.prepare(`SELECT c.ciphertext, a.account_login, a.broker_server, a.last_sync_utc FROM mt5_live_sync l
      JOIN mt5_credentials c ON c.account_id=l.account_id JOIN mt5_accounts a ON a.id=l.account_id
      WHERE l.account_id=? AND l.generation=? AND c.password_type='investor' AND c.store_mode='stored'
      AND c.expires_at IS NULL`).get(accountId,generation) as any;
    if (!row) return null;
    let password: string;
    try { password = openSecret(String(row.ciphertext),credentialAad(ctx.storeName,accountId,'investor')); }
    catch { return null; }
    db.prepare('UPDATE mt5_live_sync SET lease_hash=?,expires_at=?,last_import_at=NULL WHERE account_id=? AND generation=?')
      .run(hash,expires,accountId,generation);
    return { storeName: ctx.storeName, accountId, login: String(row.account_login), server: String(row.broker_server),
      password, since: row.last_sync_utc ?? null };
  },
  liveValid(db: SyncDb, _ctx: UserCtx, accountId: string, generation: string, hash: string, now: number): boolean {
    return Boolean(db.prepare(`SELECT 1 FROM mt5_live_sync l
      JOIN mt5_credentials c ON c.account_id=l.account_id JOIN mt5_accounts a ON a.id=l.account_id
      WHERE l.account_id=? AND l.generation=? AND l.lease_hash=? AND l.expires_at>?
      AND c.password_type='investor' AND c.store_mode='stored' AND c.expires_at IS NULL`).get(accountId,generation,hash,now));
  },
  liveRenew(db: SyncDb, ctx: UserCtx, accountId: string, generation: string, hash: string, now: number, expires: number, healthy: boolean): boolean {
    if (!userOps.liveValid(db,ctx,accountId,generation,hash,now)) return false;
    db.prepare('UPDATE mt5_live_sync SET expires_at=?,last_import_at=CASE WHEN ? THEN last_import_at ELSE NULL END WHERE account_id=? AND lease_hash=?')
      .run(expires,healthy ? 1 : 0,accountId,hash);
    return true;
  },
  liveRelease(db: SyncDb, _ctx: UserCtx, accountId: string, hash: string): void {
    db.prepare('UPDATE mt5_live_sync SET lease_hash=NULL,expires_at=0 WHERE account_id=? AND lease_hash=?').run(accountId,hash);
  },
  liveIngest(db: SyncDb, ctx: UserCtx, accountId: string, generation: string, hash: string, candles: boolean, body: unknown) {
    if (!userOps.liveValid(db,ctx,accountId,generation,hash,Date.now())) return { ok: false as const, status: 401, error: 'Live session expired or revoked.' };
    const result = candles ? userOps.ingestCandles(db,ctx,accountId,body) : userOps.ingest(db,ctx,accountId,body);
    if (!candles && result.ok) db.prepare('UPDATE mt5_live_sync SET last_import_at=? WHERE account_id=? AND lease_hash=?').run(Date.now(),accountId,hash);
    return result;
  },

  /** Decrypts credentials for the sync worker (in memory only). Refuses unconsented Master passwords and expired one-time credentials. */
  releaseCredentials(db: SyncDb, ctx: UserCtx, accountId: string, nowIso: string) {
    const row = db.prepare('SELECT * FROM mt5_credentials WHERE account_id = ?').get(accountId) as any;
    const acc = db.prepare('SELECT * FROM mt5_accounts WHERE id = ?').get(accountId) as any;
    if (!row || !acc) return null;
    if (row.expires_at && String(row.expires_at) < nowIso) {
      userOps.clearCredentials(db, ctx, accountId, 'One-time credentials expired unused.');
      return null;
    }
    if (row.password_type === 'master' && (!row.consent_at || row.consent_version !== MASTER_CONSENT_VERSION)) return null;
    let password: string;
    try {
      password = openSecret(String(row.ciphertext), credentialAad(ctx.storeName, accountId, String(row.password_type)));
    } catch {
      return null;
    }
    db.prepare("UPDATE mt5_accounts SET sync_state = CASE WHEN sync_state = 'verifying' THEN 'verifying' ELSE 'syncing' END, last_attempt_utc = ? WHERE id = ?").run(nowIso, accountId);
    return {
      storeName: ctx.storeName,
      accountId,
      login: String(acc.account_login),
      server: String(acc.broker_server),
      password,
      passwordType: String(row.password_type) as 'investor' | 'master',
      sessionPolicy: row.password_type === 'master' ? 'allow_trading_session' : 'investor_only',
      mode: String(row.store_mode) as 'stored' | 'once',
      since: acc.last_sync_utc ? String(acc.last_sync_utc) : null,
    };
  },

  recordSyncResult(
    db: SyncDb,
    ctx: UserCtx,
    report: { accountId: string; ok: boolean; errorCode?: string; mt5Code?: number; terminalLog?: string; detail?: string },
  ): { queue: { action: 'upsert'; nextDueUtc: string } | { action: 'remove' }; serverSuccess: { server: string; investor: boolean } | null } {
    const acc = db.prepare('SELECT * FROM mt5_accounts WHERE id = ?').get(report.accountId) as any;
    const cred = db.prepare('SELECT * FROM mt5_credentials WHERE account_id = ?').get(report.accountId) as any;
    if (!acc) return { queue: { action: 'remove' }, serverSuccess: null };
    const now = new Date();
    const interval = Number(acc.sync_interval_minutes) || DEFAULT_SYNC_INTERVAL_MIN;

    if (report.ok) {
      const once = cred?.store_mode === 'once';
      if (once) db.prepare('DELETE FROM mt5_credentials WHERE account_id = ?').run(report.accountId);
      db.prepare(
        `UPDATE mt5_accounts SET sync_state = ?, sync_error_code = NULL, sync_error_detail = NULL, consecutive_failures = 0,
         last_attempt_utc = ?, next_sync_due_utc = ?, sync_notice = ? WHERE id = ?`,
      ).run(
        once ? 'idle' : 'connected', now.toISOString(),
        once ? null : nextSlot(now, interval).toISOString(),
        // Keep what this run imported so the account card can say "0 new deals" vs "12 new deals" instead of hiding it.
        (() => {
          const imported = typeof acc.sync_notice === 'string' && acc.sync_notice.startsWith('Collector sync:') ? ` Last import: ${acc.sync_notice.replace(/^Collector sync:\s*/, '')}` : '';
          return once ? `Imported once. The password was deleted and will not be used again.${imported}` : `Connected. CurrencyFied syncs this account automatically.${imported}`;
        })(),
        report.accountId,
      );
      if (once) appendAuditLog(db, 'CREDENTIALS_DELETED', report.accountId, 'One-time import finished; password deleted.');
      return {
        queue: once ? { action: 'remove' } : { action: 'upsert', nextDueUtc: nextSlot(now, interval).toISOString() },
        serverSuccess: { server: String(acc.broker_server), investor: cred?.password_type === 'investor' },
      };
    }

    const code: SyncErrorCode = isSyncErrorCode(report.errorCode)
      ? report.errorCode
      : classifyMt5Failure({ mt5Code: report.mt5Code, terminalLog: report.terminalLog });
    const info = describeSyncError(code, { passwordType: cred?.password_type });
    const failures = Number(acc.consecutive_failures) + 1;
    if (code === 'trade_session_refused' && cred) {
      db.prepare('DELETE FROM mt5_live_sync WHERE account_id = ?').run(report.accountId);
      // A password labelled Investor actually allows trading: do not keep it.
      db.prepare('DELETE FROM mt5_credentials WHERE account_id = ?').run(report.accountId);
      appendAuditLog(db, 'CREDENTIALS_DELETED', report.accountId, 'Password allowed trading but was not approved as a Master password; deleted.');
    }
    const pause = info.needsUserAction;
    // Retry on the hourly grid (not every 15 minutes) so failing accounts cannot burn the free runner minutes.
    const backoffMin = Math.min(interval, 60 * 2 ** Math.min(failures - 1, 3));
    const nextDue = pause ? null : nextSlot(new Date(now.getTime() + backoffMin * 60_000 - 60_000), 60).toISOString();
    db.prepare(
      `UPDATE mt5_accounts SET sync_state = 'failed', sync_error_code = ?, sync_error_detail = ?, consecutive_failures = ?,
       last_attempt_utc = ?, next_sync_due_utc = ?, sync_notice = ? WHERE id = ?`,
    ).run(code, sanitizeDetail(report.detail), failures, now.toISOString(), nextDue, `${info.title}. ${info.cause}`, report.accountId);
    return { queue: nextDue ? { action: 'upsert', nextDueUtc: nextDue } : { action: 'remove' }, serverSuccess: null };
  },

  ingest(db: SyncDb, _ctx: UserCtx, accountId: string, body: unknown) {
    const account = db
      .prepare('SELECT id, account_login, broker_server, server_time_zone, server_utc_offset_label FROM mt5_accounts WHERE id = ?')
      .get(accountId) as IngestAccountRow | undefined;
    if (!account) return { ok: false as const, status: 404, error: 'MT5 account not found.' };
    // A trading-enabled session is only acceptable for a Master password the user explicitly consented to.
    const cred = db.prepare('SELECT password_type, consent_at, consent_version FROM mt5_credentials WHERE account_id = ?').get(accountId) as any;
    const allowTradingSession = cred?.password_type === 'master' && Boolean(cred.consent_at) && cred.consent_version === MASTER_CONSENT_VERSION;
    return processIngest(db, account, body, { allowTradingSession });
  },

  /** Read-only broker candles pushed by the collector (same worker token as deal ingest). */
  ingestCandles(db: SyncDb, _ctx: UserCtx, accountId: string, body: unknown) {
    const account = db.prepare('SELECT id, server_time_zone, server_utc_offset_label FROM mt5_accounts WHERE id = ?').get(accountId) as
      | { id: string; server_time_zone: string | null; server_utc_offset_label: string }
      | undefined;
    if (!account) return { ok: false as const, status: 404, error: 'MT5 account not found.' };
    return ingestCandles(db, account, body);
  },
};
export type UserOpName = keyof typeof userOps;

/** Accounts of this user whose credentials exist (used to rebuild the registry queue). */
export function listQueueEntries(db: SyncDb): Array<{ accountId: string; nextDueUtc: string }> {
  return (db.prepare(`SELECT a.id AS id, COALESCE(a.next_sync_due_utc, ?) AS due FROM mt5_accounts a JOIN mt5_credentials c ON c.account_id = a.id`).all(new Date().toISOString()) as any[]).map(
    (r) => ({ accountId: String(r.id), nextDueUtc: String(r.due) }),
  );
}


