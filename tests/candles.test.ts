/** Candle ingest / query / drawings tests. Synthetic fixtures only. Run: npx tsx tests/candles.test.ts */
import assert from 'node:assert/strict';
import { insertAccountRow } from '../server/db.ts';
import { openDatabase } from '../server/dbNode.ts';
import { candleCoverage, getDrawings, ingestCandles, putDrawings, queryCandles, serverEpochToUtcSeconds } from '../server/candles.ts';
import { MT5_EET_US_DST_ZONE } from '../src/shared/timeUtils.ts';
import type { MT5Account } from '../src/shared/types.ts';

const mk = (id: string, label = 'GMT+2'): MT5Account => ({
  id, friendlyName: id, accountLogin: '1', brokerName: 'T', brokerServer: 'T', environment: 'demo', accountMode: 'hedging',
  currency: 'USD', leverage: 100, serverTimeZone: MT5_EET_US_DST_ZONE, serverUtcOffsetLabel: label, connectionType: 'collector', hasCredentials: false,
  initialBalance: 0, balance: 0, equity: 0, lastSyncUtc: null, highestDealTicket: 0, earliestAvailableUtc: null, expectedStartUtc: null,
  syncNotice: null, integrityWarnings: [], createdAtUtc: new Date().toISOString(),
});
const db = openDatabase(':memory:');
insertAccountRow(db, mk('a1'), null);
const acct = { id: 'a1', server_time_zone: MT5_EET_US_DST_ZONE, server_utc_offset_label: 'GMT+2' };
// broker wall clock 2026-01-05 10:00 (GMT+2) encoded as epoch => real UTC 08:00
const wall = Date.UTC(2026, 0, 5, 10, 0) / 1000;
const utc = Date.UTC(2026, 0, 5, 8, 0) / 1000;
assert.equal(serverEpochToUtcSeconds(wall, MT5_EET_US_DST_ZONE, 'GMT+2'), utc);

const r = ingestCandles(db, acct, { symbol: 'EURUSD', tf: 'M1', candles: [[wall, 1.1, 1.2, 1.0, 1.15, 5], [wall + 60, 1.15, 1.3, 1.1, 1.2, 7]] });
assert.ok(r.ok && r.result.stored === 2 && r.result.rejected === 0);
// idempotent re-send
ingestCandles(db, acct, { symbol: 'EURUSD', tf: 'M1', candles: [[wall, 1.1, 1.2, 1.0, 1.15, 5]] });
const q = queryCandles(db, { accountId: 'a1', symbol: 'EURUSD', tf: 'M1', from: utc - 3600, to: utc + 3600 });
assert.ok(!('error' in q));
if (!('error' in q)) { assert.equal(q.candles.length, 2); assert.equal(q.candles[0][0], utc); assert.equal(q.candles[0][5], 5); }

// bad bars rejected, never repaired
const bad = ingestCandles(db, acct, { symbol: 'EURUSD', tf: 'M1', candles: [[wall + 120, 1, 0.5, 2, 1, 1], [wall + 180, -1, 1, 1, 1, 1], [wall + 240, NaN, 1, 1, 1, 1]] });
assert.ok(bad.ok && bad.result.stored === 0 && bad.result.rejected === 3);
assert.equal(ingestCandles(db, acct, { symbol: '../x', tf: 'M1', candles: [] }).ok, false);
assert.equal(ingestCandles(db, acct, { symbol: 'EURUSD', tf: 'M5', candles: [] }).ok, false);

const cov = candleCoverage(db);
assert.equal(cov.length, 1);
assert.equal(cov[0].count, 2);
assert.ok('error' in queryCandles(db, { accountId: 'nope', symbol: 'EURUSD', tf: 'M1', from: 0, to: 1 }));

// drawings
assert.deepEqual(getDrawings(db, 'EURUSD'), []);
assert.ok(putDrawings(db, 'EURUSD', [{ id: 'd1', type: 'hline', points: [{ t: utc, p: 1.1 }] }]).ok);
assert.equal(getDrawings(db, 'EURUSD').length, 1);
assert.equal(putDrawings(db, 'EURUSD', 'x').ok, false);
assert.equal(putDrawings(db, 'EURUSD', new Array(301).fill({})).ok, false);
assert.ok(putDrawings(db, 'EURUSD', []).ok);
assert.deepEqual(getDrawings(db, 'EURUSD'), []);

// per-user isolation: a second user's database has none of this
const other = openDatabase(':memory:');
assert.equal(candleCoverage(other).length, 0);
assert.deepEqual(getDrawings(other, 'EURUSD'), []);
console.log('candles tests passed');
