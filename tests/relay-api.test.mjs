import test from 'node:test';
import assert from 'node:assert/strict';

import { MemoryRelayStore } from '../server/relay-store.mjs';
import { buildHealthHandler } from '../api/relay/health.mjs';
import { buildSubmitHandler } from '../api/relay/submit.mjs';
import { buildStatusHandler } from '../api/relay/status.mjs';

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

test('health endpoint returns ok', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const res = makeRes();
  await buildHealthHandler({ getStore: () => store })({ method: 'GET', url: '/api/relay/health', headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().ok, true);
});

test('submit API enforces create (201), replay (200), conflict (409), and status lookup', async () => {
  const store = new MemoryRelayStore({ records: new Map(), locks: new Set() });
  const submit = buildSubmitHandler({ getStore: () => store });
  const status = buildStatusHandler({ getStore: () => store });

  const r1 = makeRes();
  await submit({
    method: 'POST', url: '/api/relay/submit',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'rlk_standalone_001' },
    body: { formId: 'demo', applicationId: 'standalone', payload: { msg: 'hello' } },
  }, r1);
  assert.equal(r1.statusCode, 201);

  const r2 = makeRes();
  await submit({
    method: 'POST', url: '/api/relay/submit',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'rlk_standalone_001' },
    body: { formId: 'demo', applicationId: 'standalone', payload: { msg: 'hello' } },
  }, r2);
  assert.equal(r2.statusCode, 200);
  assert.equal(r2.json().idempotentReplay, true);
  assert.equal(r2.json().receiptId, r1.json().receiptId);

  const r3 = makeRes();
  await submit({
    method: 'POST', url: '/api/relay/submit',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'rlk_standalone_001' },
    body: { formId: 'demo', applicationId: 'standalone', payload: { msg: 'CHANGED' } },
  }, r3);
  assert.equal(r3.statusCode, 409);

  const st = makeRes();
  await status({ method: 'GET', url: '/api/relay/status?key=rlk_standalone_001', headers: {} }, st);
  assert.equal(st.statusCode, 200);
  assert.equal(st.json().found, true);
});
