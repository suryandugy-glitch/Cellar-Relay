# Security Policy

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on `suryandugy-glitch/Cellar-Relay` or via Cellar Studio's security contact page (`https://cellar-csv.vercel.app/security.html`). Do not open public issues with exploit details or user data.

## Security Boundaries

- **Local draft storage:** Drafts in IndexedDB are local to the browser profile and are **not encrypted at rest** by default. Do not store passwords or regulated secrets.
- **Sensitive fields:** `password`, `hidden`, `file`, `cc-*`, `one-time-code`, OTP/CVV/PIN/token/secret fields, and `data-relay-ignore` elements are excluded automatically.
- **Server secrets:** Never expose `CELLAR_SUPABASE_SERVICE_ROLE_KEY` to client-side code.
- **CORS:** Cross-origin API access is disabled by default unless explicitly listed in `CELLAR_RELAY_ALLOWED_ORIGINS`.
