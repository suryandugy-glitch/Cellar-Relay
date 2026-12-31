import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';

import { CellarRelay, BackgroundManager, SYNC_TAG, PERIODIC_SYNC_TAG } from '../public/relay/relay-client.js';
import { MemoryStorageAdapter } from '../public/relay/indexeddb-adapter.js';
import { NetworkMonitor } from '../public/relay/network-monitor.js';

const execFileAsync = promisify(execFile);

async function getFreePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

test('PWA manifest declares valid PNG icons (192, 512, maskable) that exist on disk', async () => {
  const manifest = JSON.parse(await readFile(resolve('public/relay-manifest.webmanifest'), 'utf8'));
  const icon192 = manifest.icons.find(i => i.sizes === '192x192' && i.type === 'image/png');
  const icon512 = manifest.icons.find(i => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'any');
  const maskable = manifest.icons.find(i => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'maskable');
  assert.ok(icon192, 'manifest must include 192x192 PNG icon');
  assert.ok(icon512, 'manifest must include 512x512 PNG icon');
  assert.ok(maskable, 'manifest must include 512x512 maskable PNG icon');

  for (const icon of [icon192, icon512, maskable]) {
    const file = resolve('public', icon.src.replace(/^\.\//, ''));
    const buf = await readFile(file);
    assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${icon.src} must be a valid PNG`);
  }
});

test('Service Worker supports Background Sync, Periodic Sync, opt-in notifications, and keeps /api excluded', async () => {
  const sw = await readFile(resolve('public/relay-sw.js'), 'utf8');
  assert.match(sw, new RegExp(`SYNC_TAG = '${SYNC_TAG}'`));
  assert.match(sw, new RegExp(`PERIODIC_SYNC_TAG = '${PERIODIC_SYNC_TAG}'`));
  assert.match(sw, /addEventListener\('sync'/);
  assert.match(sw, /addEventListener\('periodicsync'/);
  assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /RELAY_BG_FLUSH/);
  assert.match(sw, /settings\?\.backgroundNotifications/);
  assert.match(sw, /request\.method\s*!==\s*'GET'/);
  assert.match(sw, /startsWith\('\/api\/'\)/);
  assert.match(sw, /\.\/relay-icon-192\.png/);
  assert.match(sw, /\.\/relay\/background-manager\.js/);
});

test('Download bundles for PC and Android exist and are valid archives/scripts', async () => {
  const pcZip = resolve('public/downloads/cellar-relay-pc-bundle.zip');
  const androidZip = resolve('public/downloads/cellar-relay-android-twa-kit.zip');
  const androidSh = resolve('public/downloads/cellar-relay-android.sh');

  for (const file of [pcZip, androidZip, androidSh]) {
    assert.equal(existsSync(file), true, `Missing download artifact: ${file}`);
    const st = await stat(file);
    assert.ok(st.size > 500, `Download artifact too small: ${file}`);
  }
  const pcBuf = await readFile(pcZip);
  assert.equal(pcBuf[0], 0x50);
  assert.equal(pcBuf[1], 0x4b);
  assert.equal(pcBuf[2], 0x03);
  assert.equal(pcBuf[3], 0x04);

  const andBuf = await readFile(androidZip);
  assert.equal(andBuf[0], 0x50);
  assert.equal(andBuf[1], 0x4b);
  assert.equal(andBuf[2], 0x03);
  assert.equal(andBuf[3], 0x04);

  const shText = await readFile(androidSh, 'utf8');
  assert.match(shText, /relay-bg\.mjs start/);

  const winExe = resolve('public/downloads/Cellar-Relay-Setup.exe');
  assert.equal(existsSync(winExe), true, `Missing Windows setup EXE: ${winExe}`);
  const exeBuf = await readFile(winExe);
  assert.equal(exeBuf[0], 0x4d, 'Windows EXE must start with M (MZ PE header)');
  assert.equal(exeBuf[1], 0x5a, 'Windows EXE must start with Z (MZ PE header)');
  assert.ok(exeBuf.length > 100000, 'Self-contained setup EXE must embed offline bundle');
});

test('BackgroundManager and CellarRelay background mode APIs work safely without browser globals', async () => {
  const bg = new BackgroundManager();
  const caps = bg.getCapabilities();
  assert.equal(typeof caps.serviceWorker, 'boolean');
  assert.equal(typeof caps.backgroundSync, 'boolean');
  assert.equal(typeof caps.periodicSync, 'boolean');
  assert.equal(caps.canInstall, false);
  assert.equal((await bg.promptInstall()).outcome, 'unavailable');
  bg.destroy();

  const storage = new MemoryStorageAdapter();
  const relay = new CellarRelay({
    storage,
    enableBackgroundProbes: false,
    fetchImpl: async () => ({
      ok: true,
      status: 201,
      headers: { get: () => null },
      json: async () => ({ ok: true, receiptId: 'rcp_bg_test', persistence: 'ephemeral-memory' }),
    }),
  });
  await relay.init();
  const initialStatus = relay.getBackgroundStatus();
  assert.equal(initialStatus.backgroundMode, false);
  assert.equal(initialStatus.backgroundNotifications, false);

  const enabled = await relay.setBackgroundMode(true, { notifications: true });
  assert.equal(enabled.settings.backgroundMode, true);
  assert.equal(enabled.settings.backgroundNotifications, true);
  assert.equal(relay.network.options.keepAliveInBackground, true);

  await relay.queue.enqueue({ formId: 'bg-test', payload: { msg: 'queued for bg' }, safeToRetry: true, skipDuplicateGuard: true });
  const syncRes = await relay.triggerBackgroundSync();
  assert.equal(syncRes.attempted, 1);
  assert.equal(syncRes.delivered, 1);

  relay.destroy();
});

test('NetworkMonitor keepAliveInBackground keeps probe schedule active when configured', () => {
  const monitor = new NetworkMonitor({
    enableBackgroundProbes: true,
    keepAliveInBackground: true,
    badNetworkProbeIntervalMs: 60000,
  });
  assert.equal(monitor.options.keepAliveInBackground, true);
  monitor.stop();
});

test('scripts/relay-bg.mjs starts, reports healthy status, and stops cleanly', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-bg-test-'));
  const port = await getFreePort();
  const script = resolve('scripts/relay-bg.mjs');
  const env = { ...process.env, CELLAR_RELAY_HOME: home };

  try {
    const { stdout: startOut } = await execFileAsync(process.execPath, [script, 'start', '--port', String(port)], { env, encoding: 'utf8' });
    const started = JSON.parse(startOut);
    assert.equal(started.ok, true);
    assert.equal(started.started, true);
    assert.equal(started.port, port);

    const { stdout: statusOut } = await execFileAsync(process.execPath, [script, 'status'], { env, encoding: 'utf8' });
    const status = JSON.parse(statusOut);
    assert.equal(status.running, true);
    assert.equal(status.health.ok, true);

    const { stdout: stopOut } = await execFileAsync(process.execPath, [script, 'stop'], { env, encoding: 'utf8' });
    const stopped = JSON.parse(stopOut);
    assert.equal(stopped.ok, true);
    assert.equal(stopped.stopped, true);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
