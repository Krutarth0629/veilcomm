# VeilComm

**\$0, end-to-end encrypted, ultra-low-latency private communication app** uniting:
- **Discord-style persistent Voice Channels** (`#hangout`, `#gaming`, `#study` + custom rooms, drop-in/leave anytime, live member presence, mute, deafen, camera, screen share, Web Audio VAD speaking rings)
- **WhatsApp-style direct calls** (active ring with synthesized Web Audio ringtone, incoming-call overlay, Accept / Decline, native notifications)
- **Telegram-style rich messaging & unlimited P2P file sharing** (reply threading, edit, delete-for-everyone, reactions, pins, Markdown & syntax-highlighted code blocks, `||spoilers||`, silent send, scheduled local send, interactive group polls, waveform voice notes & circular video notes with `1x / 1.5x / 2x` speed, folders, local search, Saved Messages, custom PNG/WebP stickers, and chunked SHA-256-verified WebRTC DataChannel file transfer with backpressure & pause/resume)
- **Snapchat-style camera, unlimited capture, streaks & stories** (unlimited-length video streamed chunk-by-chunk straight to encrypted OPFS/IndexedDB with no RAM blowup, unlimited photo count, built-in doodle/text/sticker/filter editor, Save to Device & encrypted Local Gallery, View-Once/Timed snaps with 1x replay, daily Snap Streaks `🔥 N` / `⏳`, auto-delete timers, and P2P-synced 24h Stories)
- **One unified codebase:** Progressive Web App (Desktop Web, Mobile Web, iPhone) + **Tauri v2** (Windows/macOS/Linux Desktop & Android APK).

---

## Security Architecture

- **Zero Custom Crypto:** Built strictly on audited `libsodium-wrappers-sumo` (`0.9.x`):
  - Separate **Ed25519** (signing) + **X25519** (key exchange) device identities — zero phone numbers, SMS, or accounts.
  - **Signed Invite Links** (`#invite=veil1_...`) with 24-hour expiry and Ed25519 verification.
  - **Forward-Secret Session Ratchet:** X25519 static-static epoch 0 + alternating ephemeral X25519 DH ratcheting + per-message BLAKE2b KDF + `XChaCha20-Poly1305-IETF` AEAD (with header AAD binding, out-of-order skipped keys, and replay rejection).
  - **Safety-Number & QR Verification:** Deterministic 60-digit Signal-style safety numbers + emoji digest + locally rendered QR code.
  - **Encrypted Local Vault:** All keys, chats, contacts, stories, and optional server passcode are encrypted with an **Argon2id** passphrase-derived master key before hitting IndexedDB; recorded/received media is encrypted per-chunk in OPFS / IndexedDB.
  - **Zero-Knowledge Signaling:** The signaling server only relays presence, VC membership, ringing, SDP/ICE handshakes, and opaque ciphertext envelopes in RAM — **no plaintext, no media, no history, no third-party analytics/CDNs.**
  - **Public-Repo Secret Hygiene:** No long-lived TURN credentials or API tokens exist in the frontend bundle. Short-lived TURN credentials (TTL 3600s) are minted server-side via `POST /api/turn-credentials` from Cloudflare Worker Secrets, and an optional constant-time `ACCESS_PASSCODE` secret protects your free-tier Worker from abuse.
  - **Strict CSP** (`default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, zero external fonts/scripts). No screenshot blocking or focus-loss blur.

---

## 1. Quick Start Locally (Test in 2 Browser Tabs)

```bash
npm ci
npm run dev
```

Open **two browser tabs** to test real E2EE chat, voice channels, direct calls, stories, streaks, and P2P file sharing:
- Tab 1 (Alice): `http://127.0.0.1:5173/?profile=alice`
- Tab 2 (Bob): `http://127.0.0.1:5173/?profile=bob`

*(The `?profile=<name>` query parameter isolates each tab's Argon2id IndexedDB vault so identities never collide.)*

---

## 2. Cloud Builds (Android APK + Desktop Installers — Zero Local Android Studio)

GitHub Actions builds all native targets in the cloud for **\$0** on public repositories:
- `.github/workflows/ci.yml` — Runs Gitleaks secret scan, forbidden-file check, `typecheck`, `lint`, `test`, `build`, and `wrangler deploy --dry-run` on every push & PR.
- `.github/workflows/release.yml` — Builds:
  - **Android `.apk`** (`ubuntu-latest`, using GitHub's pre-installed Java + Android SDK/NDK — debug-signed out of the box, or release-signed when keystore secrets are set)
  - **Windows (`.exe`/`.msi`), Linux (`.AppImage`/`.deb`), macOS (`.dmg`)** via `tauri-apps/tauri-action`
  - **Automated Cloudflare deploy** (runs when `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` are set; cleanly skips if unset)
  - Publishes all artifacts straight to **GitHub Releases**!

To trigger a build manually anytime:
1. Open your repository on GitHub → **Actions** → **Release** → **Run workflow**.
2. Once finished, download your `.apk` and desktop installer directly from **Releases**.

---

## 3. Secrets Configuration (Never Commit Secrets!)

### A. GitHub Repository Secrets
Go to **GitHub → Settings → Secrets and variables → Actions**:
- `CLOUDFLARE_API_TOKEN` — Cloudflare API token with Workers + Pages deploy permissions (enables automated deployment in `release.yml`)
- `CLOUDFLARE_ACCOUNT_ID` — Your Cloudflare Account ID
- `VITE_SIGNALING_URL` — e.g. `wss://veilcomm-signaling.<your-subdomain>.workers.dev` (can also be added under **Variables**)
- *(Optional Android release signing)* `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

### B. Cloudflare Worker Secrets (via `wrangler`)
Run these locally once after `npx wrangler login` (values are encrypted by Cloudflare and never stored in Git):
```bash
cd apps/signaling
npx wrangler secret put CF_TURN_KEY_ID
npx wrangler secret put CF_TURN_API_TOKEN
npx wrangler secret put ACCESS_PASSCODE
```
- `CF_TURN_KEY_ID` & `CF_TURN_API_TOKEN` come from **Cloudflare Dashboard → Realtime → TURN Server** (free tier: 1,000 GB/month). The Worker mints short-lived 1-hour ICE credentials via `POST /api/turn-credentials`.
- `ACCESS_PASSCODE` is an optional shared group passcode enforced with constant-time comparison on WebSocket upgrades and `/api/turn-credentials` so strangers browsing your public repo cannot burn your free-tier quotas.

---

## 4. Publishing to GitHub

```bash
gh auth login
gh repo create veilcomm --public --source=. --remote=origin --push
git tag v0.1.0 && git push origin v0.1.0
```

---

## 5. Manual \$0 Deployment & Self-Hosting

```bash
# Deploy signaling Worker (Cloudflare Workers + Durable Objects)
npx wrangler login
npm run deploy:signaling

# Build & deploy PWA frontend (Cloudflare Pages)
npm run build
npx wrangler pages deploy apps/web/dist --project-name veilcomm
```

On **iPhone (Safari)**: open your Pages URL → **Share → Add to Home Screen** (\$0 installable PWA).

### Optional: Self-Hosted `coturn` or Private Tailscale Mesh
- **`coturn`:** Enable `listening-port=3478`, `tls-listening-port=443`, `lt-cred-mech`, and paste `turns:turn.yourdomain.com:443?transport=tcp` in **Network Settings**.
- **Tailscale:** Run `npm run dev` on an always-on home PC / Raspberry Pi inside your free Tailscale tailnet and set Signaling URL to `ws://<tailscale-ip>:8787`.

---

## 6. Local Native Builds (Optional)

If you have Rust + platform build tools installed locally:
```bash
npm run tauri:dev
npm run tauri:build
```

---

## 7. Verification Commands

```bash
npm run typecheck   # TypeScript strict check across all 3 workspaces
npm run lint        # ESLint across monorepo
npm run test        # Crypto unit tests + Signaling & passcode/TURN tests
npm run build       # Production builds for crypto, signaling, and web PWA
```
