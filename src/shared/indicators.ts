import type { Candle } from './candles.ts';

/** Pure indicator maths. Every function returns an array aligned 1:1 with the input candles (null until enough data). */
export type Series = Array<number | null>;

export function sma(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder smoothing (RMA), as used by RSI and ATR. */
function rma(values: Array<number | null>, period: number): Series {
  const out: Series = new Array(values.length).fill(null);
  let prev: number | null = null;
  let seed: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null) continue;
    if (prev === null) {
      seed.push(v);
      if (seed.length === period) {
        prev = seed.reduce((a, b) => a + b, 0) / period;
        out[i] = prev;
      }
    } else {
      prev = (prev * (period - 1) + v) / period;
      out[i] = prev;
    }
  }
  return out;
}

export function bollinger(values: number[], period: number, mult: number): { mid: Series; upper: Series; lower: Series } {
  const mid = sma(values, period);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    const m = mid[i] as number;
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += (values[j] - m) ** 2;
    const sd = Math.sqrt(v / period); // population standard deviation, as in MT5 / TradingView
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

export function rsi(values: number[], period: number): Series {
  const gains: Array<number | null> = [null];
  const losses: Array<number | null> = [null];
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gains.push(Math.max(d, 0));
    losses.push(Math.max(-d, 0));
  }
  const ag = rma(gains, period);
  const al = rma(losses, period);
  return values.map((_, i) => {
    const g = ag[i];
    const l = al[i];
    if (g === null || l === null) return null;
    if (l === 0) return g === 0 ? 50 : 100;
    return 100 - 100 / (1 + g / l);
  });
}

export function macd(values: number[], fast: number, slow: number, signal: number): { macd: Series; signal: Series; hist: Series } {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line: Series = values.map((_, i) => (f[i] !== null && s[i] !== null ? (f[i] as number) - (s[i] as number) : null));
  const firstIdx = line.findIndex((v) => v !== null);
  const sig: Series = new Array(values.length).fill(null);
  if (firstIdx >= 0) {
    const tail = ema(line.slice(firstIdx) as number[], signal);
    tail.forEach((v, j) => (sig[firstIdx + j] = v));
  }
  const hist: Series = values.map((_, i) => (line[i] !== null && sig[i] !== null ? (line[i] as number) - (sig[i] as number) : null));
  return { macd: line, signal: sig, hist };
}

export function stochastic(c: Candle[], kPeriod: number, dPeriod: number, smooth: number): { k: Series; d: Series } {
  const raw: Series = c.map((_, i) => {
    if (i < kPeriod - 1) return null;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      hh = Math.max(hh, c[j].high);
      ll = Math.min(ll, c[j].low);
    }
    return hh === ll ? 50 : ((c[i].close - ll) / (hh - ll)) * 100;
  });
  const smoothSeries = (s: Series, p: number): Series => {
    if (p <= 1) return s;
    const first = s.findIndex((v) => v !== null);
    const out: Series = new Array(s.length).fill(null);
    if (first < 0) return out;
    sma(s.slice(first) as number[], p).forEach((v, j) => (out[first + j] = v));
    return out;
  };
  const k = smoothSeries(raw, smooth);
  return { k, d: smoothSeries(k, dPeriod) };
}

export function atr(c: Candle[], period: number): Series {
  const tr: Array<number | null> = c.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - c[i - 1].close), Math.abs(x.low - c[i - 1].close))));
  return rma(tr, period);
}

/** Session VWAP that resets each UTC day, using the broker's tick volume. Null when a session has no volume. */
export function vwap(c: Candle[]): Series {
  const out: Series = new Array(c.length).fill(null);
  let day = -1;
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor(c[i].time / 86400);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    const typical = (c[i].high + c[i].low + c[i].close) / 3;
    pv += typical * c[i].volume;
    vol += c[i].volume;
    out[i] = vol > 0 ? pv / vol : null;
  }
  return out;
}
