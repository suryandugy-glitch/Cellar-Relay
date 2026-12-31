import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

import { CellarRelay } from '../public/relay/relay-client.js';
import { MemoryStorageAdapter, STORES } from '../public/relay/indexeddb-adapter.js';
import { SUBMISSION_STATES } from '../public/relay/relay-state-machine.js';
import { MemoryRelayStore, createRateLimiter } from '../server/relay-store.mjs';
import { buildBatchHandler } from '../api/relay/batch.mjs';
import { buildVerifyHandler } from '../api/relay/verify.mjs';
import { buildStatsHandler } from '../api/relay/stats.mjs';
import { buildOpenApiHandler } from '../api/relay/openapi.mjs';
import { buildAnalyzeHandler } from '../api/relay/analyze.mjs';

const execFileAsync = promisify(execFile);

test('CellarRelay.flushBatch drains multiple items in 1 HTTP request and handles 207 conflicts', async () => {
  const storage = new MemoryStorageAdapter();
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const batchHandler = buildBatchHandler({ getStore: () => store, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  let httpCalls = 0;
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('/api/relay/health')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    httpCalls++;
    assert.match(String(url), /\/api\/relay\/batch$/);
    let raw = '';
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk = '') { raw += chunk; },
    };
    await batchHandler({ method: init.method || 'POST', url, headers: init.headers || {}, body: init.body }, res);
    return { ok: res.statusCode < 300, status: res.statusCode, json: async () => JSON.parse(raw) };
  };

  const relay = new CellarRelay({ storage, fetchImpl, enableBackgroundProbes: false });
  await relay.init();
  httpCalls = 0; // ignore startup health probe
  await relay.queue.enqueue({ formId: 'b', payload: { msg: 'one' }, priority: 'normal', safeToRetry: true, skipDuplicateGuard: true });
  await relay.queue.enqueue({ formId: 'b', payload: { msg: 'two' }, priority: 'high', safeToRetry: true, skipDuplicateGuard: true });
  await relay.queue.enqueue({ formId: 'b', payload: { msg: 'unsafe' }, safeToRetry: false, skipDuplicateGuard: true });

  const result = await relay.flushBatch({ onlySafe: true });
  assert.equal(httpCalls, 1, 'flushBatch must send exactly ONE HTTP request');
  assert.equal(result.usedBatch, true);
  assert.equal(result.attempted, 2);
  assert.equal(result.delivered, 2);
  assert.equal(result.results[0].payload.msg, 'two', 'High-priority item must be ordered first');

  const remaining = (await relay.queue.getAll()).filter(i => i.status === SUBMISSION_STATES.QUEUED);
  assert.equal(remaining.length, 1, 'Unsafe item must remain queued');
  relay.destroy();
});

test('CellarRelay.flushBatch falls back cleanly to flushQueue on 404 servers', async () => {
  const storage = new MemoryStorageAdapter();
  const calls = [];
  const fetchImpl = async url => {
    calls.push(String(url));
    if (String(url).includes('/batch')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 201, headers: { get: () => null }, json: async () => ({ receiptId: 'rcp_fb' }) };
  };

  const relay = new CellarRelay({ storage, fetchImpl, enableBackgroundProbes: false });
  await relay.init();
  await relay.queue.enqueue({ formId: 'fb', payload: { msg: 'fallback' }, safeToRetry: true, skipDuplicateGuard: true });
  const res = await relay.flushBatch();
  assert.equal(res.usedBatch, false);
  assert.equal(res.delivered, 1);
  assert.ok(calls.some(u => u.includes('/submit')));
  relay.destroy();
});

test('CellarRelay.verifyBatch reconciles multiple STATUS_UNKNOWN records in 1 request', async () => {
  const storage = new MemoryStorageAdapter();
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  await store.reserveAndCreate({ idempotencyKey: 'rlk_vb_found_01', payloadHash: 'h1', payloadSummary: {} });
  const verifyHandler = buildVerifyHandler({ getStore: () => store, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  let calls = 0;
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('/api/relay/health')) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    calls++;
    let raw = '';
    const res = { statusCode: 200, setHeader() {}, end(chunk = '') { raw += chunk; } };
    await verifyHandler({ method: 'POST', url, headers: init.headers || {}, body: init.body }, res);
    return { ok: true, status: res.statusCode, json: async () => JSON.parse(raw) };
  };

  const relay = new CellarRelay({ storage, fetchImpl, enableBackgroundProbes: false });
  await relay.init();
  await storage.put(STORES.queue, {
    id: 'op_vb_1', operationId: 'op_vb_1', idempotencyKey: 'rlk_vb_found_01',
    formId: 'f', payload: {}, status: SUBMISSION_STATES.STATUS_UNKNOWN, safeToRetry: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), transitions: [],
  });
  await storage.put(STORES.queue, {
    id: 'op_vb_2', operationId: 'op_vb_2', idempotencyKey: 'rlk_vb_miss_02',
    formId: 'f', payload: {}, status: SUBMISSION_STATES.STATUS_UNKNOWN, safeToRetry: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), transitions: [],
  });

  const result = await relay.verifyBatch();
  assert.equal(calls, 1, 'verifyBatch must send exactly ONE HTTP request');
  assert.equal(result.usedBatch, true);
  assert.equal(result.checked, 2);
  assert.equal(result.verified, 1);
  assert.equal(result.missing, 1);
  assert.equal((await relay.queue.get('op_vb_1')).status, SUBMISSION_STATES.DELIVERED);
  assert.equal((await relay.queue.get('op_vb_2')).status, SUBMISSION_STATES.STATUS_UNKNOWN);
  relay.destroy();
});

test('CLI stats, openapi, verify-bulk, and analyze-api work end-to-end against live HTTP server', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  await store.reserveAndCreate({ idempotencyKey: 'rlk_cli_bulk_01', payloadHash: 'h1', payloadSummary: {} });
  const stats = buildStatsHandler({ getStore: () => store });
  const openapi = buildOpenApiHandler();
  const verify = buildVerifyHandler({ getStore: () => store, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });
  const analyze = buildAnalyzeHandler({ rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  const srv = createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    if (p === '/api/relay/stats') return stats(req, res);
    if (p === '/api/relay/openapi') return openapi(req, res);
    if (p === '/api/relay/verify') return verify(req, res);
    if (p === '/api/relay/analyze') return analyze(req, res);
    res.statusCode = 404; res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const cli = resolve('scripts/relay-cli.mjs');

  try {
    const { stdout: sOut } = await execFileAsync(process.execPath, [cli, 'stats', base], { encoding: 'utf8' });
    assert.equal(JSON.parse(sOut).version, '5.1.0');

    const { stdout: oOut } = await execFileAsync(process.execPath, [cli, 'openapi', base], { encoding: 'utf8' });
    assert.equal(Object.keys(JSON.parse(oOut).paths).length, 9);

    const { stdout: vOut } = await execFileAsync(process.execPath, [cli, 'verify-bulk', base, 'rlk_cli_bulk_01,rlk_cli_miss_02'], { encoding: 'utf8' });
    const vData = JSON.parse(vOut);
    assert.equal(vData.found, 1);
    assert.equal(vData.missing, 1);

    const { stdout: aOut } = await execFileAsync(process.execPath, [cli, 'analyze-api', base, 'CRITICAL P0 outage'], { encoding: 'utf8' });
    assert.equal(JSON.parse(aOut).priority.priority, 'high');
  } finally {
    srv.close();
  }
});
