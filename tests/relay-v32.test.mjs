import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { RecoveryManager } from '../public/relay/recovery-manager.js';
import { SUBMISSION_STATES } from '../public/relay/relay-state-machine.js';

test('duplicateDraft, updateTags, getAllTags, and filterDrafts work together', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  const original = await drafts.saveDraft({
    formId: 'field-report',
    draftId: 'draft:field-1',
    title: 'Tower outage report',
    fields: { body: 'Line one\nLine two signal dropped.' },
    tags: ['ops', 'field'],
    pinned: true,
    explicit: true,
  });

  const copy = await drafts.duplicateDraft(original.id);
  assert.ok(copy);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.title, 'Tower outage report (Copy)');
  assert.equal(copy.pinned, false);
  assert.deepEqual(copy.tags, ['ops', 'field']);

  const retagged = await drafts.updateTags(copy.id, '#urgent, #tower, ops');
  assert.deepEqual(retagged.tags, ['urgent', 'tower', 'ops']);

  const allTags = await drafts.getAllTags();
  assert.deepEqual(allTags, ['field', 'ops', 'tower', 'urgent']);

  assert.equal((await drafts.filterDrafts({ pinnedOnly: true })).length, 1);
  assert.equal((await drafts.filterDrafts({ tag: 'tower' })).length, 1);
  assert.equal((await drafts.filterDrafts({ query: 'signal dropped' })).length, 2);
  assert.equal((await drafts.filterDrafts({ query: 'nonexistent-xyz' })).length, 0);
});

test('getVersionDiff reports added, removed, and unchanged lines across snapshots', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  await drafts.saveDraft({
    formId: 'notes',
    draftId: 'draft:diff-1',
    title: 'Notes',
    fields: { body: 'Alpha\nBeta\nGamma' },
    explicit: true,
  });
  await drafts.saveDraft({
    formId: 'notes',
    draftId: 'draft:diff-1',
    title: 'Notes',
    fields: { body: 'Alpha\nGamma\nDelta\nEpsilon' },
    explicit: true,
  });

  const diff = await drafts.getVersionDiff('draft:diff-1', 0);
  assert.ok(diff);
  assert.equal(diff.removed, 1);
  assert.equal(diff.unchanged, 2);
  assert.equal(diff.added, 2);
  assert.ok(diff.lines.some(l => l.type === 'removed' && l.text === 'Beta'));
  assert.ok(diff.lines.some(l => l.type === 'added' && l.text === 'Delta'));
});

test('exportEncryptedBackup and importEncryptedBackup round-trip drafts with AES-GCM-256 and reject wrong passphrase', async () => {
  const storageA = new MemoryStorageAdapter();
  await storageA.open();
  const draftsA = new DraftManager(storageA);
  const queueA = new QueueManager(storageA, { fetchImpl: async () => ({ ok: true, status: 201, headers: { get: () => null }, json: async () => ({}) }) });
  const recoveryA = new RecoveryManager(draftsA, queueA);

  await draftsA.saveDraft({
    formId: 'ticket',
    draftId: 'draft:enc-1',
    title: 'Confidential draft',
    fields: { body: 'Saved offline then encrypted before export.' },
    tags: ['private'],
    explicit: true,
  });

  const encryptedJson = await recoveryA.exportEncryptedBackup('correct-horse-99');
  assert.doesNotMatch(encryptedJson, /Confidential draft/);
  assert.match(encryptedJson, /cellar-relay-encrypted-backup/);

  const storageB = new MemoryStorageAdapter();
  await storageB.open();
  const recoveryB = new RecoveryManager(new DraftManager(storageB), new QueueManager(storageB));

  await assert.rejects(
    () => recoveryB.importEncryptedBackup(encryptedJson, 'wrong-passphrase'),
    /incorrect passphrase/i
  );

  const imported = await recoveryB.importEncryptedBackup(encryptedJson, 'correct-horse-99');
  assert.deepEqual(imported, { imported: 1, skipped: 0 });
  const stats = await recoveryB.getStats();
  assert.equal(stats.totalDrafts, 1);
  assert.equal(stats.totalWords, 6);
});

test('QueueManager.editAndRequeue updates payload with a fresh idempotency key and hash', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const failFetch = async () => ({
    ok: false,
    status: 422,
    headers: { get: () => null },
    json: async () => ({ error: 'Invalid subject' }),
  });
  const queue = new QueueManager(storage, { fetchImpl: failFetch });
  const { record } = await queue.enqueue({
    formId: 'support',
    payload: { subject: '', message: 'Need help' },
    safeToRetry: true,
    skipDuplicateGuard: true,
  });
  const failed = await queue.processOne(record.id);
  assert.equal(failed.status, SUBMISSION_STATES.FAILED);

  const requeued = await queue.editAndRequeue(record.id, { subject: 'Billing issue', message: 'Need help' });
  assert.equal(requeued.status, SUBMISSION_STATES.QUEUED);
  assert.notEqual(requeued.idempotencyKey, failed.idempotencyKey);
  assert.notEqual(requeued.payloadHash, failed.payloadHash);
  assert.equal(requeued.retryCount, 0);
  assert.equal(requeued.payload.subject, 'Billing issue');

  // Cannot editAndRequeue a QUEUED record
  await assert.rejects(
    () => queue.editAndRequeue(record.id, { subject: 'Again' }),
    /Only FAILED/i
  );
  queue.destroy();
});
