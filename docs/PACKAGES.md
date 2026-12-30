# Cellar Relay — Working Packages, Modules & Runtime Registry

Cellar Relay (`cellar-relay@5.0.0`, MIT License) ships with **zero runtime dependencies** and **zero devDependencies** — every feature runs directly on standard browser Web APIs and built-in Node.js modules.

---

## 1. External npm Packages

| Category | Packages | Notes |
| --- | --- | --- |
| `dependencies` | **None (0)** | Zero supply-chain runtime footprint |
| `devDependencies` | **None (0)** | Tests run via built-in `node --test` |
| Required Node.js version | Node 18+ (ESM, `fetch`, `crypto.subtle`, `node:test`) | Tested in CI and Termux on Android |

---

## 2. Core Browser / SDK Modules (`public/relay/`)

All modules are standard ES Modules (`.js`) with TypeScript definitions in [`public/relay/relay-client.d.ts`](../public/relay/relay-client.d.ts).

| Module | Status | Main Exports | Purpose |
| --- | --- | --- | --- |
| [`relay-client.js`](../public/relay/relay-client.js) | ✅ Working | `CellarRelay`, `DEFAULT_SETTINGS`, re-exports | Public SDK entry point |
| [`relay-state-machine.js`](../public/relay/relay-state-machine.js) | ✅ Working | `SUBMISSION_STATES`, `STATE_META`, `canTransition`, `assertTransition`, `transitionSubmission` | Explicit 8-state submission lifecycle |
| [`draft-manager.js`](../public/relay/draft-manager.js) | ✅ Working | `DraftManager`, `DRAFT_TEMPLATES`, `DEFAULT_DRAFT_OPTIONS` | Debounced auto-save, 5-version snapshots, templates, pin, duplicate, tags, search/filter, line-level diff |
| [`queue-manager.js`](../public/relay/queue-manager.js) | ✅ Working | `QueueManager` | Persist-before-send queue, priority ordering (`high`/`normal`/`low`), Web Locks + `localStorage` lease, `BroadcastChannel` sync, `editAndRequeue()` |
| [`recovery-manager.js`](../public/relay/recovery-manager.js) | ✅ Working | `RecoveryManager` | Unified search/filter, JSON/MD/TXT/CSV export, JSON import, AES-GCM `.relay-enc.json` encrypted backups, `getStats()` |
| [`idempotency-manager.js`](../public/relay/idempotency-manager.js) | ✅ Working | `IdempotencyManager`, `canonicalize`, `hashPayload`, `generateId`, `isValidIdempotencyKey` | Canonical JSON sorting, SHA-256 payload hashing, duplicate-click guard |
| [`retry-engine.js`](../public/relay/retry-engine.js) | ✅ Working | `RetryEngine`, `calculateBackoffMs`, `parseRetryAfterMs`, `classifyOutcome` | Exponential backoff with jitter, `Retry-After` parsing, safe transient classifier |
| [`network-monitor.js`](../public/relay/network-monitor.js) | ✅ Working | `NetworkMonitor`, `NETWORK_STATES`, `NETWORK_LABELS` | Browser events + `/api/relay/health` probes + latency sparkline + `NetworkInformation` telemetry |
| [`network-simulator.js`](../public/relay/network-simulator.js) | ✅ Working | `NetworkSimulator`, `SIMULATION_PRESETS` | 8 demo network presets (`normal`, `slow`, `intermittent`, `offline`, `highLatency`, `serverFailure`, `timeout`, `duplicate`) |
| [`indexeddb-adapter.js`](../public/relay/indexeddb-adapter.js) | ✅ Working | `IndexedDBAdapter`, `MemoryStorageAdapter`, `createDefaultStorage`, `STORES`, `RelayStorageError` | IndexedDB persistence with Node/test memory fallback |
| [`sensitive-fields.js`](../public/relay/sensitive-fields.js) | ✅ Working | `classifyField`, `isEligibleField`, `getFieldKey`, `sanitizePayloadForLog` | Excludes password, hidden, file, `cc-*`, OTP/CVV/PIN/token/secret, and `data-relay-ignore` fields |
| [`crypto-vault.js`](../public/relay/crypto-vault.js) | ✅ Working | `isVaultSupported`, `encryptText`, `decryptText` | Client-side Web Crypto AES-GCM-256 + PBKDF2-SHA256 (120,000 iterations) |
| [`relay-ai.js`](../public/relay/relay-ai.js) | ✅ Working | `analyzeDraft`, `summarizeDraft`, `suggestTitle`, `suggestTags`, `classifyPriority`, `extractActionItems`, `scanSensitiveLeaks`, `analyzeReadability`, `triageSubmissionFailure`, `answerLocalQuestion` | 100% offline local intelligence engine (zero uploads) |

---

## 3. Standalone Web App & PWA Shell (`public/`)

| File | Role |
| --- | --- |
| [`relay.html`](../public/relay.html) / [`relay-landing.js`](../public/relay-landing.js) | Product overview & interactive landing demo |
| [`relay-app.html`](../public/relay-app.html) / [`relay-app.js`](../public/relay-app.js) | Full 8-tab workspace (`Overview`, `Drafts`, `Queue`, `Recovery Center`, `Network Simulator`, `Settings`, `Developer SDK`, `AI Assistant`) |
| [`relay.css`](../public/relay.css) / [`relay-theme.js`](../public/relay-theme.js) | 4-theme design system (`dark`, `midnight`, `light`, `minimal`) with `prefers-reduced-motion` & Bad-Network Mode |
| [`relay-privacy.js`](../public/relay-privacy.js) | Native cookie/privacy consent banner & granular modal |
| [`relay-manifest.webmanifest`](../public/relay-manifest.webmanifest) | Installable Android/desktop PWA manifest with 4 launcher shortcuts |
| [`relay-sw.js`](../public/relay-sw.js) | Offline app-shell Service Worker (`cellar-relay-shell-v11`; never caches `/api/*`) |
| [`relay-offline.html`](../public/relay-offline.html) | Dedicated offline fallback page |
| [`relay-icon.svg`](../public/relay-icon.svg) | Standalone vector app icon |

---

## 4. Serverless API & Storage Backend (`api/relay/`, `server/`)

| Endpoint / Module | Method | Status | Contract |
| --- | --- | --- | --- |
| [`api/relay/health.mjs`](../api/relay/health.mjs) | `GET`, `HEAD` | ✅ Working | Connectivity probe; returns `persistence: "supabase-postgres" \| "ephemeral-memory"` |
| [`api/relay/submit.mjs`](../api/relay/submit.mjs) | `POST`, `OPTIONS` | ✅ Working | `201` create, `200` idempotent replay, `409` conflict/lock, `429` rate limit, strict CORS allowlist |
| [`api/relay/status.mjs`](../api/relay/status.mjs) | `GET` | ✅ Working | Lookup receipt by `?key=<Idempotency-Key>` |
| [`api/relay/ai.mjs`](../api/relay/ai.mjs) | `POST`, `OPTIONS` | ✅ Working | Optional opt-in cloud AI (OpenRouter / Vercel AI Gateway) with honest `local-fallback` when unconfigured |
| [`server/relay-store.mjs`](../server/relay-store.mjs) | Module | ✅ Working | Supabase PostgreSQL adapter, atomic memory fallback, sliding-window rate limiter, CORS guard |
| [`docs/openapi.yaml`](./openapi.yaml) | Spec | ✅ Working | OpenAPI 3.1 contract |
| [`docs/supabase-schema.sql`](./supabase-schema.sql) | SQL | ✅ Working | PostgreSQL table (`relay_submissions`) + `UNIQUE` key + RLS |

---

## 5. Scripts, CLI & Companion Apps

| Path | Command / Usage | Status |
| --- | --- | --- |
| [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) | `npm run dev` → `http://127.0.0.1:4173` | ✅ Working (local static + `/api/relay/*`) |
| [`scripts/relay-cli.mjs`](../scripts/relay-cli.mjs) | `npm run cli -- key\|hash\|verify\|encrypt\|decrypt\|redact\|analyze\|inspect\|doctor\|health\|submit\|batch\|status` | ✅ Working (desktop & Android Termux) |
| [`android/`](../android/) | `twa-manifest.template.json` & `assetlinks.json.template` | 🛠️ Bubblewrap / Android Studio template |
| [`extensions/cellar-relay/`](../extensions/cellar-relay/) | Chrome/Edge MV3 unpacked extension | 🧪 Phase 2 desktop prototype |
| Android PWA | Install `https://cellar-csv.vercel.app/relay-app.html` | ✅ Working ([`ANDROID_SETUP.md`](./ANDROID_SETUP.md)) |
| Android TWA Wrapper | Bubblewrap wrapper template (`app.cellar.relay`) | 🛠️ Documented template ([`ANDROID_SETUP.md`](./ANDROID_SETUP.md)) |
| Android IME Keyboard | Future native `InputMethodService` | 📋 Planned only ([`ANDROID_ROADMAP.md`](./ANDROID_ROADMAP.md)) |

---

## 6. Automated Test Suites (`npm test`)

| File | Coverage |
| --- | --- |
| [`tests/relay.test.mjs`](../tests/relay.test.mjs) | Core state machine, sensitive fields, idempotency, retry backoff, draft manager, queue, network monitor |
| [`tests/relay-api.test.mjs`](../tests/relay-api.test.mjs) | `/api/relay/health`, `/submit`, `/status`, rate limiting, CORS allowlist |
| [`tests/relay-build.test.mjs`](../tests/relay-build.test.mjs) | Required files, CSP compliance (no inline `<script>`), `alt` attributes, Studio independence |
| [`tests/relay-e2e.test.mjs`](../tests/relay-e2e.test.mjs) | Live HTTP server + real `CellarRelay` SDK end-to-end lifecycle |
| [`tests/relay-v2.test.mjs`](../tests/relay-v2.test.mjs) | AES-GCM-256 vault, Markdown & formula-safe CSV export, CLI verification |
| [`tests/relay-ai.test.mjs`](../tests/relay-ai.test.mjs) | On-device AI engine, secret leak guard privacy, failure triage, `/api/relay/ai` fallback |
| [`tests/relay-v32.test.mjs`](../tests/relay-v32.test.mjs) | Draft duplicate/tags/search/diff, `.relay-enc.json` encrypted backups, `editAndRequeue` |
| [`tests/relay-v4.test.mjs`](../tests/relay-v4.test.mjs) | Draft MD/auto-tag/bulk/merge, `verifyAllUnknown`, `pruneStale`, audit timeline, CLI v4 (`verify`/`encrypt`/`decrypt`/`analyze`/`doctor`), Web Share Target & `android/` templates |
| [`tests/relay-checks.test.mjs`](../tests/relay-checks.test.mjs) | DOM wiring, SW precache, TS parity, simulator presets, camelCase sensitive-field exclusion, live CLI batch replay |
| [`tests/relay-deep.test.mjs`](../tests/relay-deep.test.mjs) | Storage adapter, `Retry-After` HTTP-date/negative guard, idempotency bounds, vault corruption, AI edge cases, CSP/MV3 invariants, doc links |
| [`tests/relay-v41.test.mjs`](../tests/relay-v41.test.mjs) | Draft archive/unarchive, literal find & replace, word count, queue JSON import, shell-escaped cURL export, local secret redactor |
| [`tests/relay-v42.test.mjs`](../tests/relay-v42.test.mjs) | Draft rename, single JSON export, whitespace cleanup, storage breakdown, enriched `/api/relay/health`, CLI `redact` & `inspect` |

---

## 7. Optional Environment Variables

| Variable | Used By | Purpose |
| --- | --- | --- |
| `CELLAR_SUPABASE_URL` | `server/relay-store.mjs` | Supabase project URL for durable PostgreSQL store |
| `CELLAR_SUPABASE_SERVICE_ROLE_KEY` | `server/relay-store.mjs` | Server-only key (never expose to browsers) |
| `CELLAR_RELAY_TABLE` | `server/relay-store.mjs` | Optional table override (default: `relay_submissions`) |
| `CELLAR_RELAY_ALLOWED_ORIGINS` | `api/relay/submit.mjs`, `api/relay/ai.mjs` | Comma-separated CORS allowlist (blank = same-origin only) |
| `ANTHROPIC_API_KEY` | `api/relay/ai.mjs` | Optional opt-in cloud Q&A via Anthropic Claude |
| `OPENROUTER_API_KEY` | `api/relay/ai.mjs` | Optional opt-in cloud Q&A via OpenRouter |
| `AI_GATEWAY_API_KEY` | `api/relay/ai.mjs` | Optional opt-in cloud Q&A via Vercel AI Gateway |
| `CELLAR_RELAY_AI_MODEL` | `api/relay/ai.mjs` | Optional model override (default: `openrouter/free` or `openai/gpt-4o-mini`) |
