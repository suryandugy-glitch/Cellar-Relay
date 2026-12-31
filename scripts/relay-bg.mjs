#!/usr/bin/env node
/**
 * Cellar Relay — Zero-Dependency Background Daemon Runner
 *
 * Works on Windows, macOS, Linux, and Android Termux.
 * Commands:
 *   node scripts/relay-bg.mjs start [--port 4173] [--open]
 *   node scripts/relay-bg.mjs stop
 *   node scripts/relay-bg.mjs status
 *   node scripts/relay-bg.mjs logs
 *   node scripts/relay-bg.mjs run [--port 4173]
 */
import http from 'node:http';
import { openSync, closeSync, existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve, normalize, dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, '..');
const publicDir = existsSync(resolve(projectRoot, 'public')) ? resolve(projectRoot, 'public') : resolve(__dirname, 'public');
const stateDir = resolve(process.env.CELLAR_RELAY_HOME || join(os.homedir(), '.cellar-relay'));
const stateFile = join(stateDir, 'bg-server.json');
const logFile = join(stateDir, 'bg-server.log');

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : 'status';
const portFlagIdx = args.indexOf('--port');
const defaultPort = portFlagIdx !== -1 && args[portFlagIdx + 1]
  ? Number(args[portFlagIdx + 1])
  : (Number(process.env.PORT) || 4173);
const shouldOpen = args.includes('--open');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

function ensureStateDir() {
  mkdirSync(stateDir, { recursive: true });
}

function readState() {
  try {
    if (!existsSync(stateFile)) return null;
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(state) {
  ensureStateDir();
  writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf8');
}

function clearState() {
  try {
    if (existsSync(stateFile)) unlinkSync(stateFile);
  } catch { /* ignore */ }
}

function isPidAlive(pid) {
  if (!pid || !Number.isInteger(Number(pid))) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

async function probeHealth(port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`http://127.0.0.1:${port}/api/relay/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* best-effort only */ }
}

async function runServer(port) {
  if (!process.env.CELLAR_RELAY_DATA_FILE && !(process.env.CELLAR_SUPABASE_URL && process.env.CELLAR_SUPABASE_SERVICE_ROLE_KEY)) {
    ensureStateDir();
    process.env.CELLAR_RELAY_DATA_FILE = join(stateDir, 'relay-store.json');
  }
  const healthHandler = (await import('../api/relay/health.mjs')).default;
  const statsHandler = (await import('../api/relay/stats.mjs')).default;
  const openapiHandler = (await import('../api/relay/openapi.mjs')).default;
  const submitHandler = (await import('../api/relay/submit.mjs')).default;
  const batchHandler = (await import('../api/relay/batch.mjs')).default;
  const statusHandler = (await import('../api/relay/status.mjs')).default;
  const verifyHandler = (await import('../api/relay/verify.mjs')).default;
  const analyzeHandler = (await import('../api/relay/analyze.mjs')).default;
  const aiHandler = (await import('../api/relay/ai.mjs')).default;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/api/relay/health') return healthHandler(req, res);
    if (url.pathname === '/api/relay/stats') return statsHandler(req, res);
    if (url.pathname === '/api/relay/openapi') return openapiHandler(req, res);
    if (url.pathname === '/api/relay/submit') return submitHandler(req, res);
    if (url.pathname === '/api/relay/batch') return batchHandler(req, res);
    if (url.pathname === '/api/relay/status') return statusHandler(req, res);
    if (url.pathname === '/api/relay/verify') return verifyHandler(req, res);
    if (url.pathname === '/api/relay/analyze') return analyzeHandler(req, res);
    if (url.pathname === '/api/relay/ai') return aiHandler(req, res);

    const relativePath = url.pathname === '/' ? 'relay-app.html' : url.pathname.replace(/^\/+/, '');
    const safePath = normalize(resolve(publicDir, relativePath));
    if (!safePath.startsWith(publicDir)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    try {
      const content = await readFile(safePath);
      res.setHeader('Content-Type', MIME_TYPES[extname(safePath)] || 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', extname(safePath) === '.zip' ? 'no-cache' : 'no-store');
      res.end(content);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  });

  const cleanup = () => {
    const current = readState();
    if (current?.pid === process.pid) clearState();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', res);
  });

  writeState({
    pid: process.pid,
    port,
    url: `http://127.0.0.1:${port}/relay-app.html`,
    startedAt: new Date().toISOString(),
    logFile,
    platform: process.platform,
  });

  console.log(`[${new Date().toISOString()}] Cellar Relay background server listening on http://127.0.0.1:${port} (PID ${process.pid})`);
}

async function startBackground() {
  const existing = readState();
  if (existing && isPidAlive(existing.pid)) {
    const health = await probeHealth(existing.port);
    if (health?.ok) {
      console.log(JSON.stringify({
        ok: true,
        alreadyRunning: true,
        pid: existing.pid,
        port: existing.port,
        url: existing.url,
        logFile: existing.logFile,
      }, null, 2));
      if (shouldOpen) openBrowser(existing.url);
      return;
    }
  }
  clearState();
  ensureStateDir();
  const outFd = openSync(logFile, 'a');
  const child = spawn(process.execPath, [__filename, 'run', '--port', String(defaultPort)], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, outFd],
    cwd: projectRoot,
  });
  child.unref();
  closeSync(outFd);

  let health = null;
  for (let i = 0; i < 25; i++) {
    await new Promise(r => setTimeout(r, 200));
    health = await probeHealth(defaultPort);
    if (health?.ok) break;
  }

  const url = `http://127.0.0.1:${defaultPort}/relay-app.html`;
  if (!health?.ok) {
    console.error(JSON.stringify({ ok: false, error: 'Background server did not respond to health check in time.', logFile }, null, 2));
    process.exit(1);
  }
  if (shouldOpen) openBrowser(url);
  console.log(JSON.stringify({
    ok: true,
    started: true,
    pid: child.pid,
    port: defaultPort,
    url,
    healthUrl: `http://127.0.0.1:${defaultPort}/api/relay/health`,
    logFile,
  }, null, 2));
}

async function stopBackground() {
  const state = readState();
  if (!state) {
    console.log(JSON.stringify({ ok: true, stopped: false, message: 'No background server state found.' }, null, 2));
    return;
  }
  if (isPidAlive(state.pid)) {
    try { process.kill(Number(state.pid), 'SIGTERM'); } catch { /* ignore */ }
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 150));
      if (!isPidAlive(state.pid)) break;
    }
    if (isPidAlive(state.pid)) {
      try { process.kill(Number(state.pid), 'SIGKILL'); } catch { /* ignore */ }
    }
  }
  clearState();
  console.log(JSON.stringify({ ok: true, stopped: true, pid: state.pid, port: state.port }, null, 2));
}

async function statusBackground() {
  const state = readState();
  if (!state || !isPidAlive(state.pid)) {
    if (state) clearState();
    console.log(JSON.stringify({ ok: true, running: false, logFile }, null, 2));
    return;
  }
  const health = await probeHealth(state.port);
  console.log(JSON.stringify({
    ok: true,
    running: Boolean(health?.ok),
    pid: state.pid,
    port: state.port,
    url: state.url,
    startedAt: state.startedAt,
    logFile: state.logFile,
    health,
  }, null, 2));
}

function showLogs() {
  if (!existsSync(logFile)) {
    console.log(`No background log yet at ${logFile}`);
    return;
  }
  const lines = readFileSync(logFile, 'utf8').trim().split(/\r?\n/);
  console.log(lines.slice(-40).join('\n'));
}

switch (command) {
  case 'start':
    await startBackground();
    break;
  case 'stop':
    await stopBackground();
    break;
  case 'status':
    await statusBackground();
    break;
  case 'logs':
    showLogs();
    break;
  case 'run':
    await runServer(defaultPort);
    break;
  default:
    console.log('Usage: node scripts/relay-bg.mjs <start|stop|status|logs|run> [--port 4173] [--open]');
    process.exit(1);
}
