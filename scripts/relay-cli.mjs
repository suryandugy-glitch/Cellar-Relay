#!/usr/bin/env node
/**
 * Cellar Relay CLI (v4.0.0) — Zero-dependency terminal utility for desktop
 * and Android Termux: idempotency keys, SHA-256 verification, AES-GCM-256
 * encryption, offline AI draft analysis, batch submission, and health diagnostics.
 *
 * Examples:
 *   node scripts/relay-cli.mjs key
 *   node scripts/relay-cli.mjs hash '{"name":"Ada","msg":"Hi"}'
 *   node scripts/relay-cli.mjs verify '{"msg":"Hi","name":"Ada"}' <sha256>
 *   node scripts/relay-cli.mjs encrypt "Offline note" my-strong-pass
 *   node scripts/relay-cli.mjs decrypt '<envelopeJson>' my-strong-pass
 *   node scripts/relay-cli.mjs analyze "URGENT server outage in sector 4. Call ops."
 *   node scripts/relay-cli.mjs doctor https://cellar-csv.vercel.app
 *   node scripts/relay-cli.mjs batch http://127.0.0.1:4173 payloads.json
 */
import { readFile } from 'node:fs/promises';
import { canonicalize, generateId, hashPayload } from '../public/relay/idempotency-manager.js';
import { decryptText, encryptText, isVaultSupported } from '../public/relay/crypto-vault.js';
import { analyzeDraft, redactSensitiveText } from '../public/relay/relay-ai.js';

const [command, arg1, arg2, arg3] = process.argv.slice(2);

function usage() {
  console.log(`Cellar Relay CLI (v5.1.0)
Usage:
  key                                  Generate a valid Idempotency-Key
  hash <json>                          Compute canonical JSON + SHA-256 hash
  verify <json> <expectedSha256>       Verify canonical payload hash integrity
  encrypt <text> <passphrase>          Encrypt text with AES-GCM-256 + PBKDF2
  decrypt <envelopeJson> <passphrase>  Decrypt an AES-GCM-256 envelope
  redact <text>                        Scrub secrets/API keys/cards locally
  analyze <text>                       Run 100% offline Relay Intelligence analysis
  inspect <backup.json>                Show metadata-only summary of backup file
  doctor [baseUrl]                     Inspect Node/Crypto runtime & probe health
  health [baseUrl]                     Probe GET /api/relay/health
  submit <baseUrl> <json> [key]        Send idempotent POST /api/relay/submit
  batch <baseUrl> <file.json|.jsonl>   Submit multiple payloads with deterministic keys
  status <baseUrl> <idempotencyKey>    Lookup GET /api/relay/status?key=...
  stats [baseUrl]                      Fetch GET /api/relay/stats
  openapi [baseUrl]                    Fetch GET /api/relay/openapi (OpenAPI 3.1 JSON)
  verify-bulk <baseUrl> <k1,k2,...>    Bulk POST /api/relay/verify for multiple keys
  analyze-api <baseUrl> <text>         Stateless POST /api/relay/analyze`);
}

async function main() {
  if (!command || command === 'help' || command === '--help') return usage();

  if (command === 'key') {
    console.log(generateId('rlk'));
    return;
  }

  if (command === 'hash') {
    if (!arg1) throw new Error('Provide a JSON string to hash.');
    const payload = JSON.parse(arg1);
    console.log('canonical:', canonicalize(payload));
    console.log('sha256:   ', await hashPayload(payload));
    return;
  }

  if (command === 'verify') {
    if (!arg1 || !arg2) throw new Error('Usage: verify <jsonPayload> <expectedSha256>');
    const payload = JSON.parse(arg1);
    const actual = await hashPayload(payload);
    const ok = actual === arg2.trim().toLowerCase();
    console.log(JSON.stringify({ ok, expected: arg2.trim().toLowerCase(), actual }, null, 2));
    if (!ok) process.exitCode = 1;
    return;
  }

  if (command === 'encrypt') {
    if (!arg1 || !arg2) throw new Error('Usage: encrypt <text> <passphrase>');
    console.log(JSON.stringify(await encryptText(arg1, arg2), null, 2));
    return;
  }

  if (command === 'decrypt') {
    if (!arg1 || !arg2) throw new Error('Usage: decrypt <envelopeJson> <passphrase>');
    const env = JSON.parse(arg1);
    console.log(await decryptText(env, arg2));
    return;
  }

  if (command === 'redact') {
    if (!arg1) throw new Error('Usage: redact <text>');
    console.log(JSON.stringify(redactSensitiveText(arg1), null, 2));
    return;
  }

  if (command === 'inspect') {
    if (!arg1) throw new Error('Usage: inspect <backup.json>');
    const raw = await readFile(arg1, 'utf8');
    const parsed = JSON.parse(raw);
    const isEncrypted = parsed?.format === 'cellar-relay-encrypted-backup' || parsed?.alg === 'AES-GCM-256';
    const drafts = Array.isArray(parsed?.drafts) ? parsed.drafts : [];
    const submissions = Array.isArray(parsed?.submissions) ? parsed.submissions : [];
    const tagSet = new Set();
    drafts.forEach(d => Array.isArray(d?.tags) && d.tags.forEach(t => tagSet.add(String(t))));
    console.log(JSON.stringify({
      fileBytes: Buffer.byteLength(raw, 'utf8'),
      encrypted: isEncrypted,
      format: parsed?.format || parsed?.kind || 'standard-backup',
      draftCount: drafts.length,
      submissionCount: submissions.length,
      uniqueTags: Array.from(tagSet).sort(),
    }, null, 2));
    return;
  }

  if (command === 'analyze') {
    if (!arg1) throw new Error('Usage: analyze <text>');
    console.log(JSON.stringify(analyzeDraft(arg1), null, 2));
    return;
  }

  if (command === 'doctor') {
    const info = {
      cli: 'cellar-relay@5.1.0',
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      webCryptoVault: isVaultSupported(),
      fetchAvailable: typeof globalThis.fetch === 'function',
    };
    if (arg1) {
      const base = arg1.replace(/\/+$/, '');
      const t0 = Date.now();
      try {
        const res = await fetch(`${base}/api/relay/health`);
        info.health = { ok: res.ok, status: res.status, latencyMs: Date.now() - t0, body: await res.json().catch(() => null) };
      } catch (err) {
        info.health = { ok: false, error: err.message };
        process.exitCode = 1;
      }
    }
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  if (command === 'health') {
    const base = (arg1 || 'http://127.0.0.1:4173').replace(/\/+$/, '');
    const t0 = Date.now();
    const res = await fetch(`${base}/api/relay/health`);
    const ms = Date.now() - t0;
    console.log(`HTTP ${res.status} (${ms}ms)`);
    console.log(await res.text());
    return;
  }

  if (command === 'submit') {
    if (!arg1 || !arg2) throw new Error('Usage: submit <baseUrl> <jsonPayload> [idempotencyKey]');
    const base = arg1.replace(/\/+$/, '');
    const payload = JSON.parse(arg2);
    const key = arg3 || generateId('rlk');
    const res = await fetch(`${base}/api/relay/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ formId: 'cli', applicationId: 'relay-cli', payload }),
    });
    console.log(`HTTP ${res.status} · Idempotency-Key: ${key}`);
    console.log(await res.text());
    return;
  }

  if (command === 'batch') {
    if (!arg1 || !arg2) throw new Error('Usage: batch <baseUrl> <file.json|.jsonl>');
    const base = arg1.replace(/\/+$/, '');
    const raw = (await readFile(arg2, 'utf8')).trim();
    const items = raw.startsWith('[') ? JSON.parse(raw) : raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
    const results = [];
    for (let i = 0; i < items.length; i++) {
      const payload = items[i];
      const digest = await hashPayload(payload);
      const key = `rlb_${digest.slice(0, 24)}`;
      const res = await fetch(`${base}/api/relay/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ formId: 'cli-batch', applicationId: 'relay-cli', payload }),
      });
      results.push({ index: i, status: res.status, ok: res.ok, idempotencyKey: key });
    }
    console.log(JSON.stringify({ total: items.length, succeeded: results.filter(r => r.ok).length, results }, null, 2));
    return;
  }

  if (command === 'status') {
    if (!arg1 || !arg2) throw new Error('Usage: status <baseUrl> <idempotencyKey>');
    const base = arg1.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/relay/status?key=${encodeURIComponent(arg2)}`);
    console.log(`HTTP ${res.status}`);
    console.log(await res.text());
    return;
  }

  if (command === 'stats') {
    const base = (arg1 || 'http://127.0.0.1:4173').replace(/\/+$/, '');
    const res = await fetch(`${base}/api/relay/stats`);
    console.log(await res.text());
    return;
  }

  if (command === 'openapi') {
    const base = (arg1 || 'http://127.0.0.1:4173').replace(/\/+$/, '');
    const res = await fetch(`${base}/api/relay/openapi`);
    console.log(await res.text());
    return;
  }

  if (command === 'verify-bulk') {
    if (!arg1 || !arg2) throw new Error('Usage: verify-bulk <baseUrl> <key1,key2,...>');
    const base = arg1.replace(/\/+$/, '');
    const keys = arg2.split(',').map(k => k.trim()).filter(Boolean);
    const res = await fetch(`${base}/api/relay/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys }),
    });
    console.log(await res.text());
    return;
  }

  if (command === 'analyze-api') {
    if (!arg1 || !arg2) throw new Error('Usage: analyze-api <baseUrl> <text>');
    const base = arg1.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/relay/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'analyze', text: arg2 }),
    });
    console.log(await res.text());
    return;
  }

  usage();
  process.exitCode = 1;
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exitCode = 1;
});
