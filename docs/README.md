# Cellar Relay Documentation

**Type once. Submit safely.**  
*Your work survives the connection.*

Cellar Relay (`v3.2.0`) is a free, zero-dependency, local-first offline productivity and network resilience product by **Cellar Studio**. It protects eligible form drafts inside IndexedDB, monitors network health with controlled probes, queues supported submissions offline, encrypts portable backups with AES-GCM-256, runs local offline AI utilities, and prevents duplicate writes when paired with an idempotent server endpoint.

## Live & Repo Links

- Landing page: [`public/relay.html`](../public/relay.html) · [cellar-csv.vercel.app/relay.html](https://cellar-csv.vercel.app/relay.html)
- 8-tab web application: [`public/relay-app.html`](../public/relay-app.html) · [cellar-csv.vercel.app/relay-app.html](https://cellar-csv.vercel.app/relay-app.html)
- Offline fallback page: [`public/relay-offline.html`](../public/relay-offline.html)
- Developer SDK: [`public/relay/relay-client.js`](../public/relay/relay-client.js) & [`relay-client.d.ts`](../public/relay/relay-client.d.ts)
- Serverless API: [`api/relay/health.mjs`](../api/relay/health.mjs), [`submit.mjs`](../api/relay/submit.mjs), [`status.mjs`](../api/relay/status.mjs), [`ai.mjs`](../api/relay/ai.mjs)
- CLI utility: [`scripts/relay-cli.mjs`](../scripts/relay-cli.mjs)
- Phase 2 Extension prototype: [`extensions/cellar-relay/`](../extensions/cellar-relay/)

## Guides

- [Working Packages & Modules Registry](./PACKAGES.md)
- [Android Setup & Working Applications](./ANDROID_SETUP.md)
- [Android IME Keyboard Roadmap (Future Phase)](./ANDROID_ROADMAP.md)
- [Architecture & State Machine](./ARCHITECTURE.md)
- [Developer SDK Guide](./SDK.md)
- [Setup & Deployment](./DEPLOYMENT.md)
- [Testing Guide](./TESTING.md)
- [Privacy & Limitations](./PRIVACY_AND_LIMITATIONS.md)
- [OpenAPI 3.1 Spec](./openapi.yaml)
- [Supabase SQL Schema](./supabase-schema.sql)

## Core Principle

> "Bad internet should not mean lost work."

Cellar Relay is honest about browser boundaries: a normal website cannot monitor every installed app, read arbitrary keyboard input, or guarantee exactly-once delivery for uncooperative third-party endpoints.
