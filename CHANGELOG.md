# Changelog

All notable changes to Cellar Relay are documented here.

## [5.1.0] — 2026-12-31

### Added
- **One-Click Windows Setup EXE (`windows/CellarRelaySetup.cs`, `public/downloads/Cellar-Relay-Setup.exe`):** Self-contained ~316 KB Windows 10/11 GUI installer + native System Tray HTTP/idempotency server (`TcpListener`, zero Node.js/npm/admin required, Desktop/Start Menu/optional Startup autostart shortcuts, and `--uninstall`).
- **Android & PC Download / Install Options:** Generated anti-aliased `192×192`, `512×512`, and `512×512` maskable PNG icons; added `beforeinstallprompt` one-tap install (`background-manager.js`), Download section on `relay.html`/`index.html`, and zero-dependency `scripts/build-downloads.mjs` producing `cellar-relay-pc-bundle.zip`, `cellar-relay-android-twa-kit.zip`, and `cellar-relay-android.sh`.
- **Background Running Support:** Upgraded Service Worker to `cellar-relay-shell-v20` with real `sync`, `periodicsync`, opt-in count-only notifications, and `RELAY_BG_FLUSH` (keeping `/api/*` excluded from fetch cache). Added `scripts/relay-bg.mjs` daemon CLI (`npm run bg`) and `NetworkMonitor` `keepAliveInBackground`.
- **Performance & Correctness Bottleneck Fixes:** Exact LCS (<=400 lines) + O(n+m) multiset `getVersionDiff()`; pinned draft protection in `pruneExpired()`; `nextRetryAt` enforcement + bounded priority-tier concurrency + `_inFlight` dedupe lock in `QueueManager`; batched `putMany()`/`deleteMany()` in `IndexedDBAdapter`; ReDoS-safe + Luhn-validated card check in `relay-ai.js`; bounded rate-limiter buckets, `MemoryRelayStore` FIFO eviction, and single-POST `SupabaseRelayStore` fast path; RAF-coalesced dirty-tab lazy UI rendering with debounced search.
- **Zero-Knowledge Transfer Capsules & Pure-JS QR SVG:** Added `transfer-capsule.js` (`CompressionStream` deflate-raw + optional AES-GCM-256 via `#capsule=` URL fragments) and ISO/IEC 18004 byte-mode `qr-svg.js` (V1–V10, EC Level L).
- **Live State-Machine SVG, Chaos Storm, Time-Travel Scrubber, Voice Dictation & View Transitions:** Interactive state-machine highlighter + 6-fault Chaos Storm Scorecard, Draft Time-Travel slider with word delta, on-device Web Speech API dictation, and View Transitions theme morphing.
- **Tests:** Expanded suite to **15 test files / 68 tests** (`tests/relay-bg.test.mjs`, `tests/relay-bottlenecks.test.mjs`, `tests/relay-astonishing.test.mjs`).

## [5.0.0] — 2026-12-31

### Added
- **Anthropic Claude Provider Support (`api/relay/ai.mjs`):** Added first-class optional opt-in **Claude (`ANTHROPIC_API_KEY`, default `claude-sonnet-4-20250514`)** via `https://api.anthropic.com/v1/messages` alongside OpenRouter and Vercel AI Gateway — strictly server-side, rate-limited, and honestly falling back to `mode: "local-fallback"` when unconfigured. Tested with mocked fetch in `tests/relay-ai.test.mjs`.
- **Ecosystem & AI Assistant Guides:** Added `docs/ECOSYSTEM.md` (verified sibling GitHub repositories under `suryandugy-glitch` & integration patterns) and `CLAUDE.md` (repository instructions, invariants & verification commands for Claude Code / AI coding assistants).
- **Production Integration:** Synced with `Cellar-Studio` (`cellar-csv.vercel.app`) including live Guard verdict handoff and Contact form auto-save.
- **PWA & Specs:** Bumped Service Worker to `cellar-relay-shell-v15` and synced `package.json`, `api/relay/health.mjs`, `relay-app.html`, `exportDiagnostics()`, `scripts/relay-cli.mjs`, `openapi.yaml`, `.env.example`, `docs/DEPLOYMENT.md`, `docs/PACKAGES.md`, and `README.md` to **`5.0.0`**.

## [4.2.0] — 2026-12-31

### Added
- **Draft Hygiene & Storage Breakdown (`draft-manager.js`):** Added `renameDraft()`, `exportDraftAsJSON()`, `cleanupWhitespace()` (normalizes CRLF, trailing spaces, excess blank lines with snapshot safety), and `getStorageBreakdown()` (sorted byte usage per draft). Wired **Tidy** in Draft Editor and **Largest drafts** list inside Settings.
- **Health API Metadata (`api/relay/health.mjs`):** Added `version: "4.2.0"`, `uptimeSec`, and `storeReady` to health probe JSON (strictly backward-compatible).
- **CLI v4.2 (`scripts/relay-cli.mjs`):** Added `redact <text>` (local secret scrubbing) and `inspect <backup.json>` (privacy-safe metadata-only summary — never prints draft text).
- **Tests & PWA:** Added `tests/relay-v42.test.mjs`, bumped Service Worker to `cellar-relay-shell-v14`, and synced `package.json`, `openapi.yaml`, `relay-app.html`, `exportDiagnostics()`, `README.md`, and `docs/PACKAGES.md` to `4.2.0`.

## [4.1.0] — 2026-12-31

### Added
- **Draft Find & Replace, Archive/Unarchive & Snapshot Picker (`draft-manager.js`):** Added safe literal `findAndReplace()` (auto-saves snapshot before replacing), `archiveDraft()` / `unarchiveDraft()`, `getDraftWordCount()`, editor Find & Replace toolbar, **Archived** filter chip, and a dropdown to diff against *any* saved snapshot (1–5).
- **Local Secret Redactor (`relay-ai.js`):** Added `redactSensitiveText()` and a **Scrub secrets** button in the Draft Editor to replace API keys, Bearer/JWT tokens, private keys, card numbers, and inline passwords with `[REDACTED:<kind>]` locally before saving/sharing.
- **Queue Portability & cURL Export (`queue-manager.js`):** Added `importQueueFromJSON()` (validated structure, duplicate skipping/overwrite), shell-escaped `exportCurlCommand()`, and **Export queue JSON** in Recovery Center.
- **Command Palette Power Actions:** Added quick jumps for **Verify all `STATUS_UNKNOWN` items**, **Prune completed (30d+)**, **View archived drafts**, and **Encrypted backup drawer**.
- **Tests & PWA:** Added `tests/relay-v41.test.mjs`, bumped Service Worker to `cellar-relay-shell-v13`, and synced `package.json`, `openapi.yaml`, `relay-app.html`, and `exportDiagnostics()` to `4.1.0`.

## [4.0.0] — 2026-12-30

### Added
- **Draft Power Suite (`draft-manager.js`):** Added `exportDraftAsMarkdown()` (YAML frontmatter), `autoTagDraft()` (powered by offline `relay-ai.js`), `bulkPin()`, `bulkDelete()`, and `mergeDrafts()`. Wired **Auto-tag** and **Export MD** buttons on draft cards.
- **Queue Operations Suite (`queue-manager.js`):** Added `verifyAllUnknown()`, `exportQueueAsJSON()`, `pruneStale(maxAgeDays)`, and `getAuditTimeline()`. Wired **Verify all unknown** and **Prune 30d+** actions in the Queue tab.
- **Android Web Share Target (`share_target`):** Share text or URLs from any Android app directly into Cellar Relay to save them as offline drafts (`?title=...&text=...&url=...`).
- **Android TWA Config Templates (`android/`):** Added `android/twa-manifest.template.json` and `android/assetlinks.json.template` for reproducible Bubblewrap / Android Studio builds.
- **Zero-Dependency CLI v4 (`scripts/relay-cli.mjs`):** Added `verify`, `encrypt`, `decrypt`, `analyze`, `doctor`, and `batch` commands (runs on desktop & Android Termux).
- **Service Worker & Specs:** Bumped to `cellar-relay-shell-v12`, `package.json` & `openapi.yaml` to `4.0.0`, `relay-app.html` to `v4.0`, and added `tests/relay-v4.test.mjs`.

## [3.2.0] — 2026-12-30

### Added
- **Draft Search, Tag Filter Chips, Duplicate & Editable Tags (`draft-manager.js`):** Added `duplicateDraft()`, `updateTags()`, `getAllTags()`, and `filterDrafts({ query, tag, pinnedOnly })`, wired to a live search bar, tag chips (`All`, `★ Pinned`, `#tags`), Duplicate action, and editor Tags input.
- **Snapshot Line Diff Viewer (`getVersionDiff`):** Compare the active draft against its previous saved snapshot with color-coded `+added` / `-removed` lines before clicking *Revert previous*.
- **Encrypted Portable Backups (`.relay-enc.json`):** `RecoveryManager.exportEncryptedBackup()` and `importEncryptedBackup()` wrap full recovery JSON in AES-GCM-256 + PBKDF2-SHA256 envelopes via Web Crypto, exposed in a sleek Recovery Center drawer.
- **Workspace Recovery Stats (`getStats`):** Live summary line in Recovery Center showing draft, pinned, snapshot, word, tag, and submission counts.
- **Queue Payload Edit & Requeue (`editAndRequeue`):** Safely updates a `FAILED` submission's payload, computes a new canonical SHA-256 hash + fresh `Idempotency-Key` (avoiding `409` conflicts), resets retry count, and transitions back to `QUEUED`.
- **Community Health & Docs Sync:** Added `CODE_OF_CONDUCT.md`, bumped Service Worker to `cellar-relay-shell-v11`, synced `README.md`, `relay-app.html`, `exportDiagnostics()`, TypeScript definitions, and `PRIVACY_AND_LIMITATIONS.md` to `v3.2.0`.
- **Working Packages & Android Setup Docs:** Added [`docs/PACKAGES.md`](docs/PACKAGES.md) (complete zero-dependency module, API, CLI, extension, test, and env-var registry) and [`docs/ANDROID_SETUP.md`](docs/ANDROID_SETUP.md) (working Android PWA, Termux CLI, local loopback server, and Bubblewrap TWA wrapper template), upgraded `public/relay-manifest.webmanifest` with 4 Android launcher shortcuts, and synced `docs/DEPLOYMENT.md`, `docs/README.md`, `docs/TESTING.md`, and `docs/ANDROID_ROADMAP.md`.
- **New Test Suite (`tests/relay-v32.test.mjs`):** Covers draft duplication/tagging/filtering, snapshot diffing, AES-GCM encrypted backup round-trip + wrong-passphrase rejection, workspace stats, and `editAndRequeue`.

## [3.1.0] — 2026-12-30

### Added
- **Minimalism Theme (`minimal`):** Ultra-clean Swiss monochrome theme added to Relay's theme switcher (`Dark` → `Midnight` → `Light` → `Minimal`) with crisp `#fafafa` / `#ffffff` surfaces, fine `#e5e5e5` hairlines, sharp `6px` corners, zero shadows/glows, and solid monochrome primary buttons.

## [3.0.0] — 2026-12-30

### Added
- **Relay Intelligence (On-Device AI Engine, `relay-ai.js`):** 100% local, zero-upload AI utilities running offline in the browser: extractive summarizer, auto-title & smart tag suggester, urgency/priority classifier, action-item extractor, readability & writing coach, secret/PII leak scanner (never logs matched secrets), and submission failure triage copilot.
- **New `AI Assistant` Workspace Tab (`#ai` / `Alt+8`):** Smart Draft Analyzer (with one-click apply to Demo Form), Failure Triage Copilot, and opt-in **Ask Relay AI** chat.
- **Optional Opt-In Cloud AI Endpoint (`api/relay/ai.mjs`):** Supports OpenRouter or Vercel AI Gateway when server-side keys exist; strictly rate-limited and falls back cleanly & honestly to `mode: "local-fallback"` when offline or unconfigured.
- **Comprehensive AI Test Suite (`tests/relay-ai.test.mjs`):** Tests all local intelligence functions, leak guard privacy, failure triage, and `/api/relay/ai` endpoint validation/fallback.
- **Service Worker:** Bumped to `cellar-relay-shell-v9` (pre-caches `relay-ai.js` for offline AI).

## [2.1.0] — 2026-12-30

### Fixed & Added
- **Zero visual collisions on `cellar-csv.vercel.app`:** Strictly suppressed every Cellar Studio injected overlay (`.site-account`, `.studio-theme-picker`, `.site-assistant-launch`, `.site-assistant`, `.studio-cookie-banner`, `.studio-privacy-dialog`, `.studio-site-footer`) on `body.relay-standalone`.
- **Native Cookie & Privacy Settings Center (`relay-privacy.js`):** Sleek, non-blocking bottom-left consent banner + full granular modal (`Essential local storage`, `Network health probes`, `Local diagnostic counters`) linked in every footer and `Ctrl+K` Command Palette.
- **3-Theme System:** Cycle smoothly between **Dark** (obsidian/emerald), **Midnight** (deep navy/cyan), and **Light** (crisp slate paper).
- **Visual refinements:** Specular top accent lines on featured cards, cleaner glass banner/modal hierarchy, mobile responsive cookie banner, and Service Worker `cellar-relay-shell-v8`.

## [2.0.0] — 2026-12-30

### Added
- **Optional Client-Side Encryption Vault (`crypto-vault.js`):** Real Web Crypto AES-GCM-256 + PBKDF2 (120,000 iterations, SHA-256) encrypt/decrypt UI inside Settings.
- **Markdown & CSV Exports:** Export drafts as `.md` and queue audit history as formula-safe `.csv`.
- **Multi-Tab Live Presence Indicator:** Real-time `BroadcastChannel` tab counter (`1 tab active` / `N tabs synced`).
- **Developer Tools inside SDK tab:** Live Idempotency Key Generator/Validator + Canonical SHA-256 Payload Hash Verifier.
- **Queue Retry All Failed:** One-click bulk retry for dead-letter/failed operations.
- **NetworkInformation Telemetry:** Enriches probe snapshot with `effectiveType`, `downlinkMbps`, `rttMs`, and `saveData` when supported by the browser.
- **Zero-Dependency CLI (`scripts/relay-cli.mjs`):** Run `npm run cli -- key|hash|health|submit|status` directly from any terminal.
- **OpenAPI 3.1 Specification (`docs/openapi.yaml`):** Machine-readable API contract for Postman/Swagger/code generation.
- **Comprehensive v2 Test Suite (`tests/relay-v2.test.mjs`):** Covers AES-GCM encryption, wrong-passphrase rejection, CSV formula-injection neutralization, Markdown export, and CLI commands.

## [1.0.0] — 2026-12-30

### Added
- **Live animated signal-flow diagram:** `DEVICE → INDEXEDDB → QUEUE → SERVER` SVG visualizer on Overview and landing page reacting live to `online`, `unstable`, `slow`, `reconnecting`, and `offline` states.
- **Draft templates library:** One-click starter templates (*Incident / Field Report*, *Bug Report*, *Support Ticket*, *Study Notes*, *Daily Standup*).
- **Draft pinning & tags:** Pin important drafts to the top with `★` badge and searchable `#tags`.
- **Payload conflict diff inspector:** Side-by-side highlighted diff inside Network Simulator when a `409 IDEMPOTENCY_CONFLICT` occurs.
- **Stress batch queue runner:** One-click 5-item mixed-priority batch test to demonstrate priority flushing live.
- **Privacy-safe diagnostics export:** Download system/storage/probe metadata JSON without ever leaking draft text or payloads.
- **Full end-to-end HTTP test suite (`tests/relay-e2e.test.mjs`):** Exercises live server + real `CellarRelay` SDK lifecycle end-to-end.
- **Flagship repository design:** Custom SVG banner (`assets/relay-banner.svg`), badge-rich README with complete links, `docs/TESTING.md`, and GitHub issue/PR templates.
- **Enhanced visual polish:** Subtle blueprint grid hero backdrop, scroll-reveal card entrances (`IntersectionObserver`), and Service Worker cache `cellar-relay-shell-v6`.

## [0.4.1] — 2026-12-30

### Fixed & Polished
- **Animation & motion system:** Added GPU-composited entrance, tab-panel, modal, command palette, toast, sparkline bar grow, subtle hero ambient glow, card hover lift, tactile button press, and live status beacon pulse animations in `relay.css` — all strictly gated behind `prefers-reduced-motion: no-preference` and automatically disabled when Bad-Network Mode is enabled.
- **Color-scheme isolation:** Forced Relay's own `color-scheme` (`dark`/`light`) on `relay-theme.js` and `relay.css` so native scrollbars/inputs match even when hosted alongside Cellar Studio's theme layer.
- **Mobile header polish:** Tightened compact mobile header alignment (`<=720px` and `<=460px`), smooth menu slide-down, and Service Worker bumped to `cellar-relay-shell-v5`.

## [0.4.0] — 2026-12-30

### Added
- **Live latency sparkline & probe stats:** Avg latency, success rate %, and color-coded probe history bars on Overview.
- **Command Palette (`Ctrl/Cmd+K`):** Quick jump to all 7 workspace tabs, network probe, queue flush, theme toggle, Bad-Network Mode, and draft export/import.
- **Backup JSON import:** Safe validated import of exported draft backups (`importBackupJSON()` / `importDraftsFromJSON()`) with duplicate skipping.
- **Draft live metrics & safe preview:** Word count, char count, reading time estimate, and XSS-safe Markdown preview toggle inside the Draft Editor.
- **State transition audit timeline & copy actions:** Expandable transition log plus **Copy key** and **Copy cURL** buttons on every queued/history submission.
- **Queue priority & bulk cleanup:** `high` / `normal` / `low` priority ordering when flushing eligible items, plus **Clear completed** action.
- **Persistent storage request:** One-click `navigator.storage.persist()` button inside Settings.
- **Interactive retry backoff calculator:** Live schedule table inside the Developer SDK workspace.

## [0.3.0] — 2026-12-30

### Changed
- **Independent product identity:** Removed all Cellar Studio stylesheet, script, and logo dependencies (`company-pages.css`, `company-pages.js`, `logo.svg`). Cellar Relay now ships its own dark/light precision network-engineering design system (`relay.css`), independent theme switcher (`relay-theme.js`), original signal icon (`relay-icon.svg`), standalone header/footer, and subtle *Built by Cellar Studio* attribution link.

## [0.2.0] — 2026-12-30

### Added
- **Draft version snapshots:** Rolling 5-snapshot history per draft with one-click *Revert previous* inside the Drafts workspace and `relay.restoreDraftVersion(draftId, index)`.
- **Receipt export:** Downloadable server receipt JSON via *Download receipt* and `relay.exportReceipt(operationId)`.
- **Keyboard shortcuts:** `Ctrl/Cmd+S` to save the active draft, `Alt+1`–`Alt+7` to switch workspace tabs, and `Esc` to close confirmation modals.
- **API rate limiter & CORS allowlist:** Sliding-window per-IP rate limiting (`429` + `Retry-After`) and explicit opt-in `CELLAR_RELAY_ALLOWED_ORIGINS` handling in `api/relay/submit.mjs`.
- **Zero-dependency local dev server:** Run `npm run dev` to launch the full app + idempotent `/api/relay/*` endpoints locally on `http://127.0.0.1:4173`.
- **GitHub Actions CI:** Automated test workflow on every push and pull request.
- **Repository documentation:** Added `CHANGELOG.md`, `CONTRIBUTING.md`, and `SECURITY.md`.

## [0.1.0] — 2026-12-30

### Added
- Initial Cellar Relay release: web app, landing page, offline PWA shell, core JS/TS SDK, serverless idempotency API, Phase 2 Manifest V3 extension prototype, docs, and test suite.
