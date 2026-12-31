# Cellar Relay — Android Setup & Working Applications

This guide lists every **real, working way to run Cellar Relay on Android today**, plus the exact Android Studio / Trusted Web Activity (TWA) wrapper configuration and the future native keyboard roadmap.

> **Honest status:** Cellar Relay is currently distributed as an **offline-first PWA**, **zero-dependency CLI**, and **developer SDK** — there is **no published Google Play APK** in this repo yet.

---

## Matrix: What Works on Android

| Option | Status | Original Source / Endpoint | Offline Capable | Requires Play Store |
| --- | --- | --- | --- | --- |
| **1. Installed Web App (PWA)** | ✅ Working today | `https://cellar-csv.vercel.app/relay-app.html` + [`public/relay-manifest.webmanifest`](../public/relay-manifest.webmanifest) | Yes (`cellar-relay-shell-v24` SW + IndexedDB + Background Sync + offline Share Target) | No |
| **2. Termux Terminal CLI** | ✅ Working today | [`scripts/relay-cli.mjs`](../scripts/relay-cli.mjs) (zero `npm install`) | `key` / `hash` offline; `health` / `submit` / `status` require network | No (Termux via F-Droid) |
| **3. Local Full-Stack Dev Server (Termux)** | ✅ Working today | [`scripts/dev-server.mjs`](../scripts/dev-server.mjs) → `http://127.0.0.1:4173` | Yes (local loopback) | No |
| **4. Android TWA Wrapper (Bubblewrap / Android Studio)** | 🛠️ Reproducible setup template | Wraps live `relay-manifest.webmanifest` (`app.cellar.relay`) | Yes (uses live SW + IndexedDB) | Optional (local APK or Play) |
| **5. Manifest V3 Browser Extension** | ⚠️ Desktop prototype | [`extensions/cellar-relay/`](../extensions/cellar-relay/) | Local `chrome.storage.local` | N/A (not supported on stock Chrome for Android) |
| **6. Native Android IME Keyboard** | 📋 Planned research only | [`docs/ANDROID_ROADMAP.md`](./ANDROID_ROADMAP.md) | Target: Room / SQLite | Future phase |

---

## 1. Install Cellar Relay as an Android App (PWA — Recommended)

Works right now with zero build tools and real offline launch support.

### Tested Android Browsers
- **Google Chrome (Android)** — menu (`⋮`) → **Install app** (or **Add to Home screen**)
- **Microsoft Edge (Android)** — menu (`≡`) → **Add to phone**
- **Brave (Android)** — menu (`⋮`) → **Install app**
- **Samsung Internet** — menu (`≡`) → **Add page to** → **App screen**

### Verified Manifest & Offline Shell Data
- **App Name:** `Cellar Relay` (`short_name`: `Relay`)
- **Start URL:** `https://cellar-csv.vercel.app/relay-app.html`
- **Offline Fallback:** [`public/relay-offline.html`](../public/relay-offline.html)
- **Service Worker Cache:** `cellar-relay-shell-v24` ([`public/relay-sw.js`](../public/relay-sw.js)) with Background Sync (`cellar-relay-flush`), Periodic Background Sync (`cellar-relay-bg-sync`), notification tap deep-link (`RELAY_OPEN_TAB`), and offline Web Share Target matching (`ignoreSearch: true`)
- **PNG Launcher Icons:** `relay-icon-192.png`, `relay-icon-512.png`, and `relay-icon-maskable-512.png`
- **Direct Download Kits:**
  - **Android APK Builder Kit (`.zip`):** `public/downloads/cellar-relay-android-twa-kit.zip`
  - **Android Termux Background Runner (`.sh`):** `public/downloads/cellar-relay-android.sh` (supports `start|stop|status|logs|update|test` + optional `termux-wake-lock`)
  - **PC Offline & Background Bundle (`.zip`):** `public/downloads/cellar-relay-pc-bundle.zip`
  - **Verified SHA-256 Manifest (`.json`):** `public/downloads/release-manifest.json`
- **Display Mode:** `standalone` (`theme_color`: `#090d16`, `background_color`: `#090d16`)
- **Web Share Target (`share_target`):** After installing the PWA on Android, use **Share → Relay** from Chrome, Notes, or messaging apps to save shared text/links directly as an offline draft.
- **Ready-to-use TWA templates:** [`android/twa-manifest.template.json`](../android/twa-manifest.template.json) and [`android/assetlinks.json.template`](../android/assetlinks.json.template).
- **Long-press App Icon Shortcuts (Android launcher):**
  - **Drafts** → `./relay-app.html#drafts`
  - **Recovery Center** → `./relay-app.html#recovery`
  - **AI Assistant** → `./relay-app.html#ai`
  - **Network Simulator** → `./relay-app.html#simulator`

### Verify Offline Mode on Android
1. Open `https://cellar-csv.vercel.app/relay-app.html` once while online so `cellar-relay-shell-v24` finishes caching.
2. Enable **Persistent Storage** in **Settings** (`navigator.storage.persist()`) to reduce browser cache eviction risk.
3. Turn on **Airplane mode**, reopen the home-screen **Relay** icon, and verify Drafts, AI Assistant (local mode), Encryption Vault, and Queue stay functional.
4. Submit a test entry in the Demo Form while offline → verify it stays `QUEUED` after force-closing and reopening.

---

## 2. Run Cellar Relay CLI & Local Server on Android (Termux)

Because Cellar Relay has **zero runtime npm dependencies**, it runs directly on Android inside [Termux](https://f-droid.org/packages/com.termux/).

```sh
# 1. Install Git and Node.js in Termux
pkg update && pkg install -y git nodejs

# 2. Clone the repository (no npm install required)
git clone https://github.com/suryandugy-glitch/Cellar-Relay.git
cd Cellar-Relay

# 3. Verify all automated tests pass on Android
npm test

# 4. Run CLI commands directly
node scripts/relay-cli.mjs key
node scripts/relay-cli.mjs hash '{"name":"Ada","message":"Offline test"}'
node scripts/relay-cli.mjs health https://cellar-csv.vercel.app
node scripts/relay-cli.mjs submit http://127.0.0.1:4173 '{"msg":"Hello from Android"}'
node scripts/relay-cli.mjs status http://127.0.0.1:4173 rlk_YOUR_KEY_HERE

# 5. Optional: run the full local web app + API on phone loopback
npm run dev
# Then open http://127.0.0.1:4173/relay-app.html in your Android browser
```

---

## 3. Build an Android APK Wrapper (Bubblewrap / Trusted Web Activity)

If you want a signed installable `.apk` / `.aab` wrapping the real live PWA manifest (requires a desktop machine with **JDK 17+** and **Android SDK / Android Studio**):

```sh
# 1. Install Google's official Bubblewrap CLI on desktop
npm install -g @bubblewrap/cli

# 2. Initialize from Cellar Relay's real live Web App Manifest
mkdir cellar-relay-android && cd cellar-relay-android
bubblewrap init --manifest=https://cellar-csv.vercel.app/relay-manifest.webmanifest
```

Recommended project values (matching the repo):
- **Domain:** `cellar-csv.vercel.app`
- **Start URL:** `/relay-app.html`
- **Application ID / Package Name:** `app.cellar.relay`
- **Display:** `standalone`
- **Fallback behavior:** `customtabs`
- **Signing key:** generate and store your keystore outside Git (never commit `.keystore` or passwords).

```sh
# 3. Build debug/release APK + AAB
bubblewrap build

# 4. Install onto a USB-connected Android device for testing
adb install app-release-signed.apk
```

### Digital Asset Links (removes browser URL bar in TWA)
To verify ownership of `cellar-csv.vercel.app`, host `https://cellar-csv.vercel.app/.well-known/assetlinks.json` containing your real signing certificate SHA-256 fingerprint (generated by `keytool -list -v -keystore android.keystore`):

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "app.cellar.relay",
      "sha256_cert_fingerprints": ["REPLACE_WITH_YOUR_SHA256_FINGERPRINT"]
    }
  }
]
```

> **Note:** `public/relay-manifest.webmanifest` now includes generated PNG icons (`192x192`, `512x512`, and `512x512` maskable) alongside `relay-icon.svg` for Bubblewrap / Android TWA packaging.

---

## 4. Browser Extension Compatibility on Android

The Phase 2 Chrome/Edge Manifest V3 prototype in [`extensions/cellar-relay/`](../extensions/cellar-relay/) uses:
- Permissions: `storage`, `activeTab`, `scripting` (no `<all_urls>` host permission)
- Stock **Chrome for Android** does not support loading unpacked desktop extensions. On Android, use the **PWA** above for Cellar Relay's full workspace.

---

## 5. Future Native Android IME Keyboard

A custom `InputMethodService` keyboard that protects drafts locally across Android apps (with hard exclusions for password/OTP/`IME_FLAG_NO_PERSONALIZED_LEARNING` fields) is documented separately in [`docs/ANDROID_ROADMAP.md`](./ANDROID_ROADMAP.md). It is **planned / research only** and not implemented in `v5.1.0`.
