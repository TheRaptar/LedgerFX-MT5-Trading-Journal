/** Candle aggregation and indicator maths. Synthetic numbers with hand-checkable answers (not market data). */
import assert from 'node:assert/strict';
import { aggregate } from '../src/shared/candles.ts';
import { atr, bollinger, ema, macd, rsi, sma, stochastic, vwap } from '../src/shared/indicators.ts';
import type { CandleTuple } from '../src/shared/marketTypes.ts';

const near = (a: number | null, b: number, eps = 1e-6) => assert.ok(a !== null && Math.abs(a - b) < eps, `${a} !== ${b}`);
const HOUR = 3_600_000;
const flat = () => 0; // server clock == UTC

// ---- aggregation ----
// 10 M1 bars from 00:00 to 00:09 UTC -> two M5 bars
const m1: CandleTuple[] = Array.from({ length: 10 }, (_, i) => [i * 60, 100 + i, 101 + i, 99 + i, 100.5 + i, 10]);
const m5 = aggregate(m1, 'M5', flat);
assert.equal(m5.length, 2);
assert.deepEqual([m5[0].open, m5[0].high, m5[0].low, m5[0].close, m5[0].volume], [100, 105, 99, 104.5, 50]);
assert.equal(m5[1].time, 300);
assert.equal(m5[0].partial, undefined, 'full buckets are not partial');

// partial edge buckets are flagged, never filled in
const part = aggregate(m1.slice(0, 7), 'M5', flat);
assert.equal(part[1].partial, true);

// H4 aligned to a +2h broker clock: buckets start at 00:00 server time == 22:00 UTC the day before
const h1: CandleTuple[] = Array.from({ length: 8 }, (_, i) => [Date.UTC(2026, 0, 5, 22, 0) / 1000 + i * 3600, 1, 2, 0.5, 1.5, 1]);
const h4 = aggregate(h1, 'H4', (utcMs) => 2 * HOUR);
assert.equal(h4.length, 2);
assert.equal(h4[0].time, Date.UTC(2026, 0, 5, 22, 0) / 1000);
assert.equal(h4[1].time, Date.UTC(2026, 0, 6, 2, 0) / 1000);

// weekly buckets open on Sunday
const d1: CandleTuple[] = [];
for (let d = 0; d < 14; d++) d1.push([Date.UTC(2026, 0, 4 + d) / 1000, 1, 2, 0.5, 1.5, 1]); // Sun 4 Jan .. Sat 17 Jan
const w1 = aggregate(d1, 'W1', flat);
assert.equal(w1.length, 2);
assert.equal(w1[0].time, Date.UTC(2026, 0, 4) / 1000);
assert.equal(w1[1].time, Date.UTC(2026, 0, 11) / 1000);

// monthly buckets
const mn = aggregate([[Date.UTC(2026, 0, 30) / 1000, 1, 2, 1, 2, 1], [Date.UTC(2026, 1, 2) / 1000, 2, 3, 2, 3, 1]], 'MN1', flat);
assert.equal(mn.length, 2);

// ---- indicators ----
const v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
assert.deepEqual(sma(v, 3).slice(0, 4), [null, null, 2, 3]);
near(ema(v, 3)[2], 2);
near(ema(v, 3)[3], 3);
const bb = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
near(bb.mid[7], 5);
near(bb.upper[7], 9); // population sd = 2
near(bb.lower[7], 1);
const up = rsi(v, 3);
near(up[9], 100); // a monotonic rise has no losses
const down = rsi([...v].reverse(), 3);
near(down[9], 0);
const m = macd(Array.from({ length: 60 }, (_, i) => 100 + i), 12, 26, 9);
assert.ok(m.macd[30] !== null && m.signal[40] !== null && m.hist[40] !== null);
assert.equal(m.macd[24], null);
const cs = Array.from({ length: 6 }, (_, i) => ({ time: i * 60, open: 10, high: 12 + i, low: 8, close: 10 + i, volume: 1 }));
near(stochastic(cs, 3, 3, 1).k[5], ((15 - 8) / (17 - 8)) * 100);
assert.ok(atr(cs, 3)[1] === null && atr(cs, 3)[2] !== null);
const vw = vwap([
  { time: 0, open: 1, high: 3, low: 1, close: 2, volume: 10 },
  { time: 60, open: 1, high: 3, low: 1, close: 2, volume: 30 },
  { time: 86400, open: 5, high: 5, low: 5, close: 5, volume: 0 },
]);
near(vw[1], 2);
assert.equal(vw[2], null, 'zero-volume session has no VWAP');

console.log('chartMath tests passed');
