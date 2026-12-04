import React, { Suspense, lazy } from 'react';
import { ArrowUpRight, AlertTriangle, CalendarClock } from 'lucide-react';
import type {
  ClosedTrade,
  MT5Account,
  MT5OpenPosition,
  UserSettings,
} from '../shared/types.ts';
import type { ComputedMetrics } from '../shared/metricsEngine.ts';
import {
  formatCurrency,
  formatDuration,
  formatTimestampWithServer,
} from '../shared/timeUtils.ts';
import { MetricTooltip } from '../components/MetricTooltip.tsx';
import { DashboardCharts } from '../components/dashboard/DashboardCharts.tsx';
import { FreshnessChip } from '../components/dashboard/primitives.tsx';
import { PropFirmTracker } from '../components/dashboard/PropFirmTracker.tsx';
import { dataFreshness, periodSnapshot } from '../shared/insights.ts';
import { monthBounds, todayIso, weekBounds } from '../shared/dateUtils.ts';
import { AnimatedValue } from '../components/fx/AnimatedValue.tsx';
import { TiltCard } from '../components/fx/TiltCard.tsx';
import { Stagger, StaggerItem } from '../components/fx/motionKit.tsx';
const TradeSkyline = lazy(() => import('../components/fx/TradeSkyline.tsx').then((m) => ({ default: m.TradeSkyline })));

interface DashboardViewProps {
  accounts: MT5Account[];
  closedTrades: ClosedTrade[];
  openPositions: MT5OpenPosition[];
  metrics: ComputedMetrics;
  settings: UserSettings;
  onSelectTrade: (trade: ClosedTrade) => void;
  onNavigate: (tab: string) => void;
}

export function DashboardView({
  accounts,
  closedTrades,
  openPositions,
  metrics,
  settings,
  onSelectTrade,
  onNavigate,
}: DashboardViewProps) {
  const tz = settings.displayTimeZone;
  const today = todayIso(tz);
  const week = weekBounds(today);
  const month = monthBounds(today);
  const snapToday = periodSnapshot(closedTrades, tz, today, today);
  const snapWeek = periodSnapshot(closedTrades, tz, week.from, week.to);
  const snapMonth = periodSnapshot(closedTrades, tz, month.from, month.to);
  const snapshots = [
    { label: 'Today', snap: snapToday },
    { label: 'This week', snap: snapWeek },
    { label: 'This month', snap: snapMonth },
  ];
  const lastTradeIso = closedTrades.reduce<string | null>(
    (latest, t) => (latest === null || t.closeTimeUtc > latest ? t.closeTimeUtc : latest),
    null,
  );

  const totalBalance = accounts.reduce((s, a) => s + a.balance, 0);
  const totalEquity = accounts.reduce((s, a) => s + a.equity, 0);
  const activeSyncNotices = accounts.filter((a) => a.syncNotice).map((a) => ({
    name: a.friendlyName,
    notice: a.syncNotice!,
    warnings: a.integrityWarnings,
  }));

  const kpiCards = [
    {
      metric: metrics.totalNetProfit,
      subtext: `${metrics.totalTrades} closed trades · ${formatCurrency(metrics.totalCosts, settings)} fees`,
      tone:
        metrics.totalNetProfit.value > 0
          ? 'text-emerald-600 dark:text-emerald-400'
          : metrics.totalNetProfit.value < 0
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.winRate,
      subtext: `${metrics.wins}W · ${metrics.losses}L · ${metrics.breakevens}BE`,
      tone: 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.profitFactor,
      subtext: `Avg Win ${formatCurrency(metrics.avgWin, settings)} / Loss ${formatCurrency(metrics.avgLoss, settings)}`,
      tone:
        metrics.profitFactor.value >= 1.5
          ? 'text-emerald-600 dark:text-emerald-400'
          : metrics.profitFactor.value >= 1
            ? 'text-slate-900 dark:text-slate-100'
            : 'text-rose-600 dark:text-rose-400',
    },
    {
      metric: metrics.expectancy,
      subtext: `Avg duration ${formatDuration(metrics.avgDurationMinutes)}`,
      tone:
        metrics.expectancy.value > 0
          ? 'text-emerald-600 dark:text-emerald-400'
          : metrics.expectancy.value < 0
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.averageR,
      subtext: `Total ${metrics.totalR.formatted} earned`,
      tone:
        metrics.averageR.value > 0
          ? 'text-emerald-600 dark:text-emerald-400'
          : metrics.averageR.value < 0
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.maxDrawdown,
      subtext: metrics.maxDrawdownPeriod
        ? `${metrics.maxDrawdownPeriod.peakDate} → ${metrics.maxDrawdownPeriod.troughDate}`
        : 'Peak-to-trough equity',
      tone: 'text-rose-600 dark:text-rose-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Hero: balances on the left, the newest real trades as a 3D skyline on the right */}
      <section
        aria-label="Account overview"
        className="relative overflow-hidden rounded-3xl border border-slate-900/5 dark:border-white/10 bg-gradient-to-br from-white via-blue-50/70 to-white dark:from-slate-900 dark:via-blue-950/50 dark:to-slate-900 shadow-[0_30px_80px_-40px_rgba(53,86,240,0.45)]"
      >
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-16 w-96 h-96 rounded-full bg-blue-500/15 dark:bg-blue-500/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 left-1/3 w-96 h-72 rounded-full bg-aqua-500/10 dark:bg-aqua-500/15 blur-3xl" />
        <div className="relative grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] gap-2 p-6 sm:p-8">
          <div className="min-w-0 flex flex-col justify-between gap-6">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white text-balance">
                Performance Overview
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                {accounts.length} linked MT5 {accounts.length === 1 ? 'account' : 'accounts'}
                {lastTradeIso ? ` · latest closed trade ${lastTradeIso.slice(0, 10)}` : ''}
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Balance</dt>
                <dd className="font-display text-2xl sm:text-[1.7rem] font-semibold tabular-nums text-slate-900 dark:text-white">
                  <AnimatedValue text={formatCurrency(totalBalance, settings)} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Equity</dt>
                <dd className="font-display text-2xl sm:text-[1.7rem] font-semibold tabular-nums text-slate-900 dark:text-white">
                  <AnimatedValue text={formatCurrency(totalEquity, settings)} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Unrealised P/L</dt>
                <dd
                  className={`font-mono tabular-nums text-base font-semibold ${
                    metrics.unrealisedOpenPL >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  <AnimatedValue text={formatCurrency(metrics.unrealisedOpenPL, settings, { signed: true })} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Net realised P/L</dt>
                <dd
                  className={`font-mono tabular-nums text-base font-semibold ${
                    metrics.totalNetProfit.value > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : metrics.totalNetProfit.value < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <AnimatedValue text={metrics.totalNetProfit.formatted} />
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2" aria-label="Data freshness per account">
              {accounts.map((a) => {
                const f = dataFreshness(a.lastSyncUtc);
                return <FreshnessChip key={a.id} name={a.friendlyName} level={f.level} label={f.label} />;
              })}
            </div>
          </div>

          <Suspense fallback={<div className="lfx-skeleton h-[270px] sm:h-[300px]" />}>
            {closedTrades.length > 0 ? (
              <TradeSkyline trades={closedTrades} settings={settings} onSelectTrade={onSelectTrade} />
            ) : (
              <div className="h-[200px] lg:h-[300px] flex flex-col items-center justify-center gap-4 text-center px-6">
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xs">
                  Your newest closed trades will rise here as a 3D skyline once an account has synchronised.
                </p>
                {accounts.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('accounts:link')}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white"
                  >
                    Add account
                  </button>
                )}
              </div>
            )}
          </Suspense>
        </div>
      </section>

      {/* Period snapshots */}
      <Stagger as="section" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {snapshots.map(({ label, snap }) => (
          <StaggerItem key={label}>
            <TiltCard max={4} className="rounded-2xl">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-5 py-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                    {label}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {snap.trades} trade{snap.trades === 1 ? '' : 's'}
                    {snap.trades > 0 ? ` · ${snap.winRatePct}% win` : ''}
                  </p>
                </div>
                <p
                  className={`font-display tabular-nums text-xl font-semibold ${
                    snap.net > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : snap.net < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {snap.trades === 0 ? '—' : <AnimatedValue text={formatCurrency(snap.net, settings, { signed: true })} />}
                </p>
              </div>
            </TiltCard>
          </StaggerItem>
        ))}
      </Stagger>
      <p className="-mt-3 text-[11px] text-slate-500 dark:text-slate-400">Times shown in {tz}</p>

      {/* Sync / Historical Limit Notices */}
      {activeSyncNotices.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
          {activeSyncNotices.map((item) => (
            <div key={item.name} className="flex flex-wrap items-center justify-between gap-2">
              <p>
                <span className="font-semibold text-slate-900 dark:text-slate-100">{item.name}:</span>{' '}
                {item.notice}
              </p>
              {item.warnings.length > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  {item.warnings[0]}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Primary KPI Grid */}
      <section aria-label="Key trading performance metrics">
        <Stagger className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4" gap={0.06}>
          {kpiCards.map((card) => (
            <StaggerItem key={card.metric.label}>
              <TiltCard className="rounded-2xl h-full">
                <div className="relative h-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between overflow-hidden">
                  <span aria-hidden="true" className="absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-blue-500/60 to-transparent" />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{card.metric.label}</span>
                    <MetricTooltip metric={card.metric} />
                  </div>
                  <p className={`font-display tabular-nums text-[1.35rem] leading-tight font-semibold mt-3 ${card.tone}`}>
                    <AnimatedValue text={card.metric.formatted} />
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 truncate">{card.subtext}</p>
                </div>
              </TiltCard>
            </StaggerItem>
          ))}
        </Stagger>
      </section>

      {/* Charts */}
      {closedTrades.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No closed trades found for the current selection
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 max-w-md mx-auto">
            Link an MT5 account, synchronise historical deals, import an MT5 CSV statement, or adjust
            your active filters to view your equity curve and performance analytics.
          </p>
          {accounts.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigate('accounts:link')}
              className="mt-4 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500"
            >
              Add account
            </button>
          )}
        </div>
      ) : (
        <DashboardCharts
          metrics={metrics}
          closedTrades={closedTrades}
          settings={settings}
          onNavigate={onNavigate}
        />
      )}

      {accounts.length > 0 && (
        <PropFirmTracker
          accounts={accounts}
          closedTrades={closedTrades}
          openPositions={openPositions}
          settings={settings}
        />
      )}

      {/* Open Positions + Recent Closed Trades */}
      <div className="grid grid-cols-1 2xl:grid-cols-2 gap-6">
        {/* Open Positions */}
        <section
          aria-label="Currently open MT5 positions"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
        >
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Open Positions ({openPositions.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Excluded from realised win/loss stats until closed
              </p>
            </div>
            <span
              className={`font-mono tabular-nums text-xs font-semibold ${
                metrics.unrealisedOpenPL >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              Unrealised: {formatCurrency(metrics.unrealisedOpenPL, settings, { signed: true })}
            </span>
          </div>

          {openPositions.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 dark:text-slate-400">
              No currently open positions on the selected MT5 account(s).
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium">Side</th>
                    <th className="py-2.5 px-3 font-medium text-right">Lots</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entry → Mark</th>
                    <th className="py-2.5 px-3 font-medium text-right">SL / TP</th>
                    <th className="py-2.5 px-4 font-medium text-right">Unrealised</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {openPositions.map((pos) => {
                    const netUnrealised = pos.unrealisedProfit + pos.swap + pos.commission;
                    return (
                      <tr key={`${pos.accountId}-${pos.ticket}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                          <div>{pos.symbol}</div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            #{pos.ticket}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide ${
                              pos.direction === 'BUY'
                                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25'
                                : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/25'
                            }`}
                          >
                            {pos.direction}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-800 dark:text-slate-200">
                          {pos.volume.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                          {pos.openPrice} → {pos.currentPrice}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-500 dark:text-slate-400">
                          {pos.sl ?? '—'} / {pos.tp ?? '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${
                            netUnrealised >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatCurrency(netUnrealised, settings, { signed: true })}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recent Closed Trades */}
        <section
          aria-label="Recent closed positions"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
        >
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Closed Trades
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any row to inspect deal fills or edit journal notes
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              View All ({closedTrades.length})
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Trade</th>
                  <th className="py-2.5 px-3 font-medium">Closed</th>
                  <th className="py-2.5 px-3 font-medium">Strategy</th>
                  <th className="py-2.5 px-3 font-medium text-right">R</th>
                  <th className="py-2.5 px-4 font-medium text-right">Net P/L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {closedTrades.slice(0, 6).map((t) => (
                  <tr
                    key={t.key}
                    tabIndex={0}
                    onClick={() => onSelectTrade(t)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectTrade(t);
                      }
                    }}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {t.symbol} · {t.direction}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        #{t.positionId} · {t.totalVolume.toFixed(2)} lots
                        {t.isPartial ? ` · ${t.deals.length} fills` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                      {formatTimestampWithServer(
                        t.closeTimeUtc,
                        t.closeServerTimeRaw,
                        t.closeServerTzLabel,
                        settings,
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                      {t.journal?.strategy || 'Untagged'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                      {t.rMultiple !== null
                        ? `${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(2)}R`
                        : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${
                        t.netProfit > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : t.netProfit < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {formatCurrency(t.netProfit, settings, { signed: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
