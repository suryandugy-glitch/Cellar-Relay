<p align="center"><img src="public/relay-icon.svg" alt="Cellar Relay" width="84"></p>

<h1 align="center">Cellar Relay</h1>

<p align="center"><strong>Type once. Submit safely.</strong></p>
<p align="center"><em>Your work survives the connection.</em></p>

<p align="center">
  An offline-first draft recovery, network health detection, safe submission queue, and idempotent retry toolkit built by <a href="https://cellar-csv.vercel.app/">Cellar Studio</a>.
</p>

<p align="center">
  <a href="https://cellar-csv.vercel.app/products.html">Cellar Studio Products</a> ·
  <a href="https://github.com/suryandugy-glitch/Cellar-Studio">Main Studio Repo</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/SDK.md">Developer SDK</a> ·
  <a href="docs/PRIVACY_AND_LIMITATIONS.md">Privacy &amp; Limitations</a>
</p>

## What's Inside

- **`public/`** — Standalone Cellar Relay web app (`index.html`, `relay-app.html`, `relay-offline.html`), PWA manifest & Service Worker, and modular JS/TS SDK (`public/relay/`).
- **`api/relay/` & `server/relay-store.mjs`** — Vercel serverless idempotency endpoints (`health`, `submit`, `status`) with optional Supabase PostgreSQL persistence and clearly labeled ephemeral memory fallback.
- **`extensions/cellar-relay/`** — Phase 2 opt-in Chrome/Edge Manifest V3 browser extension prototype.
- **`docs/`** — Architecture, SDK reference, privacy commitments, Android IME roadmap, deployment instructions, and Supabase SQL schema.
- **`tests/`** — Unit, API integration, and build/CSP tests.

## Quick Start

```sh
npm test
```

## Linked Repository

This repository is the dedicated product source for **Cellar Relay** and links back to the main **[Cellar Studio](https://github.com/suryandugy-glitch/Cellar-Studio)** repository (`https://cellar-csv.vercel.app/`).

## License

[MIT](LICENSE)
