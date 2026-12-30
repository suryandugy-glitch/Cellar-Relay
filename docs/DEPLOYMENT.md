# Cellar Relay — Setup & Deployment

## Local Development (Zero `npm install` Required)

```sh
# 1. Start the local full-stack web app + /api/relay/* server at http://127.0.0.1:4173
npm run dev

# 2. Run all 7 automated test suites (26 tests)
npm test

# 3. Verify static build output notice
npm run build
```

## Environment Variables

Copy [`.env.example`](../.env.example) to `.env` for local configuration. Never commit `.env` or secrets.

| Variable | Required | Purpose |
| --- | --- | --- |
| `CELLAR_SUPABASE_URL` | Optional | Enables durable PostgreSQL idempotency store when paired with service role key. |
| `CELLAR_SUPABASE_SERVICE_ROLE_KEY` | Optional | Server-only key for `api/relay/*`. Never expose to the browser. |
| `CELLAR_RELAY_TABLE` | Optional | Table name (defaults to `relay_submissions`). |
| `CELLAR_RELAY_ALLOWED_ORIGINS` | Optional | Comma-separated origins allowed for cross-origin API requests (blank = same-origin only). |
| `ANTHROPIC_API_KEY` | Optional | Enables opt-in cloud Q&A on `/api/relay/ai` via Anthropic Claude (`claude-sonnet-4-20250514`). |
| `OPENROUTER_API_KEY` | Optional | Alternative opt-in cloud Q&A on `/api/relay/ai` via OpenRouter. |
| `AI_GATEWAY_API_KEY` | Optional | Alternative opt-in cloud Q&A key via Vercel AI Gateway. |
| `CELLAR_RELAY_AI_MODEL` | Optional | Model override for `/api/relay/ai`. |

If Supabase variables are absent, `/api/relay/*` falls back to an atomic in-memory store and honestly reports `persistence: "ephemeral-memory"`. If AI keys are absent, `/api/relay/ai` falls back cleanly to `mode: "local-fallback"`.

## Durable Supabase Setup

Run [`docs/supabase-schema.sql`](./supabase-schema.sql) in the Supabase SQL Editor to create the `relay_submissions` table with a `UNIQUE` constraint on `idempotency_key` and row-level security locked to the service role.

## Vercel Deployment

[`vercel.json`](../vercel.json) serves `public/` and deploys serverless functions under `api/relay/*.mjs` automatically with strict security headers (`Content-Security-Policy` allowing `worker-src 'self'` and `manifest-src 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`).

For Android installation (PWA, Termux CLI, and Bubblewrap TWA wrapper), see [`docs/ANDROID_SETUP.md`](./ANDROID_SETUP.md).
