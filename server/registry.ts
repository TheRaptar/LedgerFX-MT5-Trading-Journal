import type { SyncDb } from './syncDb.ts';

// Registry = the only cross-user data: email → store mapping, the sync queue (which account is due, no secrets),
// and anonymous per-server success counters. No trading data, passwords or credentials live here.

export type RegistryCtx = Record<string, never>;

export function initRegistrySchema(db: SyncDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      email_norm TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      store_name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_accounts (
      identity TEXT PRIMARY KEY,
      store_name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS auth_challenges (
      challenge_hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      data TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_challenge_expiry ON auth_challenges(expires_at);
    CREATE TABLE IF NOT EXISTS auth_rate (
      bucket TEXT PRIMARY KEY,
      total INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_rate_expiry ON auth_rate(expires_at);
    CREATE TABLE IF NOT EXISTS sync_queue (
      store_name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      next_due_utc TEXT NOT NULL,
      lease_until_utc TEXT,
      PRIMARY KEY (store_name, account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_queue_due ON sync_queue(next_due_utc);
    CREATE TABLE IF NOT EXISTS live_sync_queue (
      store_name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      generation TEXT NOT NULL,
      available_at INTEGER NOT NULL,
      lease_hash TEXT,
      expires_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (store_name, account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_live_sync_available ON live_sync_queue(available_at);
    CREATE TABLE IF NOT EXISTS server_stats (
      server_norm TEXT PRIMARY KEY,
      server_name TEXT NOT NULL,
      successes INTEGER NOT NULL DEFAULT 0,
      investor_successes INTEGER NOT NULL DEFAULT 0,
      last_success_utc TEXT
    );
  `);
}

export interface QueueEntry { storeName: string; accountId: string; nextDueUtc: string }

export const registryOps = {
  reserveEmail(db: SyncDb, emailNorm: string, userId: string, storeName: string): boolean {
    // Check-then-insert is atomic here: both hosts run this synchronously with no await in between.
    // (Do not rely on `changes`: Durable Objects report rowsWritten, which includes index writes.)
    if (db.prepare('SELECT 1 FROM users WHERE email_norm = ? OR store_name = ?').get(emailNorm, storeName)) return false;
    db.prepare('INSERT INTO users (email_norm, user_id, store_name, created_at) VALUES (?, ?, ?, ?)').run(
      emailNorm, userId, storeName, new Date().toISOString(),
    );
    return true;
  },
  reserveOAuth(db: SyncDb, email: string, userId: string, store: string, identity: string): boolean {
    return db.transaction(() => {
      if (registryOps.lookupOAuth(db, identity) || !registryOps.reserveEmail(db, email, userId, store)) return false;
      db.prepare('INSERT INTO oauth_accounts (identity, store_name) VALUES (?, ?)').run(identity, store);
      return true;
    })();
  },
  lookupOAuth(db: SyncDb, identity: string): string | null {
    return (db.prepare('SELECT store_name FROM oauth_accounts WHERE identity = ?').get(identity) as { store_name: string } | undefined)?.store_name ?? null;
  },
  restoreOAuth(db: SyncDb, store: string, identity: string | null): boolean {
    return db.transaction(() => {
      if (identity && registryOps.lookupOAuth(db, identity) && registryOps.lookupOAuth(db, identity) !== store) return false;
      db.prepare('DELETE FROM oauth_accounts WHERE store_name = ?').run(store);
      if (identity) db.prepare('INSERT INTO oauth_accounts (identity, store_name) VALUES (?, ?)').run(identity, store);
      return true;
    })();
  },
  lookupStore(db: SyncDb, store: string): boolean {
    return Boolean(db.prepare('SELECT 1 FROM users WHERE store_name = ?').get(store));
  },
  putAuthChallenge(db: SyncDb, hash: string, kind: string, data: string, ttlMs: number): void {
    const now = Date.now();
    db.prepare('DELETE FROM auth_challenges WHERE expires_at <= ?').run(now);
    db.prepare('INSERT INTO auth_challenges (challenge_hash, kind, data, expires_at) VALUES (?, ?, ?, ?)').run(hash, kind, data, now + ttlMs);
  },
  takeAuthChallenge(db: SyncDb, hash: string, kind: string): string | null {
    return db.transaction(() => {
      const row = db.prepare('SELECT data FROM auth_challenges WHERE challenge_hash = ? AND kind = ? AND expires_at > ?')
        .get(hash, kind, Date.now()) as { data: string } | undefined;
      if (!row) return null;
      db.prepare('DELETE FROM auth_challenges WHERE challenge_hash = ?').run(hash);
      return row.data;
    })();
  },
  authQuota(db: SyncDb, bucket: string, limit: number, windowMs: number): boolean {
    return db.transaction(() => {
      const now = Date.now();
      db.prepare('DELETE FROM auth_rate WHERE expires_at <= ?').run(now);
      const result = db.prepare('SELECT total FROM auth_rate WHERE bucket = ?').get(bucket) as { total: number } | undefined;
      if ((result?.total ?? 0) >= limit) return false;
      db.prepare(`INSERT INTO auth_rate (bucket, total, expires_at) VALUES (?, 1, ?)
        ON CONFLICT (bucket) DO UPDATE SET total = total + 1`).run(bucket, now + windowMs);
      return true;
    })();
  },
  lookupEmail(db: SyncDb, emailNorm: string): { userId: string; storeName: string } | null {
    const row = db.prepare('SELECT user_id, store_name FROM users WHERE email_norm = ?').get(emailNorm) as any;
    return row ? { userId: String(row.user_id), storeName: String(row.store_name) } : null;
  },
  releaseEmail(db: SyncDb, emailNorm: string): void {
    db.prepare('DELETE FROM users WHERE email_norm = ?').run(emailNorm);
  },
  removeUser(db: SyncDb, storeName: string): void {
    db.prepare('DELETE FROM oauth_accounts WHERE store_name = ?').run(storeName);
    db.prepare('DELETE FROM users WHERE store_name = ?').run(storeName);
    db.prepare('DELETE FROM sync_queue WHERE store_name = ?').run(storeName);
    db.prepare("UPDATE live_sync_queue SET generation = '', available_at = ? WHERE store_name = ?").run(Number.MAX_SAFE_INTEGER, storeName);
  },
  listUsers(db: SyncDb): Array<{ emailNorm: string; userId: string; storeName: string }> {
    return (db.prepare('SELECT email_norm, user_id, store_name FROM users ORDER BY created_at').all() as any[]).map((r) => ({
      emailNorm: String(r.email_norm), userId: String(r.user_id), storeName: String(r.store_name),
    }));
  },
  /** Used by restore: makes sure the email points at this store. Existing identical rows are fine. */
  restoreUser(db: SyncDb, emailNorm: string, userId: string, storeName: string): boolean {
    const byEmail = db.prepare('SELECT store_name FROM users WHERE email_norm = ?').get(emailNorm) as any;
    if (byEmail) return String(byEmail.store_name) === storeName;
    if (db.prepare('SELECT 1 FROM users WHERE store_name = ? OR user_id = ?').get(storeName, userId)) return false;
    db.prepare('INSERT INTO users (email_norm, user_id, store_name, created_at) VALUES (?, ?, ?, ?)').run(emailNorm, userId, storeName, new Date().toISOString());
    return true;
  },
  userCount(db: SyncDb): number {
    return Number((db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n);
  },
  queueUpsert(db: SyncDb, storeName: string, accountId: string, nextDueUtc: string): void {
    db.prepare(
      `INSERT INTO sync_queue (store_name, account_id, next_due_utc, lease_until_utc) VALUES (?, ?, ?, NULL)
       ON CONFLICT(store_name, account_id) DO UPDATE SET next_due_utc = excluded.next_due_utc, lease_until_utc = NULL`,
    ).run(storeName, accountId, nextDueUtc);
  },
  queueRemove(db: SyncDb, storeName: string, accountId: string): void {
    db.prepare('DELETE FROM sync_queue WHERE store_name = ? AND account_id = ?').run(storeName, accountId);
  },
  queueRemoveStore(db: SyncDb, storeName: string): void {
    db.prepare('DELETE FROM sync_queue WHERE store_name = ?').run(storeName);
  },
  /** Leases up to `max` due entries so two workers never process the same account at once. */
  queueClaim(db: SyncDb, nowIso: string, max: number, leaseMinutes: number): QueueEntry[] {
    const leaseUntil = new Date(Date.parse(nowIso) + leaseMinutes * 60_000).toISOString();
    const rows = db
      .prepare(
        `SELECT store_name, account_id, next_due_utc FROM sync_queue
         WHERE next_due_utc <= ? AND (lease_until_utc IS NULL OR lease_until_utc < ?)
         ORDER BY next_due_utc ASC LIMIT ?`,
      )
      .all(nowIso, nowIso, Math.max(1, Math.min(50, max))) as any[];
    const lease = db.prepare('UPDATE sync_queue SET lease_until_utc = ? WHERE store_name = ? AND account_id = ?');
    for (const r of rows) lease.run(leaseUntil, r.store_name, r.account_id);
    return rows.map((r) => ({ storeName: String(r.store_name), accountId: String(r.account_id), nextDueUtc: String(r.next_due_utc) }));
  },
  liveRequest(db: SyncDb, store: string, account: string, generation: string | null): void {
    if (!generation) {
      // Retain a revoked lease until its expiry, so capacity isn't immediately reused while
      // the old process is still shutting down. It can no longer renew or ingest.
      db.prepare("UPDATE live_sync_queue SET generation = '', available_at = ? WHERE store_name = ? AND account_id = ?")
        .run(Number.MAX_SAFE_INTEGER, store, account);
      return;
    }
    db.prepare(`INSERT INTO live_sync_queue (store_name,account_id,generation,available_at) VALUES (?,?,?,?)
      ON CONFLICT(store_name,account_id) DO UPDATE SET generation=excluded.generation,available_at=excluded.available_at
      WHERE live_sync_queue.generation <> excluded.generation`).run(store, account, generation, Date.now());
  },
  liveClaim(db: SyncDb, hash: string, capacity: number, now: number, expires: number):
    { storeName: string; accountId: string; generation: string } | null {
    return db.transaction(() => {
      db.prepare("DELETE FROM live_sync_queue WHERE generation = '' AND expires_at <= ?").run(now);
      const active = Number((db.prepare('SELECT COUNT(*) AS n FROM live_sync_queue WHERE expires_at > ?').get(now) as any).n);
      if (active >= Math.min(4, Math.max(1, capacity))) return null;
      // Oldest eligible account first. Prefer a tenant without another running account on ties.
      const row = db.prepare(`SELECT q.store_name,q.account_id,q.generation FROM live_sync_queue q
        JOIN users u ON u.store_name=q.store_name WHERE q.generation <> '' AND q.available_at <= ?
        AND q.expires_at <= ?
        ORDER BY q.available_at, EXISTS (SELECT 1 FROM live_sync_queue a
          WHERE a.store_name=q.store_name AND a.expires_at > ?), q.store_name, q.account_id LIMIT 1`).get(now, now, now) as any;
      if (!row) return null;
      db.prepare('UPDATE live_sync_queue SET lease_hash=?, expires_at=?, available_at=? WHERE store_name=? AND account_id=?')
        .run(hash, expires, now, row.store_name, row.account_id);
      return { storeName: String(row.store_name), accountId: String(row.account_id), generation: String(row.generation) };
    })();
  },
  liveCheck(db: SyncDb, store: string, account: string, hash: string, now: number): string | null {
    const row = db.prepare("SELECT generation FROM live_sync_queue WHERE store_name=? AND account_id=? AND lease_hash=? AND expires_at>? AND generation<>''")
      .get(store, account, hash, now) as any;
    return row ? String(row.generation) : null;
  },
  liveRenew(db: SyncDb, store: string, account: string, hash: string, generation: string, now: number, expires: number): boolean {
    if (registryOps.liveCheck(db, store, account, hash, now) !== generation) return false;
    // For a held lease available_at is the admission time. Yield only when someone
    // is waiting. Keep the physical slot reserved until teardown or expiry.
    const waiting = db.prepare(`SELECT 1 FROM live_sync_queue current
      WHERE current.store_name=? AND current.account_id=? AND current.available_at<=?
      AND EXISTS (SELECT 1 FROM live_sync_queue q JOIN users u ON u.store_name=q.store_name
        WHERE q.generation<>'' AND q.available_at<=? AND q.expires_at<=?)`)
      .get(store, account, now - 15 * 60_000, now, now);
    if (waiting) return false;
    db.prepare('UPDATE live_sync_queue SET expires_at=? WHERE store_name=? AND account_id=? AND lease_hash=?')
      .run(expires, store, account, hash);
    return true;
  },
  liveRelease(db: SyncDb, store: string, account: string, hash: string, now: number, dropGeneration?: string): void {
    // Called only after the isolated host process is stopped, or before a failed claim starts it.
    const row = db.prepare('SELECT generation FROM live_sync_queue WHERE store_name=? AND account_id=? AND lease_hash=?')
      .get(store, account, hash) as any;
    if (!row) return;
    if (dropGeneration === row.generation || !row.generation) db.prepare('DELETE FROM live_sync_queue WHERE store_name=? AND account_id=? AND lease_hash=?').run(store,account,hash);
    else db.prepare('UPDATE live_sync_queue SET lease_hash=NULL, expires_at=0, available_at=? WHERE store_name=? AND account_id=? AND lease_hash=?')
      .run(now+300_000,store,account,hash);
  },
  queueCount(db: SyncDb, nowIso: string): { total: number; due: number } {
    const total = Number((db.prepare('SELECT COUNT(*) AS n FROM sync_queue').get() as any).n);
    const due = Number((db.prepare('SELECT COUNT(*) AS n FROM sync_queue WHERE next_due_utc <= ?').get(nowIso) as any).n);
    return { total, due };
  },
  noteServerSuccess(db: SyncDb, serverName: string, investor: boolean): void {
    const norm = serverName.trim().toLowerCase();
    if (!norm) return;
    db.prepare(
      `INSERT INTO server_stats (server_norm, server_name, successes, investor_successes, last_success_utc)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(server_norm) DO UPDATE SET successes = successes + 1,
         investor_successes = investor_successes + excluded.investor_successes, last_success_utc = excluded.last_success_utc`,
    ).run(norm, serverName.trim(), investor ? 1 : 0, new Date().toISOString());
  },
  serverStats(db: SyncDb, serverName: string): { successes: number; investorSuccesses: number } | null {
    const row = db.prepare('SELECT successes, investor_successes FROM server_stats WHERE server_norm = ?').get(serverName.trim().toLowerCase()) as any;
    return row ? { successes: Number(row.successes), investorSuccesses: Number(row.investor_successes) } : null;
  },
};
export type RegistryOpName = keyof typeof registryOps;

