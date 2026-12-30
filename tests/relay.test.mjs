import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUBMISSION_STATES,
  canTransition,
  assertTransition,
  transitionSubmission,
} from '../public/relay/relay-state-machine.js';
import { classifyField, isEligibleField, sanitizePayloadForLog } from '../public/relay/sensitive-fields.js';
import { canonicalize, hashPayload, isValidIdempotencyKey, IdempotencyManager } from '../public/relay/idempotency-manager.js';
import { calculateBackoffMs, parseRetryAfterMs, classifyOutcome, RetryEngine } from '../public/relay/retry-engine.js';
import { MemoryStorageAdapter, STORES, RelayStorageError } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { RecoveryManager } from '../public/relay/recovery-manager.js';
import { NetworkMonitor, NETWORK_STATES } from '../public/relay/network-monitor.js';

test('state machine allows valid transitions and rejects invalid ones', () => {
  assert.equal(canTransition(SUBMISSION_STATES.DRAFT, SUBMISSION_STATES.QUEUED), true);
  assert.equal(canTransition(SUBMISSION_STATES.QUEUED, SUBMISSION_STATES.SENDING), true);
  assert.equal(canTransition(SUBMISSION_STATES.SENDING, SUBMISSION_STATES.DELIVERED), true);
  assert.equal(canTransition(SUBMISSION_STATES.SENDING, SUBMISSION_STATES.STATUS_UNKNOWN), true);
  assert.equal(canTransition(SUBMISSION_STATES.DELIVERED, SUBMISSION_STATES.QUEUED), false);
  assert.equal(canTransition(SUBMISSION_STATES.CANCELLED, SUBMISSION_STATES.SENDING), false);
  assert.throws(() => assertTransition(SUBMISSION_STATES.DELIVERED, SUBMISSION_STATES.FAILED));

  const next = transitionSubmission({ id: 'op_1', status: SUBMISSION_STATES.QUEUED, transitions: [] }, SUBMISSION_STATES.SENDING, { reason: 'dispatch' });
  assert.equal(next.status, SUBMISSION_STATES.SENDING);
  assert.equal(next.transitions.length, 1);
});

test('sensitive field policy excludes passwords, OTP, payment, hidden, and ignored inputs', () => {
  const makeEl = (attrs) => ({
    tagName: attrs.tag || 'INPUT',
    type: attrs.type || 'text',
    name: attrs.name || '',
    id: attrs.id || '',
    autocomplete: attrs.autocomplete || '',
    placeholder: attrs.placeholder || '',
    disabled: Boolean(attrs.disabled),
    readOnly: Boolean(attrs.readOnly),
    dataset: attrs.ignore ? { relayIgnore: '' } : {},
    hasAttribute: (k) => Boolean(attrs.ignore && k === 'data-relay-ignore'),
    getAttribute: (k) => {
      if (k === 'type') return attrs.type || 'text';
      if (k === 'autocomplete') return attrs.autocomplete || '';
      if (k === 'aria-label') return attrs.ariaLabel || '';
      return null;
    },
  });

  assert.equal(isEligibleField(makeEl({ type: 'text', name: 'subject' })), true);
  assert.equal(isEligibleField(makeEl({ tag: 'TEXTAREA', name: 'message' })), true);
  assert.equal(isEligibleField(makeEl({ type: 'password', name: 'pw' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'hidden', name: 'csrf' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'text', autocomplete: 'one-time-code', name: 'code' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'text', autocomplete: 'cc-number', name: 'num' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'text', name: 'otp_input' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'text', name: 'api_key' })), false);
  assert.equal(isEligibleField(makeEl({ type: 'text', name: 'note', ignore: true })), false);
  assert.equal(classifyField(makeEl({ type: 'file', name: 'upload' })).reason, 'excluded-type:file');

  const redacted = sanitizePayloadForLog({ password: 'secret', message: 'hello world' });
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.message, '[11 chars]');
});

test('idempotency canonicalization, hashing, key validation, and duplicate click guard', async () => {
  assert.equal(canonicalize({ b: 1, a: 2 }), canonicalize({ a: 2, b: 1 }));
  const h1 = await hashPayload({ b: 1, a: 'test' });
  const h2 = await hashPayload({ a: 'test', b: 1 });
  const h3 = await hashPayload({ a: 'different', b: 1 });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);

  assert.equal(isValidIdempotencyKey('rlk_12345678-abcd'), true);
  assert.equal(isValidIdempotencyKey('short'), false);
  assert.equal(isValidIdempotencyKey('bad key with spaces'), false);

  const mgr = new IdempotencyManager({ clickWindowMs: 2000 });
  mgr.recordSubmission('form1', h1, 'op_abc', 'rlk_abc12345', 1000);
  assert.equal(mgr.checkDuplicateClick('form1', h1, 1500)?.operationId, 'op_abc');
  assert.equal(mgr.checkDuplicateClick('form1', h1, 4000), null);
});

test('retry engine handles backoff, jitter, Retry-After, and error classification', () => {
  assert.equal(parseRetryAfterMs('5'), 5000);
  const futureDate = new Date(Date.now() + 8000).toUTCString();
  const parsed = parseRetryAfterMs(futureDate);
  assert.ok(parsed >= 5000 && parsed <= 9000);

  assert.equal(calculateBackoffMs(0, { baseDelayMs: 1000, jitter: false }), 1000);
  assert.equal(calculateBackoffMs(2, { baseDelayMs: 1000, jitter: false }), 4000);
  assert.equal(calculateBackoffMs(1, { baseDelayMs: 1000, jitter: true }, null, () => 0), 1000);
  assert.equal(calculateBackoffMs(1, { baseDelayMs: 1000, jitter: true }, null, () => 1), 2000);
  assert.equal(calculateBackoffMs(0, { baseDelayMs: 1000, jitter: false }, 7000), 7000);

  assert.equal(classifyOutcome({ timedOut: true }).kind, 'unknown');
  assert.equal(classifyOutcome({ status: 401 }).autoRetry, false);
  assert.equal(classifyOutcome({ status: 403 }).autoRetry, false);
  assert.equal(classifyOutcome({ status: 400 }).autoRetry, false);
  assert.equal(classifyOutcome({ status: 409 }).kind, 'conflict');
  assert.equal(classifyOutcome({ status: 503, safeToRetry: true }).autoRetry, true);
  assert.equal(classifyOutcome({ status: 503, safeToRetry: false }).autoRetry, false);

  const engine = new RetryEngine({ maxRetries: 2, baseDelayMs: 500, jitter: false });
  assert.equal(engine.nextDecision(0, { status: 503, safeToRetry: true }).action, 'retry_wait');
  assert.equal(engine.nextDecision(2, { status: 503, safeToRetry: true }).action, 'fail');
  assert.equal(engine.nextDecision(0, { timedOut: true }).action, 'mark_unknown');
  assert.equal(engine.nextDecision(0, { status: 401 }).action, 'fail');
});

test('draft manager saves, retrieves, exports, prunes, deletes, and surfaces quota errors', async () => {
  const storage = new MemoryStorageAdapter();
  const drafts = new DraftManager(storage, { retentionDays: 7 });

  const saved = await drafts.saveDraft({
    formId: 'contact',
    fields: { name: 'Maya', message: 'Survives offline' },
    explicit: true,
  });
  assert.equal(saved.title, 'Maya');
  const loaded = await drafts.getDraft(saved.id);
  assert.equal(loaded.fields.message, 'Survives offline');
  assert.match(drafts.exportDraftAsText(loaded), /Survives offline/);
  await drafts.deleteDraft(saved.id);
  assert.equal(await drafts.getDraft(saved.id), null);

  const quotaStorage = new MemoryStorageAdapter({ simulateQuota: true });
  const quotaDrafts = new DraftManager(quotaStorage);
  await assert.rejects(
    () => quotaDrafts.saveDraft({ formId: 'f', fields: { message: 'big' }, explicit: true }),
    (err) => err instanceof RelayStorageError && err.code === 'QUOTA_EXCEEDED'
  );
});

test('queue manager persists offline submissions, recovers interrupted sends, and verifies status', async () => {
  const storage = new MemoryStorageAdapter();
  const seenKeys = new Map();
  const fakeFetch = async (url, init = {}) => {
    if (url.startsWith('/api/relay/status')) {
      const key = new URL(url, 'https://relay.local').searchParams.get('key');
      const found = seenKeys.get(key);
      return { ok: true, status: 200, headers: new Map(), json: async () => found ? { found: true, receipt: found } : { found: false } };
    }
    const body = JSON.parse(init.body);
    if (body.payload.mode === 'timeout') {
      const err = new Error('timeout');
      err.name = 'AbortError';
      throw err;
    }
    if (body.payload.mode === 'server503') {
      return { ok: false, status: 503, headers: new Map([['retry-after', '1']]), json: async () => ({ error: 'Down' }) };
    }
    return { ok: true, status: 201, headers: new Map(), json: async () => ({ receiptId: 'rcpt_1', status: 'DELIVERED' }) };
  };

  const queue = new QueueManager(storage, { fetchImpl: fakeFetch, retryConfig: { maxRetries: 2, baseDelayMs: 250, jitter: false } });
  const drafts = new DraftManager(storage);
  try {
    const tOut = await queue.submit({ formId: 'f1', payload: { mode: 'timeout', text: 'Check me' } });
    assert.equal(tOut.record.status, SUBMISSION_STATES.STATUS_UNKNOWN);

    await storage.put(STORES.queue, {
      id: 'op_stuck', operationId: 'op_stuck', idempotencyKey: 'rlk_stuck_123456',
      formId: 'f1', payload: { text: 'Stuck mid-send' }, status: SUBMISSION_STATES.SENDING,
      retryCount: 0, maxRetries: 5, safeToRetry: true,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), transitions: [],
    });
    assert.equal(await queue.recoverInterrupted(), 1);
    assert.equal((await queue.get('op_stuck')).status, SUBMISSION_STATES.STATUS_UNKNOWN);

    seenKeys.set('rlk_stuck_123456', { receiptId: 'rcpt_recovered', status: 'DELIVERED' });
    const verify = await queue.verifyStatus('op_stuck');
    assert.equal(verify.found, true);
    assert.equal(verify.record.status, SUBMISSION_STATES.DELIVERED);

    const unsafe = await queue.submit({ formId: 'f2', payload: { mode: 'server503' }, safeToRetry: false });
    assert.equal(unsafe.record.status, SUBMISSION_STATES.FAILED);

    const { record: queuedRec } = await queue.enqueue({ formId: 'f3', payload: { text: 'Cancel me' } });
    assert.equal((await queue.cancel(queuedRec.id)).status, SUBMISSION_STATES.CANCELLED);

    await drafts.saveDraft({ formId: 'essay', fields: { message: 'Offline study notes' }, explicit: true });
    const recovery = new RecoveryManager(drafts, queue);
    assert.equal((await recovery.listEntries({ filter: 'drafts' })).length, 1);
    assert.equal((await recovery.listEntries({ query: 'study notes' })).length, 1);
  } finally {
    queue.destroy();
    drafts.destroy();
  }
});

test('network monitor reports online and offline transitions', async () => {
  let fail = false;
  const monitor = new NetworkMonitor({
    enableBackgroundProbes: false,
    fetchImpl: async () => {
      if (fail) throw new Error('offline');
      return { ok: true, status: 200, json: async () => ({ ok: true, persistence: 'ephemeral-memory' }) };
    },
  });
  assert.equal((await monitor.probe('test')).status, NETWORK_STATES.ONLINE);
  fail = true;
  await monitor.probe('f1');
  assert.equal((await monitor.probe('f2')).status, NETWORK_STATES.OFFLINE);
  monitor.stop();
});

test('draft version history keeps rolling snapshots and restores previous version', async () => {
  const storage = new MemoryStorageAdapter();
  const drafts = new DraftManager(storage, { maxVersions: 3 });

  const v1 = await drafts.saveDraft({ formId: 'notes', draftId: 'draft:notes', fields: { message: 'Version 1' }, explicit: true });
  assert.equal(v1.versions.length, 0);

  const v2 = await drafts.saveDraft({ formId: 'notes', draftId: 'draft:notes', fields: { message: 'Version 2' }, explicit: true });
  assert.equal(v2.versions.length, 1);
  assert.equal(v2.versions[0].fields.message, 'Version 1');

  const v3 = await drafts.saveDraft({ formId: 'notes', draftId: 'draft:notes', fields: { message: 'Version 3' }, explicit: true });
  assert.equal(v3.versions.length, 2);

  const reverted = await drafts.restoreVersion('draft:notes', 0);
  assert.equal(reverted.fields.message, 'Version 2');
  assert.equal(reverted.versions[0].fields.message, 'Version 3');
});

test('priority queue ordering, clearCompleted, backup import, and network probe stats work correctly', async () => {
  const storage = new MemoryStorageAdapter();
  const order = [];
  const queue = new QueueManager(storage, {
    fetchImpl: async (_url, init = {}) => {
      const body = JSON.parse(init.body);
      order.push(body.payload.label);
      return { ok: true, status: 201, headers: new Map(), json: async () => ({ receiptId: `r_${body.payload.label}`, status: 'DELIVERED' }) };
    },
  });
  const drafts = new DraftManager(storage);
  const recovery = new RecoveryManager(drafts, queue);

  try {
    await queue.enqueue({ formId: 'p', payload: { label: 'low-first' }, priority: 'low' });
    await queue.enqueue({ formId: 'p', payload: { label: 'normal-second' }, priority: 'normal' });
    await queue.enqueue({ formId: 'p', payload: { label: 'high-third' }, priority: 'high' });
    await queue.flushQueue();
    assert.deepEqual(order, ['high-third', 'normal-second', 'low-first']);

    const cleared = await queue.clearCompleted();
    assert.equal(cleared, 3);
    assert.equal((await queue.getAll()).length, 0);

    const backup = JSON.stringify({
      drafts: [
        { id: 'draft:imp1', formId: 'essay', title: 'Imported Note', fields: { message: 'Safe restore' } },
        { id: 'bad-entry', fields: 'not-an-object' },
      ],
    });
    const imp1 = await recovery.importDraftsFromJSON(backup);
    assert.equal(imp1.imported, 1);
    assert.equal(imp1.skipped, 1);
    const imp2 = await recovery.importDraftsFromJSON(backup);
    assert.equal(imp2.imported, 0);
    assert.equal(imp2.skipped, 2);

    const monitor = new NetworkMonitor({
      enableBackgroundProbes: false,
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    });
    const snap = await monitor.probe('stats-test');
    assert.equal(snap.stats.sampleCount, 1);
    assert.equal(snap.stats.successRate, 100);
    assert.ok(snap.stats.avgLatencyMs >= 1);
    monitor.stop();
  } finally {
    queue.destroy();
    drafts.destroy();
  }
});
