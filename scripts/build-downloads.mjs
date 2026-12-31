#!/usr/bin/env node
/**
 * Cellar Relay — Zero-Dependency Download Bundle Builder
 *
 * Builds real, working downloadable packages in public/downloads/:
 *   - cellar-relay-pc-bundle.zip      (Windows/macOS/Linux background daemon + offline app)
 *   - cellar-relay-android-twa-kit.zip (Android TWA/APK builder kit + PNG icons + Termux script)
 *   - cellar-relay-android.sh          (Direct Termux installer & background runner script)
 *
 * Uses pure Node.js (node:zlib + CRC32) — zero external dependencies.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join, relative, dirname } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');
const publicDir = resolve(root, 'public');
const outDir = resolve(publicDir, 'downloads');

mkdirSync(outDir, { recursive: true });

// Minimal pure-JS CRC32 + ZIP writer (zero external packages)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function writeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = entry.name.replace(/\\/g, '/');
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressed = deflateRawSync(raw, { level: 6 });
    const useStore = compressed.length >= raw.length;
    const body = useStore ? raw : compressed;
    const method = useStore ? 0 : 8;
    const crc = crc32(raw);

    // Local file header (30 bytes)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x5421, 12); // fixed reproducible DOS date
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, body);

    // Central directory header (46 bytes)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    ch.writeUInt32LE((unixMode << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function collectPublicFiles(dir, base = dir, skipDirs = new Set(['downloads'])) {
  const results = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (skipDirs.has(name)) continue;
      results.push(...collectPublicFiles(full, base, skipDirs));
    } else {
      results.push({
        rel: relative(base, full).replace(/\\/g, '/'),
        full,
      });
    }
  }
  return results;
}

// Standalone zero-import server + background daemon bundled into the PC ZIP
const standaloneBgServer = `#!/usr/bin/env node
/**
 * Cellar Relay — Standalone PC Background Runner (Zero Dependencies)
 * Usage:
 *   node relay-bg-standalone.mjs start [--port 4173] [--open]
 *   node relay-bg-standalone.mjs stop
 *   node relay-bg-standalone.mjs status
 *   node relay-bg-standalone.mjs logs
 *   node relay-bg-standalone.mjs run [--port 4173]
 */
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { openSync, closeSync, existsSync, readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve, normalize, dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const publicDir = resolve(__dirname, 'public');
const stateDir = resolve(process.env.CELLAR_RELAY_HOME || join(os.homedir(), '.cellar-relay'));
const stateFile = join(stateDir, 'pc-bg-server.json');
const logFile = join(stateDir, 'pc-bg-server.log');
const startedMs = Date.now();

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
const portFlag = args.indexOf('--port');
const defaultPort = portFlag !== -1 && args[portFlag + 1] ? Number(args[portFlag + 1]) : (Number(process.env.PORT) || 4173);
const shouldOpen = args.includes('--open');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.sh': 'text/plain; charset=utf-8',
};

const storeFile = join(stateDir, 'pc-relay-store.json');
const records = new Map();
let persistenceMode = 'local-file-json';
const loadRecords = () => {
  try {
    mkdirSync(stateDir, { recursive: true });
    if (!existsSync(storeFile)) return;
    const raw = JSON.parse(readFileSync(storeFile, 'utf8'));
    for (const entry of (Array.isArray(raw?.entries) ? raw.entries : [])) {
      if (entry?.key && entry?.payloadHash && entry?.receipt) records.set(entry.key, entry);
    }
  } catch {
    persistenceMode = 'ephemeral-memory';
  }
};
const saveRecords = () => {
  try {
    mkdirSync(stateDir, { recursive: true });
    const tmp = storeFile + '.tmp';
    writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), entries: [...records.values()] }), 'utf8');
    renameSync(tmp, storeFile);
    persistenceMode = 'local-file-json';
  } catch {
    persistenceMode = 'ephemeral-memory';
  }
};
loadRecords();
const canonicalize = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(x => canonicalize(x === undefined ? null : x)).join(',') + ']';
  const keys = Object.keys(v).filter(k => v[k] !== undefined).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
};
const hashPayload = (p) => crypto.createHash('sha256').update(canonicalize(p ?? {})).digest('hex');

const ensureDir = () => mkdirSync(stateDir, { recursive: true });
const readState = () => { try { return existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null; } catch { return null; } };
const writeState = (s) => { ensureDir(); writeFileSync(stateFile, JSON.stringify(s, null, 2), 'utf8'); };
const clearState = () => { try { if (existsSync(stateFile)) unlinkSync(stateFile); } catch {} };
const isAlive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };

async function probe(port) {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 1500);
    const r = await fetch(\`http://127.0.0.1:\${port}/api/relay/health\`, { signal: c.signal });
    clearTimeout(t);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

function openUrl(url) {
  try {
    if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const ch of req) {
    size += ch.length;
    if (size > 65536) throw new Error('Body too large');
    chunks.push(ch);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function run(port) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', \`http://127.0.0.1:\${port}\`);
    if (url.pathname === '/api/relay/health') {
      return sendJson(res, 200, {
        ok: true, service: 'cellar-relay', version: '5.1.0', mode: 'pc-background',
        persistence: persistenceMode, durable: persistenceMode !== 'ephemeral-memory', storeReady: true,
        uptimeSec: Math.round((Date.now() - startedMs) / 1000),
      });
    }
    if (url.pathname === '/api/relay/stats' && (req.method === 'GET' || req.method === 'HEAD')) {
      return sendJson(res, 200, {
        ok: true, service: 'cellar-relay', version: '5.1.0', mode: 'pc-background',
        persistence: persistenceMode, durable: persistenceMode !== 'ephemeral-memory', storeReady: true,
        recordCount: records.size, uptimeSec: Math.round((Date.now() - startedMs) / 1000),
        supabaseConfigured: false, corsAllowlistConfigured: false,
        aiProvidersConfigured: { anthropic: false, openai: false, groq: false, gemini: false, openrouter: false, vercelAiGateway: false },
        endpoints: ['/api/relay/health', '/api/relay/stats', '/api/relay/submit', '/api/relay/status', '/api/relay/ai'],
      });
    }
    if (url.pathname === '/api/relay/submit' && req.method === 'POST') {
      const key = String(req.headers['idempotency-key'] || '').trim();
      if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(key)) return sendJson(res, 400, { error: 'Valid Idempotency-Key header required.' });
      let body;
      try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Invalid JSON body.' }); }
      const hash = hashPayload(body.payload ?? body);
      const existing = records.get(key);
      if (existing) {
        if (existing.payloadHash !== hash) return sendJson(res, 409, { error: 'Idempotency conflict: different payload for same key.', code: 'IDEMPOTENCY_CONFLICT' });
        return sendJson(res, 200, { ...existing.receipt, idempotentReplay: true });
      }
      const receipt = {
        ok: true, receiptId: 'rcp_' + crypto.randomBytes(6).toString('hex'),
        idempotencyKey: key, operationId: body.operationId || null,
        acceptedAt: new Date().toISOString(), persistence: persistenceMode, idempotentReplay: false,
      };
      records.set(key, { key, payloadHash: hash, receipt });
      saveRecords();
      return sendJson(res, 201, receipt);
    }
    if (url.pathname === '/api/relay/status' && req.method === 'GET') {
      const key = (url.searchParams.get('key') || '').trim();
      if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(key)) return sendJson(res, 400, { error: 'Valid key query param required.' });
      const existing = records.get(key);
      return sendJson(res, 200, existing ? { found: true, receipt: existing.receipt } : { found: false });
    }
    if (url.pathname === '/api/relay/ai' && req.method === 'POST') {
      return sendJson(res, 200, {
        ok: true, mode: 'local-fallback', provider: 'relay-local-engine',
        reply: 'PC background mode runs strictly offline with local Relay Intelligence (no cloud API keys bundled).',
      });
    }
    const rel = url.pathname === '/' ? 'relay-app.html' : url.pathname.replace(/^\\/+/, '');
    const safe = normalize(resolve(publicDir, rel));
    if (!safe.startsWith(publicDir)) { res.statusCode = 403; return res.end('Forbidden'); }
    try {
      const data = await readFile(safe);
      res.setHeader('Content-Type', MIME[extname(safe)] || 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(data);
    } catch {
      res.statusCode = 404; res.end('Not found');
    }
  });
  const stop = () => { const s = readState(); if (s?.pid === process.pid) clearState(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  await new Promise((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r); });
  writeState({ pid: process.pid, port, url: \`http://127.0.0.1:\${port}/relay-app.html\`, startedAt: new Date().toISOString(), logFile });
  console.log(\`[\${new Date().toISOString()}] Cellar Relay PC background server listening at http://127.0.0.1:\${port} (PID \${process.pid})\`);
}

if (command === 'run') await run(defaultPort);
else if (command === 'start') {
  const existing = readState();
  if (existing && isAlive(existing.pid) && (await probe(existing.port))?.ok) {
    console.log(JSON.stringify({ ok: true, alreadyRunning: true, pid: existing.pid, url: existing.url }, null, 2));
    if (shouldOpen) openUrl(existing.url);
    process.exit(0);
  }
  clearState(); ensureDir();
  const fd = openSync(logFile, 'a');
  const child = spawn(process.execPath, [__filename, 'run', '--port', String(defaultPort)], {
    detached: true, windowsHide: true, stdio: ['ignore', fd, fd], cwd: __dirname,
  });
  child.unref(); closeSync(fd);
  let h = null;
  for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 200)); h = await probe(defaultPort); if (h?.ok) break; }
  const url = \`http://127.0.0.1:\${defaultPort}/relay-app.html\`;
  if (!h?.ok) { console.error(JSON.stringify({ ok: false, error: 'Failed to start.', logFile })); process.exit(1); }
  if (shouldOpen) openUrl(url);
  console.log(JSON.stringify({ ok: true, started: true, pid: child.pid, url, logFile }, null, 2));
} else if (command === 'stop') {
  const s = readState();
  if (s && isAlive(s.pid)) { try { process.kill(Number(s.pid), 'SIGTERM'); } catch {} }
  clearState();
  console.log(JSON.stringify({ ok: true, stopped: Boolean(s) }, null, 2));
} else if (command === 'status') {
  const s = readState();
  if (!s || !isAlive(s.pid)) { clearState(); console.log(JSON.stringify({ ok: true, running: false, logFile }, null, 2)); }
  else { const h = await probe(s.port); console.log(JSON.stringify({ ok: true, running: Boolean(h?.ok), ...s, health: h }, null, 2)); }
} else if (command === 'logs') {
  console.log(existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split(/\\r?\\n/).slice(-40).join('\\n') : 'No log yet.');
} else {
  console.log('Usage: node relay-bg-standalone.mjs <start|stop|status|logs|run> [--port 4173] [--open]');
  process.exit(1);
}
`;

const androidTermuxScript = `#!/usr/bin/env sh
# Cellar Relay — Android Termux Installer & Background Runner
# Zero npm dependencies required.
set -eu

PORT="\${PORT:-4173}"
ACTION="\${1:-start}"

if ! command -v node >/dev/null 2>&1; then
  echo "Installing Node.js and Git in Termux..."
  pkg update -y && pkg install -y git nodejs
fi

DIR="\${CELLAR_RELAY_DIR:-$HOME/Cellar-Relay}"
if [ ! -d "$DIR" ]; then
  echo "Cloning Cellar Relay..."
  git clone https://github.com/suryandugy-glitch/Cellar-Relay.git "$DIR"
fi

cd "$DIR"
case "$ACTION" in
  start)
    if command -v termux-wake-lock >/dev/null 2>&1; then
      termux-wake-lock || true
    fi
    node scripts/relay-bg.mjs start --port "$PORT"
    echo ""
    echo "Cellar Relay is running in the background!"
    echo "Open in Chrome/Brave on Android: http://127.0.0.1:$PORT/relay-app.html"
    echo "Tip: Use Chrome menu -> Install app for standalone icon + offline Share Target."
    ;;
  stop)
    node scripts/relay-bg.mjs stop
    if command -v termux-wake-unlock >/dev/null 2>&1; then
      termux-wake-unlock || true
    fi
    ;;
  status)
    node scripts/relay-bg.mjs status
    ;;
  logs)
    node scripts/relay-bg.mjs logs
    ;;
  update)
    git pull --ff-only
    ;;
  test)
    npm test
    ;;
  *)
    echo "Usage: sh cellar-relay-android.sh [start|stop|status|logs|update|test]"
    exit 1
    ;;
esac
`.replace(/\r\n/g, '\n');

// Write standalone Android Termux script (guaranteed LF line endings for Android sh)
writeFileSync(resolve(outDir, 'cellar-relay-android.sh'), androidTermuxScript, 'utf8');

// Build PC Background Bundle ZIP
const pcEntries = [
  {
    name: 'README-PC.txt',
    data: `Cellar Relay v5.1 — PC Offline & Background Bundle
=================================================

Requirements: Node.js 18+ (https://nodejs.org) — zero npm install required!

Quick Start (Windows):
  1. Double-click Start-Background-Windows.bat (runs hidden in background & opens app).
     OR double-click Start-Background-Hidden.vbs (silent background start, no console window).
  2. Check status: Status-Windows.bat
  3. Stop server:  Stop-Background-Windows.bat
  4. Run automatically at login (no admin rights):
     Enable-Autostart-Windows.bat  (remove with Disable-Autostart-Windows.bat)

Quick Start (macOS / Linux):
  chmod +x start-background.sh stop-background.sh
  ./start-background.sh          # Starts in background & prints URL
  ./stop-background.sh           # Stops background server

Install as Desktop Window (Recommended):
  Open http://127.0.0.1:4173/relay-app.html in Chrome or Edge, then click
  "Install App" (or browser menu -> Cast, save, and share -> Install page as app).

Local-first honesty:
  - Drafts stay inside your browser's IndexedDB.
  - Background server binds strictly to 127.0.0.1 (never exposed to the network).
  - Background server persists idempotency receipts locally in ~/.cellar-relay/pc-relay-store.json (local-file-json).
  - Logs & PID state live in ~/.cellar-relay/pc-bg-server.log
`,
  },
  { name: 'relay-bg-standalone.mjs', data: standaloneBgServer, executable: true },
  {
    name: 'Start-Background-Windows.bat',
    data: '@echo off\r\ncd /d "%~dp0"\r\nwhere node >nul 2>&1 || (echo Node.js 18+ is required. Install from https://nodejs.org & pause & exit /b 1)\r\nnode relay-bg-standalone.mjs start --open\r\n',
  },
  {
    name: 'Start-Background-Hidden.vbs',
    data: 'Set fso = CreateObject("Scripting.FileSystemObject")\r\ndir = fso.GetParentFolderName(WScript.ScriptFullName)\r\nSet sh = CreateObject("WScript.Shell")\r\nsh.CurrentDirectory = dir\r\nsh.Run "node relay-bg-standalone.mjs start", 0, False\r\n',
  },
  {
    name: 'Stop-Background-Windows.bat',
    data: '@echo off\r\ncd /d "%~dp0"\r\nnode relay-bg-standalone.mjs stop\r\npause\r\n',
  },
  {
    name: 'Status-Windows.bat',
    data: '@echo off\r\ncd /d "%~dp0"\r\nnode relay-bg-standalone.mjs status\r\npause\r\n',
  },
  {
    name: 'Enable-Autostart-Windows.bat',
    data: '@echo off\r\ncd /d "%~dp0"\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut([Environment]::GetFolderPath(\'Startup\') + \'\\Cellar Relay Background.lnk\'); $sc.TargetPath = \'wscript.exe\'; $sc.Arguments = \'\"%~dp0Start-Background-Hidden.vbs\"\'; $sc.WorkingDirectory = \'%~dp0\'; $sc.Description = \'Start Cellar Relay background server on login\'; $sc.Save()"\r\necho Added Cellar Relay to your Windows Startup folder.\r\npause\r\n',
  },
  {
    name: 'Disable-Autostart-Windows.bat',
    data: '@echo off\r\ndel /q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Cellar Relay Background.lnk" 2>nul\r\necho Removed Cellar Relay from your Windows Startup folder.\r\npause\r\n',
  },
  {
    name: 'start-background.sh',
    data: '#!/usr/bin/env sh\nset -eu\ncd "$(dirname "$0")"\nnode relay-bg-standalone.mjs start --open\n',
    executable: true,
  },
  {
    name: 'stop-background.sh',
    data: '#!/usr/bin/env sh\nset -eu\ncd "$(dirname "$0")"\nnode relay-bg-standalone.mjs stop\n',
    executable: true,
  },
];

for (const file of collectPublicFiles(publicDir)) {
  pcEntries.push({
    name: `public/${file.rel}`,
    data: readFileSync(file.full),
  });
}

const pcZip = writeZip(pcEntries);
writeFileSync(resolve(outDir, 'cellar-relay-pc-bundle.zip'), pcZip);

// Build Android TWA / APK Builder Kit ZIP
const androidTwaEntries = [
  {
    name: 'BUILD_APK.md',
    data: `# Build an Android APK / AAB for Cellar Relay (Trusted Web Activity)

This kit contains verified configuration and PNG icons to wrap the live
Cellar Relay PWA (https://cellar-csv.vercel.app/relay-app.html) as an
installable Android APK or Play Store AAB using Google's Bubblewrap CLI.

## Option A — No APK needed (Fastest, Recommended)
Open https://cellar-csv.vercel.app/relay-app.html in Chrome/Brave/Edge on Android
and tap "Install app" (supports offline launch, 4 shortcuts, Background Sync,
and Share -> Relay).

## Option B — Termux Background Server on Android
Run:
  sh cellar-relay-android.sh start

## Option C — Compile Signed APK / AAB (Desktop with JDK 17+)
1. npm install -g @bubblewrap/cli
2. bubblewrap init --manifest=https://cellar-csv.vercel.app/relay-manifest.webmanifest
   (Or copy twa-manifest.json into your working folder and keep your keystore OUTSIDE git.)
3. bubblewrap build
4. adb install app-release-signed.apk

## Remove Browser URL Bar (Digital Asset Links)
Host assetlinks.json.template at:
  https://cellar-csv.vercel.app/.well-known/assetlinks.json
with your real signing certificate SHA-256 fingerprint.
`,
  },
  { name: 'cellar-relay-android.sh', data: androidTermuxScript, executable: true },
];

const twaTemplate = resolve(root, 'android/twa-manifest.template.json');
if (existsSync(twaTemplate)) {
  androidTwaEntries.push({ name: 'twa-manifest.json', data: readFileSync(twaTemplate) });
}
const assetLinks = resolve(root, 'android/assetlinks.json.template');
if (existsSync(assetLinks)) {
  androidTwaEntries.push({ name: 'assetlinks.json.template', data: readFileSync(assetLinks) });
}
for (const icon of ['relay-icon.svg', 'relay-icon-192.png', 'relay-icon-512.png', 'relay-icon-maskable-512.png']) {
  const iconPath = resolve(publicDir, icon);
  if (existsSync(iconPath)) androidTwaEntries.push({ name: icon, data: readFileSync(iconPath) });
}

const androidZip = writeZip(androidTwaEntries);
writeFileSync(resolve(outDir, 'cellar-relay-android-twa-kit.zip'), androidZip);

// Emit real verified release-manifest.json with exact byte sizes & SHA-256 digests
const manifestFiles = [
  { name: 'Cellar-Relay-Setup.exe', platform: 'Windows 10/11 (x64, standalone tray EXE)' },
  { name: 'cellar-relay-pc-bundle.zip', platform: 'Windows / macOS / Linux (Node 18+ daemon)' },
  { name: 'cellar-relay-android-twa-kit.zip', platform: 'Android (Bubblewrap TWA / APK kit)' },
  { name: 'cellar-relay-android.sh', platform: 'Android (Termux background script)' },
];
const manifestAssets = [];
for (const entry of manifestFiles) {
  const full = resolve(outDir, entry.name);
  if (!existsSync(full)) continue;
  const buf = readFileSync(full);
  manifestAssets.push({
    name: entry.name,
    platform: entry.platform,
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
    url: `./downloads/${entry.name}`,
    releaseUrl: `https://github.com/suryandugy-glitch/Cellar-Relay/releases/download/v5.1.0/${entry.name}`,
  });
}
const releaseManifest = {
  service: 'cellar-relay',
  version: '5.1.0',
  generatedAt: new Date().toISOString(),
  endpointsCount: 9,
  releaseUrl: 'https://github.com/suryandugy-glitch/Cellar-Relay/releases/tag/v5.1.0',
  assets: manifestAssets,
};
writeFileSync(resolve(outDir, 'release-manifest.json'), JSON.stringify(releaseManifest, null, 2) + '\n', 'utf8');

console.log(`Built download bundles in ${outDir}:`);
console.log(`  cellar-relay-pc-bundle.zip       (${pcZip.length} bytes, ${pcEntries.length} files)`);
console.log(`  cellar-relay-android-twa-kit.zip (${androidZip.length} bytes, ${androidTwaEntries.length} files)`);
console.log(`  cellar-relay-android.sh          (${Buffer.byteLength(androidTermuxScript)} bytes)`);
console.log(`  release-manifest.json            (${manifestAssets.length} assets hashed)`);
