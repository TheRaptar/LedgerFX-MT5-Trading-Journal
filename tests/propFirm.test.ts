import assert from 'node:assert/strict';
import type { ClosedTrade } from '../src/shared/types.ts';
import { evaluatePropRules, type PropRules } from '../src/shared/propFirm.ts';

let passed = 0;
function ok(name: string, fn: () => void) { fn(); passed++; console.log(`  ok  ${name}`); }
function t(n: number, net: number, close: string): ClosedTrade {
  return { key: `a:${n}`, accountId: 'a', positionId: n, netProfit: net, closeTimeUtc: close } as ClosedTrade;
}
const rules: PropRules = {
  initialBalance: 10000, maxDailyLossPct: 5, maxTotalLossPct: 10, profitTargetPct: 8, minTradingDays: 3,
  totalLossType: 'static', dailyFromDayStart: true, dayTimeZone: 'UTC',
};
const now = new Date('2026-11-25T12:00:00Z');

ok('no trades is a clean slate', () => {
  const s = evaluatePropRules([], rules, { now });
  assert.equal(s.level, 'ok'); assert.equal(s.balance, 10000); assert.equal(s.daily.limit, 500); assert.equal(s.total.floor, 9000);
  assert.equal(s.passed, false);
});
ok('daily loss counts only today and uses start-of-day balance', () => {
  const s = evaluatePropRules([t(1, 1000, '2026-11-24T10:00:00Z'), t(2, -420, '2026-11-25T09:00:00Z')], rules, { now });
  assert.equal(s.dayStartBalance, 11000);
  assert.equal(s.daily.limit, 550);
  assert.equal(s.daily.remaining, 130);
  assert.equal(s.daily.level, 'warning'); // 420/550 = 76%
});
ok('floating loss pushes the daily limit to breached', () => {
  const s = evaluatePropRules([t(1, -300, '2026-11-25T09:00:00Z')], rules, { now, floating: -250 });
  assert.equal(s.daily.level, 'breached'); assert.equal(s.level, 'breached'); assert.equal(s.todayNet, -550);
});
ok('yesterday loss does not hit today daily limit but counts toward max loss', () => {
  const s = evaluatePropRules([t(1, -950, '2026-11-24T10:00:00Z')], rules, { now });
  assert.equal(s.daily.used, 0); assert.equal(s.total.level, 'warning'); assert.equal(s.total.remaining, 50);
});
ok('static max loss breach at the floor', () => {
  const s = evaluatePropRules([t(1, -1000, '2026-11-24T10:00:00Z')], rules, { now });
  assert.equal(s.total.level, 'breached'); assert.equal(s.total.remaining, 0);
});
ok('trailing floor follows the peak', () => {
  const s = evaluatePropRules([t(1, 1500, '2026-11-23T10:00:00Z'), t(2, -600, '2026-11-24T10:00:00Z')], { ...rules, totalLossType: 'trailing' }, { now });
  assert.equal(s.total.floor, 10500); // peak 11500 - 1000
  assert.equal(s.total.used, 0.6);
});
ok('pass requires target, min days and no breach', () => {
  const trades = [t(1, 400, '2026-11-23T10:00:00Z'), t(2, 300, '2026-11-24T10:00:00Z'), t(3, 150, '2026-11-24T11:00:00Z')];
  assert.equal(evaluatePropRules(trades, rules, { now }).passed, false); // only 2 days, 850 >= 800 target
  const s = evaluatePropRules([...trades, t(4, 10, '2026-11-20T10:00:00Z')], rules, { now });
  assert.equal(s.tradingDays.count, 3); assert.equal(s.target.reached, true); assert.equal(s.passed, true);
});
ok('trading-day boundary follows the configured zone', () => {
  const s = evaluatePropRules([t(1, -100, '2026-11-24T22:30:00Z')], { ...rules, dayTimeZone: 'Europe/Athens' }, { now: new Date('2026-11-25T00:30:00Z') });
  assert.equal(s.todayDate, '2026-11-25'); assert.equal(s.todayNet, -100); // 22:30Z = 00:30 Athens next day
});
ok('broker-reported balance anchors the result, so the starting balance only moves the limits', () => {
  const trades = [t(1, 500, '2026-11-24T10:00:00Z')];
  const a = evaluatePropRules(trades, rules, { now, currentBalance: 10700 }); // 200 deposit not in trades
  assert.equal(a.balance, 10700); assert.equal(a.target.profit, 700);
  const b = evaluatePropRules(trades, { ...rules, initialBalance: 20000 }, { now, currentBalance: 10700 });
  assert.equal(b.balance, 10700); assert.equal(b.total.level, 'breached'); // floor 18000
});
console.log(`${passed} prop-firm tests passed`);
