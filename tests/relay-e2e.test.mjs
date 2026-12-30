import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, resolve } from 'node:path';

import { CellarRelay, MemoryStorageAdapter, SUBMISSION_STATES } from '../public/relay/relay-client.js';
import healthHandler from '../api/relay/health.mjs';
import submitHandler from '../api/relay/submit.mjs';
import statusHandler from '../api/relay/status.mjs';

const publicDir = resolve('public');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
};

async function startTestServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/relay/health') return healthHandler(req, res);
    if (url.pathname === '/api/relay/submit') return submitHandler(req, res);
    if (url.pathname === '/api/relay/status') return statusHandler(req, res);

    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
    const safePath = normalize(resolve(publicDir, rel));
    if (!safePath.startsWith(publicDir)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    try {
      const content = await readFile(safePath);
      res.setHeader('Content-Type', mimeTypes[extname(safePath)] || 'application/octet-stream');
      res.end(content);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

test('full end-to-end HTTP server + CellarRelay SDK lifecycle', async () => {
  const { server, base } = await startTestServer();
  const relay = new CellarRelay({
    applicationId: 'e2e-suite',
    endpoint: `${base}/api/relay/submit`,
    statusEndpoint: `${base}/api/relay/status`,
    healthEndpoint: `${base}/api/relay/health`,
    storage: new MemoryStorageAdapter(),
    enableBackgroundProbes: false,
  });

  try {
    // 1. All public pages, styles, scripts, manifest, SW, and SDK assets serve 200
    for (const p of [
      '/', '/relay.html', '/relay-app.html', '/relay-offline.html',
      '/relay.css', '/relay-theme.js', '/relay-icon.svg', '/relay-manifest.webmanifest',
      '/relay-sw.js', '/relay-landing.js', '/relay-app.js',
      '/relay/relay-client.js', '/relay/relay-client.d.ts',
    ]) {
      const res = await fetch(`${base}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
    }

    // 2. Initialize SDK and verify health probe
    await relay.init();
    const health = await relay.network.probe('e2e');
    assert.equal(health.status, 'online');
    assert.equal(health.persistence, 'ephemeral-memory');

    // 3. Submit new record via real HTTP endpoint -> 201 Delivered
    const first = await relay.submit({
      formId: 'e2e-form',
      priority: 'high',
      payload: { name: 'Maya', message: 'End-to-end resilient payload' },
      skipDuplicateGuard: true,
    });
    assert.equal(first.delivered, true);
    assert.equal(first.record.status, SUBMISSION_STATES.DELIVERED);
    const key = first.record.idempotencyKey;
    const rcptId = first.record.receipt.receiptId;

    // 4. Replay exact same key -> 200 idempotent replay, identical receipt
    const replay = await relay.submit({
      formId: 'e2e-form',
      payload: { name: 'Maya', message: 'End-to-end resilient payload' },
      idempotencyKey: key,
      skipDuplicateGuard: true,
    });
    assert.equal(replay.record.status, SUBMISSION_STATES.DELIVERED);
    assert.equal(replay.record.receipt.idempotentReplay, true);
    assert.equal(replay.record.receipt.receiptId, rcptId);

    // 5. Conflicting payload with same key -> FAILED (HTTP 409)
    const conflict = await relay.submit({
      formId: 'e2e-form',
      payload: { name: 'Maya', message: 'MODIFIED PAYLOAD' },
      idempotencyKey: key,
      skipDuplicateGuard: true,
    });
    assert.equal(conflict.record.status, SUBMISSION_STATES.FAILED);
    assert.match(conflict.record.lastError, /conflict/i);

    // 6. Status endpoint confirms accepted record
    const statusCheck = await relay.checkStatus(first.record.id);
    assert.equal(statusCheck.found, true);

    // 7. Export receipt JSON
    const receiptJson = JSON.parse(await relay.exportReceipt(first.record.id));
    assert.equal(receiptJson.receipt.receiptId, rcptId);

    // 8. Templates, pinning, version history & privacy-safe diagnostics
    const draft = await relay.createDraftFromTemplate('incident-report');
    assert.equal(draft.formId, 'incident-report');
    const pinned = await relay.toggleDraftPin(draft.id);
    assert.equal(pinned.pinned, true);

    const secretMarker = 'TOP_SECRET_DRAFT_CONTENT_XYZ';
    await relay.drafts.saveDraft({ formId: 'priv', draftId: 'draft:priv', fields: { message: secretMarker }, explicit: true });
    const diagText = await relay.exportDiagnostics();
    assert.doesNotMatch(diagText, new RegExp(secretMarker), 'Diagnostics must NEVER leak draft contents');
    const diag = JSON.parse(diagText);
    assert.equal(diag.version, '4.1.0');
    assert.equal(diag.counts.pinnedDrafts, 1);

    // 9. Method guards & malformed JSON
    const badMethod = await fetch(`${base}/api/relay/submit`, { method: 'GET' });
    assert.equal(badMethod.status, 405);
    const badJson = await fetch(`${base}/api/relay/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'rlk_bad_json_01' },
      body: '{not-valid-json',
    });
    assert.equal(badJson.status, 400);
  } finally {
    relay.destroy();
    await new Promise(r => server.close(r));
  }
});
