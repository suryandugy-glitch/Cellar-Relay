import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { SUBMISSION_STATES } from '../public/relay/relay-state-machine.js';

const cliPath = resolve('scripts/relay-cli.mjs');

test('DraftManager supports single Markdown export, autoTagDraft, bulkPin, mergeDrafts, and bulkDelete', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);

  const a = await drafts.saveDraft({
    formId: 'ops',
    draftId: 'draft:a',
    title: 'Server outage',
    fields: { body: 'Critical server outage and timeout reported during deploy.' },
    explicit: true,
  });
  const b = await drafts.saveDraft({
    formId: 'ops',
    draftId: 'draft:b',
    title: 'Follow-up notes',
    fields: { body: 'Action: verify uptime metrics after rollback.' },
    tags: ['followup'],
    explicit: true,
  });

  const md = drafts.exportDraftAsMarkdown(a);
  assert.match(md, /^---\ntitle: "Server outage"/);
  assert.match(md, /# Server outage/);

  const tagged = await drafts.autoTagDraft(a.id);
  assert.ok(tagged.addedTags.includes('ops') || tagged.addedTags.includes('bug'));

  assert.equal(await drafts.bulkPin([a.id, b.id], true), 2);
  assert.equal((await drafts.filterDrafts({ pinnedOnly: true })).length, 2);

  const merged = await drafts.mergeDrafts(a.id, [b.id]);
  assert.match(merged.fields.body, /Follow-up notes/);
  assert.ok(merged.tags.includes('followup'));

  assert.equal(await drafts.bulkDelete([b.id]), 1);
  assert.equal((await drafts.getDrafts()).length, 1);
});

test('QueueManager supports verifyAllUnknown, exportQueueAsJSON, pruneStale, and getAuditTimeline', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const mockFetch = async url => {
    if (String(url).includes('/api/relay/status')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          found: true,
          receipt: { receiptId: 'rcpt_verified_1', acceptedAt: new Date().toISOString(), persistence: 'ephemeral-memory' },
        }),
      };
    }
    throw Object.assign(new Error('timeout'), { name: 'AbortError' });
  };
  const queue = new QueueManager(storage, { fetchImpl: mockFetch, retryConfig: { maxRetries: 1, timeoutMs: 200 } });

  const { record } = await queue.enqueue({
    formId: 'demo',
    payload: { msg: 'Verify me' },
    safeToRetry: true,
    skipDuplicateGuard: true,
  });
  const timedOut = await queue.processOne(record.id);
  assert.equal(timedOut.status, SUBMISSION_STATES.STATUS_UNKNOWN);

  const verified = await queue.verifyAllUnknown();
  assert.equal(verified.checked, 1);
  assert.equal(verified.verified, 1);
  assert.equal((await queue.get(record.id)).status, SUBMISSION_STATES.DELIVERED);

  const exported = JSON.parse(await queue.exportQueueAsJSON());
  assert.equal(exported.kind, 'queue-backup');
  assert.equal(exported.count, 1);

  const timeline = await queue.getAuditTimeline(record.id);
  assert.ok(Array.isArray(timeline) && timeline.length >= 2);

  // Prune records older than 30 days by shifting timestamp into the future
  const future = Date.now() + 40 * 86400000;
  assert.equal(await queue.pruneStale(30, future), 1);
  assert.equal((await queue.getAll()).length, 0);
  queue.destroy();
});

test('CLI v4 supports verify, encrypt/decrypt, analyze, and doctor offline', () => {
  const hashOut = execFileSync(process.execPath, [cliPath, 'hash', '{"b":2,"a":1}'], { encoding: 'utf8' });
  const expected = hashOut.match(/sha256:\s+([a-f0-9]{64})/)[1];

  const verifyOut = execFileSync(process.execPath, [cliPath, 'verify', '{"a":1,"b":2}', expected], { encoding: 'utf8' });
  assert.equal(JSON.parse(verifyOut).ok, true);

  const encOut = execFileSync(process.execPath, [cliPath, 'encrypt', 'Field note #7', 'passphrase-xyz'], { encoding: 'utf8' });
  const decOut = execFileSync(process.execPath, [cliPath, 'decrypt', encOut.trim(), 'passphrase-xyz'], { encoding: 'utf8' });
  assert.equal(decOut.trim(), 'Field note #7');

  const analyzeOut = execFileSync(process.execPath, [cliPath, 'analyze', 'URGENT server outage in sector 4. Please restart node.'], { encoding: 'utf8' });
  assert.equal(JSON.parse(analyzeOut).priority.priority, 'high');

  const doctorOut = execFileSync(process.execPath, [cliPath, 'doctor'], { encoding: 'utf8' });
  const doctor = JSON.parse(doctorOut);
  assert.equal(doctor.cli, 'cellar-relay@4.2.0');
  assert.equal(doctor.webCryptoVault, true);
});

test('Android TWA templates and Web Share Target manifest config are valid JSON', async () => {
  const manifest = JSON.parse(await readFile(resolve('public/relay-manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.share_target.method, 'GET');
  assert.equal(manifest.share_target.action, './relay-app.html');
  assert.equal(manifest.share_target.params.text, 'text');

  const twa = JSON.parse(await readFile(resolve('android/twa-manifest.template.json'), 'utf8'));
  assert.equal(twa.packageId, 'app.cellar.relay');
  assert.equal(twa.host, 'cellar-csv.vercel.app');

  const links = JSON.parse(await readFile(resolve('android/assetlinks.json.template'), 'utf8'));
  assert.equal(links[0].target.package_name, 'app.cellar.relay');
});
