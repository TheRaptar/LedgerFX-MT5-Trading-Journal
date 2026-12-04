/** Trade reflection model, journal persistence/migration, forced wake and drawing summary. Run: npx tsx tests/reflection.test.ts */
import assert from 'node:assert/strict';
import { initializeDatabase, insertAccountRow, loadBootstrapPayload, upsertTradeJournal } from '../server/db.ts';
import { openDatabase } from '../server/dbNode.ts';
import { drawingSummary, putDrawings } from '../server/candles.ts';
import { wakeWorker } from '../server/wake.ts';
import { pendingTrades, recentUnanswered, reflectionProgress, REFLECTION_QUESTIONS } from '../src/shared/reflection.ts';
import { MT5_EET_US_DST_ZONE } from '../src/shared/timeUtils.ts';
import type { ClosedTrade, MT5Account, TradeJournalEntry } from '../src/shared/types.ts';

let n = 0;
const ok = (name: string) => { console.log(`  ok  ${name}`); n++; };

// ---- helpers ----
const base = { accountId: 'a1', positionId: 1, strategy: '', tags: [], initialRiskCurrency: null, manualSlOverride: null, manualEntryOverride: null,
  outcomeOverride: 'auto', rationale: '', emotions: '', mistakes: '', notes: '', sessionOverride: '', updatedAtUtc: '2026-01-01T00:00:00Z' } as unknown as TradeJournalEntry;
assert.equal(REFLECTION_QUESTIONS.length, 7);
assert.equal(reflectionProgress(undefined).status, 'pending');
assert.equal(reflectionProgress({ ...base, rationale: 'x' }).status, 'partial');
const full = { ...base, strategy: 'Breakout', rationale: 'a', entryConfirmation: 'b', followedPlan: 'yes', emotions: 'calm', lessonsLearned: 'c', mistakes: 'd' } as TradeJournalEntry;
assert.equal(reflectionProgress(full).status, 'complete');
assert.equal(reflectionProgress({ ...base, reflectionDismissed: true }).status, 'skipped');
assert.equal(reflectionProgress({ ...base, rationale: 'x', reflectionDismissed: true }).status, 'partial');
ok('reflection progress: pending, partial, complete, skipped');

const now = Date.parse('2026-06-30T12:00:00Z');
const t = (key: string, close: string, journal?: TradeJournalEntry) => ({ key, closeTimeUtc: close, journal }) as unknown as ClosedTrade;
const trades = [t('old', '2026-01-01T00:00:00Z'), t('new1', '2026-06-29T00:00:00Z'), t('new2', '2026-06-30T00:00:00Z'), t('done', '2026-06-30T01:00:00Z', full), t('part', '2026-06-29T10:00:00Z', { ...base, rationale: 'x' })];
assert.deepEqual(pendingTrades(trades).map((x) => x.key), ['new2', 'part', 'new1', 'old']);
assert.deepEqual(recentUnanswered(trades, now).map((x) => x.key), ['new2', 'new1']);
ok('pending list newest-first; auto prompt only for recent unanswered trades');

// ---- persistence ----
const acct = { id: 'a1', friendlyName: 'A', accountLogin: '1', brokerName: 'T', brokerServer: 'T', environment: 'demo', accountMode: 'hedging', currency: 'USD', leverage: 100,
  serverTimeZone: MT5_EET_US_DST_ZONE, serverUtcOffsetLabel: 'GMT+2', connectionType: 'collector', hasCredentials: false, initialBalance: 0, balance: 0, equity: 0,
  lastSyncUtc: null, highestDealTicket: 0, earliestAvailableUtc: null, expectedStartUtc: null, syncNotice: null, integrityWarnings: [], createdAtUtc: new Date().toISOString() } as MT5Account;
const db = openDatabase(':memory:');
initializeDatabase(db);
insertAccountRow(db, acct, null);
upsertTradeJournal(db, { ...full, accountId: 'a1', positionId: 7 });
const back = loadBootstrapPayload(db).journals.find((j) => j.positionId === 7)!;
assert.equal(back.entryConfirmation, 'b');
assert.equal(back.followedPlan, 'yes');
assert.equal(back.lessonsLearned, 'c');
assert.equal(back.reflectionDismissed, false);
upsertTradeJournal(db, { ...base, accountId: 'a1', positionId: 8, reflectionDismissed: true, followedPlan: 'bogus' as never });
const b2 = loadBootstrapPayload(db).journals.find((j) => j.positionId === 8)!;
assert.equal(b2.reflectionDismissed, true);
assert.equal(b2.followedPlan, '');
ok('journal answers persist per trade (all seven questions) and invalid plan value is ignored');

// ---- migration of an old-schema database ----
const old = openDatabase(':memory:');
old.exec('DROP TABLE trade_journals');
old.exec(`CREATE TABLE trade_journals (account_id TEXT NOT NULL, position_id INTEGER NOT NULL, strategy TEXT NOT NULL DEFAULT '', tags_json TEXT NOT NULL DEFAULT '[]',
  initial_risk_currency REAL, manual_sl_override REAL, manual_entry_override REAL, outcome_override TEXT NOT NULL DEFAULT 'auto', rationale TEXT NOT NULL DEFAULT '',
  emotions TEXT NOT NULL DEFAULT '', mistakes TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', session_override TEXT NOT NULL DEFAULT '',
  updated_at_utc TEXT NOT NULL, PRIMARY KEY (account_id, position_id))`);
old.prepare(`INSERT INTO trade_journals (account_id, position_id, rationale, updated_at_utc) VALUES ('a1', 5, 'kept answer', '2026-01-01T00:00:00Z')`).run();
initializeDatabase(old);
insertAccountRow(old, acct, null);
const kept = loadBootstrapPayload(old).journals.find((j) => j.positionId === 5)!;
assert.equal(kept.rationale, 'kept answer');
assert.equal(kept.entryConfirmation, '');
upsertTradeJournal(old, { ...full, accountId: 'a1', positionId: 5 });
assert.equal(loadBootstrapPayload(old).journals.find((j) => j.positionId === 5)!.lessonsLearned, 'c');
ok('existing database is migrated without losing earlier journal answers');

// ---- drawing summary ----
assert.deepEqual(drawingSummary(db), []);
const put = putDrawings(db, 'EURUSD', [{ id: 'd1', kind: 'hline', points: [{ t: 1, p: 1.1 }] }]);
assert.ok(put.ok);
const sum = drawingSummary(db);
assert.equal(sum.length, 1);
assert.equal(sum[0].symbol, 'EURUSD');
assert.equal(sum[0].count, 1);
ok('saved-drawing summary lists instruments with counts');

// ---- forced wake ----
for (const k of ['WORKER_WAKE_URL', 'GH_DISPATCH_TOKEN', 'GH_REPO']) delete process.env[k];
assert.equal(await wakeWorker(false, true), 'not_configured');
const realFetch = globalThis.fetch;
let calls = 0;
globalThis.fetch = (async () => { calls++; return new Response(null, { status: 204 }); }) as typeof fetch;
process.env.GH_DISPATCH_TOKEN = 'x'; process.env.GH_REPO = 'o/r';
assert.equal(await wakeWorker(false, true), 'dispatched');
assert.equal(await wakeWorker(false, false), 'throttled');
assert.equal(await wakeWorker(false, true), 'dispatched');
assert.equal(calls, 2);
globalThis.fetch = realFetch;
ok('wake: reports not_configured, dispatches on demand, throttles unforced calls');

console.log(`${n} reflection tests passed`);
