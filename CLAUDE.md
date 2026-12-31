# CLAUDE.md — Cellar Relay Engineering Guide

This file provides repository instructions and invariants for **Claude Code** and other AI coding assistants working on **Cellar Relay (`v5.0.0`)**.

## Quick Commands (Zero `npm install` Required)

```sh
npm test                  # Run all 15 automated test suites (68 tests)
npm run dev               # Start local full-stack app + /api/relay/* at http://127.0.0.1:4173
npm run bg -- start       # Run detached background daemon (start|stop|status|logs)
npm run build:downloads   # Rebuild public/downloads/ PC & Android bundles
npm run build             # Rebuild downloads and verify static output in public/
npm run cli -- doctor     # Check Node/Web Crypto runtime and optional /api/relay/health
```

## Core Architecture & File Map

- `public/relay-app.html`, `public/relay-app.js`, `public/relay.css` — standalone 8-tab web application (4 themes: `dark`, `midnight`, `light`, `minimal`).
- `public/relay/*.js` + `relay-client.d.ts` — 16 zero-dependency ES modules (`CellarRelay`, `DraftManager`, `QueueManager`, `RecoveryManager`, `IdempotencyManager`, `RetryEngine`, `NetworkMonitor`, `NetworkSimulator`, `IndexedDBAdapter`, `BackgroundManager`, `transfer-capsule`, `qr-svg`, `sensitive-fields`, `crypto-vault`, `relay-ai`, `relay-state-machine`).
- `public/downloads/` + `scripts/build-downloads.mjs` — reproducible PC background bundle (`.zip`), Android TWA APK builder kit (`.zip`), and Termux script (`.sh`).
- `scripts/relay-bg.mjs` — detached zero-dependency background daemon (`start`, `stop`, `status`, `logs`, `run`).
- `api/relay/*.mjs` + `server/relay-store.mjs` — Vercel serverless API (`health`, `submit`, `status`, `ai`) with Supabase PostgreSQL or honest `ephemeral-memory` fallback.
- `scripts/relay-cli.mjs` — zero-dependency CLI (`key`, `hash`, `verify`, `encrypt`, `decrypt`, `redact`, `analyze`, `inspect`, `doctor`, `health`, `submit`, `batch`, `status`).
- `android/` + `docs/ANDROID_SETUP.md` — real Android PWA (4 shortcuts + Web Share Target), Termux CLI, and Bubblewrap TWA wrapper templates.
- `extensions/cellar-relay/` — minimal-permission Chrome/Edge Manifest V3 prototype (`storage`, `activeTab`, `scripting`).

## Non-Negotiable Invariants

1. **Zero external dependencies:** Do not add npm runtime or dev dependencies unless explicitly requested.
2. **Strict CSP compliance:** No inline `<script>` tags, no `eval`/`new Function`, every `<button>` has explicit `type=`, every `<img>` has `alt=`.
3. **Privacy-first defaults:** Never log or send draft contents to analytics or AI by default. Keep `sensitive-fields.js` excluding `password`, `hidden`, `file`, `cc-*`, `one-time-code`, camelCase sensitive names (`otpCode`, `apiKey`, `authToken`, `userPassword`), and `data-relay-ignore`.
4. **Honest boundaries:** Never claim default IndexedDB drafts are encrypted at rest (only the AES-GCM-256 vault & `.relay-enc.json` backups are encrypted). Never claim `/api/relay/ai` uses cloud models without configured keys (`ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, or `AI_GATEWAY_API_KEY`).
5. **Sync invariants (verified by `npm test`):**
   - Every JS file in `public/relay/*.js` must be listed in `public/relay-sw.js` `APP_SHELL`.
   - Every public method on `CellarRelay.prototype` must be declared in `public/relay/relay-client.d.ts`.
   - Every `el('...')` ID used in `public/relay-app.js` must exist in `public/relay-app.html`.
   - Every relative Markdown link in `README.md` and `docs/*.md` must resolve to an existing file.
6. **Git workflow:** Branch from `main`, run `npm test`, push a feature branch, open a PR, verify CI passes, then merge.
