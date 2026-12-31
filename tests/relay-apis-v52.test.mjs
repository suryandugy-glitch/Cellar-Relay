import test from 'node:test';
import assert from 'node:assert/strict';

import { MemoryRelayStore, createRateLimiter } from '../server/relay-store.mjs';
import { buildBatchHandler } from '../api/relay/batch.mjs';
import { buildVerifyHandler } from '../api/relay/verify.mjs';
import { buildAnalyzeHandler } from '../api/relay/analyze.mjs';
import { buildStatsHandler } from '../api/relay/stats.mjs';
import { buildOpenApiHandler } from '../api/relay/openapi.mjs';
import { buildAiHandler } from '../api/relay/ai.mjs';

function makeRes() {
  const headers = new Map();
  let body = '';
  return {
    statusCode: 200,
    setHeader: (k, v) => headers.set(k.toLowerCase(), v),
    getHeader: (k) => headers.get(k.toLowerCase()),
    end: (chunk = '') => { body += chunk; },
    json: () => JSON.parse(body),
  };
}

test('/api/relay/batch enforces create (201), replay (200), conflict (409 -> 207), and invalid item guards', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const batch = buildBatchHandler({ getStore: () => store, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  const r1 = makeRes();
  await batch({
    method: 'POST', headers: {},
    body: {
      items: [
        { idempotencyKey: 'rlk_batch_test_01', formId: 'f', payload: { a: 1 } },
        { idempotencyKey: 'rlk_batch_test_02', formId: 'f', payload: { b: 2 } },
      ],
    },
  }, r1);
  assert.equal(r1.statusCode, 200);
  assert.deepEqual(r1.json().summary, { total: 2, created: 2, replayed: 0, conflicted: 0, failed: 0 });

  // Mix: 1 replay + 1 conflict + 1 invalid key -> HTTP 207 Multi-Status
  const r2 = makeRes();
  await batch({
    method: 'POST', headers: {},
    body: {
      items: [
        { idempotencyKey: 'rlk_batch_test_01', formId: 'f', payload: { a: 1 } },
        { idempotencyKey: 'rlk_batch_test_02', formId: 'f', payload: { b: 999 } },
        { idempotencyKey: 'bad', formId: 'f', payload: { c: 3 } },
      ],
    },
  }, r2);
  assert.equal(r2.statusCode, 207);
  assert.deepEqual(r2.json().summary, { total: 3, created: 0, replayed: 1, conflicted: 1, failed: 1 });
  assert.equal(r2.json().results[0].status, 200);
  assert.equal(r2.json().results[1].status, 409);
  assert.equal(r2.json().results[2].status, 400);
});

test('/api/relay/verify reconciles multiple keys in one request and deduplicates', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  await store.reserveAndCreate({ idempotencyKey: 'rlk_ver_exists_01', payloadHash: 'h1', payloadSummary: {} });
  const verify = buildVerifyHandler({ getStore: () => store, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  const res = makeRes();
  await verify({
    method: 'POST', headers: {},
    body: { keys: ['rlk_ver_exists_01', 'rlk_ver_exists_01', 'rlk_ver_missing_02', 'bad!'] },
  }, res);
  assert.equal(res.statusCode, 200);
  const data = res.json();
  assert.equal(data.checked, 3);
  assert.equal(data.found, 1);
  assert.equal(data.missing, 1);
  assert.equal(data.invalid, 1);
});

test('/api/relay/analyze supports analyze, redact, triage, and canonical hash modes statelessly', async () => {
  const analyze = buildAnalyzeHandler({ rateLimiter: createRateLimiter({ maxRequests: 20, windowMs: 60000 }) });

  const rA = makeRes();
  await analyze({ method: 'POST', headers: {}, body: { mode: 'analyze', text: 'URGENT outage in sector 4. Please verify backup.' } }, rA);
  assert.equal(rA.statusCode, 200);
  assert.equal(rA.json().priority.priority, 'high');

  const rR = makeRes();
  await analyze({ method: 'POST', headers: {}, body: { mode: 'redact', text: 'api_key=secret12345 keep' } }, rR);
  assert.equal(rR.statusCode, 200);
  assert.equal(rR.json().redactions, 1);
  assert.doesNotMatch(rR.json().text, /secret12345/);

  const rT = makeRes();
  await analyze({ method: 'POST', headers: {}, body: { mode: 'triage', item: { status: 'STATUS_UNKNOWN', lastError: 'timeout' } } }, rT);
  assert.equal(rT.statusCode, 200);
  assert.match(rT.json().report.headline, /timed out/i);

  const rH = makeRes();
  await analyze({ method: 'POST', headers: {}, body: { mode: 'hash', payload: { b: 2, a: 1 } } }, rH);
  assert.equal(rH.statusCode, 200);
  assert.equal(rH.json().canonical, '{"a":1,"b":2}');
  assert.match(rH.json().sha256, /^[0-9a-f]{64}$/);
});

test('/api/relay/stats exposes boolean AI provider flags (never secrets) and /api/relay/openapi lists all 9 paths', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const secretVal = 'sk-super-secret-value-never-expose';
  const stats = buildStatsHandler({ getStore: () => store, env: { OPENAI_API_KEY: secretVal, GROQ_API_KEY: 'gsk_123' } });

  const rStats = makeRes();
  await stats({ method: 'GET', headers: {} }, rStats);
  assert.equal(rStats.statusCode, 200);
  const rawStats = JSON.stringify(rStats.json());
  assert.ok(!rawStats.includes(secretVal), 'Stats must NEVER leak API keys');
  assert.equal(rStats.json().version, '5.1.0');
  assert.equal(rStats.json().aiProvidersConfigured.openai, true);
  assert.equal(rStats.json().aiProvidersConfigured.groq, true);
  assert.equal(rStats.json().aiProvidersConfigured.anthropic, false);
  assert.equal(rStats.json().endpoints.length, 9);

  const openapi = buildOpenApiHandler();
  const rSpec = makeRes();
  await openapi({ method: 'GET', headers: {} }, rSpec);
  assert.equal(rSpec.statusCode, 200);
  assert.equal(rSpec.json().openapi, '3.1.0');
  assert.equal(Object.keys(rSpec.json().paths).length, 9);
});

test('/api/relay/ai supports OpenAI, Groq, and Gemini providers via mocked fetch', async () => {
  for (const [envObj, expectedProvider, mockResponse] of [
    [{ OPENAI_API_KEY: 'sk-test' }, 'openai', { choices: [{ message: { content: 'OpenAI ok' } }] }],
    [{ GROQ_API_KEY: 'gsk-test' }, 'groq', { choices: [{ message: { content: 'Groq ok' } }] }],
    [{ GEMINI_API_KEY: 'AIza-test' }, 'gemini', { candidates: [{ content: { parts: [{ text: 'Gemini ok' }] } }] }],
  ]) {
    const handler = buildAiHandler({
      env: envObj,
      rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }),
      fetchImpl: async () => ({ ok: true, json: async () => mockResponse }),
    });
    const res = makeRes();
    await handler({ method: 'POST', headers: {}, body: { question: 'What is Relay?' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().mode, 'cloud');
    assert.equal(res.json().provider, expectedProvider);
  }
});
