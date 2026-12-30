# Cellar Relay — Testing Guide

Run the complete automated suite with zero external dependencies:

```sh
npm test
```

## Automated Test Suites

| File | Coverage |
| --- | --- |
| `tests/relay.test.mjs` | State machine, sensitive field exclusion, canonical SHA-256 hashing, duplicate click guard, retry backoff/jitter/`Retry-After`, draft CRUD + version snapshots + templates + pinning + quota errors, priority queue ordering, crash recovery, status verification, backup import/export, network probe stats & diagnostics privacy |
| `tests/relay-api.test.mjs` | `/api/relay/health`, `/api/relay/submit` (`201`, `200` replay, `409` conflict/in-progress, `400`, `429` rate limit, CORS allowlist), `/api/relay/status` |
| `tests/relay-build.test.mjs` | File presence, CSP compliance (zero inline `<script>`), `alt` attributes, independence from Cellar Studio assets |
| `tests/relay-e2e.test.mjs` | Full live HTTP server integration: serves all HTML/JS/CSS/SVG/SDK/PWA assets, exercises real `CellarRelay` SDK against live `/api/relay/*`, verifies replay, conflict, malformed JSON, method guards, and path-traversal protection |

## Manual Browser QA Checklist

1. Type in Overview Demo Form → wait 1s → refresh → confirm draft restored.
2. Verify Password and OTP inputs are **not** restored after refresh.
3. Toggle **Complete offline mode** in Network Simulator → submit → refresh → verify item stays `QUEUED`.
4. Switch back to **Normal connection** → click **Flush safe queue** → confirm `DELIVERED` receipt.
5. Click **Replay last key (200)** → verify `idempotentReplay: true`.
6. Click **Conflict payload (409)** → verify HTTP `409` + payload diff view.
7. Test **Stress batch (5 items)** → verify `HIGH` priority flushes before `NORMAL` and `LOW`.
8. Test `Ctrl+K` Command Palette, `Ctrl+S` save, `Alt+1..7` tabs, `Dark`/`Light` theme, and **Bad-Network Mode** animation suppression.
9. Export backup JSON → delete draft → import backup JSON → confirm safe restore.
10. Export diagnostics JSON → verify **zero** draft text or payload content appears.
