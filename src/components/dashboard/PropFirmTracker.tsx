import React, { useEffect, useMemo, useState } from 'react';
import { Settings2 } from 'lucide-react';
import type { ClosedTrade, MT5Account, MT5OpenPosition, UserSettings } from '../../shared/types.ts';
import { evaluatePropRules, PROP_PRESETS, type PropRules, type RuleGauge, type RuleLevel } from '../../shared/propFirm.ts';
import { formatCurrency } from '../../shared/timeUtils.ts';
import { Card } from './primitives.tsx';

const STORAGE_PREFIX = 'ledgerfx.propRules.';
const DAY_ZONES = ['Europe/Athens', 'Europe/Prague', 'UTC', 'America/New_York'];

type StoredRules = { enabled: boolean; rules: PropRules };

function load(accountId: string): StoredRules | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + accountId);
    return raw ? (JSON.parse(raw) as StoredRules) : null;
  } catch {
    return null;
  }
}
function save(accountId: string, v: StoredRules) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + accountId, JSON.stringify(v));
  } catch {
    // storage unavailable: rules just last for this view
  }
}

const LEVEL_STYLE: Record<RuleLevel, { bar: string; text: string; label: string }> = {
  ok: { bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400', label: 'Safe' },
  warning: { bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400', label: 'Close to limit' },
  breached: { bar: 'bg-red-600', text: 'text-red-700 dark:text-red-400', label: 'Breached' },
};

function Meter({ title, gauge, detail, settings }: { title: string; gauge: RuleGauge; detail: string; settings: UserSettings }) {
  const st = LEVEL_STYLE[gauge.level];
  const pct = Math.min(100, Math.round(gauge.used * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{title}</span>
        <span className={`text-[11px] font-semibold ${st.text}`}>{st.label}</span>
      </div>
      <div
        className="mt-1.5 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
        role="progressbar"
        aria-label={`${title} used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className={`h-full ${st.bar}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
        {pct}% used · {formatCurrency(gauge.remaining, settings)} left of {formatCurrency(gauge.limit, settings)} · {detail}
      </p>
    </div>
  );
}

function NumField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (n: number) => void; step?: number }) {
  return (
    <label className="text-[11px] text-slate-600 dark:text-slate-300">
      {label}
      <input
        type="number"
        min={0}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
      />
    </label>
  );
}

export function PropFirmTracker({
  accounts, closedTrades, openPositions, settings,
}: {
  accounts: MT5Account[];
  closedTrades: ClosedTrade[];
  openPositions: MT5OpenPosition[];
  settings: UserSettings;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const [state, setState] = useState<StoredRules | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!account) return;
    const stored = load(account.id);
    setState(stored);
    setEditing(false);
  }, [account?.id]);

  const status = useMemo(() => {
    if (!account || !state?.enabled) return null;
    const trades = closedTrades.filter((t) => t.accountId === account.id);
    const floating = openPositions
      .filter((p) => p.accountId === account.id)
      .reduce((s, p) => s + p.unrealisedProfit + p.swap + p.commission, 0);
    return evaluatePropRules(trades, state.rules, { floating, currentBalance: account.balance });
  }, [account, state, closedTrades, openPositions]);

  if (!account) return null;

  const update = (next: StoredRules) => {
    setState(next);
    save(account.id, next);
  };
  // Best guess at the challenge start: the recorded initial balance, else current balance minus all realised P/L.
  const realisedTotal = closedTrades.filter((t) => t.accountId === account.id).reduce((s, t) => s + t.netProfit, 0);
  const guessedStart = Math.round((account.balance - realisedTotal) * 100) / 100;
  const defaults: PropRules = {
    ...PROP_PRESETS[0].rules,
    initialBalance: account.initialBalance > 0 ? account.initialBalance : guessedStart > 0 ? guessedStart : account.balance,
  };

  const toggle = (
    <button
      type="button"
      onClick={() => {
        if (!state) update({ enabled: true, rules: defaults });
        setEditing((e) => !e);
      }}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
    >
      <Settings2 className="w-3.5 h-3.5" aria-hidden="true" /> {state ? 'Edit rules' : 'Set up rules'}
    </button>
  );

  return (
    <Card
      title="Prop-firm rules"
      subtitle="Daily loss, max loss and profit target against your challenge limits (realised + open P/L)"
      action={
        <div className="flex items-center gap-2">
          {accounts.length > 1 && (
            <select
              aria-label="Account for rule tracking"
              value={account.id}
              onChange={(e) => setAccountId(e.target.value)}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]"
            >
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.friendlyName}</option>)}
            </select>
          )}
          {toggle}
        </div>
      }
    >
      {!state && (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Using a funded or challenge account? Set its limits once and this panel will show how close you are to the
          daily-loss and max-loss rules. Settings stay in this browser; nothing is sent anywhere.
        </p>
      )}

      {state && editing && (
        <div className="mb-5 space-y-3 rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
          <div className="flex flex-wrap gap-2 items-center">
            <label className="text-[11px] text-slate-600 dark:text-slate-300">
              Preset{' '}
              <select
                value=""
                onChange={(e) => {
                  const p = PROP_PRESETS.find((x) => x.id === e.target.value);
                  if (p) update({ ...state, rules: { ...p.rules, initialBalance: state.rules.initialBalance } });
                }}
                className="ml-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
              >
                <option value="">Choose…</option>
                {PROP_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={state.enabled} onChange={(e) => update({ ...state, enabled: e.target.checked })} />
              Tracking on
            </label>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <NumField label="Starting balance" value={state.rules.initialBalance} step={100} onChange={(n) => update({ ...state, rules: { ...state.rules, initialBalance: n } })} />
            <NumField label="Max daily loss %" value={state.rules.maxDailyLossPct} step={0.5} onChange={(n) => update({ ...state, rules: { ...state.rules, maxDailyLossPct: n } })} />
            <NumField label="Max total loss %" value={state.rules.maxTotalLossPct} step={0.5} onChange={(n) => update({ ...state, rules: { ...state.rules, maxTotalLossPct: n } })} />
            <NumField label="Profit target % (0 = none)" value={state.rules.profitTargetPct} step={0.5} onChange={(n) => update({ ...state, rules: { ...state.rules, profitTargetPct: n } })} />
            <NumField label="Min trading days" value={state.rules.minTradingDays} onChange={(n) => update({ ...state, rules: { ...state.rules, minTradingDays: n } })} />
            <label className="text-[11px] text-slate-600 dark:text-slate-300">
              Day resets at midnight in
              <select
                value={state.rules.dayTimeZone}
                onChange={(e) => update({ ...state, rules: { ...state.rules, dayTimeZone: e.target.value } })}
                className="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
              >
                {DAY_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5">
              Max loss type
              <select
                value={state.rules.totalLossType}
                onChange={(e) => update({ ...state, rules: { ...state.rules, totalLossType: e.target.value as PropRules['totalLossType'] } })}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
              >
                <option value="static">Static (from starting balance)</option>
                <option value="trailing">Trailing (from highest balance)</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={state.rules.dailyFromDayStart}
                onChange={(e) => update({ ...state, rules: { ...state.rules, dailyFromDayStart: e.target.checked } })}
              />
              Daily limit based on start-of-day balance
            </label>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Firms differ (equity vs balance, day cut-off, trailing rules). Check your firm's rulebook; this panel is a
            guide, not the firm's official count.
          </p>
        </div>
      )}

      {state?.enabled && status && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <Meter
              title="Daily loss"
              gauge={status.daily}
              settings={settings}
              detail={`today ${formatCurrency(status.todayNet, settings, { signed: true })}`}
            />
            <Meter
              title="Max loss"
              gauge={status.total}
              settings={settings}
              detail={`floor ${formatCurrency(status.total.floor, settings)}`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            {status.target.enabled && (
              <span>
                Target: <strong>{formatCurrency(status.target.profit, settings, { signed: true })}</strong> of{' '}
                {formatCurrency(status.target.targetAmount, settings)} ({Math.min(100, Math.round(status.target.progress * 100))}%)
              </span>
            )}
            <span>
              Trading days: <strong>{status.tradingDays.count}</strong>
              {status.tradingDays.required > 0 && ` / ${status.tradingDays.required}`}
            </span>
            <span>Equity: <strong>{formatCurrency(status.equity, settings)}</strong></span>
            {status.passed && <span className="font-semibold text-emerald-700 dark:text-emerald-400">Pass criteria met</span>}
            {status.level === 'breached' && <span className="font-semibold text-red-700 dark:text-red-400">A rule is breached</span>}
          </div>
        </div>
      )}
    </Card>
  );
}
