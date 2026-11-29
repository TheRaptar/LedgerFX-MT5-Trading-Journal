// Pure prop-firm challenge rule evaluation (daily loss, max loss, profit target, minimum trading days).
// Works on ClosedTrade[] for one account. Realised P/L plus optional floating P/L; no I/O, fully testable.
import type { ClosedTrade } from './types.ts';
import { zonedParts } from './insights.ts';

export interface PropRules {
  /** Starting balance the percentages are measured against. */
  initialBalance: number;
  maxDailyLossPct: number; // e.g. 5
  maxTotalLossPct: number; // e.g. 10
  profitTargetPct: number; // e.g. 8 (0 = no target, e.g. funded stage)
  minTradingDays: number; // 0 = none
  /** 'static' floor = initial × (1 − pct). 'trailing' floor follows the highest balance reached. */
  totalLossType: 'static' | 'trailing';
  /** Daily limit measured from the start-of-day balance (true) or from the initial balance (false). */
  dailyFromDayStart: boolean;
  /** IANA zone whose midnight starts a new trading day (many firms use broker/CE(S)T time). */
  dayTimeZone: string;
}

export const PROP_PRESETS: Array<{ id: string; label: string; rules: Omit<PropRules, 'initialBalance'> }> = [
  { id: 'phase1', label: 'Challenge – Phase 1 (5% daily / 10% max / 8% target)', rules: { maxDailyLossPct: 5, maxTotalLossPct: 10, profitTargetPct: 8, minTradingDays: 3, totalLossType: 'static', dailyFromDayStart: true, dayTimeZone: 'Europe/Athens' } },
  { id: 'phase2', label: 'Challenge – Phase 2 (5% daily / 10% max / 5% target)', rules: { maxDailyLossPct: 5, maxTotalLossPct: 10, profitTargetPct: 5, minTradingDays: 3, totalLossType: 'static', dailyFromDayStart: true, dayTimeZone: 'Europe/Athens' } },
  { id: 'funded', label: 'Funded (5% daily / 10% max, no target)', rules: { maxDailyLossPct: 5, maxTotalLossPct: 10, profitTargetPct: 0, minTradingDays: 0, totalLossType: 'static', dailyFromDayStart: true, dayTimeZone: 'Europe/Athens' } },
];

export type RuleLevel = 'ok' | 'warning' | 'breached';

export interface RuleGauge {
  level: RuleLevel;
  /** Fraction of the allowance already used, 0–1+ (1 = limit reached). */
  used: number;
  limit: number; // currency loss allowed
  remaining: number; // currency left before the limit (never below 0)
}

export interface PropStatus {
  balance: number; // initial + realised net
  equity: number; // balance + floating
  dayStartBalance: number;
  todayDate: string;
  todayNet: number; // realised today + floating
  daily: RuleGauge;
  total: RuleGauge & { floor: number };
  target: { enabled: boolean; targetAmount: number; profit: number; progress: number; reached: boolean };
  tradingDays: { count: number; required: number; met: boolean };
  /** Overall verdict: breached anywhere → breached; any warning → warning; else ok. */
  level: RuleLevel;
  /** True when all pass criteria are satisfied (target reached and min days met, no breach). */
  passed: boolean;
}

const WARN_AT = 0.7;
const r2 = (n: number) => Math.round(n * 100) / 100;

function gauge(lossUsed: number, limit: number): RuleGauge {
  const used = limit > 0 ? Math.max(0, lossUsed) / limit : 0;
  const level: RuleLevel = used >= 1 ? 'breached' : used >= WARN_AT ? 'warning' : 'ok';
  return { level, used, limit: r2(limit), remaining: r2(Math.max(0, limit - Math.max(0, lossUsed))) };
}

export function evaluatePropRules(
  trades: ClosedTrade[],
  rules: PropRules,
  opts: { floating?: number; now?: Date; currentBalance?: number } = {},
): PropStatus {
  const floating = opts.floating ?? 0;
  const tz = rules.dayTimeZone || 'UTC';
  const today = zonedParts((opts.now ?? new Date()).toISOString(), tz).date;
  const sorted = [...trades].sort((a, b) => a.closeTimeUtc.localeCompare(b.closeTimeUtc));

  let balance = rules.initialBalance;
  let peak = balance;
  let dayStart = balance;
  let todayRealised = 0;
  const days = new Set<string>();
  for (const t of sorted) {
    const d = zonedParts(t.closeTimeUtc, tz).date;
    days.add(d);
    balance += t.netProfit;
    if (d === today) todayRealised += t.netProfit;
    peak = Math.max(peak, balance);
  }
  // Anchor to the broker-reported balance when given (covers deposits/withdrawals and any history gaps).
  const shift = opts.currentBalance != null && Number.isFinite(opts.currentBalance) ? opts.currentBalance - balance : 0;
  balance += shift;
  peak = Math.max(peak + shift, balance);
  // Start-of-day balance = balance before any of today's trades.
  dayStart = r2(balance - todayRealised);
  balance = r2(balance);
  const equity = r2(balance + floating);
  const todayNet = r2(todayRealised + floating);

  const dailyBase = rules.dailyFromDayStart ? dayStart : rules.initialBalance;
  const daily = gauge(-todayNet, (dailyBase * rules.maxDailyLossPct) / 100);

  const floor = rules.totalLossType === 'trailing'
    ? r2(Math.max(peak, equity) - (rules.initialBalance * rules.maxTotalLossPct) / 100)
    : r2(rules.initialBalance * (1 - rules.maxTotalLossPct / 100));
  const totalLimit = (rules.initialBalance * rules.maxTotalLossPct) / 100;
  const lowestRef = rules.totalLossType === 'trailing' ? Math.max(peak, equity) : rules.initialBalance;
  const total = { ...gauge(lowestRef - equity, totalLimit), floor };

  const targetAmount = r2((rules.initialBalance * rules.profitTargetPct) / 100);
  const profit = r2(balance - rules.initialBalance);
  const enabled = rules.profitTargetPct > 0;
  const target = {
    enabled,
    targetAmount,
    profit,
    progress: enabled && targetAmount > 0 ? Math.max(0, profit) / targetAmount : 0,
    reached: enabled && profit >= targetAmount,
  };
  const tradingDays = { count: days.size, required: rules.minTradingDays, met: days.size >= rules.minTradingDays };

  const levels = [daily.level, total.level];
  const level: RuleLevel = levels.includes('breached') ? 'breached' : levels.includes('warning') ? 'warning' : 'ok';
  const passed = level !== 'breached' && enabled && target.reached && tradingDays.met;
  return { balance, equity, dayStartBalance: dayStart, todayDate: today, todayNet, daily, total, target, tradingDays, level, passed };
}
