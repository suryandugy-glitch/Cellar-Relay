import test from 'node:test';
import assert from 'node:assert/strict';

import { MemoryStorageAdapter, STORES } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { SUBMISSION_STATES } from '../public/relay/relay-state-machine.js';
import { scanSensitiveLeaks, redactSensitiveText } from '../public/relay/relay-ai.js';
import { createRateLimiter, MemoryRelayStore, SupabaseRelayStore } from '../server/relay-store.mjs';

test('MemoryStorageAdapter.putMany and deleteMany operate atomically in batch', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  await storage.putMany(STORES.drafts, [
    { id: 'd1', body: 'one' },
    { id: 'd2', body: 'two' },
    { id: 'd3', body: 'three' },
  ]);
  assert.equal((await storage.getAll(STORES.drafts)).length, 3);
  const removed = await storage.deleteMany(STORES.drafts, ['d1', 'd3', 'missing']);
  assert.equal(removed, 2);
  assert.deepEqual((await storage.getAll(STORES.drafts)).map(d => d.id), ['d2']);
});

test('DraftManager.getVersionDiff is exact on duplicate lines (LCS) and fast O(n) on 4,000-line drafts', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  // Duplicate-line accuracy check
  await drafts.saveDraft({ formId: 'dup', draftId: 'draft:dup', fields: { body: 'a\na\nb\nc' }, explicit: true });
  await drafts.saveDraft({ formId: 'dup', draftId: 'draft:dup', fields: { body: 'a\nb\nd\nc' }, explicit: true });
  const smallDiff = await drafts.getVersionDiff('draft:dup', 0);
  assert.equal(smallDiff.unchanged, 3);
  assert.equal(smallDiff.removed, 1);
  assert.equal(smallDiff.added, 1);

  // Large 4,000-line draft performance check (previously O(n^2) with nested .filter())
  const baseLines = Array.from({ length: 4000 }, (_, i) => `line-${i % 250}`);
  const editedLines = [...baseLines];
  editedLines[100] = 'CHANGED-100';
  editedLines[2000] = 'CHANGED-2000';
  editedLines.push('EXTRA-LINE');
  await drafts.saveDraft({ formId: 'big', draftId: 'draft:big', fields: { body: baseLines.join('\n') }, explicit: true });
  await drafts.saveDraft({ formId: 'big', draftId: 'draft:big', fields: { body: editedLines.join('\n') }, explicit: true });

  const t0 = performance.now();
  const bigDiff = await drafts.getVersionDiff('draft:big', 0);
  const elapsedMs = performance.now() - t0;
  assert.equal(bigDiff.unchanged, 3998);
  assert.equal(bigDiff.removed, 2);
  assert.equal(bigDiff.added, 3);
  assert.ok(elapsedMs < 500, `Expected linear-time diff under 500ms, got ${elapsedMs.toFixed(1)}ms`);
});

test('DraftManager.pruneExpired never deletes explicitly pinned drafts', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage, { retentionDays: 7, maxDrafts: 1 });

  const pinned = await drafts.saveDraft({ formId: 'pin', draftId: 'draft:pinned', fields: { body: 'Keep forever' }, pinned: true, explicit: true });
  await drafts.saveDraft({ formId: 'old', draftId: 'draft:old', fields: { body: 'Expire me' }, pinned: false, explicit: true });

  const removed = await drafts.pruneExpired(Date.parse(pinned.updatedAt) + 30 * 86400000);
  assert.equal(removed, 1);
  assert.ok(await drafts.getDraft('draft:pinned'), 'Pinned draft must survive pruneExpired');
  assert.equal(await drafts.getDraft('draft:old'), null);
});

test('QueueManager.flushQueue respects nextRetryAt backoff, prevents head-of-line blocking, and runs concurrently', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  let active = 0;
  let maxConcurrent = 0;
  const hitOrder = [];

  const queue = new QueueManager(storage, {
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      hitOrder.push(body.payload.label);
      active++;
      if (active > maxConcurrent) maxConcurrent = active;
      await new Promise(r => setTimeout(r, 40));
      active--;
      return {
        ok: true,
        status: 201,
        headers: { get: () => null },
        json: async () => ({ ok: true, receiptId: `r_${body.payload.label}` }),
      };
    },
  });

  // Enqueue 1 future RETRY_WAIT item (must be skipped unless force=true)
  const { record: waiting } = await queue.enqueue({ formId: 'q', payload: { label: 'future-wait' }, safeToRetry: true, skipDuplicateGuard: true });
  await storage.put(STORES.queue, {
    ...waiting,
    status: SUBMISSION_STATES.RETRY_WAIT,
    nextRetryAt: new Date(Date.now() + 60_000).toISOString(),
  });

  // Enqueue 3 normal items + 1 high-priority item
  await queue.enqueue({ formId: 'q', payload: { label: 'n1' }, priority: 'normal', safeToRetry: true, skipDuplicateGuard: true });
  await queue.enqueue({ formId: 'q', payload: { label: 'n2' }, priority: 'normal', safeToRetry: true, skipDuplicateGuard: true });
  await queue.enqueue({ formId: 'q', payload: { label: 'n3' }, priority: 'normal', safeToRetry: true, skipDuplicateGuard: true });
  await queue.enqueue({ formId: 'q', payload: { label: 'h1' }, priority: 'high', safeToRetry: true, skipDuplicateGuard: true });

  const processed = await queue.flushQueue({ onlySafe: true, concurrency: 3 });
  assert.equal(processed.length, 4, 'Must skip future RETRY_WAIT item');
  assert.equal(hitOrder[0], 'h1', 'High-priority tier must dispatch before normal tier');
  assert.ok(maxConcurrent >= 2, `Expected concurrent dispatch within normal tier, got maxConcurrent=${maxConcurrent}`);
  assert.ok(!hitOrder.includes('future-wait'), 'Future RETRY_WAIT must not be retried early');

  // force=true overrides nextRetryAt wait
  const forced = await queue.flushQueue({ onlySafe: true, force: true });
  assert.equal(forced.length, 1);
  assert.equal(forced[0].payload.label, 'future-wait');

  queue.destroy();
});

test('scanSensitiveLeaks and redactSensitiveText avoid ReDoS and validate Luhn checksums', () => {
  // Long non-card digit string must finish immediately (no ReDoS) and NOT trigger card-number false positive
  const longDigits = '1'.repeat(60) + ' ' + '2'.repeat(60);
  const t0 = performance.now();
  const nonCardScan = scanSensitiveLeaks(longDigits);
  assert.ok(performance.now() - t0 < 50, 'Leak scan must run in linear time');
  assert.equal(nonCardScan.findings.some(f => f.kind === 'card-number'), false);

  // Real Luhn-valid test card (standard Visa test number 4111...) MUST still be flagged and redacted
  const fakeTimestamp = '2026123121022512'; // 16 digits, fails Luhn
  assert.equal(redactSensitiveText(`ts=${fakeTimestamp}`).redactions, 0);

  const luhnCard = '4111 1111 1111 1111';
  assert.equal(scanSensitiveLeaks(`card: ${luhnCard}`).safe, false);
  const redacted = redactSensitiveText(`card: ${luhnCard}`);
  assert.equal(redacted.redactions, 1);
  assert.doesNotMatch(redacted.text, /4111/);
});

test('createRateLimiter enforces maxBuckets cap and MemoryRelayStore evicts oldest entries cleanly', async () => {
  const limiter = createRateLimiter({ maxRequests: 5, windowMs: 60000, maxBuckets: 20 });
  for (let i = 0; i < 60; i++) {
    limiter.check(`ip-${i}`, 1000 + i);
  }
  assert.ok(limiter.size() <= 20, `Expected bounded rate-limiter buckets <= 20, got ${limiter.size()}`);

  const store = new MemoryRelayStore({ records: new Map(), locks: new Set(), maxRecords: 10 });
  for (let i = 0; i < 15; i++) {
    await store.reserveAndCreate({
      idempotencyKey: `rlk_evict_000${i}`,
      payloadHash: `hash_${i}`,
      payloadSummary: {},
    });
  }
  assert.equal(store.count(), 10);
  assert.equal(await store.getByKey('rlk_evict_0000'), null, 'Oldest record should be evicted');
  assert.ok(await store.getByKey('rlk_evict_00014'), 'Newest record must remain');
});

test('SupabaseRelayStore.reserveAndCreate uses single-POST fast path and resolves 409 conflict/replay', async () => {
  const calls = [];
  let mode = 'create';
  const fakeFetch = async (url, init = {}) => {
    calls.push({ method: init.method || 'GET', url });
    if (init.method === 'POST') {
      if (mode === 'create') {
        return {
          ok: true,
          status: 201,
          json: async () => [{
            receipt_id: 'rcpt_1', operation_id: 'op_1', idempotency_key: 'rlk_sb_0001',
            application_id: 'app', form_id: 'f', payload_hash: 'h1', accepted_at: new Date().toISOString(), status: 'DELIVERED',
          }],
        };
      }
      return { ok: false, status: 409, json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => [{
        receipt_id: 'rcpt_1', operation_id: 'op_1', idempotency_key: 'rlk_sb_0001',
        application_id: 'app', form_id: 'f', payload_hash: 'h1', accepted_at: new Date().toISOString(), status: 'DELIVERED',
      }],
    };
  };

  const sb = new SupabaseRelayStore({ url: 'https://example.supabase.co', serviceRoleKey: 'test-key', fetchImpl: fakeFetch });

  // Brand-new key -> 1 single POST call (zero wasted GET round-trip)
  const created = await sb.reserveAndCreate({ idempotencyKey: 'rlk_sb_0001', payloadHash: 'h1', payloadSummary: {} });
  assert.equal(created.outcome, 'created');
  assert.deepEqual(calls.map(c => c.method), ['POST']);

  // Duplicate key with same hash -> POST 409 then single GET -> replay
  calls.length = 0;
  mode = 'conflict';
  const replay = await sb.reserveAndCreate({ idempotencyKey: 'rlk_sb_0001', payloadHash: 'h1', payloadSummary: {} });
  assert.equal(replay.outcome, 'replay');
  assert.deepEqual(calls.map(c => c.method), ['POST', 'GET']);

  // Duplicate key with different hash -> conflict
  const conflict = await sb.reserveAndCreate({ idempotencyKey: 'rlk_sb_0001', payloadHash: 'h2', payloadSummary: {} });
  assert.equal(conflict.outcome, 'conflict');
});
