import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  createTransferCapsule,
  inspectTransferCapsule,
  openTransferCapsule,
  buildCapsuleUrl,
  CAPSULE_PREFIX,
} from '../public/relay/transfer-capsule.js';
import { encodeQrMatrix, renderQrSvg, rsComputeRemainder } from '../public/relay/qr-svg.js';

function maskBit(maskId, r, c) {
  switch (maskId) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return (c % 3) === 0;
    case 3: return ((r + c) % 3) === 0;
    case 4: return (((r >> 1) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function readFormatCopy1(mat) {
  let v = 0;
  for (let i = 0; i <= 5; i++) v = (v << 1) | mat[8][i];
  v = (v << 1) | mat[8][7];
  v = (v << 1) | mat[8][8];
  v = (v << 1) | mat[7][8];
  for (let i = 5; i >= 0; i--) v = (v << 1) | mat[i][8];
  return v;
}

function readFormatCopy2(mat, size) {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = (v << 1) | mat[size - 1 - i][8];
  for (let i = 7; i >= 0; i--) v = (v << 1) | mat[8][size - 1 - i];
  return v;
}

function readBytePayloadFromMatrix(qr) {
  const { size, modules, mask, version } = qr;
  // Build reserved mask matching ISO/IEC 18004 functional patterns
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));
  const markRect = (r0, c0, h, w) => {
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) {
        if (r >= 0 && c >= 0 && r < size && c < size) reserved[r][c] = 1;
      }
    }
  };
  markRect(0, 0, 9, 9);
  markRect(0, size - 8, 9, 8);
  markRect(size - 8, 0, 8, 9);
  for (let i = 0; i < size; i++) { reserved[6][i] = 1; reserved[i][6] = 1; }
  const alignTable = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
  for (const ar of alignTable[version]) {
    for (const ac of alignTable[version]) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
      markRect(ar - 2, ac - 2, 5, 5);
    }
  }
  if (version >= 7) {
    markRect(0, size - 11, 6, 3);
    markRect(size - 11, 0, 3, 6);
  }

  const bits = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? (size - 1 - step) : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!reserved[r][c]) {
          bits.push(modules[r][c] ^ (maskBit(mask, r, c) ? 1 : 0));
        }
      }
    }
    upward = !upward;
  }

  const readInt = (start, len) => {
    let val = 0;
    for (let i = 0; i < len; i++) val = (val << 1) | bits[start + i];
    return val;
  };
  const mode = readInt(0, 4);
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readInt(4, countBits);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) bytes[i] = readInt(4 + countBits + i * 8, 8);
  return { mode, text: new TextDecoder().decode(bytes) };
}

test('Transfer Capsule compresses plaintext draft, keeps data in URL fragment only, and round-trips', async () => {
  const repeated = 'Cellar Relay offline continuity check. '.repeat(25);
  const cap = await createTransferCapsule({
    title: 'Field Outage Note',
    formId: 'field-ops',
    tags: ['ops', 'urgent'],
    fields: { body: repeated },
  });
  assert.ok(cap.token.startsWith(CAPSULE_PREFIX));
  assert.equal(cap.encrypted, false);
  assert.ok(cap.savingsPct >= 40, `Expected significant deflate compression, got ${cap.savingsPct}%`);

  const url = buildCapsuleUrl('https://cellar-csv.vercel.app/relay-app.html?ignored=1', cap.token);
  assert.ok(url.startsWith('https://cellar-csv.vercel.app/relay-app.html#capsule='), 'Capsule must travel only in URL fragment #');

  const meta = await inspectTransferCapsule(cap.token);
  assert.equal(meta.encrypted, false);

  const opened = await openTransferCapsule(cap.token);
  assert.equal(opened.title, 'Field Outage Note');
  assert.deepEqual(opened.tags, ['ops', 'urgent']);
  assert.equal(opened.fields.body, repeated);
});

test('Transfer Capsule encrypts with AES-GCM-256, never exposes plaintext, and enforces passphrase', async () => {
  const secret = 'ULTRA_SECRET_FIELD_REPORT_📡_2026';
  const cap = await createTransferCapsule(
    { title: 'Encrypted Report', tags: ['security'], fields: { body: secret } },
    { passphrase: 'correct-horse-battery' }
  );
  assert.equal(cap.encrypted, true);
  assert.ok(!cap.token.includes('ULTRA_SECRET'), 'Token must never expose plaintext');

  const meta = await inspectTransferCapsule(cap.token);
  assert.equal(meta.encrypted, true);

  await assert.rejects(() => openTransferCapsule(cap.token), /passphrase/i);
  await assert.rejects(() => openTransferCapsule(cap.token, { passphrase: 'wrong-password' }), /Decryption failed/i);

  const opened = await openTransferCapsule(cap.token, { passphrase: 'correct-horse-battery' });
  assert.equal(opened.fields.body, secret);
  assert.equal(opened.title, 'Encrypted Report');
});

test('Pure-JS QR encoder produces valid RS syndromes, identical ISO format copies, and decodable payloads', () => {
  // Reed-Solomon GF(256) zero-syndrome check
  const sampleData = new Uint8Array([0x40, 0xd2, 0x75, 0x47, 0x76, 0x17, 0x32, 0x06, 0x27, 0x26, 0x96, 0xc6, 0xc6, 0x96, 0x70, 0xec, 0x11, 0xec, 0x11]);
  const ec = rsComputeRemainder(sampleData, 7);
  const codeword = new Uint8Array(sampleData.length + ec.length);
  codeword.set(sampleData);
  codeword.set(ec, sampleData.length);
  const syndrome = rsComputeRemainder(codeword, 7);
  assert.deepEqual([...syndrome], [0, 0, 0, 0, 0, 0, 0], 'RS codeword syndrome must be all zeros');

  // Round-trip QR decode across Version 1, Version 3, and Version 5 payloads (single-block)
  for (const payload of [
    'HELLO',
    'https://cellar-csv.vercel.app/relay-app.html',
    'https://cellar-csv.vercel.app/relay-app.html#capsule=rc1_z.test-payload-0123456789',
  ]) {
    const qr = encodeQrMatrix(payload);
    assert.equal(qr.size, 17 + qr.version * 4);
    assert.equal(qr.modules[qr.size - 8][8], 1, 'Dark module must be set');
    // Both ISO format info copies must be identical
    const f1 = readFormatCopy1(qr.modules);
    const f2 = readFormatCopy2(qr.modules, qr.size);
    assert.equal(f1, f2, `Format info Copy 1 (${f1.toString(2)}) != Copy 2 (${f2.toString(2)})`);
    // Timing pattern check
    for (let i = 8; i < qr.size - 8; i++) {
      assert.equal(qr.modules[6][i], (i & 1) === 0 ? 1 : 0);
      assert.equal(qr.modules[i][6], (i & 1) === 0 ? 1 : 0);
    }
    // Unmask & decode exact byte stream
    const decoded = readBytePayloadFromMatrix(qr);
    assert.equal(decoded.mode, 0b0100);
    assert.equal(decoded.text, payload);
  }

  // Version 7+ check (version info blocks + size)
  const v7Text = 'A'.repeat(145);
  const qr7 = encodeQrMatrix(v7Text);
  assert.ok(qr7.version >= 7);
  assert.equal(readFormatCopy1(qr7.modules), readFormatCopy2(qr7.modules, qr7.size));

  const svg = renderQrSvg('https://cellar-csv.vercel.app/relay.html');
  assert.match(svg, /^<svg[^>]*shape-rendering="crispEdges"/);
  assert.match(svg, /<path d="M/);
});

test('relay-theme.js uses View Transitions safely and respects reduced motion & Bad-Network Mode', async () => {
  const themeJs = await readFile(resolve('public/relay-theme.js'), 'utf8');
  assert.match(themeJs, /startViewTransition/);
  assert.match(themeJs, /prefers-reduced-motion/);
  assert.match(themeJs, /data-relay-bad-network/);
});
