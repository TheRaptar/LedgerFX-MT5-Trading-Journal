import assert from 'node:assert/strict';
import {
  addDaysIso, isoWeekNumber, mondayOf, monthBounds, todayIso, weekBounds, weekLabel, yearBounds,
} from '../src/shared/dateUtils.ts';

let passed = 0;
function ok(name: string, fn: () => void) { fn(); passed++; console.log(`  ok  ${name}`); }

ok('todayIso follows the requested time zone', () => {
  const instant = new Date('2026-11-28T20:00:00Z');
  assert.equal(todayIso('UTC', instant), '2026-11-28');
  assert.equal(todayIso('Asia/Calcutta', instant), '2026-11-29'); // already past midnight in India
  assert.equal(todayIso('America/New_York', instant), '2026-11-28');
});
ok('invalid zone falls back to UTC date', () => {
  assert.equal(todayIso('Not/AZone', new Date('2026-01-02T03:00:00Z')), '2026-01-02');
});
ok('addDaysIso crosses month and year boundaries', () => {
  assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysIso('2026-03-01', -1), '2026-02-28');
});
ok('weeks run Monday to Sunday', () => {
  assert.equal(mondayOf('2026-11-28'), '2026-11-23'); // Saturday
  assert.equal(mondayOf('2026-11-23'), '2026-11-23');
  assert.deepEqual(weekBounds('2026-11-29'), { from: '2026-11-23', to: '2026-11-29' }); // Sunday
});
ok('month and year bounds, including leap years', () => {
  assert.deepEqual(monthBounds('2028-02-10'), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(monthBounds('2026-11-28'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(yearBounds('2026-06-15'), { from: '2026-01-01', to: '2026-12-31' });
});
ok('ISO week numbers match the standard', () => {
  assert.equal(isoWeekNumber('2026-01-01'), 1);
  assert.equal(isoWeekNumber('2026-11-23'), 48);
  assert.equal(isoWeekNumber('2027-01-01'), 53); // belongs to 2026-W53
  assert.equal(isoWeekNumber('2024-12-30'), 1);
});
ok('weekLabel formats a Monday-Sunday range', () => {
  assert.equal(weekLabel('2026-11-23', '2026-11-29'), 'Week 48 (23–29 Nov 2026)');
  assert.equal(weekLabel('2026-11-30', '2026-12-06'), 'Week 49 (30 Nov–6 Dec 2026)');
});
console.log(`\nPASS: ${passed} date helper tests`);
