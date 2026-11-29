import React from 'react';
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
          ? 'text-emerald-700 dark:text-emerald-400'
          : metrics.totalNetProfit.value < 0
            ? 'text-red-700 dark:text-red-400'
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
          ? 'text-emerald-700 dark:text-emerald-400'
          : metrics.profitFactor.value >= 1
            ? 'text-slate-900 dark:text-slate-100'
            : 'text-red-700 dark:text-red-400',
    },
    {
      metric: metrics.expectancy,
      subtext: `Avg duration ${formatDuration(metrics.avgDurationMinutes)}`,
      tone:
        metrics.expectancy.value > 0
          ? 'text-emerald-700 dark:text-emerald-400'
          : metrics.expectancy.value < 0
            ? 'text-red-700 dark:text-red-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.averageR,
      subtext: `Total ${metrics.totalR.formatted} earned`,
      tone:
        metrics.averageR.value > 0
          ? 'text-emerald-700 dark:text-emerald-400'
          : metrics.averageR.value < 0
            ? 'text-red-700 dark:text-red-400'
            : 'text-slate-900 dark:text-slate-100',
    },
    {
      metric: metrics.maxDrawdown,
      subtext: metrics.maxDrawdownPeriod
        ? `${metrics.maxDrawdownPeriod.peakDate} → ${metrics.maxDrawdownPeriod.troughDate}`
        : 'Peak-to-trough equity',
      tone: 'text-red-700 dark:text-red-400',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header: scope, balances, data freshness */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100 text-balance">
            Performance Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {accounts.length} linked MT5 {accounts.length === 1 ? 'account' : 'accounts'} · Balance{' '}
            <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
              {formatCurrency(totalBalance, settings)}
            </span>{' '}
            · Equity{' '}
            <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
              {formatCurrency(totalEquity, settings)}
            </span>{' '}
            · Unrealised{' '}
            <span
              className={`font-mono tabular-nums font-medium ${
                metrics.unrealisedOpenPL >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {formatCurrency(metrics.unrealisedOpenPL, settings, { signed: true })}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" aria-label="Data freshness per account">
          {accounts.map((a) => {
            const f = dataFreshness(a.lastSyncUtc);
            return <FreshnessChip key={a.id} name={a.friendlyName} level={f.level} label={f.label} />;
          })}
        </div>
      </div>

      {/* Period snapshots */}
      <section aria-label="Today, this week and this month" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {snapshots.map(({ label, snap }) => (
          <div
            key={label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
          >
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
              className={`font-mono tabular-nums text-lg font-semibold ${
                snap.net > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : snap.net < 0
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {snap.trades === 0 ? '—' : formatCurrency(snap.net, settings, { signed: true })}
            </p>
          </div>
        ))}
      </section>
      {lastTradeIso && (
        <p className="-mt-3 text-[11px] text-slate-500 dark:text-slate-400">
          Latest closed trade: {lastTradeIso.slice(0, 10)} · times shown in {tz}
        </p>
      )}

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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {kpiCards.map((card) => (
            <div
              key={card.metric.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                  {card.metric.label}
                </span>
                <MetricTooltip metric={card.metric} />
              </div>
              <p className={`font-mono tabular-nums text-lg font-semibold mt-2 ${card.tone}`}>
                {card.metric.formatted}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 truncate">
                {card.subtext}
              </p>
            </div>
          ))}
        </div>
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
          <button
            type="button"
            onClick={() => onNavigate('accounts:link')}
            className="mt-4 px-4 py-2 text-xs font-medium rounded-md bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500"
          >
            Link MT5 Account
          </button>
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
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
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
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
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
                        <td
                          className={`py-2.5 px-3 font-medium ${
                            pos.direction === 'BUY'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {pos.direction}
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
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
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
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : t.netProfit < 0
                            ? 'text-red-700 dark:text-red-400'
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
