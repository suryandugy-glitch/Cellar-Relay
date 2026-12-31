<p align="center">
  <img src="assets/relay-banner.svg" alt="Cellar Relay — Type once. Submit safely." width="100%">
</p>

<p align="center">
  <a href="https://github.com/suryandugy-glitch/Cellar-Relay/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/suryandugy-glitch/Cellar-Relay/ci.yml?branch=main&style=flat-square&label=CI&color=10b981" alt="CI status"></a>
  <a href="https://github.com/suryandugy-glitch/Cellar-Relay/releases/tag/v5.1.0"><img src="https://img.shields.io/badge/version-v5.1.0-06b6d4?style=flat-square" alt="Version v5.1.0"></a>
  <img src="https://img.shields.io/badge/dependencies-zero-10b981?style=flat-square" alt="Zero runtime dependencies">
  <img src="https://img.shields.io/badge/storage-IndexedDB-0f172a?style=flat-square" alt="IndexedDB local-first storage">
  <img src="https://img.shields.io/badge/license-MIT-334155?style=flat-square" alt="MIT License">
</p>

<p align="center">
  <strong>Bad internet should not mean lost work.</strong><br>
  A standalone, zero-dependency offline-first draft recovery, network health monitoring, priority submission queue, and idempotent retry toolkit.
</p>

<p align="center">
  <a href="https://cellar-csv.vercel.app/relay.html"><strong>Live Overview</strong></a> ·
  <a href="https://cellar-csv.vercel.app/relay-app.html"><strong>Open Relay App</strong></a> ·
  <a href="https://cellar-csv.vercel.app/downloads/Cellar-Relay-Setup.exe"><strong>Windows Setup (.exe)</strong></a> ·
  <a href="https://cellar-csv.vercel.app/api/relay/openapi"><strong>OpenAPI 3.1</strong></a> ·
  <a href="docs/SDK.md"><strong>Developer SDK</strong></a> ·
  <a href="docs/ARCHITECTURE.md"><strong>Architecture</strong></a> ·
  <a href="https://cellar-csv.vercel.app/products.html"><strong>Cellar Studio</strong></a>
</p>

---

## Why Cellar Relay?

People on unstable mobile, rural, or congested Wi-Fi connections constantly lose work to:

| Problem | How Cellar Relay Solves It |
| --- | --- |
| Lost form text on refresh or crash | Debounced auto-save to **IndexedDB** with rolling 5-snapshot undo history |
| Duplicate submissions from double-clicks | Stable `operationId` + `Idempotency-Key` + canonical **SHA-256 payload hash** |
| Frozen spinners & unknown status | Client timeouts transition cleanly to **`STATUS_UNKNOWN`** until verified |
| Unreliable offline detection | Real `/api/relay/health` probes + latency sparkline + adaptive polling |
| Blind retries breaking unsafe forms | Only retries transient errors (`408/425/429/5xx`) when `safeToRetry: true` |
| Duplicate sends from multiple tabs | **Web Locks API** (`localStorage` lease fallback) + `BroadcastChannel` sync |

---

## Highlights (v5.1.0)

- **Standalone 4-Theme Design System:** Independent **Dark**, **Midnight**, **Light**, and **Minimal** UI with **View Transitions API** smooth morphing (disabled under `prefers-reduced-motion` & Bad-Network Mode), animated signal-flow diagram (`DEVICE → INDEXEDDB → QUEUE → SERVER`), GPU-composited transitions, and live pulsing beacon.
- **8-Tab Web Application (`public/relay-app.html`):** Overview, Drafts (templates, search, tag filter chips, pin/star, duplicate, **AI auto-tag**, editable tags, merge/bulk ops, live word/read count, safe Markdown preview, **per-draft `.md` & `.txt` export**, 5-version undo, **Time-Travel History Scrubber**, **On-Device Voice Dictation**, **Zero-Knowledge Transfer Capsules + Pure-JS QR SVG**, and exact LCS/O(n) line-level snapshot diff), Queue (priority `high`/`normal`/`low`, bounded concurrency, `nextRetryAt` backoff enforcement, Retry all failed, **Verify all unknown**, **Prune 30d+**, edit & requeue, audit timeline, Copy key/cURL, CSV export, Clear completed), Recovery Center (search, filters, live workspace stats, JSON/MD/TXT export & import, **AES-GCM-256 encrypted `.relay-enc.json` backups**), Network Simulator (8 presets + **Live Interactive State-Machine SVG** + **Chaos Storm Resilience Scorecard** + conflict diff + 5-item stress batch), Settings (Install/Download & Background Mode controls, AES-GCM-256 encryption vault, persistence request, privacy-safe diagnostics export, wipe local data), Developer SDK (live retry backoff calculator + key/hash tools), and **AI Assistant** (100% local on-device summarizer, auto-title/tags, priority classifier, ReDoS-safe Luhn leak scanner, failure triage, plus opt-in Q&A).
- **Android & PC Download Options (`scripts/build-downloads.mjs`):** One-tap PWA install (`beforeinstallprompt` + crisp `192`/`512`/`maskable` PNG icons, 4 launcher shortcuts, Web Share Target), **`cellar-relay-pc-bundle.zip`** (hidden-window Windows VBS/BAT + no-admin Startup autostart + macOS/Linux `.sh` + standalone server), **`cellar-relay-android-twa-kit.zip`** (Bubblewrap TWA builder kit + PNG icons), and **`cellar-relay-android.sh`** (Termux background runner). *(No precompiled APK is shipped.)*
- **Background Running & Daemon CLI (`scripts/relay-bg.mjs`):** Service Worker Background Sync (`sync` / `periodicsync` / opt-in count-only notifications / `RELAY_BG_FLUSH`) plus detached zero-dependency daemon (`npm run bg -- start|stop|status|logs`) for Windows, macOS, Linux, and Termux.
- **Zero-Dependency CLI v4 (`scripts/relay-cli.mjs`):** `key`, `hash`, `verify`, `encrypt`, `decrypt`, `redact`, `analyze`, `inspect`, `doctor`, `health`, `submit`, `batch`, and `status` — runs on desktop & Android Termux.
- **Hardened Serverless API (`api/relay/`):** `health`, `submit` (`201` create / `200` idempotent replay / `409` conflict or concurrent lock / `429` rate limit / strict `CELLAR_RELAY_ALLOWED_ORIGINS` CORS), `status` lookup, and optional opt-in `ai` endpoint (Anthropic Claude, OpenRouter, Vercel AI Gateway, or honest local fallback) — with single-POST **Supabase PostgreSQL** fast path or bounded `ephemeral-memory` fallback.
- **Offline PWA Shell (`cellar-relay-shell-v20`):** Web App Manifest with PNG icons, Service Worker with Background Sync, dedicated offline fallback page, and OpenAPI 3.1 spec (`docs/openapi.yaml`).

---

## REST API Suite (9 Endpoints · OpenAPI 3.1)

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/relay/health` | Health & persistence probe (`v5.1.0`) |
| `GET` | `/api/relay/stats` | Privacy-safe metrics, `recordCount`, boolean AI provider flags & endpoint manifest |
| `GET` | `/api/relay/openapi` | Live OpenAPI 3.1 JSON schema |
| `POST` | `/api/relay/submit` | Single idempotent submission (`201` / `200` replay / `409` conflict / `429`) |
| `POST` | `/api/relay/batch` | Up to 25 idempotent items in 1 round-trip (`200` / `207 Multi-Status`) |
| `GET` | `/api/relay/status` | Single `Idempotency-Key` receipt lookup |
| `POST` | `/api/relay/verify` | Bulk-verify up to 50 deduplicated keys in 1 request |
| `POST` | `/api/relay/analyze` | Stateless `analyze`, `redact`, `triage`, and canonical SHA-256 `hash` API |
| `POST` | `/api/relay/ai` | Opt-in Q&A (Anthropic, OpenAI, Groq, Gemini, OpenRouter, Vercel AI Gateway, or honest `local-fallback`) |

## Quick Start (Zero `npm install` Required)

```sh
git clone https://github.com/suryandugy-glitch/Cellar-Relay.git
cd Cellar-Relay

# Run full unit, API, build & end-to-end tests
npm test

# Start local full-stack app + /api/relay/* server at http://127.0.0.1:4173
npm run dev

# Or run silently in the background (Windows / macOS / Linux / Termux)
npm run bg -- start --open
npm run bg -- status
npm run bg -- stop

# Rebuild downloadable PC & Android bundles in public/downloads/
npm run build:downloads
```

---

## Developer SDK

```js
import { CellarRelay } from './public/relay/relay-client.js';

const relay = new CellarRelay({
  applicationId: 'my-web-app',
  endpoint: '/api/relay/submit',
  statusEndpoint: '/api/relay/status',
  healthEndpoint: '/api/relay/health',
});

await relay.init();
relay.enableDraftRecovery('contact-form');
relay.onNetworkChange((snapshot) => console.log(snapshot.status, snapshot.latencyMs));

const { record } = await relay.submit({
  formId: 'contact-form',
  priority: 'high',
  safeToRetry: true,
  payload: { name: 'Ada Lovelace', message: 'Survives flaky connections.' },
});

console.log(record.status, record.idempotencyKey, record.receipt);
```

Full API reference & TypeScript definitions: [`docs/SDK.md`](docs/SDK.md) · [`public/relay/relay-client.d.ts`](public/relay/relay-client.d.ts).

---

## Repository Map

| Path | Description |
| --- | --- |
| [`public/`](public/) | Standalone web app, landing page, offline PWA shell, CSS design system & theme switcher |
| [`public/relay/`](public/relay/) | Core modular SDK (state machine, draft, queue, retry, monitor, simulator, recovery, TS defs) |
| [`api/relay/`](api/relay/) | Vercel serverless handlers (`health.mjs`, `submit.mjs`, `status.mjs`) |
| [`server/relay-store.mjs`](server/relay-store.mjs) | Supabase PostgreSQL adapter, atomic memory fallback, rate limiter & CORS guard |
| [`scripts/dev-server.mjs`](scripts/dev-server.mjs) | Zero-dependency local full-stack dev server (`npm run dev`) |
| [`extensions/cellar-relay/`](extensions/cellar-relay/) | Phase 2 Chrome/Edge Manifest V3 opt-in extension prototype |
| [`tests/`](tests/) | Unit, API integration, build/CSP & full end-to-end HTTP tests |
| [`docs/`](docs/) | Complete engineering, SDK, privacy, testing, deployment & Android IME docs |

---

## Documentation

| Guide | Purpose |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System layout, Mermaid submission state machine & invariants |
| [`docs/SDK.md`](docs/SDK.md) | Integration quick-start, HTML example & server idempotency contract |
| [`docs/PRIVACY_AND_LIMITATIONS.md`](docs/PRIVACY_AND_LIMITATIONS.md) | Local-first guarantees, excluded fields & honest technical boundaries |
| [`docs/TESTING.md`](docs/TESTING.md) | Complete test matrix, E2E verification & manual QA checklist |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Environment variables, Supabase setup & Vercel deployment |
| [`docs/supabase-schema.sql`](docs/supabase-schema.sql) | Ready-to-run PostgreSQL table & RLS policy |
| [`docs/PACKAGES.md`](docs/PACKAGES.md) | Complete registry of working modules, API endpoints, CLI, PWA, tests & env vars |
| [`docs/ANDROID_SETUP.md`](docs/ANDROID_SETUP.md) | Working Android setup (PWA + shortcuts, Termux CLI, Bubblewrap TWA wrapper template) |
| [`docs/ANDROID_ROADMAP.md`](docs/ANDROID_ROADMAP.md) | Future optional Android IME keyboard feasibility & guardrails |
| [`docs/ECOSYSTEM.md`](docs/ECOSYSTEM.md) | Verified sibling GitHub repos (`Cellar-Studio`, `omniDesk-ai`, `AgentLedger`, etc.) & AI providers |
| [`CLAUDE.md`](CLAUDE.md) | Repository guide & invariants for Claude Code / AI coding assistants |
| [`CHANGELOG.md`](CHANGELOG.md) | Version history (`v0.1.0` → `v5.1.0`) |
| [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) | Community Code of Conduct (Contributor Covenant 2.1) |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Contributor setup & PR guidelines |
| [`SECURITY.md`](SECURITY.md) | Vulnerability reporting & security boundaries |

---

## Honest Scope & Privacy

- **Local-first by default.** No hidden keystroke collection, no draft analytics, and no sending drafts to AI models.
- **Not encrypted at rest by default.** Do not store passwords, OTPs, payment details, or regulated secrets in drafts.
- **Honest web boundaries.** A website cannot monitor arbitrary native apps, override OS keyboards, or guarantee exactly-once delivery without cooperating server-side idempotency storage.

---

## Ecosystem Links

- **Live hosted app (via Cellar Studio):** [cellar-csv.vercel.app/relay-app.html](https://cellar-csv.vercel.app/relay-app.html)
- **Live overview page:** [cellar-csv.vercel.app/relay.html](https://cellar-csv.vercel.app/relay.html)
- **Company & all products:** [cellar-csv.vercel.app/products.html](https://cellar-csv.vercel.app/products.html)
- **Main studio repository:** [github.com/suryandugy-glitch/Cellar-Studio](https://github.com/suryandugy-glitch/Cellar-Studio)
- **Report a bug / request feature:** [GitHub Issues](https://github.com/suryandugy-glitch/Cellar-Relay/issues)

---

<p align="center">
  Built with care by <a href="https://cellar-csv.vercel.app/">Cellar Studio</a> · Licensed under <a href="LICENSE">MIT</a>
</p>
