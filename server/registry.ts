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
    CREATE TABLE IF NOT EXISTS sync_queue (
      store_name TEXT NOT NULL,
      account_id TEXT NOT NULL,
      next_due_utc TEXT NOT NULL,
      lease_until_utc TEXT,
      PRIMARY KEY (store_name, account_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_queue_due ON sync_queue(next_due_utc);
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
  lookupEmail(db: SyncDb, emailNorm: string): { userId: string; storeName: string } | null {
    const row = db.prepare('SELECT user_id, store_name FROM users WHERE email_norm = ?').get(emailNorm) as any;
    return row ? { userId: String(row.user_id), storeName: String(row.store_name) } : null;
  },
  releaseEmail(db: SyncDb, emailNorm: string): void {
    db.prepare('DELETE FROM users WHERE email_norm = ?').run(emailNorm);
  },
  removeUser(db: SyncDb, storeName: string): void {
    db.prepare('DELETE FROM users WHERE store_name = ?').run(storeName);
    db.prepare('DELETE FROM sync_queue WHERE store_name = ?').run(storeName);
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
