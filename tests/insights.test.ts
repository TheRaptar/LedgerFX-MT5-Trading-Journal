import assert from 'node:assert/strict';
import type { ClosedTrade } from '../src/shared/types.ts';
import {
  dailyPnl, dataFreshness, dayStats, holdingTimeByOutcome, journalCompleteness, periodSnapshot, rHistogram,
  rollingWinRate, sideSplit, streaks, weekdayHourHeatmap, zonedParts,
} from '../src/shared/insights.ts';

let passed = 0;
function ok(name: string, fn: () => void) { fn(); passed++; console.log(`  ok  ${name}`); }

function trade(over: Partial<ClosedTrade> & { n: number }): ClosedTrade {
  const net = over.netProfit ?? 0;
  return {
    key: `a:${over.n}`, accountId: 'a', accountName: 'A', accountCurrency: 'USD', positionId: over.n,
    symbol: 'EURUSD', direction: 'BUY', totalVolume: 0.1, weightedEntryPrice: 1, weightedExitPrice: 1,
    openTimeUtc: '2026-11-23T08:00:00Z', closeTimeUtc: '2026-11-23T09:00:00Z',
    openServerTimeRaw: '', openServerTzLabel: '', closeServerTimeRaw: '', closeServerTzLabel: '',
    durationMinutes: 60, grossProfit: net, commission: 0, swap: 0, netProfit: net, sl: null, tp: null,
    isPartial: false, entryFillsCount: 1, exitFillsCount: 1, deals: [], session: 'London', journal: null,
    initialRiskCurrency: null, rMultiple: null, outcome: net > 0 ? 'win' : net < 0 ? 'loss' : 'breakeven',
    ...over,
  } as ClosedTrade;
}

ok('zonedParts respects the time zone and Monday-first weekdays', () => {
  const p = zonedParts('2026-11-28T20:30:00Z', 'Asia/Calcutta'); // Sun 02:00 IST
  assert.deepEqual(p, { date: '2026-11-29', weekday: 6, hour: 2 });
  assert.equal(zonedParts('2026-11-23T00:00:00Z', 'UTC').weekday, 0); // Monday
  assert.equal(zonedParts('2026-11-23T00:00:00Z', 'Bad/Zone').date, '2026-11-23'); // falls back
});
ok('dailyPnl groups by close day and sorts', () => {
  const rows = dailyPnl([
    trade({ n: 1, netProfit: 100, closeTimeUtc: '2026-11-24T10:00:00Z' }),
    trade({ n: 2, netProfit: -40, closeTimeUtc: '2026-11-23T10:00:00Z' }),
    trade({ n: 3, netProfit: 10, closeTimeUtc: '2026-11-24T12:00:00Z' }),
  ], 'UTC');
  assert.deepEqual(rows.map((r) => [r.date, r.net, r.trades]), [['2026-11-23', -40, 1], ['2026-11-24', 110, 2]]);
});
ok('dayStats finds best/worst and winning-day rate', () => {
  const s = dayStats([
    { date: 'd1', net: 50, trades: 1, wins: 1, losses: 0 },
    { date: 'd2', net: -20, trades: 1, wins: 0, losses: 1 },
    { date: 'd3', net: 10, trades: 1, wins: 1, losses: 0 },
  ]);
  assert.equal(s.bestDay?.date, 'd1'); assert.equal(s.worstDay?.date, 'd2');
  assert.equal(s.winningDayPct, 66.67); assert.equal(s.avgDay, 13.33);
  assert.equal(dayStats([]).bestDay, null);
});
ok('streaks ignore break-evens and track the current run', () => {
  const t = [1, 1, -1, 0, -1, -1, 1].map((v, i) =>
    trade({ n: i, netProfit: v, closeTimeUtc: `2026-11-2${i + 1}T10:00:00Z` }));
  const s = streaks(t);
  assert.equal(s.maxWinStreak, 2); assert.equal(s.maxLossStreak, 3);
  assert.equal(s.currentType, 'win'); assert.equal(s.currentLength, 1);
  assert.equal(streaks([]).currentType, 'none');
});
ok('rollingWinRate uses a sliding window', () => {
  const t = Array.from({ length: 30 }, (_, i) =>
    trade({ n: i, netProfit: i < 10 ? 1 : -1, closeTimeUtc: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z`.replace('2026-10', i < 28 ? '2026-10' : '2026-11') }));
  const pts = rollingWinRate(t, 20, 'UTC');
  assert.equal(pts[0].index, 5);
  assert.ok(pts[pts.length - 1].winRatePct < pts[9].winRatePct);
  assert.ok(pts.every((p) => p.winRatePct >= 0 && p.winRatePct <= 100));
});
ok('rHistogram buckets and skips trades without R', () => {
  const h = rHistogram([
    trade({ n: 1, rMultiple: -3.5 }), trade({ n: 2, rMultiple: -0.5 }), trade({ n: 3, rMultiple: 1 }),
    trade({ n: 4, rMultiple: 5 }), trade({ n: 5, rMultiple: null }),
  ]);
  assert.equal(h.sampleSize, 4);
  assert.deepEqual(h.buckets.map((b) => b.count), [1, 0, 0, 1, 0, 1, 0, 1]);
});
ok('sideSplit and holdingTimeByOutcome', () => {
  const t = [
    trade({ n: 1, netProfit: 30, direction: 'BUY', durationMinutes: 100 }),
    trade({ n: 2, netProfit: -10, direction: 'SELL', durationMinutes: 20 }),
    trade({ n: 3, netProfit: 10, direction: 'BUY', durationMinutes: 50 }),
  ];
  const [buy, sell] = sideSplit(t);
  assert.deepEqual([buy.trades, buy.net, buy.winRatePct], [2, 40, 100]);
  assert.deepEqual([sell.trades, sell.winRatePct], [1, 0]);
  assert.deepEqual(holdingTimeByOutcome(t), { winnersMin: 75, losersMin: 20 });
});
ok('weekdayHourHeatmap aggregates by open time', () => {
  const cells = weekdayHourHeatmap([
    trade({ n: 1, netProfit: 20, openTimeUtc: '2026-11-23T08:10:00Z' }),
    trade({ n: 2, netProfit: -5, openTimeUtc: '2026-11-30T08:50:00Z' }),
  ], 'UTC');
  assert.equal(cells.length, 1);
  assert.deepEqual([cells[0].weekday, cells[0].hour, cells[0].net, cells[0].trades, cells[0].winRatePct], [0, 8, 15, 2, 50]);
});
ok('periodSnapshot sums only the requested range', () => {
  const t = [
    trade({ n: 1, netProfit: 10, closeTimeUtc: '2026-11-23T10:00:00Z' }),
    trade({ n: 2, netProfit: -4, closeTimeUtc: '2026-11-25T10:00:00Z' }),
    trade({ n: 3, netProfit: 99, closeTimeUtc: '2026-12-01T10:00:00Z' }),
  ];
  assert.deepEqual(periodSnapshot(t, 'UTC', '2026-11-23', '2026-11-29'), { net: 6, trades: 2, winRatePct: 50 });
});
ok('journalCompleteness counts annotated trades', () => {
  const j = journalCompleteness([
    trade({ n: 1, journal: { strategy: 'Breakout', notes: 'x', rationale: '' } as never, initialRiskCurrency: 20, riskSource: 'manual' }),
    trade({ n: 2 }),
  ]);
  assert.deepEqual([j.total, j.withStrategy, j.withNotes, j.withRisk, j.completenessPct], [2, 1, 1, 1, 50]);
  assert.equal(journalCompleteness([]).completenessPct, 0);
});
ok('dataFreshness levels', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  assert.equal(dataFreshness(null, now).level, 'never');
  assert.deepEqual(dataFreshness('2026-11-28T11:30:00Z', now), { level: 'live', label: '30m ago' });
  assert.equal(dataFreshness('2026-11-27T12:00:00Z', now).level, 'recent');
  assert.equal(dataFreshness('2026-11-20T12:00:00Z', now).level, 'stale');
  assert.equal(dataFreshness('not a date', now).level, 'never');
});
console.log(`\nPASS: ${passed} insight tests`);
