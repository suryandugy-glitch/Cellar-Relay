import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

test('Android PWA manifest icons have exact PNG dimensions, share_target, and valid shortcuts', async () => {
  const manifest = JSON.parse(await readFile(resolve('public/relay-manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'any');
  assert.equal(manifest.share_target?.method, 'GET');
  assert.equal(manifest.share_target?.action, './relay-app.html');
  assert.deepEqual(manifest.share_target?.params, { title: 'title', text: 'text', url: 'url' });
  assert.equal(manifest.shortcuts?.length, 4);

  const checks = [
    { sizes: '192x192', purpose: 'any', w: 192, h: 192 },
    { sizes: '512x512', purpose: 'any', w: 512, h: 512 },
    { sizes: '512x512', purpose: 'maskable', w: 512, h: 512 },
  ];
  for (const c of checks) {
    const icon = manifest.icons.find(i => i.sizes === c.sizes && i.purpose === c.purpose && i.type === 'image/png');
    assert.ok(icon, `Missing ${c.sizes} ${c.purpose} PNG icon`);
    const buf = await readFile(resolve('public', icon.src.replace(/^\.\//, '')));
    assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(buf.readUInt32BE(16), c.w, `${icon.src} width mismatch`);
    assert.equal(buf.readUInt32BE(20), c.h, `${icon.src} height mismatch`);
  }
});

test('Android TWA template and assetlinks match PWA manifest', async () => {
  const manifest = JSON.parse(await readFile(resolve('public/relay-manifest.webmanifest'), 'utf8'));
  const twa = JSON.parse(await readFile(resolve('android/twa-manifest.template.json'), 'utf8'));
  const assetlinks = JSON.parse(await readFile(resolve('android/assetlinks.json.template'), 'utf8'));

  assert.equal(twa.packageId, assetlinks[0].target.package_name);
  assert.equal(twa.orientation, manifest.orientation);
  assert.equal(twa.display, manifest.display);
  assert.equal(twa.startUrl, '/relay-app.html');
  assert.equal(twa.shortcuts.length, manifest.shortcuts.length);
  assert.match(twa.iconUrl, /^https:\/\//);
  assert.match(twa.maskableIconUrl, /^https:\/\//);
  assert.ok(assetlinks[0].relation.includes('delegate_permission/common.handle_all_urls'));
});

test('Service Worker handles offline Android Web Share Target (?title=&text=&url=), skips /api, and deep-links notificationclick', async () => {
  const code = await readFile(resolve('public/relay-sw.js'), 'utf8');
  const listeners = new Map();
  const cachedResponses = new Map([
    ['https://relay.test/relay-app.html', { ok: true, id: 'app-shell' }],
    ['https://relay.test/relay-offline.html', { ok: true, id: 'offline-page' }],
  ]);
  const cachePuts = [];
  const postedMessages = [];
  let focused = false;
  let notificationClosed = false;

  const sandbox = {
    URL,
    Date,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    self: {
      location: { origin: 'https://relay.test' },
      addEventListener(type, fn) { listeners.set(type, fn); },
      skipWaiting() {},
      clients: {
        claim() {},
        async matchAll() {
          return [{
            url: 'https://relay.test/relay-app.html',
            postMessage(msg) { postedMessages.push(msg); },
            focus() { focused = true; return Promise.resolve(); },
          }];
        },
        async openWindow() { throw new Error('Should focus existing window'); },
      },
    },
    caches: {
      async match(req, opts = {}) {
        const raw = typeof req === 'string' ? new URL(req, 'https://relay.test/').href : req.url;
        if (cachedResponses.has(raw)) return cachedResponses.get(raw);
        if (opts.ignoreSearch) {
          const u = new URL(raw);
          return cachedResponses.get(`${u.origin}${u.pathname}`) || null;
        }
        return null;
      },
      async open() {
        return {
          async put(key, val) { cachePuts.push({ key: typeof key === 'string' ? key : key.url, val }); },
        };
      },
    },
    async fetch(req) {
      throw new Error(`Offline: ${req.url || req}`);
    },
  };
  vm.runInNewContext(code, sandbox);

  const fetchHandler = listeners.get('fetch');
  assert.ok(fetchHandler, 'SW must register fetch listener');

  // Offline Web Share Target navigation MUST hit cached /relay-app.html via ignoreSearch
  let shareResp;
  fetchHandler({
    request: { method: 'GET', mode: 'navigate', url: 'https://relay.test/relay-app.html?title=Hi&text=Notes&url=https://example.org' },
    respondWith(p) { shareResp = p; },
  });
  assert.equal((await shareResp)?.id, 'app-shell');

  // /api/* GET MUST NOT be intercepted
  let apiIntercepted = false;
  fetchHandler({
    request: { method: 'GET', mode: 'cors', url: 'https://relay.test/api/relay/stats' },
    respondWith() { apiIntercepted = true; },
  });
  assert.equal(apiIntercepted, false);

  // notificationclick MUST focus existing client and post RELAY_OPEN_TAB -> queue
  let clickPromise;
  listeners.get('notificationclick')({
    notification: { close() { notificationClosed = true; }, data: { url: './relay-app.html#queue' } },
    waitUntil(p) { clickPromise = p; },
  });
  await clickPromise;
  assert.equal(notificationClosed, true);
  assert.equal(focused, true);
  assert.deepEqual(JSON.parse(JSON.stringify(postedMessages)), [{ type: 'RELAY_OPEN_TAB', tab: 'queue' }]);
});

test('Termux script uses LF endings, wake-lock guards, and ANDROID_SETUP.md matches live SW cache version', async () => {
  const shBuf = await readFile(resolve('public/downloads/cellar-relay-android.sh'));
  assert.equal(shBuf.includes(13), false, 'cellar-relay-android.sh must use LF-only line endings');
  const sh = shBuf.toString('utf8');
  assert.match(sh, /^#!\/usr\/bin\/env sh\n/);
  assert.match(sh, /termux-wake-lock/);
  assert.match(sh, /termux-wake-unlock/);
  for (const cmd of ['start)', 'stop)', 'status)', 'logs)', 'update)', 'test)']) {
    assert.ok(sh.includes(cmd), `Missing Termux command: ${cmd}`);
  }

  const sw = await readFile(resolve('public/relay-sw.js'), 'utf8');
  const m = sw.match(/const CACHE_NAME = '([^']+)'/);
  assert.ok(m, 'Missing CACHE_NAME in relay-sw.js');
  const doc = await readFile(resolve('docs/ANDROID_SETUP.md'), 'utf8');
  assert.ok(doc.includes(m[1]), `docs/ANDROID_SETUP.md must reference current SW cache ${m[1]}`);

  const css = await readFile(resolve('public/relay.css'), 'utf8');
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /overscroll-behavior-y:\s*contain/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /100dvh/);
});
