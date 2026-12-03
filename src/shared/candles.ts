import type { BaseTimeframe, CandleTuple } from './marketTypes.ts';

/**
 * Timeframe handling for the chart. Only M1 / H1 / D1 are stored (as read from the broker); every other timeframe
 * is aggregated from the closest stored one, with bucket edges aligned to the BROKER's server clock exactly like MT5
 * (H4 at 00/04/08.. server time, daily at server midnight, weeks starting Sunday, calendar months).
 */
export type Timeframe = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1' | 'MN1';

export interface TimeframeInfo {
  key: Timeframe;
  label: string;
  name: string;
  source: BaseTimeframe;
  /** Fixed length in seconds (null for weeks/months which are calendar based). */
  seconds: number | null;
  sourceSeconds: number;
}

export const TIMEFRAMES: TimeframeInfo[] = [
  { key: 'M1', label: 'M1', name: '1 minute', source: 'M1', seconds: 60, sourceSeconds: 60 },
  { key: 'M5', label: 'M5', name: '5 minutes', source: 'M1', seconds: 300, sourceSeconds: 60 },
  { key: 'M15', label: 'M15', name: '15 minutes', source: 'M1', seconds: 900, sourceSeconds: 60 },
  { key: 'M30', label: 'M30', name: '30 minutes', source: 'M1', seconds: 1800, sourceSeconds: 60 },
  { key: 'H1', label: 'H1', name: '1 hour', source: 'H1', seconds: 3600, sourceSeconds: 3600 },
  { key: 'H4', label: 'H4', name: '4 hours', source: 'H1', seconds: 14400, sourceSeconds: 3600 },
  { key: 'D1', label: 'D1', name: 'Daily', source: 'D1', seconds: 86400, sourceSeconds: 86400 },
  { key: 'W1', label: 'W1', name: 'Weekly', source: 'D1', seconds: null, sourceSeconds: 86400 },
  { key: 'MN1', label: 'MN1', name: 'Monthly', source: 'D1', seconds: null, sourceSeconds: 86400 },
];

export const tfInfo = (tf: Timeframe): TimeframeInfo => TIMEFRAMES.find((t) => t.key === tf)!;

export interface Candle {
  time: number; // unix seconds, real UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // MT5 tick volume
  /** First/last bucket built from fewer source bars than a full period: may not show the whole period. */
  partial?: boolean;
}

export const toCandle = (c: CandleTuple): Candle => ({ time: c[0], open: c[1], high: c[2], low: c[3], close: c[4], volume: c[5] });

/** Server-clock offset (ms) at a UTC instant; supplied by the caller (see serverOffsetMsAt). */
export type OffsetAt = (utcMs: number) => number;

function bucketWallStart(wallSec: number, tf: TimeframeInfo): number {
  if (tf.seconds) return Math.floor(wallSec / tf.seconds) * tf.seconds;
  const day = Math.floor(wallSec / 86400);
  if (tf.key === 'W1') return (Math.floor((day + 4) / 7) * 7 - 4) * 86400; // weeks open on Sunday (1970-01-04 was a Sunday)
  const d = new Date(wallSec * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; // MN1
}

function expectedSources(tf: TimeframeInfo, bucketWallStartSec: number): number {
  if (tf.seconds) return Math.max(1, Math.round(tf.seconds / tf.sourceSeconds));
  if (tf.key === 'W1') return 5;
  const d = new Date(bucketWallStartSec * 1000);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.floor(days * 5 / 7 * 0.9);
}

/** Aggregates stored source candles (ascending by time) into `tf`. Never invents bars: each bucket only contains real source bars. */
export function aggregate(source: CandleTuple[], tf: Timeframe, offsetAt: OffsetAt): Candle[] {
  const info = tfInfo(tf);
  if (info.key === info.source) return source.map(toCandle);
  const out: Candle[] = [];
  let cur: (Candle & { wall: number; n: number }) | null = null;
  for (const s of source) {
    const off = offsetAt(s[0] * 1000);
    const wall = s[0] + off / 1000;
    const start = bucketWallStart(wall, info);
    if (!cur || cur.wall !== start) {
      if (cur) out.push(finish(cur));
      cur = { time: start - off / 1000, wall: start, n: 0, open: s[1], high: s[2], low: s[3], close: s[4], volume: 0 };
    }
    cur.high = Math.max(cur.high, s[2]);
    cur.low = Math.min(cur.low, s[3]);
    cur.close = s[4];
    cur.volume += s[5];
    cur.n++;
  }
  if (cur) out.push(finish(cur));
  const strip = (c: Candle & { wall?: number; n?: number }): Candle => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, ...(c.partial ? { partial: true } : {}) });
  if (out.length) {
    for (const idx of new Set([0, out.length - 1])) {
      const c = out[idx] as Candle & { wall: number; n: number };
      if (c.n < expectedSources(info, c.wall)) c.partial = true;
    }
  }
  return out.map(strip);
}

function finish(c: Candle & { wall: number; n: number }): Candle & { wall: number; n: number } {
  return c;
}

/** Seconds covered by one bar of `tf` (months approximated for axis spacing only). */
export function barSeconds(tf: Timeframe): number {
  const i = tfInfo(tf);
  return i.seconds ?? (tf === 'W1' ? 7 * 86400 : 30 * 86400);
}
