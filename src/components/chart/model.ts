import type { Candle } from '../../shared/candles.ts';
import { atr, bollinger, ema, macd, rsi, sma, stochastic, vwap, type Series } from '../../shared/indicators.ts';

export type IndicatorKind = 'sma' | 'ema' | 'bb' | 'vwap' | 'rsi' | 'macd' | 'stoch' | 'atr' | 'volume';

export interface IndicatorCfg {
  id: string;
  kind: IndicatorKind;
  params: number[];
  color: string;
  visible: boolean;
}

export interface ParamDef { label: string; min: number; max: number; step?: number }
export interface IndicatorDef {
  label: string;
  description: string;
  /** price = drawn over the candles; sub = own pane below. */
  pane: 'price' | 'sub';
  params: ParamDef[];
  defaults: number[];
  single?: boolean;
}

export const INDICATORS: Record<IndicatorKind, IndicatorDef> = {
  sma: { label: 'SMA', description: 'Simple moving average', pane: 'price', params: [{ label: 'Period', min: 1, max: 500 }], defaults: [20] },
  ema: { label: 'EMA', description: 'Exponential moving average', pane: 'price', params: [{ label: 'Period', min: 1, max: 500 }], defaults: [50] },
  bb: { label: 'Bollinger Bands', description: 'Moving average ± standard deviations', pane: 'price', params: [{ label: 'Period', min: 2, max: 500 }, { label: 'Std dev', min: 0.5, max: 6, step: 0.5 }], defaults: [20, 2] },
  vwap: { label: 'VWAP', description: 'Volume-weighted price, resets each UTC day (uses broker tick volume)', pane: 'price', params: [], defaults: [], single: true },
  volume: { label: 'Volume', description: 'Broker tick volume (not exchange volume)', pane: 'price', params: [], defaults: [], single: true },
  rsi: { label: 'RSI', description: 'Relative strength index (Wilder)', pane: 'sub', params: [{ label: 'Period', min: 2, max: 200 }], defaults: [14] },
  macd: { label: 'MACD', description: 'Moving average convergence divergence', pane: 'sub', params: [{ label: 'Fast', min: 2, max: 200 }, { label: 'Slow', min: 3, max: 400 }, { label: 'Signal', min: 1, max: 100 }], defaults: [12, 26, 9] },
  stoch: { label: 'Stochastic', description: 'Stochastic oscillator %K / %D', pane: 'sub', params: [{ label: '%K', min: 2, max: 200 }, { label: '%D', min: 1, max: 100 }, { label: 'Smooth', min: 1, max: 50 }], defaults: [14, 3, 3] },
  atr: { label: 'ATR', description: 'Average true range (Wilder)', pane: 'sub', params: [{ label: 'Period', min: 1, max: 200 }], defaults: [14] },
};

export const INDICATOR_COLORS = ['#4a6efb', '#f59e0b', '#19bfdc', '#a855f7', '#ec4899', '#84cc16'];

let counter = 0;
export function newIndicator(kind: IndicatorKind, used: IndicatorCfg[]): IndicatorCfg {
  const def = INDICATORS[kind];
  counter += 1;
  return {
    id: `${kind}-${Date.now().toString(36)}-${counter}`,
    kind,
    params: [...def.defaults],
    color: INDICATOR_COLORS[used.length % INDICATOR_COLORS.length],
    visible: true,
  };
}

export const indicatorLabel = (c: IndicatorCfg): string =>
  c.params.length ? `${INDICATORS[c.kind].label} (${c.params.join(', ')})` : INDICATORS[c.kind].label;

/** Keeps stored/edited parameters inside their valid range and MACD fast < slow. */
export function sanitizeParams(kind: IndicatorKind, params: number[]): number[] {
  const defs = INDICATORS[kind].params;
  const out = defs.map((d, i) => {
    const v = Number(params[i]);
    const base = Number.isFinite(v) ? v : INDICATORS[kind].defaults[i];
    const clamped = Math.min(d.max, Math.max(d.min, base));
    return d.step && d.step < 1 ? clamped : Math.round(clamped);
  });
  if (kind === 'macd' && out[0] >= out[1]) out[1] = Math.min(400, out[0] + 1);
  return out;
}

export interface LinePoint { time: number; value: number }
export interface ComputedSeries { key: string; kind: 'line' | 'hist'; color: string; points: LinePoint[]; width?: number; dashed?: boolean; fixedLevels?: number[] }

const toPoints = (c: Candle[], s: Series): LinePoint[] => {
  const out: LinePoint[] = [];
  for (let i = 0; i < c.length; i++) if (s[i] !== null && Number.isFinite(s[i] as number)) out.push({ time: c[i].time, value: s[i] as number });
  return out;
};

/** Pure computation of every line an indicator draws, so the chart layer only has to paint it. */
export function computeIndicator(cfg: IndicatorCfg, candles: Candle[]): ComputedSeries[] {
  const closes = candles.map((c) => c.close);
  const [a, b, d] = cfg.params;
  switch (cfg.kind) {
    case 'sma': return [{ key: 'v', kind: 'line', color: cfg.color, points: toPoints(candles, sma(closes, a)) }];
    case 'ema': return [{ key: 'v', kind: 'line', color: cfg.color, points: toPoints(candles, ema(closes, a)) }];
    case 'bb': {
      const bb = bollinger(closes, a, b);
      return [
        { key: 'upper', kind: 'line', color: cfg.color, points: toPoints(candles, bb.upper), width: 1 },
        { key: 'mid', kind: 'line', color: cfg.color, points: toPoints(candles, bb.mid), width: 1, dashed: true },
        { key: 'lower', kind: 'line', color: cfg.color, points: toPoints(candles, bb.lower), width: 1 },
      ];
    }
    case 'vwap': return [{ key: 'v', kind: 'line', color: cfg.color, points: toPoints(candles, vwap(candles)) }];
    case 'rsi': return [{ key: 'v', kind: 'line', color: cfg.color, points: toPoints(candles, rsi(closes, a)), fixedLevels: [30, 70] }];
    case 'macd': {
      const m = macd(closes, a, b, d);
      return [
        { key: 'hist', kind: 'hist', color: cfg.color, points: toPoints(candles, m.hist) },
        { key: 'macd', kind: 'line', color: cfg.color, points: toPoints(candles, m.macd) },
        { key: 'signal', kind: 'line', color: '#f59e0b', points: toPoints(candles, m.signal), width: 1 },
      ];
    }
    case 'stoch': {
      const s = stochastic(candles, a, b, d);
      return [
        { key: 'k', kind: 'line', color: cfg.color, points: toPoints(candles, s.k), fixedLevels: [20, 80] },
        { key: 'd', kind: 'line', color: '#f59e0b', points: toPoints(candles, s.d), width: 1 },
      ];
    }
    case 'atr': return [{ key: 'v', kind: 'line', color: cfg.color, points: toPoints(candles, atr(candles, a)) }];
    case 'volume': return [];
  }
}

// ---- Drawings ----------------------------------------------------------------------------------------------------
export type DrawingType = 'hline' | 'vline' | 'trend' | 'sr' | 'fib' | 'rect' | 'text' | 'measure';
export interface DrawPoint { t: number; p: number }
export interface Drawing { id: string; type: DrawingType; points: DrawPoint[]; color: string; text?: string }

export const POINTS_NEEDED: Record<DrawingType, number> = { hline: 1, vline: 1, trend: 2, sr: 2, fib: 2, rect: 2, text: 1, measure: 2 };
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DRAWING_COLORS = ['#4a6efb', '#f59e0b', '#10b981', '#f43f5e', '#a855f7', '#94a3b8'];
export const TOOL_LABELS: Record<DrawingType, string> = {
  hline: 'Horizontal line', vline: 'Vertical line', trend: 'Trend line', sr: 'Support / resistance zone',
  fib: 'Fibonacci retracement', rect: 'Rectangle', text: 'Text note', measure: 'Price range measure',
};

/** Validates drawings read back from the server; anything malformed is dropped rather than guessed at. */
export function parseDrawings(raw: unknown[]): Drawing[] {
  const out: Drawing[] = [];
  for (const r of raw as Array<Partial<Drawing>>) {
    if (!r || typeof r.id !== 'string' || !r.type || !(r.type in POINTS_NEEDED) || !Array.isArray(r.points)) continue;
    const pts = r.points.filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.p));
    if (pts.length !== POINTS_NEEDED[r.type]) continue;
    out.push({ id: r.id, type: r.type, points: pts, color: typeof r.color === 'string' ? r.color : DRAWING_COLORS[0], ...(typeof r.text === 'string' ? { text: r.text.slice(0, 200) } : {}) });
  }
  return out;
}

export interface ChartTrade {
  key: string;
  direction: 'BUY' | 'SELL';
  entryT: number;
  exitT: number;
  entry: number;
  exit: number;
  sl: number | null;
  tp: number | null;
  pnl: number;
}

export function priceDecimals(candles: Candle[]): number {
  let max = 2;
  const step = Math.max(1, Math.floor(candles.length / 200));
  for (let i = 0; i < candles.length; i += step) {
    const s = String(candles[i].close);
    const dot = s.indexOf('.');
    if (dot >= 0 && !s.includes('e')) max = Math.max(max, Math.min(8, s.length - dot - 1));
  }
  return max;
}
