import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { MemoryRelayStore } from '../server/relay-store.mjs';
import { buildHealthHandler } from '../api/relay/health.mjs';

test('DraftManager supports renameDraft, exportDraftAsJSON, cleanupWhitespace, and getStorageBreakdown', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  const d1 = await drafts.saveDraft({
    formId: 'notes',
    draftId: 'draft:small',
    title: 'Old title',
    fields: { body: 'Line 1   \r\n\r\n\r\n\r\nLine 2\t\t' },
    explicit: true,
  });
  await drafts.saveDraft({
    formId: 'notes',
    draftId: 'draft:large',
    title: 'Big note',
    fields: { body: 'x'.repeat(2000) },
    explicit: true,
  });

  const renamed = await drafts.renameDraft(d1.id, 'New clean title');
  assert.equal(renamed.title, 'New clean title');
  await assert.rejects(() => drafts.renameDraft(d1.id, '   '), /cannot be empty/i);

  const singleJson = JSON.parse(drafts.exportDraftAsJSON(renamed));
  assert.equal(singleJson.drafts.length, 1);
  assert.equal(singleJson.drafts[0].title, 'New clean title');

  const tidied = await drafts.cleanupWhitespace(d1.id);
  assert.equal(tidied.changed, true);
  assert.equal(tidied.draft.fields.body, 'Line 1\n\nLine 2');
  const secondTidy = await drafts.cleanupWhitespace(d1.id);
  assert.equal(secondTidy.changed, false);

  const breakdown = await drafts.getStorageBreakdown();
  assert.equal(breakdown.totalDrafts, 2);
  assert.equal(breakdown.items[0].id, 'draft:large');
  assert.ok(breakdown.totalBytes > 2000);
});

test('/api/relay/health reports version 4.2.0, uptimeSec, and storeReady', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  let raw = '';
  const res = {
    statusCode: 200,
    setHeader() {},
    end(chunk = '') { raw += chunk; },
  };
  await buildHealthHandler({ getStore: () => store })({ method: 'GET', url: '/api/relay/health', headers: {} }, res);
  const body = JSON.parse(raw);
  assert.equal(body.ok, true);
  assert.equal(body.version, '4.2.0');
  assert.equal(body.storeReady, true);
  assert.equal(typeof body.uptimeSec, 'number');
});

test('CLI v4.2 supports redact and metadata-only inspect without leaking draft text', async () => {
  const cli = resolve('scripts/relay-cli.mjs');
  const redactOut = JSON.parse(execFileSync(process.execPath, [cli, 'redact', 'api_key=supersecret9999 keep this'], { encoding: 'utf8' }));
  assert.equal(redactOut.redactions, 1);
  assert.doesNotMatch(redactOut.text, /supersecret9999/);
  assert.match(redactOut.text, /keep this/);

  const dir = await mkdtemp(join(tmpdir(), 'relay-inspect-'));
  try {
    const file = join(dir, 'backup.json');
    const secretBody = 'NEVER_LEAK_THIS_BODY_TEXT';
    await writeFile(file, JSON.stringify({
      drafts: [{ id: 'd1', tags: ['ops', 'field'], fields: { body: secretBody } }],
      submissions: [{ id: 's1' }],
    }), 'utf8');
    const raw = execFileSync(process.execPath, [cli, 'inspect', file], { encoding: 'utf8' });
    assert.doesNotMatch(raw, new RegExp(secretBody));
    const summary = JSON.parse(raw);
    assert.equal(summary.draftCount, 1);
    assert.equal(summary.submissionCount, 1);
    assert.equal(summary.encrypted, false);
    assert.deepEqual(summary.uniqueTags, ['field', 'ops']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
