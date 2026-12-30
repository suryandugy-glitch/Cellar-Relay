# Contributing to Cellar Relay

Thank you for helping make unreliable internet less frustrating.

## Local Setup

```sh
git clone https://github.com/suryandugy-glitch/Cellar-Relay.git
cd Cellar-Relay
npm test
npm run dev
```

No `npm install` is required — Cellar Relay has zero runtime or test dependencies.

## Guidelines

1. Branch from `main` using `feat/<topic>`, `fix/<topic>`, or `docs/<topic>`.
2. Keep browser code strictly CSP-safe (no inline `<script>` tags).
3. Never collect, log, or persist passwords, OTPs, payment details, or secret tokens.
4. Keep claims honest: never claim universal cross-app capture or exactly-once delivery without server-side idempotency support.
5. Add or update automated tests under `tests/` and verify `npm test` passes before opening a pull request.
