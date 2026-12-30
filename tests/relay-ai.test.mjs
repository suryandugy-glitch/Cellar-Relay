import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeDraft,
  summarizeDraft,
  suggestTitle,
  suggestTags,
  classifyPriority,
  extractActionItems,
  scanSensitiveLeaks,
  analyzeReadability,
  triageSubmissionFailure,
  answerLocalQuestion,
} from '../public/relay/relay-ai.js';
import { buildAiHandler } from '../api/relay/ai.mjs';
import { createRateLimiter } from '../server/relay-store.mjs';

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

test('local AI analyzes drafts, summarizes, tags, classifies urgency, and extracts action items', () => {
  const sample = `# Critical Network Outage Sector 4
Tower 4 went offline at 09:15 IST and customers cannot upload field reports.
This is an urgent P1 incident blocking the team deadline by Friday.
Please verify backup link status immediately and send a status update to ops.
Need to deploy the fallback relay config after testing.`;

  const res = analyzeDraft(sample);
  assert.equal(res.mode, 'local');
  assert.equal(res.suggestedTitle, 'Critical Network Outage Sector 4');
  assert.ok(res.tags.includes('ops'));
  assert.ok(res.tags.includes('urgent'));
  assert.equal(res.priority.priority, 'high');
  assert.ok(res.summary.length >= 2 && res.summary.length <= 3);
  assert.ok(res.actionItems.length >= 2);
  assert.ok(res.readability.score >= 25 && res.readability.score <= 100);

  assert.equal(classifyPriority('FYI brainstorm idea for later, no rush').priority, 'low');
  assert.equal(suggestTitle('Short note about weekly progress.'), 'Short note about weekly progress.');
  assert.ok(suggestTags('Study notes for exam chapter 3').includes('study'));
  assert.ok(summarizeDraft('First important sentence here. Second supporting detail follows nicely. Third note completes context. Fourth extra remark.').length === 3);
  assert.ok(extractActionItems('- [ ] Fix timeout handling').includes('Fix timeout handling'));
  assert.ok(analyzeReadability('Short clear sentence. Another clear one.').score >= 85);
});

test('secret leak scanner flags dangerous patterns WITHOUT leaking matched values', () => {
  const fakeKey = 'sk-testsecretvalue1234567890abcdef';
  const scan = scanSensitiveLeaks(`Do not paste ${fakeKey} or contact user@example.test`);
  assert.equal(scan.safe, false);
  assert.ok(scan.findings.some(f => f.kind === 'api-key' && f.severity === 'high'));
  assert.ok(scan.findings.some(f => f.kind === 'email' && f.severity === 'info'));
  // CRITICAL: scanner output must never echo back the raw secret value
  assert.ok(!JSON.stringify(scan).includes(fakeKey));

  const clean = scanSensitiveLeaks('Everything looks safe in this normal status note.');
  assert.equal(clean.safe, true);
  assert.equal(clean.findings.length, 0);
});

test('failure triage copilot explains STATUS_UNKNOWN, 409, 429, 401, and 503', () => {
  assert.match(triageSubmissionFailure({ status: 'STATUS_UNKNOWN' }).headline, /timed out/i);
  assert.match(triageSubmissionFailure({ status: 'FAILED', lastError: 'HTTP 409 conflict' }).headline, /conflict/i);
  assert.match(triageSubmissionFailure({ status: 'FAILED', lastError: 'HTTP 429 rate limit' }).headline, /rate limit/i);
  assert.match(triageSubmissionFailure({ status: 'FAILED', lastError: 'HTTP 401 unauthorized' }).headline, /authentication/i);
  assert.match(triageSubmissionFailure({ status: 'RETRY_WAIT', lastError: 'HTTP 503 outage', safeToRetry: true }).headline, /server outage/i);
});

test('local Q&A answers Relay questions offline without network calls', () => {
  const dup = answerLocalQuestion('How do duplicate idempotency keys work?');
  assert.equal(dup.mode, 'local');
  assert.match(dup.reply, /409/);
  const enc = answerLocalQuestion('Is my data encrypted in the vault?');
  assert.match(enc.reply, /AES-GCM-256/);
});

test('/api/relay/ai validates requests, uses honest local-fallback without keys, and supports cloud mock', async () => {
  const noKeyHandler = buildAiHandler({ env: {}, rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }) });

  const badMethod = makeRes();
  await noKeyHandler({ method: 'GET', headers: {} }, badMethod);
  assert.equal(badMethod.statusCode, 405);

  const emptyQ = makeRes();
  await noKeyHandler({ method: 'POST', headers: {}, body: { question: '' } }, emptyQ);
  assert.equal(emptyQ.statusCode, 400);

  const fallback = makeRes();
  await noKeyHandler({
    method: 'POST', headers: {},
    body: { question: 'What is STATUS_UNKNOWN?', context: { networkStatus: 'online', draftCount: 2, queueCount: 1 } },
  }, fallback);
  assert.equal(fallback.statusCode, 200);
  assert.equal(fallback.json().mode, 'local-fallback');
  assert.match(fallback.json().reply, /Verify status/i);

  const cloudHandler = buildAiHandler({
    env: { OPENROUTER_API_KEY: 'test-key-only' },
    rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Mock cloud reply about idempotency.' } }] }),
    }),
  });
  const cloudRes = makeRes();
  await cloudHandler({ method: 'POST', headers: {}, body: { question: 'Explain idempotency' } }, cloudRes);
  assert.equal(cloudRes.statusCode, 200);
  assert.equal(cloudRes.json().mode, 'cloud');
  assert.equal(cloudRes.json().provider, 'openrouter');

  // Anthropic Claude Messages API provider test (opt-in ANTHROPIC_API_KEY)
  let capturedUrl = '';
  let capturedHeaders = null;
  const claudeHandler = buildAiHandler({
    env: { ANTHROPIC_API_KEY: 'test-anthropic-key' },
    rateLimiter: createRateLimiter({ maxRequests: 10, windowMs: 60000 }),
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init.headers;
      return {
        ok: true,
        json: async () => ({ content: [{ type: 'text', text: 'Mock Claude reply about STATUS_UNKNOWN.' }] }),
      };
    },
  });
  const claudeRes = makeRes();
  await claudeHandler({ method: 'POST', headers: {}, body: { question: 'What is STATUS_UNKNOWN?' } }, claudeRes);
  assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
  assert.equal(capturedHeaders['x-api-key'], 'test-anthropic-key');
  assert.equal(capturedHeaders['anthropic-version'], '2023-06-01');
  assert.equal(claudeRes.statusCode, 200);
  assert.equal(claudeRes.json().mode, 'cloud');
  assert.equal(claudeRes.json().provider, 'anthropic');
  assert.match(claudeRes.json().reply, /Claude reply/);
});
