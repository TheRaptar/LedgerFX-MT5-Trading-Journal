import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight } from 'lucide-react';
import type { ClosedTrade, UserSettings } from '../../shared/types.ts';
import type { ComputedMetrics, EquityPoint } from '../../shared/metricsEngine.ts';
import {
  dailyPnl,
  dayStats,
  holdingTimeByOutcome,
  journalCompleteness,
  rHistogram,
  rollingWinRate,
  sideSplit,
  streaks,
  weekdayHourHeatmap,
} from '../../shared/insights.ts';
import { formatCurrency, formatDuration } from '../../shared/timeUtils.ts';
import { COLORS, Card, EmptyChart, SegmentedControl, StatLine, useChartTheme } from './primitives.tsx';
import { TimeHeatmap } from './TimeHeatmap.tsx';

type Range = '1M' | '3M' | '6M' | 'ALL';
type CurveView = 'equity' | 'drawdown';
const RANGE_DAYS: Record<Exclude<Range, 'ALL'>, number> = { '1M': 31, '3M': 92, '6M': 183 };

interface Props {
  metrics: ComputedMetrics;
  closedTrades: ClosedTrade[];
  settings: UserSettings;
  onNavigate: (tab: string) => void;
}

export function DashboardCharts({ metrics, closedTrades, settings, onNavigate }: Props) {
  const isDark = settings.theme === 'dark';
  const th = useChartTheme(isDark);
  const money = (n: number, signed = false) => formatCurrency(n, settings, { signed });

  const [range, setRange] = useState<Range>('ALL');
  const [view, setView] = useState<CurveView>('equity');

  const curve = useMemo(() => {
    const pts = metrics.equityCurve;
    if (range === 'ALL' || pts.length === 0) return pts;
    const last = new Date(pts[pts.length - 1].utcTime).getTime();
    const cutoff = last - RANGE_DAYS[range] * 86400000;
    const filtered = pts.filter((p) => new Date(p.utcTime).getTime() >= cutoff);
    return filtered.length >= 2 ? filtered : pts;
  }, [metrics.equityCurve, range]);

  const tz = settings.displayTimeZone;
  const days = useMemo(() => dailyPnl(closedTrades, tz), [closedTrades, tz]);
  const last30 = days.slice(-30);
  const dstats = useMemo(() => dayStats(days), [days]);
  const heat = useMemo(() => weekdayHourHeatmap(closedTrades, tz), [closedTrades, tz]);
  const rolling = useMemo(() => rollingWinRate(closedTrades, 20, tz), [closedTrades, tz]);
  const rHist = useMemo(() => rHistogram(closedTrades), [closedTrades]);
  const sides = useMemo(() => sideSplit(closedTrades), [closedTrades]);
  const streak = useMemo(() => streaks(closedTrades), [closedTrades]);
  const hold = useMemo(() => holdingTimeByOutcome(closedTrades), [closedTrades]);
  const journal = useMemo(() => journalCompleteness(closedTrades), [closedTrades]);

  const outcomeData = [
    { name: 'Wins', value: metrics.wins, fill: COLORS.win },
    { name: 'Losses', value: metrics.losses, fill: COLORS.loss },
    { name: 'Break-even', value: metrics.breakevens, fill: '#94a3b8' },
  ].filter((d) => d.value > 0);

  const topSymbols = useMemo(
    () => [...metrics.symbolBreakdown].sort((a, b) => Math.abs(b.netProfit) - Math.abs(a.netProfit)).slice(0, 6),
    [metrics.symbolBreakdown],
  );
  const maxSymAbs = Math.max(1, ...topSymbols.map((s) => Math.abs(s.netProfit)));

  const renderDot = (props: { cx?: number; cy?: number; payload?: EquityPoint; index?: number }) => {
    const { cx, cy, payload, index } = props;
    if (cx === undefined || cy === undefined || !payload) return <g key={index} />;
    const fill =
      payload.eventType === 'deposit' ? COLORS.win : payload.eventType === 'withdrawal' ? COLORS.loss : payload.eventType === 'open_mark' ? COLORS.amber : null;
    if (!fill) return <g key={`e-${index}`} />;
    return <circle key={`d-${index}`} cx={cx} cy={cy} r={4.5} fill={fill} stroke={th.surface} strokeWidth={1.5} />;
  };

  const axis = { fontSize: 11, fill: th.tick } as const;

  return (
    <div className="space-y-6">
      {/* Row 1: equity / drawdown + outcome mix */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card
          className="xl:col-span-2"
          title={view === 'equity' ? 'Account equity' : 'Drawdown from peak'}
          subtitle={
            view === 'equity'
              ? 'Realised P/L, deposits (green), withdrawals (red) and live open mark (amber)'
              : `Percentage below the previous equity peak · worst ${metrics.maxDrawdown.formatted}`
          }
          action={
            <div className="flex flex-wrap gap-2">
              <SegmentedControl
                label="Chart view"
                value={view}
                onChange={setView}
                options={[
                  { value: 'equity', label: 'Equity' },
                  { value: 'drawdown', label: 'Drawdown' },
                ]}
              />
              <SegmentedControl
                label="Date range"
                value={range}
                onChange={setRange}
                options={[
                  { value: '1M', label: '1M' },
                  { value: '3M', label: '3M' },
                  { value: '6M', label: '6M' },
                  { value: 'ALL', label: 'All' },
                ]}
              />
            </div>
          }
        >
          <div
            className="h-72 w-full"
            role="img"
            aria-label={`${view === 'equity' ? 'Equity curve' : 'Drawdown curve'} across ${curve.length} events`}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={curve} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={COLORS.accent} stopOpacity={0.34} />
                    <stop offset="95%" stopColor={COLORS.aqua} stopOpacity={0.01} />
                  </linearGradient>
                  <linearGradient id="eqStroke" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={COLORS.accent} />
                    <stop offset="100%" stopColor={COLORS.aqua} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={th.grid} vertical={false} />
                <XAxis dataKey="dateLabel" tick={axis} tickLine={false} axisLine={{ stroke: th.grid }} minTickGap={28} />
                <YAxis
                  tick={axis}
                  tickLine={false}
                  axisLine={false}
                  width={view === 'equity' ? 82 : 54}
                  tickFormatter={(v) => (view === 'equity' ? money(Number(v)) : `${Number(v).toFixed(1)}%`)}
                  domain={view === 'equity' ? ['auto', 'auto'] : ['auto', 0]}
                />
                {view === 'drawdown' && <ReferenceLine y={0} stroke={th.grid} />}
                <Tooltip
                  contentStyle={th.tooltip}
                  formatter={(value: unknown) =>
                    view === 'equity'
                      ? [money(Number(value)), 'Equity']
                      : [`${Number(value).toFixed(2)}%`, 'Drawdown']
                  }
                  labelFormatter={(_l, items) => {
                    const pt = items?.[0]?.payload as EquityPoint | undefined;
                    return pt ? `${pt.dateLabel} — ${pt.eventLabel}` : '';
                  }}
                />
                {view === 'equity' ? (
                  <Area type="monotone" dataKey="equity" stroke="url(#eqStroke)" strokeWidth={2.5} fill="url(#eqFill)" animationDuration={1100} animationEasing="ease-out" dot={renderDot} activeDot={{ r: 5 }} />
                ) : (
                  <Area type="monotone" dataKey="drawdownPct" stroke={COLORS.loss} strokeWidth={2} fill={COLORS.loss} fillOpacity={0.14} />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Outcome mix" subtitle="Share of closed trades and long vs short edge">
          <div className="flex items-center gap-4">
            <div className="h-36 w-36 shrink-0" role="img" aria-label={`${metrics.wins} wins, ${metrics.losses} losses, ${metrics.breakevens} break-even`}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={outcomeData} dataKey="value" innerRadius={42} outerRadius={64} paddingAngle={2} stroke="none">
                    {outcomeData.map((d) => (
                      <Cell key={d.name} fill={d.fill} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={th.tooltip} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {metrics.winRate.formatted}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">win rate</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                {metrics.wins}W · {metrics.losses}L · {metrics.breakevens}BE
              </p>
            </div>
          </div>
          <div className="mt-4 space-y-1">
            {sides.map((s) => (
              <StatLine
                key={s.side}
                label={`${s.side === 'BUY' ? 'Long' : 'Short'} · ${s.trades} trade${s.trades === 1 ? '' : 's'} · ${s.winRatePct}% win`}
                value={money(s.net, true)}
                tone={s.net > 0 ? 'win' : s.net < 0 ? 'loss' : 'neutral'}
              />
            ))}
          </div>
        </Card>
      </div>

      {/* Row 2: daily P&L + rolling win rate */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card title="Daily P/L" subtitle="Net result of each trading day (last 30 trading days)">
          {last30.length === 0 ? (
            <EmptyChart message="No closed trades in the selected period." />
          ) : (
            <div className="h-60 w-full" role="img" aria-label={`Daily net profit bar chart over ${last30.length} trading days`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={last30} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={th.grid} vertical={false} />
                  <XAxis dataKey="date" tick={axis} tickLine={false} axisLine={{ stroke: th.grid }} tickFormatter={(d: string) => d.slice(5)} minTickGap={20} />
                  <YAxis tick={axis} tickLine={false} axisLine={false} width={72} tickFormatter={(v) => money(Number(v))} />
                  <ReferenceLine y={0} stroke={th.grid} />
                  <Tooltip
                    contentStyle={th.tooltip}
                    formatter={(v: unknown) => [money(Number(v), true), 'Net P/L']}
                    labelFormatter={(l) => String(l)}
                  />
                  <Bar dataKey="net" radius={[3, 3, 0, 0]}>
                    {last30.map((d) => (
                      <Cell key={d.date} fill={d.net >= 0 ? COLORS.win : COLORS.loss} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card title="Rolling win rate" subtitle="Last 20 trades: spots edge decay that the lifetime average hides">
          {rolling.length < 2 ? (
            <EmptyChart message="Needs at least 5 closed win/loss trades." />
          ) : (
            <div className="h-60 w-full" role="img" aria-label="Rolling 20-trade win rate line chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={rolling} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={th.grid} vertical={false} />
                  <XAxis dataKey="index" tick={axis} tickLine={false} axisLine={{ stroke: th.grid }} minTickGap={24} />
                  <YAxis tick={axis} tickLine={false} axisLine={false} width={44} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                  <ReferenceLine y={metrics.winRate.value} stroke={th.tick} strokeDasharray="4 4" label={{ value: 'lifetime', fill: th.tick, fontSize: 10, position: 'insideTopRight' }} />
                  <Tooltip contentStyle={th.tooltip} formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'Win rate']} labelFormatter={(l) => `Trade #${l}`} />
                  <Line type="monotone" dataKey="winRatePct" stroke={COLORS.accent} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Row 3: heatmap + R histogram */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="xl:col-span-2" title="When you make (and lose) money" subtitle="Net P/L by weekday and entry hour: find your best and worst trading windows">
          {heat.length === 0 ? <EmptyChart message="No trades to map yet." /> : <TimeHeatmap cells={heat} format={(n) => money(n, true)} isDark={isDark} />}
        </Card>

        <Card title="R-multiple distribution" subtitle={rHist.sampleSize ? `${rHist.sampleSize} trades with a known risk` : 'Set the risk on trades in the journal to see R'}>
          {rHist.sampleSize === 0 ? (
            <EmptyChart message="No trades have risk (R) data yet. Open a trade and enter its initial risk." />
          ) : (
            <div className="h-56 w-full" role="img" aria-label="Distribution of trade results in R multiples">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rHist.buckets} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={th.grid} vertical={false} />
                  <XAxis dataKey="label" tick={{ ...axis, fontSize: 9 }} tickLine={false} axisLine={{ stroke: th.grid }} interval={0} angle={-30} textAnchor="end" height={48} />
                  <YAxis tick={axis} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                  <Tooltip contentStyle={th.tooltip} formatter={(v: unknown) => [String(v), 'Trades']} />
                  <Bar dataKey="count" radius={[3, 3, 0, 0]}>
                    {rHist.buckets.map((b) => (
                      <Cell key={b.label} fill={b.to <= 0 ? COLORS.loss : COLORS.win} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Row 4: monthly, symbols, behaviour stats */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card
          title="Monthly net P/L"
          subtitle="Realised post-cost profit by calendar month"
          action={
            <button type="button" onClick={() => onNavigate('analytics')} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap">
              Analytics <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          }
        >
          <div className="h-56 w-full" role="img" aria-label={`Monthly net profit across ${metrics.monthlyPerformance.length} months`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.monthlyPerformance} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={th.grid} vertical={false} />
                <XAxis dataKey="monthLabel" tick={axis} tickLine={false} axisLine={{ stroke: th.grid }} />
                <YAxis tick={axis} tickLine={false} axisLine={false} width={72} tickFormatter={(v) => money(Number(v))} />
                <ReferenceLine y={0} stroke={th.grid} />
                <Tooltip contentStyle={th.tooltip} formatter={(v: unknown) => [money(Number(v), true), 'Net P/L']} />
                <Bar dataKey="netProfit" radius={[4, 4, 0, 0]}>
                  {metrics.monthlyPerformance.map((r) => (
                    <Cell key={r.monthKey} fill={r.netProfit >= 0 ? COLORS.win : COLORS.loss} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title="Top instruments" subtitle="Largest net contributors and detractors">
          {topSymbols.length === 0 ? (
            <EmptyChart message="No instruments yet." />
          ) : (
            <ul className="space-y-2.5">
              {topSymbols.map((s) => (
                <li key={s.symbol}>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {s.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">· {s.tradesCount} trade{s.tradesCount === 1 ? '' : 's'} · {s.winRatePct}%</span>
                    </span>
                    <span className={`font-mono tabular-nums font-semibold ${s.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                      {money(s.netProfit, true)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${Math.max(3, (Math.abs(s.netProfit) / maxSymAbs) * 100)}%`, background: s.netProfit >= 0 ? COLORS.win : COLORS.loss }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Behaviour & risk" subtitle="Streaks, best/worst days, holding time and journal habit">
          <div>
            <StatLine label="Winning days" value={`${dstats.winningDays}/${dstats.tradingDays} (${dstats.winningDayPct}%)`} />
            <StatLine label="Average day" value={money(dstats.avgDay, true)} tone={dstats.avgDay > 0 ? 'win' : dstats.avgDay < 0 ? 'loss' : 'neutral'} />
            <StatLine label="Best day" value={dstats.bestDay ? `${money(dstats.bestDay.net, true)} · ${dstats.bestDay.date.slice(5)}` : '—'} tone="win" />
            <StatLine label="Worst day" value={dstats.worstDay ? `${money(dstats.worstDay.net, true)} · ${dstats.worstDay.date.slice(5)}` : '—'} tone="loss" />
            <StatLine label="Longest win / loss streak" value={`${streak.maxWinStreak} / ${streak.maxLossStreak}`} />
            <StatLine
              label="Current streak"
              value={streak.currentType === 'none' ? '—' : `${streak.currentLength} ${streak.currentType === 'win' ? 'win' : 'loss'}${streak.currentLength === 1 ? '' : 's'}`}
              tone={streak.currentType === 'win' ? 'win' : streak.currentType === 'loss' ? 'loss' : 'neutral'}
            />
            <StatLine label="Avg hold: winners / losers" value={`${formatDuration(hold.winnersMin)} / ${formatDuration(hold.losersMin)}`} hint="Holding losers much longer than winners is a classic discipline leak." />
            <StatLine label="Journal completeness" value={`${journal.completenessPct}%`} hint="Share of trades with a strategy tag and notes." />
          </div>
        </Card>
      </div>
    </div>
  );
}
