# Changelog

All notable changes to Cellar Relay are documented here.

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
