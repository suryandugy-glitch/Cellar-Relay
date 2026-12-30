import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { redactSensitiveText } from '../public/relay/relay-ai.js';

test('DraftManager supports archive/unarchive, findAndReplace (safe literal + snapshot undo), and getDraftWordCount', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  const d = await drafts.saveDraft({
    formId: 'report',
    draftId: 'draft:ar1',
    title: 'Site alpha report',
    fields: { body: 'Sector (A+B) online. Sector (A+B) checked again.' },
    pinned: true,
    explicit: true,
  });

  assert.deepEqual(drafts.getDraftWordCount(d), { words: 7, chars: 48, readingMinutes: 1 });

  // Archive hides from default active filter and clears pin
  const archived = await drafts.archiveDraft(d.id, true);
  assert.equal(archived.archived, true);
  assert.equal(archived.pinned, false);
  assert.equal((await drafts.filterDrafts()).length, 0);
  assert.equal((await drafts.filterDrafts({ archivedOnly: true })).length, 1);
  assert.equal((await drafts.filterDrafts({ includeArchived: true })).length, 1);

  await drafts.unarchiveDraft(d.id);
  assert.equal((await drafts.filterDrafts()).length, 1);

  // Regex metacharacters in search are treated literally (no ReDoS / unintended match)
  const replaced = await drafts.findAndReplace(d.id, '(A+B)', 'North-1');
  assert.equal(replaced.count, 2);
  assert.equal(replaced.draft.fields.body, 'Sector North-1 online. Sector North-1 checked again.');
  assert.ok(replaced.draft.versions.length >= 1, 'findAndReplace must preserve previous version snapshot');

  const noMatch = await drafts.findAndReplace(d.id, 'missing-phrase', 'X');
  assert.equal(noMatch.count, 0);
});

test('QueueManager supports importQueueFromJSON and shell-escaped exportCurlCommand', async () => {
  const storageA = new MemoryStorageAdapter();
  await storageA.open();
  const qA = new QueueManager(storageA, { endpoint: '/api/relay/submit' });

  const { record } = await qA.enqueue({
    formId: 'support',
    payload: { note: "Customer's device dropped" },
    priority: 'high',
    skipDuplicateGuard: true,
  });

  const curl = await qA.exportCurlCommand(record.id);
  assert.match(curl, /^curl -X POST '\/api\/relay\/submit'/);
  assert.match(curl, new RegExp(record.idempotencyKey));
  assert.match(curl, /'\\''/);

  const exported = await qA.exportQueueAsJSON();

  const storageB = new MemoryStorageAdapter();
  await storageB.open();
  const qB = new QueueManager(storageB);
  await assert.rejects(() => qB.importQueueFromJSON('{bad'), /not valid JSON/i);
  await assert.rejects(() => qB.importQueueFromJSON('{"foo":1}'), /submissions.*array/i);

  assert.deepEqual(await qB.importQueueFromJSON(exported), { imported: 1, skipped: 0 });
  assert.deepEqual(await qB.importQueueFromJSON(exported, { overwrite: false }), { imported: 0, skipped: 1 });
  assert.deepEqual(await qB.importQueueFromJSON(exported, { overwrite: true }), { imported: 1, skipped: 0 });
  qA.destroy();
  qB.destroy();
});

test('redactSensitiveText scrubs API keys, Bearer tokens, cards, and inline passwords locally', () => {
  const sample = [
    'api_key=supersecret12345',
    'token sk-abcdefghijklmnopqrst1234',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef1234567890.sig',
    'normal message survives intact',
  ].join('\n');

  const res = redactSensitiveText(sample);
  assert.ok(res.redactions >= 3);
  assert.doesNotMatch(res.text, /supersecret12345/);
  assert.doesNotMatch(res.text, /sk-abcdefghijklmnopqrst1234/);
  assert.doesNotMatch(res.text, /eyJhbGciOiJIUzI1NiJ9/);
  assert.match(res.text, /\[REDACTED:/);
  assert.match(res.text, /normal message survives intact/);

  const clean = redactSensitiveText('Completely normal offline draft note.');
  assert.equal(clean.redactions, 0);
  assert.equal(clean.text, 'Completely normal offline draft note.');
});
