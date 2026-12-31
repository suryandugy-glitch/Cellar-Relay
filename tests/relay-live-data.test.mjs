import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FileRelayStore, SupabaseRelayStore, createRelayStore } from '../server/relay-store.mjs';
import { buildStatsHandler } from '../api/relay/stats.mjs';
import {
  parseCsv,
  parseDataFile,
  detectSensitiveColumns,
  validateCsvAgainstContract,
  rowsToSafePayloads,
} from '../public/relay/csv-import.js';
import { CellarRelay } from '../public/relay/relay-client.js';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';

test('FileRelayStore persists receipts across restarts with replay and conflict checks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'relay-file-store-'));
  try {
    const filePath = join(dir, 'relay-store.json');
    const store1 = new FileRelayStore({ filePath });
    assert.equal(store1.persistence, 'local-file-json');
    assert.equal(store1.count(), 0);

    const created = await store1.reserveAndCreate({
      idempotencyKey: 'rlk_persist_test_001',
      formId: 'sales-import',
      payloadHash: 'hash_abc',
      payloadSummary: { keys: ['id', 'amount'], count: 2 },
    });
    assert.equal(created.outcome, 'created');
    assert.equal(store1.count(), 1);

    // Reopen fresh instance from disk
    const store2 = new FileRelayStore({ filePath });
    assert.equal(store2.count(), 1);
    const replay = await store2.reserveAndCreate({
      idempotencyKey: 'rlk_persist_test_001',
      formId: 'sales-import',
      payloadHash: 'hash_abc',
      payloadSummary: { keys: ['id', 'amount'], count: 2 },
    });
    assert.equal(replay.outcome, 'replay');
    const conflict = await store2.reserveAndCreate({
      idempotencyKey: 'rlk_persist_test_001',
      formId: 'sales-import',
      payloadHash: 'hash_different',
      payloadSummary: { keys: ['id'], count: 1 },
    });
    assert.equal(conflict.outcome, 'conflict');

    const recent = store2.listRecent(10);
    assert.equal(recent.length, 1);
    assert.equal(recent[0].idempotencyKey, 'rlk_persist_test_001');

    const fromFactory = createRelayStore({ CELLAR_RELAY_DATA_FILE: filePath });
    assert.equal(fromFactory.persistence, 'local-file-json');
    assert.equal(fromFactory.count(), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SupabaseRelayStore.count parses Content-Range and listRecent maps metadata', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (init.method === 'HEAD') {
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-range', '0-0/42']]),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => [{
        receipt_id: 'rcpt_1',
        operation_id: 'op_1',
        idempotency_key: 'rlk_sb_001',
        application_id: 'app',
        form_id: 'orders',
        payload_hash: 'h1',
        payload_summary: { count: 1 },
        client_created_at: '2026-12-31T00:00:00Z',
        accepted_at: '2026-12-31T00:00:01Z',
        status: 'DELIVERED',
      }],
    };
  };

  const store = new SupabaseRelayStore({
    url: 'https://example.supabase.co',
    serviceRoleKey: 'fake-test-key',
    fetchImpl,
  });
  const total = await store.count();
  assert.equal(total, 42);
  const recent = await store.listRecent(5);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].receiptId, 'rcpt_1');
  assert.equal(recent[0].persistence, 'supabase-postgres');

  let raw = '';
  const res = { statusCode: 200, setHeader() {}, end(c = '') { raw += c; } };
  await buildStatsHandler({
    getStore: () => store,
    env: {
      CELLAR_SUPABASE_URL: 'https://example.supabase.co',
      CELLAR_SUPABASE_SERVICE_ROLE_KEY: 'super-secret-do-not-leak',
      ANTHROPIC_API_KEY: 'sk-ant-do-not-leak',
    },
  })({ method: 'GET', url: '/api/relay/stats', headers: {} }, res);
  assert.doesNotMatch(raw, /do-not-leak/);
  const body = JSON.parse(raw);
  assert.equal(body.recordCount, 42);
  assert.equal(body.durable, true);
  assert.equal(body.supabaseConfigured, true);
  assert.equal(body.aiProvidersConfigured.anthropic, true);
});

test('csv-import parses RFC 4180 CSV/JSON, flags sensitive columns, and validates contracts', () => {
  const csv = '\uFEFFid,name,amount,apiKey,notes\r\n1,"Patel, Maya",42.5,secret123,"Quoted ""note"""\r\n2,Ada,19,secret456,OK\r\n';
  const parsed = parseDataFile('orders.csv', csv);
  assert.equal(parsed.kind, 'csv');
  assert.equal(parsed.totalRows, 2);
  assert.equal(parsed.rows[0].name, 'Patel, Maya');
  assert.equal(parsed.rows[0].notes, 'Quoted "note"');
  assert.deepEqual(detectSensitiveColumns(parsed.headers), ['apiKey']);

  const pass = validateCsvAgainstContract(parsed, {
    columns: [
      { name: 'id', type: 'integer' },
      { name: 'amount', type: 'number' },
    ],
    forbidden: ['ssn'],
  });
  assert.equal(pass.ok, true);

  const fail = validateCsvAgainstContract(parsed, {
    required: ['id', 'region'],
    forbidden: ['apiKey'],
  });
  assert.equal(fail.ok, false);
  assert.ok(fail.issues.some(m => m.includes('region')));
  assert.ok(fail.issues.some(m => m.includes('apiKey')));

  const safe = rowsToSafePayloads(parsed, { excludeSensitive: true });
  assert.equal(safe.length, 2);
  assert.equal('apiKey' in safe[0].payload, false);
  assert.equal(safe[0].payload.name, 'Patel, Maya');

  const jsonParsed = parseDataFile('records.json', JSON.stringify([{ orderId: 10, otpCode: '9999' }]));
  assert.equal(jsonParsed.kind, 'json');
  assert.deepEqual(jsonParsed.sensitiveColumns, ['otpCode']);

  // Cellar Studio / Cellar Guard v2 cellar.json contract format
  const salesParsed = parseDataFile('sales.csv', 'order_id,sku,total_cents,currency\nORD-1,SKU-A,2500,INR\nORD-2,SKU-B,990,USD\n');
  const v2Contract = {
    version: 2,
    integrations: [
      { id: 'inventory-report', required: ['order_id', 'sku'], minRows: 1, rules: { order_id: { notEmpty: true, unique: true }, sku: { notEmpty: true } } },
      { id: 'finance-summary', required: ['total_cents', 'currency'], rules: { total_cents: { type: 'integer', min: 0 }, currency: { notEmpty: true, enum: ['INR', 'USD', 'EUR'] } } },
    ],
  };
  const v2Pass = validateCsvAgainstContract(salesParsed, v2Contract);
  assert.equal(v2Pass.ok, true);
  assert.equal(v2Pass.checkedColumns, 8);

  const badSales = parseDataFile('bad.csv', 'order_id,sku,total_cents,currency\nORD-1,SKU-A,-5,GBP\nORD-1,,10,INR\n');
  const v2Fail = validateCsvAgainstContract(badSales, v2Contract);
  assert.equal(v2Fail.ok, false);
  assert.ok(v2Fail.issues.some(m => m.includes('duplicate')));
  assert.ok(v2Fail.issues.some(m => m.includes('below min')));
  assert.ok(v2Fail.issues.some(m => m.includes('not in [INR, USD, EUR]')));
  assert.ok(v2Fail.issues.some(m => m.includes('must not be empty')));

  const empty = parseCsv('');
  assert.equal(empty.totalRows, 0);
});

test('CellarRelay.setApiBaseUrl validates origins and updates endpoints cleanly', async () => {
  const relay = new CellarRelay({
    storage: new MemoryStorageAdapter(),
    enableBackgroundProbes: false,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, persistence: 'local-file-json' }) }),
  });
  await relay.init();
  await relay.setApiBaseUrl('https://relay.example.org/');
  assert.equal(relay.getApiBaseUrl(), 'https://relay.example.org');
  assert.equal(relay.endpoint, 'https://relay.example.org/api/relay/submit');
  assert.equal(relay.statsEndpoint, 'https://relay.example.org/api/relay/stats');
  await relay.setApiBaseUrl('http://127.0.0.1:4173');
  assert.equal(relay.endpoint, 'http://127.0.0.1:4173/api/relay/submit');
  await assert.rejects(() => relay.setApiBaseUrl('http://insecure.example.com'), /https/i);
  await relay.setApiBaseUrl('');
  assert.equal(relay.endpoint, '/api/relay/submit');
  relay.destroy();
});
