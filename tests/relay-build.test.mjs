import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve('public');

test('standalone Relay public output has all pages, assets, SDK, and CSP compliance', async () => {
  for (const rel of [
    'index.html', 'relay.html', 'relay-app.html', 'relay-offline.html',
    'relay.css', 'relay-icon.svg', 'relay-manifest.webmanifest', 'relay-sw.js',
    'relay-landing.js', 'relay-app.js', 'logo.svg',
    'relay/relay-client.js', 'relay/relay-client.d.ts',
  ]) {
    await access(resolve(root, rel));
  }
  for (const page of ['index.html', 'relay.html', 'relay-app.html', 'relay-offline.html']) {
    const html = await readFile(resolve(root, page), 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${page} must not have inline scripts`);
    for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
      assert.match(img[0], /\balt\s*=/i, `${page} img missing alt`);
    }
  }
});
