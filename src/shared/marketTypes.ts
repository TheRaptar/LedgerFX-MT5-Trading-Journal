/** Candle storage/transport shapes shared by the server, collector contract and chart UI. */

/** Base timeframes actually stored. Everything else is aggregated from these. */
export type BaseTimeframe = 'M1' | 'H1' | 'D1';
export const BASE_TIMEFRAMES: readonly BaseTimeframe[] = ['M1', 'H1', 'D1'];

/** Compact candle: [unixSecondsUtc, open, high, low, close, tickVolume]. */
export type CandleTuple = [number, number, number, number, number, number];

export interface CandleCoverageRow {
  accountId: string;
  symbol: string;
  tf: BaseTimeframe;
  fromUtc: number; // unix seconds of the oldest stored candle
  toUtc: number; // unix seconds of the newest stored candle
  count: number;
}

export interface CandlesResponse {
  candles: CandleTuple[];
  truncated: boolean;
  /** Broker server time zone, used to align H4 / daily / weekly / monthly buckets like MT5 does. */
  serverTimeZone: string | null;
  serverUtcOffsetLabel: string;
}

export const MAX_CANDLES_PER_REQUEST = 6000;
export const MAX_CANDLES_RETURNED = 40000;
export const SYMBOL_RE = /^[A-Za-z0-9._#@+\-]{1,32}$/;
