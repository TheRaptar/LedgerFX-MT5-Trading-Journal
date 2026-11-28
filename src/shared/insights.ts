// Pure, dependency-free analytics used by the dashboard and analytics views.
// Everything here works on ClosedTrade[] and an IANA display time zone, so it is unit-testable.
import type { ClosedTrade } from './types.ts';

export interface ZonedParts {
  date: string; // YYYY-MM-DD
  weekday: number; // 0 = Monday … 6 = Sunday
  hour: number; // 0–23
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        hourCycle: 'h23',
      });
    }
    formatterCache.set(timeZone, f);
  }
  return f;
}

const WEEKDAY_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export function zonedParts(isoUtc: string, timeZone: string): ZonedParts {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return { date: isoUtc.slice(0, 10), weekday: 0, hour: 0 };
  const parts = formatterFor(timeZone).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
    hour: Number(get('hour')) % 24,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- daily P&L

export interface DailyPnl {
  date: string;
  net: number;
  trades: number;
  wins: number;
  losses: number;
}

export function dailyPnl(trades: ClosedTrade[], timeZone: string): DailyPnl[] {
  const map = new Map<string, DailyPnl>();
  for (const t of trades) {
    const date = zonedParts(t.closeTimeUtc, timeZone).date;
    const row = map.get(date) ?? { date, net: 0, trades: 0, wins: 0, losses: 0 };
    row.net += t.netProfit;
    row.trades += 1;
    if (t.outcome === 'win') row.wins += 1;
    else if (t.outcome === 'loss') row.losses += 1;
    map.set(date, row);
  }
  return [...map.values()]
    .map((r) => ({ ...r, net: round2(r.net) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface DayStats {
  tradingDays: number;
  winningDays: number;
  winningDayPct: number;
  avgDay: number;
  bestDay: DailyPnl | null;
  worstDay: DailyPnl | null;
}

export function dayStats(days: DailyPnl[]): DayStats {
  if (days.length === 0) {
    return { tradingDays: 0, winningDays: 0, winningDayPct: 0, avgDay: 0, bestDay: null, worstDay: null };
  }
  let best = days[0];
  let worst = days[0];
  let sum = 0;
  let winning = 0;
  for (const d of days) {
    sum += d.net;
    if (d.net > 0) winning += 1;
    if (d.net > best.net) best = d;
    if (d.net < worst.net) worst = d;
  }
  return {
    tradingDays: days.length,
    winningDays: winning,
    winningDayPct: round2((winning / days.length) * 100),
    avgDay: round2(sum / days.length),
    bestDay: best,
    worstDay: worst,
  };
}

// ---------------------------------------------------------------- heatmap

export interface HeatCell {
  weekday: number;
  hour: number;
  net: number;
  trades: number;
  winRatePct: number;
}

/** Net P&L by weekday × hour of the trade OPEN time (when the decision was made). */
export function weekdayHourHeatmap(trades: ClosedTrade[], timeZone: string): HeatCell[] {
  const grid = new Map<number, { net: number; trades: number; wins: number }>();
  for (const t of trades) {
    const p = zonedParts(t.openTimeUtc, timeZone);
    const key = p.weekday * 24 + p.hour;
    const c = grid.get(key) ?? { net: 0, trades: 0, wins: 0 };
    c.net += t.netProfit;
    c.trades += 1;
    if (t.outcome === 'win') c.wins += 1;
    grid.set(key, c);
  }
  const cells: HeatCell[] = [];
  for (const [key, c] of grid) {
    cells.push({
      weekday: Math.floor(key / 24),
      hour: key % 24,
      net: round2(c.net),
      trades: c.trades,
      winRatePct: round2((c.wins / c.trades) * 100),
    });
  }
  return cells;
}

// ---------------------------------------------------------------- streaks

export interface StreakStats {
  currentType: 'win' | 'loss' | 'none';
  currentLength: number;
  maxWinStreak: number;
  maxLossStreak: number;
}

export function streaks(trades: ClosedTrade[]): StreakStats {
  const ordered = [...trades].sort((a, b) => a.closeTimeUtc.localeCompare(b.closeTimeUtc));
  let curType: 'win' | 'loss' | 'none' = 'none';
  let curLen = 0;
  let maxWin = 0;
  let maxLoss = 0;
  for (const t of ordered) {
    if (t.outcome === 'breakeven') continue; // break-evens neither extend nor break a streak
    if (t.outcome === curType) curLen += 1;
    else {
      curType = t.outcome;
      curLen = 1;
    }
    if (curType === 'win') maxWin = Math.max(maxWin, curLen);
    else maxLoss = Math.max(maxLoss, curLen);
  }
  return { currentType: curType, currentLength: curLen, maxWinStreak: maxWin, maxLossStreak: maxLoss };
}

// ---------------------------------------------------------------- rolling win rate

export interface RollingPoint {
  index: number; // 1-based trade number
  date: string;
  winRatePct: number;
}

export function rollingWinRate(trades: ClosedTrade[], window = 20, timeZone = 'UTC'): RollingPoint[] {
  const ordered = [...trades]
    .filter((t) => t.outcome !== 'breakeven')
    .sort((a, b) => a.closeTimeUtc.localeCompare(b.closeTimeUtc));
  const out: RollingPoint[] = [];
  let wins = 0;
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].outcome === 'win') wins += 1;
    if (i >= window && ordered[i - window].outcome === 'win') wins -= 1;
    const size = Math.min(i + 1, window);
    if (size >= Math.min(window, 5)) {
      out.push({
        index: i + 1,
        date: zonedParts(ordered[i].closeTimeUtc, timeZone).date,
        winRatePct: round2((wins / size) * 100),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- R-multiple histogram

export interface RBucket {
  label: string;
  from: number;
  to: number;
  count: number;
}

export function rHistogram(trades: ClosedTrade[]): { buckets: RBucket[]; sampleSize: number } {
  const edges = [-Infinity, -3, -2, -1, 0, 1, 2, 3, Infinity];
  const labels = ['≤ -3R', '-3 to -2R', '-2 to -1R', '-1 to 0R', '0 to 1R', '1 to 2R', '2 to 3R', '≥ 3R'];
  const buckets: RBucket[] = labels.map((label, i) => ({ label, from: edges[i], to: edges[i + 1], count: 0 }));
  let n = 0;
  for (const t of trades) {
    if (t.rMultiple === null || !Number.isFinite(t.rMultiple)) continue;
    n += 1;
    const b = buckets.find((x) => t.rMultiple! >= x.from && t.rMultiple! < x.to) ?? buckets[buckets.length - 1];
    b.count += 1;
  }
  return { buckets, sampleSize: n };
}

// ---------------------------------------------------------------- side split / holding time

export interface SideStats {
  side: 'BUY' | 'SELL';
  trades: number;
  winRatePct: number;
  net: number;
}

export function sideSplit(trades: ClosedTrade[]): SideStats[] {
  return (['BUY', 'SELL'] as const).map((side) => {
    const sub = trades.filter((t) => t.direction === side);
    const wins = sub.filter((t) => t.outcome === 'win').length;
    return {
      side,
      trades: sub.length,
      winRatePct: sub.length ? round2((wins / sub.length) * 100) : 0,
      net: round2(sub.reduce((s, t) => s + t.netProfit, 0)),
    };
  });
}

export function holdingTimeByOutcome(trades: ClosedTrade[]): { winnersMin: number; losersMin: number } {
  const avg = (arr: ClosedTrade[]) =>
    arr.length ? Math.round(arr.reduce((s, t) => s + t.durationMinutes, 0) / arr.length) : 0;
  return {
    winnersMin: avg(trades.filter((t) => t.outcome === 'win')),
    losersMin: avg(trades.filter((t) => t.outcome === 'loss')),
  };
}

// ---------------------------------------------------------------- period snapshots

export interface PeriodSnapshot {
  net: number;
  trades: number;
  winRatePct: number;
}

export function periodSnapshot(trades: ClosedTrade[], timeZone: string, fromIso: string, toIso: string): PeriodSnapshot {
  let net = 0;
  let count = 0;
  let wins = 0;
  for (const t of trades) {
    const d = zonedParts(t.closeTimeUtc, timeZone).date;
    if (d < fromIso || d > toIso) continue;
    net += t.netProfit;
    count += 1;
    if (t.outcome === 'win') wins += 1;
  }
  return { net: round2(net), trades: count, winRatePct: count ? round2((wins / count) * 100) : 0 };
}

// ---------------------------------------------------------------- journaling discipline

export interface JournalCompleteness {
  total: number;
  withStrategy: number;
  withNotes: number;
  withRisk: number;
  completenessPct: number;
}

/** How much of the trade log is actually annotated: the habit that makes a journal useful. */
export function journalCompleteness(trades: ClosedTrade[]): JournalCompleteness {
  let withStrategy = 0;
  let withNotes = 0;
  let withRisk = 0;
  for (const t of trades) {
    if (t.journal?.strategy?.trim()) withStrategy += 1;
    if ((t.journal?.notes?.trim() || t.journal?.rationale?.trim())) withNotes += 1;
    if (t.initialRiskCurrency !== null && t.riskSource !== 'heuristic') withRisk += 1;
  }
  const total = trades.length;
  const completenessPct = total ? round2(((withStrategy + withNotes) / (2 * total)) * 100) : 0;
  return { total, withStrategy, withNotes, withRisk, completenessPct };
}

// ---------------------------------------------------------------- data freshness

export type Freshness = 'live' | 'recent' | 'stale' | 'never';

export function dataFreshness(lastSyncUtc: string | null, now: Date = new Date()): { level: Freshness; label: string } {
  if (!lastSyncUtc) return { level: 'never', label: 'Never synced' };
  const ms = now.getTime() - new Date(lastSyncUtc).getTime();
  if (!Number.isFinite(ms)) return { level: 'never', label: 'Never synced' };
  const mins = Math.max(0, Math.round(ms / 60000));
  const label =
    mins < 1 ? 'Just now' : mins < 60 ? `${mins}m ago` : mins < 1440 ? `${Math.floor(mins / 60)}h ago` : `${Math.floor(mins / 1440)}d ago`;
  const level: Freshness = mins <= 240 ? 'live' : mins <= 2880 ? 'recent' : 'stale';
  return { level, label };
}
