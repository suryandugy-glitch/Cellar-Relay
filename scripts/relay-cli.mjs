#!/usr/bin/env node
/**
 * Cellar Relay CLI — Zero-dependency terminal utility for testing
 * any local or deployed Cellar Relay API endpoint and computing
 * canonical SHA-256 payload hashes & idempotency keys.
 *
 * Examples:
 *   node scripts/relay-cli.mjs key
 *   node scripts/relay-cli.mjs hash '{"name":"Ada","msg":"Hi"}'
 *   node scripts/relay-cli.mjs health https://cellar-csv.vercel.app
 *   node scripts/relay-cli.mjs submit http://127.0.0.1:4173 '{"msg":"Hello"}'
 *   node scripts/relay-cli.mjs status http://127.0.0.1:4173 rlk_abc12345
 */
import { canonicalize, generateId, hashPayload } from '../public/relay/idempotency-manager.js';

const [command, arg1, arg2, arg3] = process.argv.slice(2);

function usage() {
  console.log(`Cellar Relay CLI (v2.0.0)
Usage:
  key                                  Generate a valid Idempotency-Key
  hash <json>                          Compute canonical JSON + SHA-256 hash
  health [baseUrl]                     Probe GET /api/relay/health
  submit <baseUrl> <json> [key]        Send idempotent POST /api/relay/submit
  status <baseUrl> <idempotencyKey>    Lookup GET /api/relay/status?key=...`);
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

  if (command === 'status') {
    if (!arg1 || !arg2) throw new Error('Usage: status <baseUrl> <idempotencyKey>');
    const base = arg1.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/relay/status?key=${encodeURIComponent(arg2)}`);
    console.log(`HTTP ${res.status}`);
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
