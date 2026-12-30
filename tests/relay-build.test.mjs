import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve('public');

test('standalone Relay public output has all pages, assets, SDK, and CSP compliance (zero Studio assets)', async () => {
  for (const rel of [
    'index.html', 'relay.html', 'relay-app.html', 'relay-offline.html',
    'relay.css', 'relay-theme.js', 'relay-privacy.js', 'relay-icon.svg', 'relay-manifest.webmanifest', 'relay-sw.js',
    'relay-landing.js', 'relay-app.js',
    'relay/relay-client.js', 'relay/relay-client.d.ts',
  ]) {
    await access(resolve(root, rel));
  }
  for (const page of ['index.html', 'relay.html', 'relay-app.html', 'relay-offline.html']) {
    const html = await readFile(resolve(root, page), 'utf8');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${page} must not have inline scripts`);
    assert.doesNotMatch(html, /company-pages\.(css|js)|logo\.svg/, `${page} must remain independent from Cellar Studio assets`);
    for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
      assert.match(img[0], /\balt\s*=/i, `${page} img missing alt`);
    }
  }

  // Verify PWA manifest has valid Android install metadata & shortcuts
  const manifest = JSON.parse(await readFile(resolve(root, 'relay-manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './relay-app.html');
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3, 'manifest must define Android/desktop shortcuts');
  for (const shortcut of manifest.shortcuts) {
    assert.ok(shortcut.name && shortcut.url, 'each manifest shortcut needs name and url');
  }
});
