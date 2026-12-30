import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { isVaultSupported, encryptText, decryptText } from '../public/relay/crypto-vault.js';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { RecoveryManager } from '../public/relay/recovery-manager.js';

test('AES-GCM-256 encryption vault round-trips text and rejects wrong passphrase', async () => {
  assert.equal(isVaultSupported(), true);
  const env = await encryptText('Sensitive offline field report #42', 'strong-pass-123');
  assert.equal(env.alg, 'AES-GCM-256');
  assert.equal(env.kdf, 'PBKDF2-SHA256');
  assert.equal(env.iterations, 120000);
  assert.ok(!env.ct.includes('Sensitive'));

  const plain = await decryptText(env, 'strong-pass-123');
  assert.equal(plain, 'Sensitive offline field report #42');

  await assert.rejects(() => decryptText(env, 'wrong-passphrase'), /Decryption failed/);
  await assert.rejects(() => encryptText('abc', '123'), /at least 6 characters/);
});

test('Markdown draft export and formula-injection-safe CSV queue export', async () => {
  const storage = new MemoryStorageAdapter();
  const drafts = new DraftManager(storage);
  const queue = new QueueManager(storage);
  const recovery = new RecoveryManager(drafts, queue);

  try {
    await drafts.saveDraft({
      formId: 'report',
      draftId: 'draft:md1',
      title: 'Outage Summary',
      fields: { message: 'Lines stayed up offline.' },
      tags: ['ops', 'field'],
      pinned: true,
      explicit: true,
    });
    const md = await recovery.exportAllAsMarkdown();
    assert.match(md, /★ Outage Summary/);
    assert.match(md, /#ops/);
    assert.match(md, /Lines stayed up offline\./);

    // Enqueue a record with formula-injection attempt in formId
    await queue.enqueue({ formId: '=HYPERLINK("http://evil")', payload: { msg: 'test' } });
    const csv = await recovery.exportQueueAsCSV();
    assert.match(csv, /^operation_id,idempotency_key,/);
    assert.match(csv, /"'=HYPERLINK/);
  } finally {
    queue.destroy();
    drafts.destroy();
  }
});

test('CLI generates valid idempotency keys and canonical SHA-256 hashes', () => {
  const cliPath = resolve('scripts/relay-cli.mjs');
  const key = execFileSync(process.execPath, [cliPath, 'key'], { encoding: 'utf8' }).trim();
  assert.match(key, /^rlk_[0-9a-f-]{36}$/);

  const out1 = execFileSync(process.execPath, [cliPath, 'hash', '{"b":1,"a":"x"}'], { encoding: 'utf8' });
  const out2 = execFileSync(process.execPath, [cliPath, 'hash', '{"a":"x","b":1}'], { encoding: 'utf8' });
  assert.equal(out1, out2);
  assert.match(out1, /sha256:/);
});
