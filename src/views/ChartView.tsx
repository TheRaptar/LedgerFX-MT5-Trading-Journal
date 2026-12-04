import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Eraser, Layers, Maximize2, Minimize2, MousePointer2, Plus, Ruler, SeparatorVertical,
  SlidersHorizontal, Spline, Square, Trash2, TrendingUp, Type, Minus, Eye, EyeOff, X, Settings2,
} from 'lucide-react';
import { PageHeader } from '../components/fx/PageHeader.tsx';
import { TradingChart, type ChartSettings } from '../components/chart/TradingChart.tsx';
import {
  DRAWING_COLORS, INDICATORS, TOOL_LABELS, indicatorLabel, newIndicator, parseDrawings, sanitizeParams,
  type ChartTrade, type Drawing, type DrawingType, type IndicatorCfg, type IndicatorKind,
} from '../components/chart/model.ts';
import { api } from '../lib/api.ts';
import { TIMEFRAMES, aggregate, barSeconds, tfInfo, type Timeframe } from '../shared/candles.ts';
import type { BaseTimeframe, CandleCoverageRow, CandleTuple } from '../shared/marketTypes.ts';
import { serverOffsetMsAt, formatCurrency, formatDuration } from '../shared/timeUtils.ts';
import type { ClosedTrade, MT5Account, UserSettings } from '../shared/types.ts';

interface Props {
  accounts: MT5Account[];
  closedTrades: ClosedTrade[];
  settings: UserSettings;
  /** Set by Trade History / the trade drawer: show this trade on the chart. `nonce` re-triggers the same trade. */
  focusTrade: { key: string; nonce: number } | null;
  onOpenTrade: (t: ClosedTrade) => void;
}

const DAY = 86400;
const WINDOW: Record<BaseTimeframe, number> = { M1: 5 * DAY, H1: 365 * DAY, D1: 40 * 365 * DAY };
const DEFAULT_SETTINGS: ChartSettings = { grid: true, trades: true, log: false, magnet: false, hollow: false };
const DEFAULT_INDICATORS: IndicatorCfg[] = [{ id: 'volume-default', kind: 'volume', params: [], color: '#94a3b8', visible: true }];

const ls = {
  get<T>(k: string, fb: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : fb; } catch { return fb; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

const TOOLS: Array<{ type: DrawingType; icon: React.ComponentType<{ className?: string }> }> = [
  { type: 'hline', icon: Minus }, { type: 'vline', icon: SeparatorVertical }, { type: 'trend', icon: TrendingUp },
  { type: 'sr', icon: Layers }, { type: 'fib', icon: Spline }, { type: 'rect', icon: Square }, { type: 'text', icon: Type }, { type: 'measure', icon: Ruler },
];

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-md border text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500';
const btnIdle = 'border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800';
const btnOn = 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-300';

export function ChartView({ accounts, closedTrades, settings, focusTrade, onOpenTrade }: Props) {
  // ---- what can be charted: instruments from the user's own trade history -------------------------------------
  const tradeAccounts = useMemo(() => accounts.filter((a) => closedTrades.some((t) => t.accountId === a.id)), [accounts, closedTrades]);
  const [accountId, setAccountId] = useState<string>('');
  const [symbol, setSymbol] = useState<string>('');
  const [selKey, setSelKey] = useState<string | null>(null);
  const [scopeAll, setScopeAll] = useState(false);

  const symbols = useMemo(() => [...new Set(closedTrades.filter((t) => t.accountId === accountId).map((t) => t.symbol.toUpperCase()))].sort(), [closedTrades, accountId]);

  useEffect(() => {
    if (!accountId || !tradeAccounts.some((a) => a.id === accountId)) setAccountId(tradeAccounts[0]?.id ?? '');
  }, [tradeAccounts, accountId]);
  useEffect(() => {
    if (!symbols.length) { setSymbol(''); return; }
    if (!symbols.includes(symbol)) setSymbol(symbols[0]);
  }, [symbols, symbol]);

  const account = accounts.find((a) => a.id === accountId);
  const acctTrades = useMemo(
    () => closedTrades.filter((t) => t.accountId === accountId).sort((a, b) => Date.parse(a.openTimeUtc) - Date.parse(b.openTimeUtc)),
    [closedTrades, accountId],
  );
  const symTrades = useMemo(() => acctTrades.filter((t) => t.symbol.toUpperCase() === symbol), [acctTrades, symbol]);
  const navList = scopeAll ? acctTrades : symTrades;
  const selected = closedTrades.find((t) => t.key === selKey) ?? null;
  const chartTrades: ChartTrade[] = useMemo(
    () => symTrades.map((t) => ({
      key: t.key, direction: t.direction, entryT: Date.parse(t.openTimeUtc) / 1000, exitT: Date.parse(t.closeTimeUtc) / 1000,
      entry: t.weightedEntryPrice, exit: t.weightedExitPrice, sl: t.sl, tp: t.tp, pnl: t.netProfit,
    })),
    [symTrades],
  );

  // ---- coverage -----------------------------------------------------------------------------------------------------
  const [cov, setCov] = useState<CandleCoverageRow[] | null>(null);
  const [covError, setCovError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.marketCoverage().then((r) => live && setCov(r.coverage)).catch((e: Error) => live && setCovError(e.message));
    return () => { live = false; };
  }, []);
  const rows = useMemo(() => (cov ?? []).filter((r) => r.accountId === accountId && r.symbol.toUpperCase() === symbol), [cov, accountId, symbol]);
  const covOf = (b: BaseTimeframe) => rows.find((r) => r.tf === b);
  const available = (tf: Timeframe) => Boolean(covOf(tfInfo(tf).source));

  // ---- timeframe --------------------------------------------------------------------------------------------------------
  const [tf, setTf] = useState<Timeframe>(() => ls.get<Timeframe>('lfx.chart.tf', 'H1'));
  useEffect(() => {
    if (!rows.length || available(tf)) return;
    const first = TIMEFRAMES.find((x) => available(x.key));
    if (first) setTf(first.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);
  useEffect(() => ls.set('lfx.chart.tf', tf), [tf]);

  // ---- candle data (windowed, extended while panning) -----------------------------------------------------------------------
  const src = tfInfo(tf).source;
  const [raw, setRaw] = useState<CandleTuple[]>([]);
  const [meta, setMeta] = useState<{ tz: string | null; label: string }>({ tz: null, label: 'GMT+2' });
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loaded = useRef<{ from: number; to: number } | null>(null);
  const busy = useRef(false);
  const dataKey = `${accountId}|${symbol}|${src}`;
  const keyRef = useRef(dataKey);
  keyRef.current = dataKey;

  const fetchRange = useCallback(async (from: number, to: number, replace: boolean) => {
    const key = keyRef.current;
    if (busy.current && !replace) return;
    busy.current = true;
    setLoading(true);
    try {
      const r = await api.marketCandles({ accountId, symbol, tf: src, from, to });
      if (keyRef.current !== key) return;
      setMeta({ tz: r.serverTimeZone, label: r.serverUtcOffsetLabel });
      setLoadErr(null);
      setRaw((prev) => {
        const m = new Map<number, CandleTuple>();
        if (!replace) for (const c of prev) m.set(c[0], c);
        for (const c of r.candles) m.set(c[0], c);
        return [...m.values()].sort((a, b) => a[0] - b[0]);
      });
      const cur = loaded.current;
      loaded.current = replace || !cur ? { from, to } : { from: Math.min(cur.from, from), to: Math.max(cur.to, to) };
    } catch (e) {
      if (keyRef.current === key) setLoadErr((e as Error).message);
    } finally {
      busy.current = false;
      if (keyRef.current === key) setLoading(false);
    }
  }, [accountId, symbol, src]);

  // anchor = selected trade's entry when it is inside the stored range, otherwise the newest stored candle
  const anchorFor = useCallback((): number | null => {
    const c = covOf(src);
    if (!c) return null;
    const t = selected && selected.symbol.toUpperCase() === symbol && selected.accountId === accountId ? Date.parse(selected.openTimeUtc) / 1000 : null;
    return t !== null && t >= c.fromUtc - WINDOW[src] / 2 && t <= c.toUtc + WINDOW[src] / 2 ? t : c.toUtc;
  }, [rows, src, selected, symbol, accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setRaw([]);
    loaded.current = null;
    const c = covOf(src);
    const a = anchorFor();
    if (!c || a === null) return;
    const w = WINDOW[src];
    void fetchRange(Math.max(c.fromUtc, a - w / 2), Math.min(c.toUtc, a + w / 2), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey, rows.length]);

  const needMore = useCallback((side: 'left' | 'right') => {
    const c = covOf(src);
    const l = loaded.current;
    if (!c || !l) return;
    const w = WINDOW[src];
    if (side === 'left' && l.from > c.fromUtc) void fetchRange(Math.max(c.fromUtc, l.from - w / 2), l.from - 1, false);
    if (side === 'right' && l.to < c.toUtc) void fetchRange(l.to + 1, Math.min(c.toUtc, l.to + w / 2), false);
  }, [rows, src, fetchRange]); // eslint-disable-line react-hooks/exhaustive-deps

  const candles = useMemo(
    () => aggregate(raw, tf, (utcMs) => serverOffsetMsAt(utcMs, meta.tz, meta.label)),
    [raw, tf, meta],
  );

  // ---- focusing a trade ------------------------------------------------------------------------------------------------------
  const [focus, setFocus] = useState<{ from: number; to: number; nonce: number } | null>(null);
  const selectTrade = useCallback((t: ClosedTrade, jump = true) => {
    setSelKey(t.key);
    setAccountId(t.accountId);
    setSymbol(t.symbol.toUpperCase());
    if (jump) {
      const from = Date.parse(t.openTimeUtc) / 1000;
      const to = Date.parse(t.closeTimeUtc) / 1000;
      // Prefer minute candles around the trade when stored, else hourly, else daily.
      const m1 = cov?.find((r) => r.accountId === t.accountId && r.symbol.toUpperCase() === t.symbol.toUpperCase() && r.tf === 'M1');
      const h1 = cov?.find((r) => r.accountId === t.accountId && r.symbol.toUpperCase() === t.symbol.toUpperCase() && r.tf === 'H1');
      if (m1 && from >= m1.fromUtc && to <= m1.toUtc) setTf((to - from) > 6 * 3600 ? 'M30' : (to - from) > 3600 ? 'M15' : 'M5');
      else if (h1) setTf((to - from) > 20 * DAY ? 'H4' : 'H1');
      else setTf('D1');
      setFocus({ from, to, nonce: Date.now() });
    }
  }, [cov]);
  useEffect(() => {
    if (!focusTrade) return;
    const t = closedTrades.find((x) => x.key === focusTrade.key);
    if (t) selectTrade(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTrade?.nonce, cov === null]);
  // When the data window changes after a jump, re-center once the new candles are in.
  const pendingCenter = useRef(false);
  useEffect(() => { if (focusTrade) pendingCenter.current = true; }, [focusTrade?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pendingCenter.current && candles.length && selected) {
      pendingCenter.current = false;
      setFocus({ from: Date.parse(selected.openTimeUtc) / 1000, to: Date.parse(selected.closeTimeUtc) / 1000, nonce: Date.now() });
    }
  }, [candles.length, tf]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = (d: 1 | -1) => {
    const i = navList.findIndex((t) => t.key === selKey);
    const next = navList[i < 0 ? (d === 1 ? 0 : navList.length - 1) : i + d];
    if (next) selectTrade(next);
  };
  const navIdx = navList.findIndex((t) => t.key === selKey);

  // ---- indicators (per-viewer convenience, stored in the browser) ----------------------------------------------------------------
  const [inds, setInds] = useState<IndicatorCfg[]>(() => {
    const v = ls.get<IndicatorCfg[]>('lfx.chart.ind', DEFAULT_INDICATORS);
    return Array.isArray(v) ? v.filter((i) => i && i.kind in INDICATORS).map((i) => ({ ...i, params: sanitizeParams(i.kind, i.params ?? []) })) : DEFAULT_INDICATORS;
  });
  useEffect(() => ls.set('lfx.chart.ind', inds), [inds]);
  const [cs, setCs] = useState<ChartSettings>(() => ({ ...DEFAULT_SETTINGS, ...ls.get<Partial<ChartSettings>>('lfx.chart.set', {}) }));
  useEffect(() => ls.set('lfx.chart.set', cs), [cs]);
  const [themePref, setThemePref] = useState<'app' | 'light' | 'dark'>(() => ls.get('lfx.chart.theme', 'app'));
  useEffect(() => ls.set('lfx.chart.theme', themePref), [themePref]);
  const dark = themePref === 'app' ? settings.theme === 'dark' : themePref === 'dark';
  const [panel, setPanel] = useState<null | 'ind' | 'set'>(null);

  // ---- drawings: stored per user and instrument on the server ---------------------------------------------------------------------
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [tool, setTool] = useState<DrawingType | null>(null);
  const [selDrawing, setSelDrawing] = useState<string | null>(null);
  const [drawColor, setDrawColor] = useState(DRAWING_COLORS[0]);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState<Array<{ symbol: string; count: number; updatedAt: string }>>([]);
  const dirty = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const drawSymbol = useRef('');
  const latest = useRef<Drawing[]>([]);
  latest.current = drawings;

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    if (!dirty.current || !drawSymbol.current) return;
    dirty.current = false;
    try { await api.saveChartDrawings(drawSymbol.current, latest.current); setSaveMsg(null); }
    catch (e) { dirty.current = true; setSaveMsg(`Couldn't save drawings: ${(e as Error).message}`); }
  }, []);
  useEffect(() => {
    void flush();
    drawSymbol.current = symbol;
    setDrawings([]);
    setSelDrawing(null);
    setTool(null);
    if (!symbol) return;
    let live = true;
    api.getChartDrawings(symbol).then((r) => { if (live) setDrawings(parseDrawings(r.drawings)); }).catch(() => undefined);
    return () => { live = false; };
  }, [symbol, flush]);
  useEffect(() => () => { void flush(); }, [flush]);
  // Overview of every instrument the user has drawn on; refreshed shortly after drawings change.
  useEffect(() => {
    let live = true;
    const id = window.setTimeout(() => {
      api.getChartDrawingSummary().then((r) => { if (live) setSaved(r.summary); }).catch(() => undefined);
    }, 1500);
    return () => { live = false; window.clearTimeout(id); };
  }, [drawings]);
  const changeDrawings = (next: Drawing[]) => {
    setDrawings(next);
    dirty.current = true;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 700);
  };
  const selD = drawings.find((d) => d.id === selDrawing) ?? null;

  // ---- fullscreen ---------------------------------------------------------------------------------------------------------------------
  const boxRef = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  const toggleFs = () => {
    if (fs) { setFs(false); if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined); return; }
    setFs(true);
    void boxRef.current?.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFs(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) setFs(false); };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('fullscreenchange', onChange); window.removeEventListener('keydown', onKey); };
  }, []);

  const lastCandle = candles.at(-1);
  const c = covOf(src);
  const fmtCov = (s: number) => new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, dateStyle: 'medium' }).format(new Date(s * 1000));
  const noTrades = !tradeAccounts.length;
  const noCandles = cov !== null && symbol !== '' && rows.length === 0;
  const tradeOutside = selected && c && selected.symbol.toUpperCase() === symbol && (Date.parse(selected.openTimeUtc) / 1000 < c.fromUtc || Date.parse(selected.closeTimeUtc) / 1000 > c.toUtc);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Chart"
        description="Your own trades drawn on real broker candles. Historical data from your MT5 sync, not live prices; the chart never places or changes orders."
      />

      {noTrades ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-sm text-slate-600 dark:text-slate-300">
          No trades yet. Connect an MT5 account and sync it; the instruments you traded will appear here.
        </div>
      ) : (
        <div
          ref={boxRef}
          className={`flex flex-col gap-3 ${fs ? 'fixed inset-0 z-[70] p-3 bg-white dark:bg-slate-950 overflow-auto' : ''}`}
        >
          {/* ---- top toolbar ---- */}
          <div className="flex flex-wrap items-center gap-2">
            {tradeAccounts.length > 1 && (
              <select aria-label="Account" value={accountId} onChange={(e) => setAccountId(e.target.value)} className={`${btn} ${btnIdle} h-9 px-2`}>
                {tradeAccounts.map((a) => <option key={a.id} value={a.id}>{a.friendlyName}</option>)}
              </select>
            )}
            <select aria-label="Symbol" value={symbol} onChange={(e) => { setSymbol(e.target.value); setSelKey(null); }} className={`${btn} ${btnIdle} h-9 px-2 font-mono`}>
              {symbols.map((s) => <option key={s} value={s}>{s}{cov && !cov.some((r) => r.accountId === accountId && r.symbol.toUpperCase() === s) ? ' (no candles)' : ''}</option>)}
            </select>
            <div role="group" aria-label="Timeframe" className="flex items-center rounded-md border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full">
              {TIMEFRAMES.map((t) => {
                const ok = available(t.key);
                return (
                  <button
                    key={t.key} type="button" disabled={!ok} aria-pressed={tf === t.key}
                    title={ok ? t.name : `${t.name}: needs ${t.source} candles for ${symbol}, which are not stored`}
                    onClick={() => setTf(t.key)}
                    className={`h-9 px-2.5 text-xs font-mono ${tf === t.key ? 'bg-blue-500 text-white' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'} disabled:opacity-35 disabled:cursor-not-allowed`}
                  >{t.label}</button>
                );
              })}
            </div>
            <button type="button" onClick={() => setPanel(panel === 'ind' ? null : 'ind')} className={`${btn} h-9 px-3 ${panel === 'ind' ? btnOn : btnIdle}`} aria-expanded={panel === 'ind'}>
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" /> Indicators{inds.filter((i) => i.visible).length ? ` (${inds.filter((i) => i.visible).length})` : ''}
            </button>
            <button type="button" onClick={() => setPanel(panel === 'set' ? null : 'set')} className={`${btn} h-9 px-3 ${panel === 'set' ? btnOn : btnIdle}`} aria-expanded={panel === 'set'}>
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" /> Chart settings
            </button>
            <button type="button" onClick={toggleFs} className={`${btn} ${btnIdle} h-9 px-3 ml-auto`} aria-label={fs ? 'Exit full screen' : 'Full screen'}>
              {fs ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />} <span className="hidden sm:inline">{fs ? 'Exit' : 'Full screen'}</span>
            </button>
          </div>

          {panel === 'ind' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 p-3 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(INDICATORS) as IndicatorKind[]).map((k) => {
                  const def = INDICATORS[k];
                  const exists = def.single && inds.some((i) => i.kind === k);
                  return (
                    <button key={k} type="button" disabled={exists} title={def.description} onClick={() => setInds((p) => [...p, newIndicator(k, p)])} className={`${btn} ${btnIdle} h-8 px-2.5 disabled:opacity-40`}>
                      <Plus className="w-3 h-3" aria-hidden="true" /> {def.label}
                    </button>
                  );
                })}
              </div>
              {inds.length === 0 && <p className="text-xs text-slate-500">No indicators added.</p>}
              <ul className="space-y-1.5">
                {inds.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <input type="color" aria-label={`${INDICATORS[i.kind].label} colour`} value={i.color} onChange={(e) => setInds((p) => p.map((x) => (x.id === i.id ? { ...x, color: e.target.value } : x)))} className="w-6 h-6 rounded border-0 bg-transparent p-0" />
                    <span className="font-medium text-slate-800 dark:text-slate-100 min-w-[7rem]">{INDICATORS[i.kind].label}</span>
                    {INDICATORS[i.kind].params.map((pd, n) => (
                      <label key={pd.label} className="inline-flex items-center gap-1 text-slate-500">
                        {pd.label}
                        <input
                          type="number" min={pd.min} max={pd.max} step={pd.step ?? 1} value={i.params[n]}
                          onChange={(e) => setInds((p) => p.map((x) => (x.id === i.id ? { ...x, params: sanitizeParams(x.kind, x.params.map((v, j) => (j === n ? Number(e.target.value) : v))) } : x)))}
                          className="w-16 h-7 px-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                    ))}
                    <span className="text-slate-400 hidden md:inline">{INDICATORS[i.kind].pane === 'sub' ? 'own pane' : 'on price'}</span>
                    <button type="button" aria-label={`${i.visible ? 'Hide' : 'Show'} ${indicatorLabel(i)}`} onClick={() => setInds((p) => p.map((x) => (x.id === i.id ? { ...x, visible: !x.visible } : x)))} className={`${btn} ${btnIdle} h-7 w-7 ml-auto`}>
                      {i.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <button type="button" aria-label={`Remove ${indicatorLabel(i)}`} onClick={() => setInds((p) => p.filter((x) => x.id !== i.id))} className={`${btn} ${btnIdle} h-7 w-7`}><X className="w-3.5 h-3.5" /></button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {panel === 'set' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 p-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700 dark:text-slate-200">
              {([['grid', 'Grid lines'], ['trades', 'Trade markers'], ['log', 'Logarithmic price scale'], ['magnet', 'Crosshair snaps to candles'], ['hollow', 'Hollow up-candles']] as Array<[keyof ChartSettings, string]>).map(([k, label]) => (
                <label key={k} className="inline-flex items-center gap-2"><input type="checkbox" checked={cs[k]} onChange={(e) => setCs((p) => ({ ...p, [k]: e.target.checked }))} /> {label}</label>
              ))}
              <label className="inline-flex items-center gap-2">Chart theme
                <select value={themePref} onChange={(e) => setThemePref(e.target.value as 'app' | 'light' | 'dark')} className="h-7 px-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950">
                  <option value="app">Follow app</option><option value="light">Light</option><option value="dark">Dark</option>
                </select>
              </label>
            </div>
          )}

          <div className={`grid gap-3 ${fs ? 'flex-1 min-h-0 lg:grid-cols-[1fr_300px]' : 'lg:grid-cols-[1fr_320px]'}`}>
            <div className="flex gap-2 min-w-0 self-start w-full">
              {/* ---- drawing toolbar ---- */}
              <div className="flex flex-col gap-1.5 shrink-0" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
                <button type="button" onClick={() => { setTool(null); setSelDrawing(null); }} aria-pressed={tool === null} title="Select / move" className={`${btn} h-9 w-9 ${tool === null ? btnOn : btnIdle}`}><MousePointer2 className="w-4 h-4" /></button>
                {TOOLS.map(({ type, icon: Icon }) => (
                  <button key={type} type="button" onClick={() => setTool(tool === type ? null : type)} aria-pressed={tool === type} title={TOOL_LABELS[type]} aria-label={TOOL_LABELS[type]} className={`${btn} h-9 w-9 ${tool === type ? btnOn : btnIdle}`}><Icon className="w-4 h-4" /></button>
                ))}
                <button type="button" disabled={!selD} onClick={() => { if (selD) { changeDrawings(drawings.filter((d) => d.id !== selD.id)); setSelDrawing(null); } }} title="Delete selected drawing" aria-label="Delete selected drawing" className={`${btn} ${btnIdle} h-9 w-9 disabled:opacity-35`}><Trash2 className="w-4 h-4" /></button>
                <button type="button" disabled={!drawings.length} onClick={() => { if (window.confirm(`Remove all ${drawings.length} drawings on ${symbol}?`)) { changeDrawings([]); setSelDrawing(null); } }} title="Remove all drawings" aria-label="Remove all drawings" className={`${btn} ${btnIdle} h-9 w-9 disabled:opacity-35`}><Eraser className="w-4 h-4" /></button>
                <div className="grid grid-cols-2 gap-1 pt-1" aria-label="Drawing colour">
                  {DRAWING_COLORS.map((col) => (
                    <button key={col} type="button" aria-label={`Colour ${col}`} onClick={() => { setDrawColor(col); if (selD) changeDrawings(drawings.map((d) => (d.id === selD.id ? { ...d, color: col } : d))); }} className={`w-4 h-4 rounded-full border ${drawColor === col ? 'ring-2 ring-offset-1 ring-blue-500' : 'border-slate-300 dark:border-slate-600'}`} style={{ background: col }} />
                  ))}
                </div>
              </div>

              {/* ---- chart ---- */}
              <div className="relative flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden" style={{ background: dark ? '#0b1020' : '#fff', height: fs ? '100%' : undefined }}>
                <div className={fs ? 'h-full' : 'h-[58vh] min-h-[380px] max-h-[760px]'}>
                  {candles.length > 0 ? (
                    <TradingChart
                      candles={candles}
                      barSeconds={barSeconds(tf)}
                      indicators={inds}
                      dark={dark}
                      timeZone={settings.displayTimeZone}
                      title={`${symbol} · ${tf}`}
                      settings={cs}
                      trades={chartTrades}
                      selectedTradeKey={selKey}
                      onSelectTrade={(k) => { const t = closedTrades.find((x) => x.key === k); if (t) selectTrade(t, false); }}
                      drawings={drawings}
                      onDrawingsChange={changeDrawings}
                      tool={tool}
                      onToolDone={() => setTool(null)}
                      drawColor={drawColor}
                      selectedDrawingId={selDrawing}
                      onSelectDrawing={setSelDrawing}
                      focus={focus}
                      onNeedMore={needMore}
                      resetKey={`${accountId}|${symbol}|${tf}`}
                    />
                  ) : (
                    <div className="h-full flex items-center justify-center p-8 text-center">
                      {cov === null && !covError ? <p className="text-sm text-slate-500">Loading candle coverage…</p>
                        : covError ? <p className="text-sm text-rose-600">Could not load candle data: {covError}</p>
                        : noCandles ? (
                          <div className="max-w-md space-y-2">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">Historical candle data unavailable for {symbol}</p>
                            <p className="text-sm text-slate-600 dark:text-slate-300">CurrencyFied only draws real broker candles that your MT5 sync exports. None are stored for this instrument on this account yet. Run a sync again after updating; no prices are ever generated or estimated.</p>
                          </div>
                        ) : loading ? <p className="text-sm text-slate-500">Loading candles…</p>
                        : loadErr ? <p className="text-sm text-rose-600">{loadErr}</p>
                        : <p className="text-sm text-slate-500">No candles in this range.</p>}
                    </div>
                  )}
                </div>
                {tool && <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-slate-900/90 text-white text-xs pointer-events-none">{TOOL_LABELS[tool]}: click the chart{tool === 'hline' || tool === 'vline' || tool === 'text' ? '' : ' twice'} · Esc cancels</div>}
                {loading && candles.length > 0 && <div className="absolute top-2 right-16 z-20 text-[11px] text-slate-500">Loading…</div>}
              </div>
            </div>

            {/* ---- trade panel ---- */}
            <aside className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 p-3 text-sm space-y-3 min-w-0 self-start w-full">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-slate-900 dark:text-slate-50">Trades</h2>
                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                  <button type="button" aria-pressed={!scopeAll} onClick={() => setScopeAll(false)} className={`px-2 py-1 ${!scopeAll ? 'bg-blue-500 text-white' : ''}`}>{symbol || 'Symbol'}</button>
                  <button type="button" aria-pressed={scopeAll} onClick={() => setScopeAll(true)} className={`px-2 py-1 ${scopeAll ? 'bg-blue-500 text-white' : ''}`}>All</button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => step(-1)} disabled={!navList.length || navIdx === 0} aria-label="Previous trade" className={`${btn} ${btnIdle} h-8 w-8 disabled:opacity-35`}><ChevronLeft className="w-4 h-4" /></button>
                <span className="text-xs text-slate-500 flex-1 text-center" aria-live="polite">{navIdx >= 0 ? `Trade ${navIdx + 1} of ${navList.length}` : `${navList.length} trade${navList.length === 1 ? '' : 's'}`}</span>
                <button type="button" onClick={() => step(1)} disabled={!navList.length || navIdx === navList.length - 1} aria-label="Next trade" className={`${btn} ${btnIdle} h-8 w-8 disabled:opacity-35`}><ChevronRight className="w-4 h-4" /></button>
              </div>

              {selected ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className={`font-semibold ${selected.direction === 'BUY' ? 'text-blue-500' : 'text-amber-500'}`}>{selected.direction} {selected.symbol}</span>
                    <span className={`font-mono font-semibold ${selected.netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{formatCurrency(selected.netProfit, settings, { signed: true, currencyOverride: selected.accountCurrency })}</span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    {([
                      ['Size', `${selected.totalVolume} lots`],
                      ['Duration', formatDuration(selected.durationMinutes)],
                      ['Entry', selected.weightedEntryPrice.toString()],
                      ['Exit', selected.weightedExitPrice.toString()],
                      ['Stop loss', selected.sl != null ? String(selected.sl) : 'none recorded'],
                      ['Take profit', selected.tp != null ? String(selected.tp) : 'none recorded'],
                      ['Gross', formatCurrency(selected.grossProfit, settings, { signed: true, currencyOverride: selected.accountCurrency })],
                      ['Fees + swap', formatCurrency(selected.commission + selected.swap, settings, { signed: true, currencyOverride: selected.accountCurrency })],
                      ['R multiple', selected.rMultiple != null ? `${selected.rMultiple.toFixed(2)}R` : 'n/a'],
                      ['Session', selected.session],
                    ] as Array<[string, string]>).map(([k, v]) => (<React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd className="font-mono text-right text-slate-900 dark:text-slate-100 truncate">{v}</dd></React.Fragment>))}
                  </dl>
                  <p className="text-[11px] text-slate-500">
                    {new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selected.openTimeUtc))} to {new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selected.closeTimeUtc))}
                    {selected.isPartial ? ' · partial close' : ''}
                  </p>
                  {tradeOutside && <p className="text-[11px] text-amber-600 dark:text-amber-400">Stored candles for {symbol} don't fully cover this trade ({c ? `${fmtCov(c.fromUtc)} to ${fmtCov(c.toUtc)}` : ''}). Markers outside that range stay hidden.</p>}
                  <button type="button" onClick={() => onOpenTrade(selected)} className={`${btn} ${btnIdle} h-8 px-3 w-full`}>Open reflection and journal</button>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Select a marker on the chart, a trade below, or use the arrows to jump through your trades.</p>
              )}

              <ul className="max-h-64 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 -mx-1" aria-label="Trades list">
                {[...navList].reverse().slice(0, 200).map((t) => (
                  <li key={t.key}>
                    <button type="button" onClick={() => selectTrade(t)} aria-current={t.key === selKey} className={`w-full text-left px-1 py-1.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 ${t.key === selKey ? 'bg-blue-500/10' : ''}`}>
                      <span className="truncate"><span className={t.direction === 'BUY' ? 'text-blue-500' : 'text-amber-500'}>{t.direction}</span> {scopeAll ? t.symbol : ''} <span className="text-slate-500">{new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t.openTimeUtc))}</span></span>
                      <span className={`font-mono ${t.netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>{t.netProfit >= 0 ? '+' : ''}{t.netProfit.toFixed(2)}</span>
                    </button>
                  </li>
                ))}
              </ul>

              {saved.length > 0 && (
                <div data-testid="saved-analysis">
                  <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-slate-50 mb-1">Saved analysis</h3>
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800 -mx-1" aria-label="Instruments with saved drawings">
                    {saved.map((d) => (
                      <li key={d.symbol}>
                        <button type="button" onClick={() => { setSymbol(d.symbol); setSelKey(null); }} aria-current={d.symbol === symbol} className={`w-full text-left px-1 py-1.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/60 ${d.symbol === symbol ? 'bg-blue-500/10' : ''}`}>
                          <span className="font-mono">{d.symbol}</span>
                          <span className="text-slate-500">{d.count} drawing{d.count === 1 ? '' : 's'}{d.updatedAt ? ` · ${new Intl.DateTimeFormat('en-GB', { timeZone: settings.displayTimeZone, day: '2-digit', month: 'short' }).format(new Date(d.updatedAt))}` : ''}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="text-[11px] leading-relaxed text-slate-500">
                {c ? `Candles stored ${fmtCov(c.fromUtc)} to ${fmtCov(c.toUtc)}${lastCandle ? '' : ''}. ` : ''}
                Historical broker data, not real time. Volume is MT5 tick volume. {tfInfo(tf).source !== tf ? `${tf} is built from ${tfInfo(tf).source} candles using your broker's server clock; faded edge candles are incomplete.` : ''}
              </p>
              {saveMsg && <p role="alert" className="text-[11px] text-rose-600">{saveMsg}</p>}
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
