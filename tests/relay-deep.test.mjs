import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { MemoryStorageAdapter, STORES } from '../public/relay/indexeddb-adapter.js';
import { parseRetryAfterMs, classifyOutcome } from '../public/relay/retry-engine.js';
import { canonicalize, isValidIdempotencyKey } from '../public/relay/idempotency-manager.js';
import { encryptText, decryptText } from '../public/relay/crypto-vault.js';
import {
  analyzeReadability,
  extractActionItems,
  suggestTitle,
  classifyPriority,
} from '../public/relay/relay-ai.js';

test('MemoryStorageAdapter covers CRUD, clear, clearAll, and estimateUsage', async () => {
  const storage = new MemoryStorageAdapter();
  await storage.open();

  await storage.put(STORES.drafts, { id: 'd1', body: 'hello' });
  await storage.put(STORES.drafts, { id: 'd2', body: 'world' });
  assert.equal((await storage.get(STORES.drafts, 'd1')).body, 'hello');
  assert.equal(await storage.get(STORES.drafts, 'missing'), null);
  assert.equal((await storage.getAll(STORES.drafts)).length, 2);

  const usage = await storage.estimateUsage();
  assert.equal(usage.kind, 'memory');
  assert.ok(usage.usage > 0);

  await storage.delete(STORES.drafts, 'd1');
  assert.equal((await storage.getAll(STORES.drafts)).length, 1);

  await storage.clear(STORES.drafts);
  assert.equal((await storage.getAll(STORES.drafts)).length, 0);

  await storage.put(STORES.settings, { id: 's1', values: { a: 1 } });
  await storage.clearAll();
  assert.equal((await storage.getAll(STORES.settings)).length, 0);
});

test('RetryEngine handles HTTP-date Retry-After and classifies every HTTP status group', () => {
  const futureDate = new Date(Date.now() + 12000).toUTCString();
  const parsedDateMs = parseRetryAfterMs(futureDate);
  assert.ok(parsedDateMs >= 9000 && parsedDateMs <= 13000, `Unexpected HTTP-date delay: ${parsedDateMs}`);
  assert.equal(parseRetryAfterMs('5'), 5000);
  assert.equal(parseRetryAfterMs('-3'), null);
  assert.equal(parseRetryAfterMs('not-a-date'), null);
  assert.equal(parseRetryAfterMs(null), null);

  for (const status of [408, 425, 429, 500, 502, 503, 504]) {
    const safe = classifyOutcome({ status, safeToRetry: true });
    assert.equal(safe.kind, 'transient', `Expected transient for HTTP ${status}`);
    assert.equal(safe.retryable, true);
    assert.equal(safe.autoRetry, true, `Expected autoRetry for HTTP ${status}`);
    const unsafe = classifyOutcome({ status, safeToRetry: false });
    assert.equal(unsafe.autoRetry, false, `Must NOT auto-retry HTTP ${status} when safeToRetry=false`);
  }

  for (const [status, expectedKind] of [[400, 'validation'], [401, 'auth'], [403, 'auth'], [409, 'conflict'], [422, 'validation']]) {
    const res = classifyOutcome({ status, safeToRetry: true });
    assert.equal(res.kind, expectedKind);
    assert.equal(res.autoRetry, false, `Must NOT auto-retry non-transient HTTP ${status}`);
  }
  assert.equal(classifyOutcome({ timedOut: true, safeToRetry: true }).kind, 'unknown');
  assert.equal(classifyOutcome({ status: 201 }).kind, 'delivered');
});

test('Idempotency canonicalization handles nested objects, arrays, and key validation edge cases', () => {
  assert.equal(
    canonicalize({ z: [3, { b: 2, a: 1 }], a: null, b: true }),
    '{"a":null,"b":true,"z":[3,{"a":1,"b":2}]}'
  );
  assert.equal(canonicalize({ b: undefined, a: 1 }), '{"a":1}');

  assert.equal(isValidIdempotencyKey('rlk_valid_key-123.abc:01'), true);
  assert.equal(isValidIdempotencyKey('short'), false);
  assert.equal(isValidIdempotencyKey('x'.repeat(129)), false);
  assert.equal(isValidIdempotencyKey('bad key with spaces'), false);
  assert.equal(isValidIdempotencyKey(''), false);
});

test('Crypto vault handles empty string, unicode/emoji, corrupted ciphertext, and malformed envelopes', async () => {
  const emptyEnv = await encryptText('', 'strong-pass-1');
  assert.equal(await decryptText(emptyEnv, 'strong-pass-1'), '');

  const unicodeText = 'Offline café report — 📡🔥 日本語';
  const unicodeEnv = await encryptText(unicodeText, 'strong-pass-1');
  assert.equal(await decryptText(unicodeEnv, 'strong-pass-1'), unicodeText);

  // Flip last byte of ciphertext
  const bytes = Buffer.from(unicodeEnv.ct, 'base64');
  bytes[bytes.length - 1] ^= 0xff;
  await assert.rejects(
    () => decryptText({ ...unicodeEnv, ct: bytes.toString('base64') }, 'strong-pass-1'),
    /Decryption failed/
  );

  await assert.rejects(() => decryptText({ alg: 'XOR', salt: 'a', iv: 'b', ct: 'c' }, 'strong-pass-1'), /Invalid encrypted envelope/);
  await assert.rejects(() => decryptText(null, 'strong-pass-1'), /Invalid encrypted envelope/);
});

test('Relay AI edge cases: readability scoring, action extraction, markdown heading titles, priority levels', () => {
  assert.equal(analyzeReadability('').score, 0);
  const fillerText = 'Actually we basically literally just really very need to sort of fix this kind of bug in order to deploy.';
  const r = analyzeReadability(fillerText);
  assert.ok(r.score < 92, 'Filler-heavy text should lower readability score');
  assert.ok(r.tips.some(t => /filler/i.test(t)));

  const actions = extractActionItems('- [ ] Verify backup checksum\nPlease deploy fix by Friday\nRandom context line');
  assert.equal(actions.length, 2);
  assert.match(actions[0], /Verify backup checksum/);
  assert.match(actions[1], /deploy fix by Friday/i);

  assert.equal(suggestTitle('# Quarterly Outage Review\nBody text here.'), 'Quarterly Outage Review');
  assert.equal(suggestTitle(''), 'Untitled draft');

  assert.equal(classifyPriority('FYI low priority idea for later').priority, 'low');
  assert.equal(classifyPriority('Standard weekly note for team sync').priority, 'normal');
  assert.equal(classifyPriority('CRITICAL P0 production down outage').priority, 'high');
});

test('Security & config invariants: theme system, SW /api exclusion, MV3 minimal perms, and Vercel CSP headers', async () => {
  const themeJs = await readFile(resolve('public/relay-theme.js'), 'utf8');
  for (const t of ['dark', 'midnight', 'light', 'minimal']) {
    assert.match(themeJs, new RegExp(`'${t}'`), `Missing theme '${t}' in relay-theme.js`);
  }

  const sw = await readFile(resolve('public/relay-sw.js'), 'utf8');
  assert.match(sw, /request\.method\s*!==\s*'GET'/);
  assert.match(sw, /startsWith\('\/api\/'\)/);

  const extManifest = JSON.parse(await readFile(resolve('extensions/cellar-relay/manifest.json'), 'utf8'));
  assert.equal(extManifest.manifest_version, 3);
  assert.ok(!extManifest.permissions.includes('history'));
  assert.ok(!extManifest.permissions.includes('tabs'));
  assert.ok(!(extManifest.host_permissions || []).includes('<all_urls>'));

  const vercel = JSON.parse(await readFile(resolve('vercel.json'), 'utf8'));
  const hdrs = vercel.headers[0].headers;
  const csp = hdrs.find(h => h.key === 'Content-Security-Policy')?.value || '';
  assert.match(csp, /worker-src 'self'/);
  assert.match(csp, /manifest-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(hdrs.find(h => h.key === 'X-Content-Type-Options')?.value, 'nosniff');
  assert.equal(hdrs.find(h => h.key === 'Referrer-Policy')?.value, 'no-referrer');
});

test('All internal relative markdown links in README.md and docs/*.md resolve to existing files', async () => {
  const docFiles = [
    resolve('README.md'),
    ...(await readdir(resolve('docs')))
      .filter(f => f.endsWith('.md'))
      .map(f => resolve('docs', f)),
  ];
  const broken = [];
  for (const file of docFiles) {
    const text = await readFile(file, 'utf8');
    for (const match of text.matchAll(/\]\((\.[^)#?\s]+)(?:#[^)]*)?\)/g)) {
      const target = resolve(dirname(file), match[1]);
      if (!existsSync(target)) {
        broken.push(`${file}: ${match[1]}`);
      }
    }
  }
  assert.deepEqual(broken, [], `Broken internal markdown links: ${broken.join('; ')}`);
});
