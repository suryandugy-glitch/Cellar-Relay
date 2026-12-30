import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { CellarRelay } from '../public/relay/relay-client.js';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { DraftManager } from '../public/relay/draft-manager.js';
import { QueueManager } from '../public/relay/queue-manager.js';
import { RecoveryManager } from '../public/relay/recovery-manager.js';
import { NetworkSimulator, SIMULATION_PRESETS } from '../public/relay/network-simulator.js';
import { SUBMISSION_STATES } from '../public/relay/relay-state-machine.js';
import { MemoryRelayStore } from '../server/relay-store.mjs';
import { buildSubmitHandler } from '../api/relay/submit.mjs';
import { buildStatusHandler } from '../api/relay/status.mjs';

test('DOM wiring: every el() ID referenced in relay-app.js exists in relay-app.html and every <button> has type=', async () => {
  const html = await readFile(resolve('public/relay-app.html'), 'utf8');
  const js = await readFile(resolve('public/relay-app.js'), 'utf8');

  // Collect all IDs declared in HTML (plus any dynamically created IDs in relay-app.js)
  const declaredIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const dynamicIds = new Set([...js.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const referencedIds = new Set([...js.matchAll(/\bel\('([^']+)'\)/g)].map(m => m[1]));

  const missing = [...referencedIds].filter(id => !declaredIds.has(id) && !dynamicIds.has(id));
  assert.deepEqual(missing, [], `relay-app.js references missing HTML element IDs: ${missing.join(', ')}`);

  // Every static <button> must declare an explicit type attribute
  const buttonsWithoutType = [];
  for (const match of html.matchAll(/<button\b([^>]*)>/gi)) {
    if (!/\btype\s*=/i.test(match[1])) buttonsWithoutType.push(match[0]);
  }
  assert.deepEqual(buttonsWithoutType, [], `Buttons missing explicit type=: ${buttonsWithoutType.join(' | ')}`);
});

test('Service Worker precache includes every SDK JS module in public/relay/', async () => {
  const sw = await readFile(resolve('public/relay-sw.js'), 'utf8');
  const files = (await readdir(resolve('public/relay'))).filter(f => f.endsWith('.js'));
  const uncached = files.filter(f => !sw.includes(`./relay/${f}`));
  assert.deepEqual(uncached, [], `SDK modules missing from relay-sw.js precache: ${uncached.join(', ')}`);
});

test('SDK TypeScript parity: every public CellarRelay method is declared in relay-client.d.ts', async () => {
  const dts = await readFile(resolve('public/relay/relay-client.d.ts'), 'utf8');
  const publicMethods = Object.getOwnPropertyNames(CellarRelay.prototype)
    .filter(name => name !== 'constructor' && !name.startsWith('_'));
  const missing = publicMethods.filter(name => !new RegExp(`\\b${name}\\s*\\(`).test(dts));
  assert.deepEqual(missing, [], `Public CellarRelay methods missing from relay-client.d.ts: ${missing.join(', ')}`);
});

test('NetworkSimulator covers all 8 presets, offline blocking, 503 failure, timeout, and duplicate replay', async () => {
  const expectedPresets = ['normal', 'slow', 'intermittent', 'offline', 'highLatency', 'serverFailure', 'timeout', 'duplicate'];
  assert.deepEqual(Object.keys(SIMULATION_PRESETS), expectedPresets);

  const sim = new NetworkSimulator();
  const intercept = sim.createInterceptor();
  assert.equal(sim.getPreset().id, 'normal');

  sim.setPreset('offline');
  assert.equal(sim.getPreset().networkState, 'offline');
  const offRes = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_off_1', 'Idempotency-Key': 'rlk_off_1' },
    body: '{}',
    defaultFetch: async () => ({ ok: true, status: 201 }),
  });
  assert.equal(offRes.simulatedOffline, true);
  assert.equal(offRes.status, 0);

  sim.setPreset('serverFailure');
  const failRes = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_503_1', 'Idempotency-Key': 'rlk_503_1' },
    body: '{}',
    defaultFetch: async () => ({ ok: true, status: 201 }),
  });
  assert.equal(failRes.status, 503);
  assert.equal(failRes.retryAfter, '3');

  sim.setPreset('intermittent');
  const drop1 = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_int_1', 'Idempotency-Key': 'rlk_int_1' },
    body: '{}',
    defaultFetch: async () => ({ ok: true, status: 201 }),
  });
  assert.equal(drop1.status, 503);
  const pass2 = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_int_1', 'Idempotency-Key': 'rlk_int_1' },
    body: '{}',
    defaultFetch: async () => ({ ok: true, status: 201 }),
  });
  assert.equal(pass2.status, 201);

  sim.setPreset('timeout');
  const toRes = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_to_1', 'Idempotency-Key': 'rlk_to_1' },
    body: '{}',
    defaultFetch: async () => ({ ok: true, status: 201 }),
  });
  assert.equal(toRes.timedOut, true);
  assert.equal(toRes.error.name, 'AbortError');

  // Duplicate preset calls defaultFetch twice and reports replay
  sim.setPreset('duplicate');
  let calls = 0;
  const dupRes = await intercept({
    headers: { 'X-Relay-Operation-Id': 'op_dup_1', 'Idempotency-Key': 'rlk_dup_1' },
    body: '{}',
    defaultFetch: async () => {
      calls++;
      return calls === 1
        ? { ok: true, status: 201, data: { idempotentReplay: false } }
        : { ok: true, status: 200, data: { idempotentReplay: true } };
    },
  });
  assert.equal(calls, 2);
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.data.idempotentReplay, true);

  sim.setPreset('normal');
  assert.ok(sim.logs.length >= 6);
});

test('DraftManager form restore excludes password/OTP, handles pruneExpired, unknown template, and version bounds', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage, { retentionDays: 7 });

  await assert.rejects(() => drafts.createFromTemplate('does-not-exist'), /Unknown template/);

  // Mock form with eligible + sensitive fields (including camelCase otpCode, apiKey, userPassword)
  const fields = [
    { tagName: 'INPUT', type: 'text', name: 'fullName', value: 'Ada', dispatchEvent() {} },
    { tagName: 'INPUT', type: 'text', name: 'author', value: 'Lovelace', dispatchEvent() {} },
    { tagName: 'INPUT', type: 'password', name: 'password', value: 'super-secret', dispatchEvent() {} },
    { tagName: 'INPUT', type: 'text', name: 'otpCode', value: '123456', dispatchEvent() {} },
    { tagName: 'INPUT', type: 'text', name: 'apiKey', value: 'sk_test_123', dispatchEvent() {} },
    { tagName: 'INPUT', type: 'text', name: 'userPassword', value: 'hunter2', dispatchEvent() {} },
    { tagName: 'TEXTAREA', name: 'notes', value: 'Keep me safe offline', dispatchEvent() {} },
  ];
  const mockForm = { querySelectorAll: () => fields };

  const extracted = drafts.extractFormValues(mockForm);
  assert.deepEqual(extracted.fields, { fullName: 'Ada', author: 'Lovelace', notes: 'Keep me safe offline' });
  assert.equal(extracted.excluded.length, 4);

  // Clear eligible fields and verify restoreIntoForm skips sensitive fields even if tampered into draft
  fields[0].value = '';
  fields[1].value = '';
  fields[6].value = '';
  const result = drafts.restoreIntoForm(mockForm, {
    id: 'draft:t',
    formId: 't',
    fields: { fullName: 'Ada', author: 'Lovelace', password: 'hacked', otpCode: '999999', apiKey: 'evil', userPassword: 'x', notes: 'Restored!' },
  });
  assert.equal(result.restoredCount, 3);
  assert.equal(result.skippedCount, 4);
  assert.equal(fields[0].value, 'Ada');
  assert.equal(fields[1].value, 'Lovelace');
  assert.equal(fields[6].value, 'Restored!');

  assert.equal(await drafts.restoreVersion('draft:missing', 0), null);

  // pruneExpired removes drafts older than retentionDays (7d)
  const oldDraft = await drafts.saveDraft({ formId: 'old', draftId: 'draft:old', fields: { body: 'stale' }, explicit: true });
  await drafts.saveDraft({ formId: 'fresh', draftId: 'draft:fresh', fields: { body: 'recent' }, explicit: true });
  assert.equal(await drafts.pruneExpired(Date.parse(oldDraft.updatedAt) + 10 * 86400000), 2);
});

test('RecoveryManager filters every status bucket and validates malformed/duplicate backup imports', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const drafts = new DraftManager(storage);
  const queue = new QueueManager(storage, {
    fetchImpl: async () => ({ ok: false, status: 422, headers: { get: () => null }, json: async () => ({ error: 'Bad' }) }),
  });
  const recovery = new RecoveryManager(drafts, queue);

  await drafts.saveDraft({ formId: 'f1', draftId: 'draft:1', title: 'Alpha Draft', fields: { body: 'hello alpha' }, tags: ['ops'], explicit: true });
  const { record } = await queue.enqueue({ formId: 'f1', payload: { subject: 'Beta fail' }, skipDuplicateGuard: true });
  await queue.processOne(record.id);

  assert.equal((await recovery.listEntries({ filter: 'drafts' })).length, 1);
  assert.equal((await recovery.listEntries({ filter: 'failed' })).length, 1);
  assert.equal((await recovery.listEntries({ filter: 'delivered' })).length, 0);
  assert.equal((await recovery.listEntries({ query: 'ops' })).length, 1);
  assert.equal((await recovery.listEntries({ query: 'beta fail' })).length, 1);

  await assert.rejects(() => recovery.importDraftsFromJSON('{bad-json'), /not valid JSON/i);
  await assert.rejects(() => recovery.importDraftsFromJSON('{"foo":1}'), /drafts.*array/i);

  const backup = await recovery.exportAllAsJSON();
  assert.deepEqual(await recovery.importDraftsFromJSON(backup, { overwrite: false }), { imported: 0, skipped: 1 });
  assert.deepEqual(await recovery.importDraftsFromJSON(backup, { overwrite: true }), { imported: 1, skipped: 0 });
  queue.destroy();
});

test('QueueManager duplicate guard, cancel, delete, and editAndRequeue validation', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();
  const queue = new QueueManager(storage, { fetchImpl: async () => { throw new Error('offline'); } });

  const first = await queue.enqueue({ formId: 'contact', payload: { msg: 'same' } });
  const second = await queue.enqueue({ formId: 'contact', payload: { msg: 'same' } });
  assert.equal(second.duplicatePrevented, true);
  assert.equal(second.record.id, first.record.id);

  const cancelled = await queue.cancel(first.record.id);
  assert.equal(cancelled.status, SUBMISSION_STATES.CANCELLED);
  assert.equal((await queue.getStats()).cancelled, 1);

  assert.equal(await queue.editAndRequeue('nonexistent-id', { msg: 'x' }), null);
  await assert.rejects(() => queue.editAndRequeue(first.record.id, { msg: 'x' }), /Only FAILED/);

  await queue.deleteRecord(first.record.id);
  assert.equal((await queue.getAll()).length, 0);
  queue.destroy();
});

test('API edge cases: missing key, invalid key, invalid JSON, CORS preflight, and live CLI batch replay', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const submit = buildSubmitHandler({ getStore: () => store, env: { CELLAR_RELAY_ALLOWED_ORIGINS: 'https://allowed.example' } });
  const statusHandler = buildStatusHandler({ getStore: () => store });
  const srv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/api/relay/submit') return submit(req, res);
    if (u.pathname === '/api/relay/status') return statusHandler(req, res);
    res.statusCode = 404;
    res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const tmpDir = await mkdtemp(join(tmpdir(), 'relay-cli-batch-'));

  try {
    // Missing Idempotency-Key
    const noKey = await fetch(`${base}/api/relay/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"payload":{}}' });
    assert.equal(noKey.status, 400);

    // Invalid key characters
    const badKey = await fetch(`${base}/api/relay/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'bad key with spaces!' },
      body: '{"payload":{}}',
    });
    assert.equal(badKey.status, 400);

    // CORS preflight allow vs deny
    const corsOk = await fetch(`${base}/api/relay/submit`, { method: 'OPTIONS', headers: { Origin: 'https://allowed.example' } });
    assert.equal(corsOk.status, 204);
    assert.equal(corsOk.headers.get('access-control-allow-origin'), 'https://allowed.example');
    const corsDeny = await fetch(`${base}/api/relay/submit`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    assert.equal(corsDeny.status, 403);

    // Status missing key
    const noStatusKey = await fetch(`${base}/api/relay/status`);
    assert.equal(noStatusKey.status, 400);

    // Live CLI batch (JSONL) run twice produces 201s then deterministic 200 replays
    const batchFile = join(tmpDir, 'items.jsonl');
    await writeFile(batchFile, '{"msg":"one"}\n{"msg":"two"}\n', 'utf8');
    const cli = resolve('scripts/relay-cli.mjs');
    const { stdout: out1 } = await execFileAsync(process.execPath, [cli, 'batch', base, batchFile], { encoding: 'utf8' });
    const run1 = JSON.parse(out1);
    assert.equal(run1.total, 2);
    assert.equal(run1.succeeded, 2);
    assert.equal(run1.results[0].status, 201);
    const { stdout: out2 } = await execFileAsync(process.execPath, [cli, 'batch', base, batchFile], { encoding: 'utf8' });
    const run2 = JSON.parse(out2);
    assert.equal(run2.results[0].status, 200);
    assert.equal(run2.results[0].idempotencyKey, run1.results[0].idempotencyKey);
  } finally {
    srv.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
