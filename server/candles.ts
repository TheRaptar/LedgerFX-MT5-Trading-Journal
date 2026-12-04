import type { SyncDb } from './syncDb.ts';
import { serverOffsetMsAt } from '../src/shared/timeUtils.ts';
import {
  BASE_TIMEFRAMES,
  MAX_CANDLES_PER_REQUEST,
  MAX_CANDLES_RETURNED,
  SYMBOL_RE,
  type BaseTimeframe,
  type CandleCoverageRow,
  type CandleTuple,
  type CandlesResponse,
} from '../src/shared/marketTypes.ts';

/**
 * Historical broker candles, read from MT5 by the collector (read-only market-data calls) and stored per account.
 * Nothing here ever creates or estimates prices: rows only come from the collector or are absent.
 * Candles are packed into one row per day (M1), month (H1) or year (D1) so a sync writes a handful of rows,
 * which keeps the free Durable Object write allowance safe.
 */

export interface CandleAccountRow {
  id: string;
  server_time_zone: string | null;
  server_utc_offset_label: string;
}

const MIN_T = 946_684_800; // 2000-01-01
const MAX_FUTURE_S = 2 * 86400;

function chunkKey(tf: BaseTimeframe, tSec: number): string {
  const d = new Date(tSec * 1000);
  const y = String(d.getUTCFullYear());
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (tf === 'M1') return `${y}-${m}-${day}`;
  if (tf === 'H1') return `${y}-${m}`;
  return y;
}

/** MT5 reports bar times as the broker's wall clock encoded as epoch seconds. Convert to real UTC like deals are. */
export function serverEpochToUtcSeconds(serverEpochSec: number, tz: string | null, label: string, cache?: Map<number, number>): number {
  const wallMs = serverEpochSec * 1000;
  const hour = Math.floor(wallMs / 3_600_000);
  const cached = cache?.get(hour);
  if (cached !== undefined) return Math.round((wallMs - cached) / 1000);
  let off = serverOffsetMsAt(wallMs, tz, label);
  off = serverOffsetMsAt(wallMs - off, tz, label); // second pass resolves instants near a DST change
  cache?.set(hour, off);
  return Math.round((wallMs - off) / 1000);
}

export type CandleIngestOutcome =
  | { ok: true; result: { symbol: string; tf: BaseTimeframe; received: number; stored: number; rejected: number } }
  | { ok: false; status: number; error: string };

export function ingestCandles(db: SyncDb, account: CandleAccountRow, body: any): CandleIngestOutcome {
  const symbol = String(body?.symbol ?? '');
  const tf = String(body?.tf ?? '') as BaseTimeframe;
  if (!SYMBOL_RE.test(symbol)) return { ok: false, status: 400, error: 'Invalid symbol.' };
  if (!BASE_TIMEFRAMES.includes(tf)) return { ok: false, status: 400, error: `Timeframe must be one of ${BASE_TIMEFRAMES.join(', ')}.` };
  const raw = body?.candles;
  if (!Array.isArray(raw)) return { ok: false, status: 400, error: 'candles must be an array.' };
  if (raw.length > MAX_CANDLES_PER_REQUEST) return { ok: false, status: 413, error: `Send at most ${MAX_CANDLES_PER_REQUEST} candles per request.` };

  const nowS = Math.floor(Date.now() / 1000);
  const cache = new Map<number, number>();
  const byChunk = new Map<string, Map<number, CandleTuple>>();
  let rejected = 0;
  for (const c of raw) {
    if (!Array.isArray(c) || c.length < 5) { rejected++; continue; }
    const [t0, o, h, l, cl, v = 0] = c.map(Number);
    if (![t0, o, h, l, cl, v].every(Number.isFinite) || o <= 0 || h <= 0 || l <= 0 || cl <= 0 || h < l || h < Math.max(o, cl) - 1e-9 || l > Math.min(o, cl) + 1e-9 || v < 0) { rejected++; continue; }
    const t = serverEpochToUtcSeconds(Math.trunc(t0), account.server_time_zone, account.server_utc_offset_label, cache);
    if (t < MIN_T || t > nowS + MAX_FUTURE_S) { rejected++; continue; }
    const key = chunkKey(tf, t);
    let m = byChunk.get(key);
    if (!m) byChunk.set(key, (m = new Map()));
    m.set(t, [t, o, h, l, cl, Math.round(v)]);
  }

  let stored = 0;
  const nowIso = new Date().toISOString();
  db.transaction(() => {
    for (const [key, fresh] of byChunk) {
      const existing = db.prepare('SELECT data FROM market_candles WHERE account_id = ? AND symbol = ? AND tf = ? AND chunk = ?').get(account.id, symbol, tf, key) as { data: string } | undefined;
      const merged = new Map<number, CandleTuple>();
      if (existing) for (const c of JSON.parse(existing.data) as CandleTuple[]) merged.set(c[0], c);
      for (const [t, c] of fresh) merged.set(t, c); // newest broker data wins (corrects the last forming bar)
      const list = [...merged.values()].sort((a, b) => a[0] - b[0]);
      db.prepare(
        `INSERT INTO market_candles (account_id, symbol, tf, chunk, data, count, first_t, last_t, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(account_id, symbol, tf, chunk) DO UPDATE SET data = excluded.data, count = excluded.count, first_t = excluded.first_t, last_t = excluded.last_t, updated_at = excluded.updated_at`,
      ).run(account.id, symbol, tf, key, JSON.stringify(list), list.length, list[0][0], list[list.length - 1][0], nowIso);
      stored += fresh.size;
    }
  })();
  return { ok: true, result: { symbol, tf, received: raw.length, stored, rejected } };
}

export function candleCoverage(db: SyncDb): CandleCoverageRow[] {
  const rows = db
    .prepare('SELECT account_id, symbol, tf, MIN(first_t) AS f, MAX(last_t) AS l, SUM(count) AS n FROM market_candles GROUP BY account_id, symbol, tf')
    .all() as Array<{ account_id: string; symbol: string; tf: BaseTimeframe; f: number; l: number; n: number }>;
  return rows.map((r) => ({ accountId: r.account_id, symbol: r.symbol, tf: r.tf, fromUtc: Number(r.f), toUtc: Number(r.l), count: Number(r.n) }));
}

export function queryCandles(
  db: SyncDb,
  q: { accountId: string; symbol: string; tf: BaseTimeframe; from: number; to: number },
): CandlesResponse | { error: string; status: number } {
  if (!SYMBOL_RE.test(q.symbol)) return { error: 'Invalid symbol.', status: 400 };
  if (!BASE_TIMEFRAMES.includes(q.tf)) return { error: 'Unknown timeframe.', status: 400 };
  if (!Number.isFinite(q.from) || !Number.isFinite(q.to) || q.to < q.from) return { error: 'Invalid time range.', status: 400 };
  const acct = db.prepare('SELECT server_time_zone, server_utc_offset_label FROM mt5_accounts WHERE id = ?').get(q.accountId) as
    | { server_time_zone: string | null; server_utc_offset_label: string }
    | undefined;
  if (!acct) return { error: 'MT5 account not found.', status: 404 };
  const lo = chunkKey(q.tf, Math.max(0, q.from));
  const hi = chunkKey(q.tf, q.to);
  const rows = db
    .prepare('SELECT data FROM market_candles WHERE account_id = ? AND symbol = ? AND tf = ? AND chunk >= ? AND chunk <= ? ORDER BY chunk')
    .all(q.accountId, q.symbol, q.tf, lo, hi) as Array<{ data: string }>;
  const out: CandleTuple[] = [];
  let truncated = false;
  for (const r of rows) {
    for (const c of JSON.parse(r.data) as CandleTuple[]) {
      if (c[0] < q.from || c[0] > q.to) continue;
      if (out.length >= MAX_CANDLES_RETURNED) { truncated = true; break; }
      out.push(c);
    }
    if (truncated) break;
  }
  return { candles: out, truncated, serverTimeZone: acct.server_time_zone, serverUtcOffsetLabel: acct.server_utc_offset_label };
}

// ---- Chart drawings: one JSON document per instrument, per user (each user has their own store) ----
export const MAX_DRAWINGS = 300;
export const MAX_DRAWINGS_BYTES = 120_000;

export function getDrawings(db: SyncDb, symbol: string): unknown[] {
  const row = db.prepare('SELECT payload FROM chart_drawings WHERE symbol = ?').get(symbol) as { payload: string } | undefined;
  if (!row) return [];
  try {
    const v = JSON.parse(row.payload);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Which instruments have saved drawings, so users can find their earlier analysis later. */
export function drawingSummary(db: SyncDb): Array<{ symbol: string; count: number; updatedAt: string }> {
  const rows = db.prepare('SELECT symbol, payload, updated_at FROM chart_drawings ORDER BY updated_at DESC').all() as Array<{ symbol: string; payload: string; updated_at: string }>;
  const out: Array<{ symbol: string; count: number; updatedAt: string }> = [];
  for (const r of rows) {
    try {
      const v = JSON.parse(r.payload);
      if (Array.isArray(v) && v.length) out.push({ symbol: r.symbol, count: v.length, updatedAt: r.updated_at });
    } catch { /* skip unreadable row */ }
  }
  return out;
}

export function putDrawings(db: SyncDb, symbol: string, drawings: unknown): { ok: true } | { ok: false; status: number; error: string } {
  if (!SYMBOL_RE.test(symbol)) return { ok: false, status: 400, error: 'Invalid symbol.' };
  if (!Array.isArray(drawings) || drawings.length > MAX_DRAWINGS) return { ok: false, status: 400, error: `Up to ${MAX_DRAWINGS} drawings per instrument.` };
  const payload = JSON.stringify(drawings);
  if (payload.length > MAX_DRAWINGS_BYTES) return { ok: false, status: 413, error: 'Drawings are too large to save.' };
  if (drawings.length === 0) db.prepare('DELETE FROM chart_drawings WHERE symbol = ?').run(symbol);
  else db.prepare('INSERT INTO chart_drawings (symbol, payload, updated_at) VALUES (?,?,?) ON CONFLICT(symbol) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at').run(symbol, payload, new Date().toISOString());
  return { ok: true };
}
