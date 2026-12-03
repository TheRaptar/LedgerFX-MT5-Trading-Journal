import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle } from '../../shared/candles.ts';
import {
  FIB_LEVELS,
  INDICATORS,
  POINTS_NEEDED,
  computeIndicator,
  priceDecimals,
  type ChartTrade,
  type DrawPoint,
  type Drawing,
  type DrawingType,
  type IndicatorCfg,
} from './model.ts';

export interface ChartSettings {
  grid: boolean;
  trades: boolean;
  log: boolean;
  magnet: boolean;
  hollow: boolean;
}

interface Props {
  candles: Candle[];
  barSeconds: number;
  indicators: IndicatorCfg[];
  dark: boolean;
  timeZone: string;
  title: string;
  settings: ChartSettings;
  trades: ChartTrade[];
  selectedTradeKey: string | null;
  onSelectTrade: (key: string) => void;
  drawings: Drawing[];
  onDrawingsChange: (d: Drawing[]) => void;
  tool: DrawingType | null;
  onToolDone: () => void;
  drawColor: string;
  selectedDrawingId: string | null;
  onSelectDrawing: (id: string | null) => void;
  focus: { from: number; to: number; nonce: number } | null;
  onNeedMore: (side: 'left' | 'right') => void;
  /** Re-fits the view when this changes (symbol / timeframe switch). */
  resetKey: string;
}

const palette = (dark: boolean) => ({
  bg: dark ? '#0b1020' : '#ffffff',
  text: dark ? '#94a3b8' : '#475569',
  grid: dark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.06)',
  border: dark ? 'rgba(148,163,184,0.2)' : 'rgba(15,23,42,0.15)',
  up: '#10b981',
  down: '#f43f5e',
});

const hex2rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const makeTimeFmt = (tz: string) => {
  let dtf: Intl.DateTimeFormat;
  try { dtf = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
  catch { dtf = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
  return (sec: number) => dtf.format(new Date(sec * 1000));
};

const fmtDuration = (s: number) => {
  const m = Math.round(Math.abs(s) / 60);
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
};

type Pt = { x: number; y: number };

export function TradingChart(props: Props) {
  const { candles, indicators, dark, settings, tool, drawings } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const extraRef = useRef<Array<ISeriesApi<any>>>([]);
  const timesRef = useRef<number[]>([]);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [tick, setTick] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [legend, setLegend] = useState<Candle | null>(null);
  const [draft, setDraft] = useState<DrawPoint[]>([]);
  const [hover, setHover] = useState<DrawPoint | null>(null);
  const [textEdit, setTextEdit] = useState<{ id: string; x: number; y: number; value: string } | null>(null);
  const dragRef = useRef<{ id: string; mode: number | 'body'; sx: number; sy: number; orig: DrawPoint[] } | null>(null);
  const needMoreGuard = useRef(0);
  const fmt = useMemo(() => makeTimeFmt(props.timeZone), [props.timeZone]);
  const decimals = useMemo(() => priceDecimals(candles), [candles]);
  const colors = palette(dark);

  timesRef.current = useMemo(() => candles.map((c) => c.time), [candles]);

  // ---- chart lifecycle -------------------------------------------------------------------------------------------
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: colors.bg }, textColor: colors.text, fontFamily: 'IBM Plex Mono, ui-monospace, monospace', fontSize: 11, panes: { separatorColor: colors.border } },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    });
    chartRef.current = chart;
    mainRef.current = chart.addSeries(CandlestickSeries, { upColor: colors.up, downColor: colors.down, borderVisible: false, wickUpColor: colors.up, wickDownColor: colors.down, priceLineVisible: true });
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r) return;
      const n = timesRef.current.length;
      if (!n || Date.now() - needMoreGuard.current < 400) return;
      if (r.from < 8) { needMoreGuard.current = Date.now(); propsRef.current.onNeedMore('left'); }
      else if (r.to > n - 1 + 2 && r.to - (n - 1) < 3 && r.from < n - 20) { /* the right edge is the newest data; nothing to prefetch beyond it */ }
    });
    const onMove = (p: MouseEventParams) => {
      const d = p.seriesData.get(mainRef.current!) as { time: number; open: number; high: number; low: number; close: number } | undefined;
      if (!d) { setLegend(null); return; }
      const hit = propsRef.current.candles.find((c) => c.time === (d.time as number));
      setLegend(hit ?? null);
    };
    chart.subscribeCrosshairMove(onMove);
    // Wheel zooms the time axis around the cursor (scroll is by drag); keeps the page from scrolling over the chart.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const ts = chart.timeScale();
      const r = ts.getVisibleLogicalRange();
      if (!r) return;
      const rect = el.getBoundingClientRect();
      const anchor = ts.coordinateToLogical(e.clientX - rect.left) ?? (r.from + r.to) / 2;
      const k = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 100) * 0.0015);
      ts.setVisibleLogicalRange({ from: anchor - (anchor - r.from) * k, to: anchor + (r.to - anchor) * k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    let raf = 0;
    let lastSig = '';
    const loop = () => {
      const c = chartRef.current;
      const s = mainRef.current;
      if (c && s) {
        const lr = c.timeScale().getVisibleLogicalRange();
        const ref = propsRef.current.candles.at(-1)?.close ?? 1;
        const sig = `${lr?.from.toFixed(3)}|${lr?.to.toFixed(3)}|${s.priceToCoordinate(ref)}|${s.priceToCoordinate(ref * 1.01)}|${c.timeScale().width()}|${c.panes()[0]?.getHeight()}`;
        if (sig !== lastSig) { lastSig = sig; setTick((t) => (t + 1) % 1_000_000); }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      extraRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- theme / settings ------------------------------------------------------------------------------------------
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainRef.current;
    if (!chart || !main) return;
    chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: colors.bg }, textColor: colors.text, panes: { separatorColor: colors.border } },
      grid: { vertLines: { color: settings.grid ? colors.grid : 'transparent' }, horzLines: { color: settings.grid ? colors.grid : 'transparent' } },
      rightPriceScale: { borderColor: colors.border, mode: settings.log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal },
      timeScale: {
        borderColor: colors.border,
        tickMarkFormatter: (time: number, type: number) => {
          const d = new Date(time * 1000);
          const opt: Intl.DateTimeFormatOptions = { timeZone: props.timeZone };
          try {
            if (type === 0) return new Intl.DateTimeFormat('en-GB', { ...opt, year: 'numeric' }).format(d);
            if (type === 1) return new Intl.DateTimeFormat('en-GB', { ...opt, month: 'short' }).format(d);
            if (type === 2) return new Intl.DateTimeFormat('en-GB', { ...opt, day: 'numeric', month: 'short' }).format(d);
            return new Intl.DateTimeFormat('en-GB', { ...opt, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
          } catch { return ''; }
        },
      },
      localization: { timeFormatter: (t: number) => fmt(t) },
      crosshair: { mode: settings.magnet ? CrosshairMode.Magnet : CrosshairMode.Normal },
    });
    main.applyOptions({
      upColor: settings.hollow ? 'rgba(0,0,0,0)' : colors.up,
      downColor: colors.down,
      borderVisible: settings.hollow,
      borderUpColor: colors.up,
      borderDownColor: colors.down,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
      priceFormat: { type: 'price', precision: decimals, minMove: 1 / 10 ** decimals },
    });
  }, [dark, settings.grid, settings.log, settings.magnet, settings.hollow, decimals, fmt, props.timeZone]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- candle data (partial edge buckets are dimmed: they may not cover the whole period) ------------------------------
  useEffect(() => {
    const main = mainRef.current;
    const chart = chartRef.current;
    if (!main || !chart) return;
    const ts = chart.timeScale();
    const keep = ts.getVisibleRange();
    main.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close,
        ...(c.partial ? { color: hex2rgba(c.close >= c.open ? colors.up : colors.down, 0.4), wickColor: hex2rgba(c.close >= c.open ? colors.up : colors.down, 0.4), borderColor: hex2rgba(c.close >= c.open ? colors.up : colors.down, 0.4) } : {}),
      })),
    );
    if (keep && candles.length) { try { ts.setVisibleRange(keep); } catch { /* range outside new data */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, dark]);

  const lastReset = useRef('');
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !candles.length || lastReset.current === props.resetKey) return;
    lastReset.current = props.resetKey;
    const n = candles.length;
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(-2, n - 120), to: n + 6 });
  }, [candles, props.resetKey]);

  // ---- indicators ------------------------------------------------------------------------------------------------
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainRef.current;
    if (!chart || !main) return;
    for (const s of extraRef.current) { try { chart.removeSeries(s); } catch { /* already gone */ } }
    extraRef.current = [];
    let pane = 0;
    let withVolume = false;
    for (const cfg of indicators) {
      if (!cfg.visible || !candles.length) continue;
      if (cfg.kind === 'volume') {
        withVolume = true;
        const v = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false }, 0);
        v.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.volume, color: hex2rgba(c.close >= c.open ? colors.up : colors.down, 0.45) })));
        chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        extraRef.current.push(v);
        continue;
      }
      const isSub = INDICATORS[cfg.kind].pane === 'sub';
      if (isSub) pane += 1;
      const target = isSub ? pane : 0;
      for (const s of computeIndicator(cfg, candles)) {
        if (!s.points.length) continue;
        if (s.kind === 'hist') {
          const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, target);
          h.setData(s.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value, color: hex2rgba(p.value >= 0 ? colors.up : colors.down, 0.6) })));
          extraRef.current.push(h);
          continue;
        }
        const l = chart.addSeries(LineSeries, { color: s.color, lineWidth: (s.width ?? 2) as 1 | 2, lineStyle: s.dashed ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: isSub, crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: cfg.kind === 'rsi' || cfg.kind === 'stoch' ? 2 : decimals, minMove: cfg.kind === 'rsi' || cfg.kind === 'stoch' ? 0.01 : 1 / 10 ** decimals } }, target);
        l.setData(s.points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
        for (const lvl of s.fixedLevels ?? []) l.createPriceLine({ price: lvl, color: colors.border, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
        extraRef.current.push(l);
      }
    }
    main.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: withVolume ? 0.22 : 0.08 } });
    try {
      const panes = chart.panes();
      panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 4 : 1.3));
    } catch { /* older API */ }
  }, [indicators, candles, dark, decimals]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- focus a time window (trade selection) -------------------------------------------------------------------------
  const idxOf = useCallback((t: number): number => {
    const a = timesRef.current;
    const n = a.length;
    if (!n) return 0;
    const bs = propsRef.current.barSeconds;
    if (t <= a[0]) return -(a[0] - t) / bs;
    if (t >= a[n - 1]) return n - 1 + (t - a[n - 1]) / bs;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid] <= t) lo = mid; else hi = mid; }
    return lo + (t - a[lo]) / (a[hi] - a[lo]);
  }, []);
  const timeOf = useCallback((logical: number): number => {
    const a = timesRef.current;
    const n = a.length;
    const bs = propsRef.current.barSeconds;
    if (!n) return 0;
    if (logical <= 0) return a[0] + logical * bs;
    if (logical >= n - 1) return a[n - 1] + (logical - (n - 1)) * bs;
    const lo = Math.floor(logical);
    return a[lo] + (logical - lo) * (a[lo + 1] - a[lo]);
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const f = props.focus;
    if (!chart || !f || !candles.length) return;
    const i0 = idxOf(f.from);
    const i1 = Math.max(idxOf(f.to), i0 + 1);
    const pad = Math.max(25, Math.min(120, (i1 - i0) * 0.5));
    chart.timeScale().setVisibleLogicalRange({ from: i0 - pad, to: Math.min(i1 + pad, i0 + 600) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focus?.nonce, candles.length > 0]);

  // ---- coordinate helpers for the overlay --------------------------------------------------------------------------------
  void tick;
  const X = (t: number): number => chartRef.current?.timeScale().logicalToCoordinate(idxOf(t) as never) ?? NaN;
  const Y = (p: number): number => mainRef.current?.priceToCoordinate(p) ?? NaN;
  const plotW = chartRef.current?.timeScale().width() ?? size.w;
  let plotH = size.h;
  try { plotH = chartRef.current?.panes()[0]?.getHeight() ?? size.h; } catch { /* ignore */ }

  const fromXY = (x: number, y: number, snap = true): DrawPoint | null => {
    const l = chartRef.current?.timeScale().coordinateToLogical(x);
    const p = mainRef.current?.coordinateToPrice(y);
    if (l == null || p == null) return null;
    return { t: Math.round(timeOf(snap ? Math.round(l) : l)), p: p as number };
  };

  // ---- drawing interaction ------------------------------------------------------------------------------------------------
  const commit = (next: Drawing[]) => props.onDrawingsChange(next);
  const rel = (e: React.PointerEvent | PointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onCanvasDown = (e: React.PointerEvent) => {
    if (!tool) return;
    const { x, y } = rel(e);
    const pt = fromXY(x, y);
    if (!pt) return;
    const need = POINTS_NEEDED[tool];
    const pts = [...draft, pt];
    if (pts.length < need) { setDraft(pts); return; }
    const d: Drawing = { id: `d${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, type: tool, points: pts, color: props.drawColor };
    commit([...drawings, d]);
    setDraft([]);
    setHover(null);
    props.onSelectDrawing(d.id);
    props.onToolDone();
    if (tool === 'text') setTextEdit({ id: d.id, x, y, value: '' });
  };
  const onCanvasMove = (e: React.PointerEvent) => {
    if (!tool || !draft.length) return;
    const { x, y } = rel(e);
    setHover(fromXY(x, y));
  };

  useEffect(() => { setDraft([]); setHover(null); }, [tool]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') { setDraft([]); setHover(null); setTextEdit(null); props.onToolDone(); props.onSelectDrawing(null); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && propsRef.current.selectedDrawingId) {
        const id = propsRef.current.selectedDrawingId;
        propsRef.current.onDrawingsChange(propsRef.current.drawings.filter((d) => d.id !== id));
        propsRef.current.onSelectDrawing(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.PointerEvent, d: Drawing, mode: number | 'body') => {
    if (tool) return;
    e.stopPropagation();
    props.onSelectDrawing(d.id);
    const { x, y } = rel(e);
    dragRef.current = { id: d.id, mode, sx: x, sy: y, orig: d.points.map((p) => ({ ...p })) };
    const move = (ev: PointerEvent) => {
      const dr = dragRef.current;
      if (!dr) return;
      const { x: cx, y: cy } = rel(ev);
      const cur = propsRef.current.drawings;
      const target = cur.find((q) => q.id === dr.id);
      if (!target) return;
      let pts: DrawPoint[];
      if (dr.mode === 'body') {
        pts = dr.orig.map((p) => fromXY(X(p.t) + (cx - dr.sx), Y(p.p) + (cy - dr.sy), false) ?? p);
      } else {
        const np = fromXY(cx, cy);
        pts = dr.orig.map((p, i) => (i === dr.mode && np ? np : p));
      }
      propsRef.current.onDrawingsChange(cur.map((q) => (q.id === dr.id ? { ...q, points: pts } : q)));
    };
    const up = () => { dragRef.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- drawing renderers ---------------------------------------------------------------------------------------------------
  const renderDrawing = (d: Drawing, preview = false): React.ReactNode => {
    const sel = d.id === props.selectedDrawingId && !preview;
    const pe = tool || preview ? 'none' : 'auto';
    const pts: Pt[] = d.points.map((p) => ({ x: X(p.t), y: Y(p.p) }));
    if (pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
    const stroke = d.color;
    const sw = sel ? 2.5 : 1.5;
    const hit = { stroke: 'transparent', strokeWidth: 12, fill: 'none', style: { pointerEvents: pe as 'auto' | 'none', cursor: 'grab' }, onPointerDown: (e: React.PointerEvent) => startDrag(e, d, 'body') };
    const handles = sel ? pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={5} fill={colors.bg} stroke={stroke} strokeWidth={2} style={{ pointerEvents: 'auto', cursor: 'move' }} onPointerDown={(e) => startDrag(e, d, i)} />) : null;
    const label = (x: number, y: number, txt: string, anchor: 'start' | 'end' = 'start') => (
      <text x={x} y={y} fill={stroke} fontSize={10} textAnchor={anchor} style={{ pointerEvents: 'none' }} fontFamily="IBM Plex Mono, monospace">{txt}</text>
    );
    const [a, b] = pts;
    switch (d.type) {
      case 'hline':
        return <g key={d.id}><line x1={0} x2={plotW} y1={a.y} y2={a.y} stroke={stroke} strokeWidth={sw} strokeDasharray="6 4" /><line x1={0} x2={plotW} y1={a.y} y2={a.y} {...hit} />{label(plotW - 4, a.y - 4, d.points[0].p.toFixed(decimals), 'end')}{handles}</g>;
      case 'vline':
        return <g key={d.id}><line x1={a.x} x2={a.x} y1={0} y2={plotH} stroke={stroke} strokeWidth={sw} strokeDasharray="6 4" /><line x1={a.x} x2={a.x} y1={0} y2={plotH} {...hit} />{label(a.x + 4, 12, fmt(d.points[0].t))}{handles}</g>;
      case 'trend':
        return <g key={d.id}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={sw} /><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...hit} />{handles}</g>;
      case 'rect':
        return <g key={d.id}><rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} fill={hex2rgba(stroke, 0.12)} stroke={stroke} strokeWidth={sw} style={{ pointerEvents: pe, cursor: 'grab' }} onPointerDown={(e) => startDrag(e, d, 'body')} />{handles}</g>;
      case 'sr': {
        const top = Math.min(a.y, b.y), h = Math.abs(b.y - a.y);
        return <g key={d.id}><rect x={0} y={top} width={plotW} height={h} fill={hex2rgba(stroke, 0.14)} stroke={stroke} strokeWidth={sw} strokeDasharray="4 3" style={{ pointerEvents: pe, cursor: 'grab' }} onPointerDown={(e) => startDrag(e, d, 'body')} />{label(plotW - 4, top + 12, `${Math.max(d.points[0].p, d.points[1].p).toFixed(decimals)} – ${Math.min(d.points[0].p, d.points[1].p).toFixed(decimals)}`, 'end')}{handles}</g>;
      }
      case 'fib': {
        const x1 = Math.min(a.x, b.x);
        return (
          <g key={d.id}>
            {FIB_LEVELS.map((lv) => {
              const price = d.points[1].p + (d.points[0].p - d.points[1].p) * lv;
              const y = Y(price);
              return <g key={lv}><line x1={x1} x2={plotW} y1={y} y2={y} stroke={stroke} strokeWidth={lv === 0 || lv === 1 ? 1.5 : 1} opacity={0.85} />{label(x1 + 4, y - 3, `${lv} (${price.toFixed(decimals)})`)}</g>;
            })}
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={stroke} strokeWidth={1} strokeDasharray="3 3" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} {...hit} />
            {handles}
          </g>
        );
      }
      case 'text':
        return <g key={d.id}><text x={a.x} y={a.y} fill={stroke} fontSize={13} fontWeight={600} style={{ pointerEvents: pe, cursor: 'grab' }} onPointerDown={(e) => startDrag(e, d, 'body')} onDoubleClick={() => setTextEdit({ id: d.id, x: a.x, y: a.y, value: d.text ?? '' })}>{d.text || 'Text'}</text>{handles}</g>;
      case 'measure': {
        const dp = d.points[1].p - d.points[0].p;
        const pct = (dp / d.points[0].p) * 100;
        const bars = Math.round(Math.abs(idxOf(d.points[1].t) - idxOf(d.points[0].t)));
        const up = dp >= 0;
        const c = up ? colors.up : colors.down;
        const txt = `${up ? '+' : ''}${dp.toFixed(decimals)} (${up ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bars · ${fmtDuration(d.points[1].t - d.points[0].t)}`;
        const mx = (a.x + b.x) / 2;
        return (
          <g key={d.id}>
            <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} fill={hex2rgba(c, 0.14)} stroke={c} strokeWidth={sw} strokeDasharray="4 3" style={{ pointerEvents: pe, cursor: 'grab' }} onPointerDown={(e) => startDrag(e, d, 'body')} />
            <line x1={mx} x2={mx} y1={a.y} y2={b.y} stroke={c} strokeWidth={1.5} markerEnd="url(#arrow)" />
            <rect x={mx - txt.length * 3.2} y={Math.min(a.y, b.y) - 20} width={txt.length * 6.4} height={16} rx={4} fill={c} />
            <text x={mx} y={Math.min(a.y, b.y) - 8} fill="#fff" fontSize={10} textAnchor="middle" style={{ pointerEvents: 'none' }}>{txt}</text>
            {handles}
          </g>
        );
      }
    }
  };

  // ---- trade overlay ----------------------------------------------------------------------------------------------------------
  const tradeLayer = settings.trades
    ? props.trades.map((t) => {
        const x1 = X(t.entryT), x2 = X(t.exitT), y1 = Y(t.entry), y2 = Y(t.exit);
        if (![x1, x2, y1, y2].every(Number.isFinite)) return null;
        if (Math.max(x1, x2) < -20 || Math.min(x1, x2) > plotW + 20) return null;
        const sel = t.key === props.selectedTradeKey;
        const win = t.pnl >= 0;
        const c = win ? colors.up : colors.down;
        const dirC = t.direction === 'BUY' ? '#4a6efb' : '#f59e0b';
        const pe = tool ? 'none' : 'auto';
        const go = (e: React.PointerEvent) => { e.stopPropagation(); props.onSelectTrade(t.key); };
        const tri = t.direction === 'BUY' ? `${x1},${y1 - 3} ${x1 - 6},${y1 + 9} ${x1 + 6},${y1 + 9}` : `${x1},${y1 + 3} ${x1 - 6},${y1 - 9} ${x1 + 6},${y1 - 9}`;
        const sly = t.sl != null ? Y(t.sl) : NaN, tpy = t.tp != null ? Y(t.tp) : NaN;
        return (
          <g key={t.key} opacity={sel || !props.selectedTradeKey ? 1 : 0.55}>
            {sel && Number.isFinite(sly) && <g><line x1={x1} x2={Math.max(x2, x1 + 40)} y1={sly} y2={sly} stroke={colors.down} strokeDasharray="5 4" /><text x={Math.max(x2, x1 + 40) + 4} y={sly + 3} fill={colors.down} fontSize={10}>SL {t.sl!.toFixed(decimals)}</text></g>}
            {sel && Number.isFinite(tpy) && <g><line x1={x1} x2={Math.max(x2, x1 + 40)} y1={tpy} y2={tpy} stroke={colors.up} strokeDasharray="5 4" /><text x={Math.max(x2, x1 + 40) + 4} y={tpy + 3} fill={colors.up} fontSize={10}>TP {t.tp!.toFixed(decimals)}</text></g>}
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={sel ? 3 : 1.6} strokeDasharray="5 4" />
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={12} style={{ pointerEvents: pe, cursor: 'pointer' }} onPointerDown={go} />
            <polygon points={tri} fill={dirC} stroke={sel ? colors.text : colors.bg} strokeWidth={sel ? 2 : 1} style={{ pointerEvents: pe, cursor: 'pointer' }} onPointerDown={go} />
            <circle cx={x2} cy={y2} r={sel ? 6 : 4.5} fill={c} stroke={sel ? colors.text : colors.bg} strokeWidth={sel ? 2 : 1} style={{ pointerEvents: pe, cursor: 'pointer' }} onPointerDown={go} />
            {sel && <text x={x2 + 8} y={y2 - 8} fill={c} fontSize={11} fontWeight={700}>{`${win ? '+' : ''}${t.pnl.toFixed(2)}`}</text>}
            {sel && <text x={x1 - 8} y={t.direction === 'BUY' ? y1 + 22 : y1 - 14} fill={dirC} fontSize={10} textAnchor="end">{`${t.direction} ${t.entry.toFixed(decimals)}`}</text>}
            {sel && <text x={x2 + 8} y={y2 + 14} fill={colors.text} fontSize={10}>{`Exit ${t.exit.toFixed(decimals)}`}</text>}
          </g>
        );
      })
    : null;

  const previewDrawing: Drawing | null = tool && draft.length && hover ? { id: '__preview', type: tool, points: [...draft, hover].slice(0, POINTS_NEEDED[tool]), color: props.drawColor } : null;
  const shown = legend ?? candles.at(-1) ?? null;
  const chg = shown ? shown.close - shown.open : 0;

  return (
    <div className="relative w-full h-full select-none" style={{ touchAction: 'none' }}>
      <div ref={wrapRef} className="absolute inset-0" />
      {shown && (
        <div className="absolute left-3 top-2 z-10 pointer-events-none text-[11px] font-mono flex flex-wrap gap-x-3 gap-y-0.5 max-w-[85%]" style={{ color: dark ? '#cbd5e1' : '#475569' }} aria-live="off">
          <span className="font-semibold" style={{ color: dark ? '#f1f5f9' : '#0f172a' }}>{props.title}</span>
          <span>O <b className="font-medium">{shown.open.toFixed(decimals)}</b></span>
          <span>H <b className="font-medium">{shown.high.toFixed(decimals)}</b></span>
          <span>L <b className="font-medium">{shown.low.toFixed(decimals)}</b></span>
          <span>C <b className="font-medium">{shown.close.toFixed(decimals)}</b></span>
          <span className={chg >= 0 ? 'text-emerald-500' : 'text-rose-500'}>{chg >= 0 ? '+' : ''}{chg.toFixed(decimals)}</span>
          <span>Vol <b className="font-medium">{Math.round(shown.volume).toLocaleString()}</b></span>
          {shown.partial && <span className="text-amber-500">partial candle</span>}
        </div>
      )}
      <svg className="absolute left-0 top-0 z-10 overflow-hidden" width={plotW} height={plotH} style={{ pointerEvents: 'none' }}>
        <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="currentColor" /></marker></defs>
        {drawings.map((d) => renderDrawing(d))}
        {previewDrawing && renderDrawing(previewDrawing, true)}
        {draft.length > 0 && draft.map((p, i) => <circle key={i} cx={X(p.t)} cy={Y(p.p)} r={4} fill={props.drawColor} />)}
        {tradeLayer}
        {tool && <rect x={0} y={0} width={plotW} height={plotH} fill="transparent" style={{ pointerEvents: 'auto', cursor: 'crosshair' }} onPointerDown={onCanvasDown} onPointerMove={onCanvasMove} />}
        {!tool && <rect x={0} y={0} width={plotW} height={plotH} fill="transparent" style={{ pointerEvents: 'none' }} />}
      </svg>
      {textEdit && (
        <input
          autoFocus
          value={textEdit.value}
          maxLength={200}
          onChange={(e) => setTextEdit({ ...textEdit, value: e.target.value })}
          onBlur={() => { commit(props.drawings.map((d) => (d.id === textEdit.id ? { ...d, text: textEdit.value.trim() || 'Text' } : d))); setTextEdit(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setTextEdit(null); }}
          placeholder="Note text"
          className="absolute z-20 px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          style={{ left: Math.max(4, Math.min(textEdit.x, plotW - 160)), top: Math.max(4, textEdit.y - 14), width: 150 }}
          aria-label="Text note"
        />
      )}
    </div>
  );
}
