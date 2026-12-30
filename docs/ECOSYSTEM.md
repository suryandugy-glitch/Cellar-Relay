# Cellar Relay — Ecosystem & Sister Repositories

Verified repositories under [`suryandugy-glitch`](https://github.com/suryandugy-glitch) that complement **Cellar Relay (`v5.0.0`)**.

## Direct Live Integrations

| Repository | Live App / Role | How It Integrates with Cellar Relay |
| --- | --- | --- |
| [**Cellar-Studio**](https://github.com/suryandugy-glitch/Cellar-Studio) | [`cellar-csv.vercel.app`](https://cellar-csv.vercel.app/) — Company site & **Cellar Guard** CSV checker | Hosts the live Relay web app + `/api/relay/*`, embeds **Save note in Relay** (metadata-only verdict handoff, zero CSV rows) in Guard, and auto-saves Contact form enquiries with **Open draft in Cellar Relay**. |
| [**Cellar-Relay**](https://github.com/suryandugy-glitch/Cellar-Relay) | Standalone SDK, 8-tab PWA, CLI, MV3 extension & API | Source of truth for `public/relay/*`, `api/relay/*`, `scripts/relay-cli.mjs`, `android/` templates, and automated tests. |

## Related Ecosystem Repositories

| Repository | Focus | Relay Integration Pattern |
| --- | --- | --- |
| [**omniDesk-ai**](https://github.com/suryandugy-glitch/omniDesk-ai) | Claude API business bot platform (Sales / Support / Care) | Shares the optional opt-in Anthropic Claude pattern (`ANTHROPIC_API_KEY` supported in `api/relay/ai.mjs`). |
| [**AgentLedger**](https://github.com/suryandugy-glitch/AgentLedger) | Transactional security runtime & tamper-evident audit ledger for AI agents | Pairs naturally with Relay's idempotency keys, SHA-256 payload hashing, and `getAuditTimeline()`. |
| [**systems-bottleneck-lab**](https://github.com/suryandugy-glitch/systems-bottleneck-lab) | Tail latency, database plan cliffs & deadlock analysis | Complements Relay's timeout → `STATUS_UNKNOWN`, backoff+jitter, and `NetworkSimulator` presets. |
| [**haven-life-admin**](https://github.com/suryandugy-glitch/haven-life-admin) | Personal dashboard for tasks, bills, documents & reminders | Candidate consumer of the drop-in `CellarRelay` SDK for offline-safe form drafts. |
| [**astrix-browser**](https://github.com/suryandugy-glitch/astrix-browser) | Chromium-based privacy-first browser distribution | Compatible with the Manifest V3 prototype in `extensions/cellar-relay/`. |
| [**buildclinic**](https://github.com/suryandugy-glitch/buildclinic) | Build error diagnostics ("Find the error. Fix the build.") | Complements Relay's local failure triage copilot and `relay-cli doctor`. |
| [**trustlens-overdrive**](https://github.com/suryandugy-glitch/trustlens-overdrive) | Multi-agent phishing verdicts & Trust Score | Aligns with Relay's strict CORS, CSP, secret leak scanner, and local redactor. |

## AI Provider Support (`/api/relay/ai`)

All cloud AI providers are **strictly opt-in and server-side only**:
1. **Anthropic Claude:** `ANTHROPIC_API_KEY` (default model `claude-sonnet-4-20250514`)
2. **OpenRouter:** `OPENROUTER_API_KEY` (default model `openrouter/free`)
3. **Vercel AI Gateway:** `AI_GATEWAY_API_KEY` (default model `openai/gpt-4o-mini`)
4. **Offline Local Engine (default when unset):** `mode: "local-fallback"` — zero network calls, zero uploads.
