#!/usr/bin/env node
/**
 * Zero-dependency local development server for Cellar Relay.
 * Serves public/ AND mounts /api/relay/* endpoints on http://127.0.0.1:4173
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, normalize } from 'node:path';
import healthHandler from '../api/relay/health.mjs';
import statsHandler from '../api/relay/stats.mjs';
import openapiHandler from '../api/relay/openapi.mjs';
import submitHandler from '../api/relay/submit.mjs';
import batchHandler from '../api/relay/batch.mjs';
import statusHandler from '../api/relay/status.mjs';
import verifyHandler from '../api/relay/verify.mjs';
import analyzeHandler from '../api/relay/analyze.mjs';
import aiHandler from '../api/relay/ai.mjs';

const port = Number(process.env.PORT) || 4173;
const publicDir = resolve(process.cwd(), 'public');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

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

  const relativePath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  const safePath = normalize(resolve(publicDir, relativePath));
  if (!safePath.startsWith(publicDir)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  try {
    const content = await readFile(safePath);
    res.setHeader('Content-Type', mimeTypes[extname(safePath)] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Cellar Relay dev server running at http://127.0.0.1:${port}`);
  console.log(`  Overview: http://127.0.0.1:${port}/`);
  console.log(`  App:      http://127.0.0.1:${port}/relay-app.html`);
  console.log(`  API:      http://127.0.0.1:${port}/api/relay/health`);
});
