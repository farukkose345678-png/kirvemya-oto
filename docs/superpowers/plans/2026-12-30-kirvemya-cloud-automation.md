# @Kirvemya 7/24 Pure-GitHub Reels Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy a `$0`, Cloudflare-free, 24/7 cloud automation under Faruk Kose's personal GitHub account that reads X video links sent to `@KirvemBot` on Telegram (while the PC is off), renders `1080×1920` `@Kirvemya` X-template Reels MP4s on GitHub Actions, delivers ready MP4s to Telegram, and auto-publishes to Instagram Reels via `graph.instagram.com/v21.0`.

**Architecture:** A GitHub Actions workflow (`kirvemya-oto` on Faruk Kose's GitHub account, zero Cloudflare) runs on scheduled cron ticks and manual dispatches. State (`telegramOffset`, `queue`, `postedIds`, `reelCaption`, `igAccessToken`) is persisted as JSON inside a private/secret GitHub Gist owned by Faruk Kose. Each run polls Telegram `getUpdates` (accepting only `ALLOWED_TELEGRAM_CHAT_ID`), processes `/hemen`, queued items, and scheduled slots, renders `1080×1920` MP4s with Node.js + Headless Chrome (`Chirp` WOFF2) + FFmpeg, sends status/MP4 via Telegram `sendVideo`/`sendMessage`, and—when `IG_ACCESS_TOKEN` and `IG_USER_ID` are set—publishes directly to Instagram Reels using a temporary GitHub Release asset URL deleted immediately after `media_publish`.

**Tech Stack:** Node.js 24 (`node:test`), GitHub Actions (`ubuntu-latest`), GitHub Gist REST API (secret state store), GitHub Releases (ephemeral 20s MP4 CDN URL for Meta ingestion), Headless Chrome + HTML5 Canvas, FFmpeg, Telegram Bot API (`@KirvemBot`), Instagram Graph API (`graph.instagram.com/v21.0`).

**Spec:** `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\docs\superpowers\specs\2026-12-30-kirvemya-cloud-automation-design.md`

## Global Constraints

- **Strict Account Isolation:** Never use `ozetim-muhammet` GitHub or any Cloudflare account. Authenticate and deploy strictly to Faruk Kose's GitHub account (`muhammetyzc2925@gmail.com`).
- **Zero Hardcoded Secrets:** `TELEGRAM_BOT_TOKEN`, `ALLOWED_TELEGRAM_CHAT_ID`, `STATE_GIST_ID`, `GH_PAT`, `IG_USER_ID`, and `IG_ACCESS_TOKEN` live exclusively in GitHub Actions Encrypted Secrets.
- **Video Standard:** `1080×1920` (`SAR 1:1`, `DAR 9:16`), `30 fps`, H.264 (`yuv420p`, `-crf 20 -maxrate 2000k -bufsize 4000k`, max `90s`), AAC `192k`, `#FCFCFC` background, official `Chirp` WOFF2 fonts, `@Kirvemya` avatar, `𝕏.com` header, `@kirvemya` watermark, live `1 fps` countdown pill, and speaker icon.

## Review Focus

1. **Telegram message with X URL + optional custom caption & `/hemen` prefix:** `/hemen https://x.com/u/status/123\nÖzel başlık` flags `immediate: true` and `customCaption: "Özel başlık"`, while a plain X URL queues for the next scheduled slot.
2. **Unauthorized Telegram user safety:** Messages from any `chat.id !== Number(ALLOWED_TELEGRAM_CHAT_ID)` advance `telegramOffset` so they are cleared without ever queueing, rendering, or replying.
3. **Graceful operation with or without `IG_ACCESS_TOKEN`:** If `IG_ACCESS_TOKEN` is configured, publish to Instagram Reels AND notify on Telegram; if `IG_ACCESS_TOKEN` is not yet configured, render the `1080p` MP4 and send the ready-to-post video file directly to the user on Telegram via `sendVideo`.
4. **Ephemeral GitHub Release cleanup on failure:** A `try / finally` block guarantees the temporary GitHub Release asset (`temp-reel-<id>.mp4`) is deleted whether Instagram `media_publish` succeeds or throws.
5. **Duplicate `tweetId` guard:** Already-processed `tweetId`s in `postedIds` warn the user on Telegram instead of double-posting, unless `/zorla` is specified.

---

### Task 1: Tweet Input Parser & Cross-Platform 1080p `@Kirvemya` Renderer

**Files:**
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\package.json`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\assets\avatar.png`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\assets\Chirp-Regular.woff2`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\assets\Chirp-Medium.woff2`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\assets\Chirp-Bold.woff2`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\tweet-parser.mjs`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\renderer.mjs`
- Test: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\tests\tweet-parser.test.mjs`

**Interfaces:**
- Produces:
  - `parseTelegramCommand(text: string): { kind: "post", immediate: boolean, force: boolean, tweetUrl: string, tweetId: string, customCaption: string | null } | { kind: "queue" | "status" | "help" } | { kind: "set_caption", reelCaption: string } | null`
  - `fetchTweetMedia(tweetId: string, fetchImpl?: typeof fetch): Promise<{ id: string, text: string, videoUrl: string, author: string }>`
  - `renderKirvemyaReel(opts: { tweetId: string, captionText: string, videoUrl: string, outputMp4Path: string, workDir?: string }): Promise<{ outputMp4Path: string, durationSec: number, sizeBytes: number }>`

- [ ] **Step 1: Copy `@Kirvemya` avatar and `Chirp` WOFF2 fonts into `assets/` and create `package.json`**
- [ ] **Step 2: Write failing tests in `tests/tweet-parser.test.mjs` covering `parseTelegramCommand` (`/hemen`, `/zorla`, multi-line custom caption, `/kuyruk`, `/durum`, `/aciklama`) and `fetchTweetMedia` no-video error**
- [ ] **Step 3: Run `node --test tests/tweet-parser.test.mjs` and confirm FAIL**
- [ ] **Step 4: Implement `src/tweet-parser.mjs` and Linux/Windows `src/renderer.mjs`**
- [ ] **Step 5: Run `node --test tests/tweet-parser.test.mjs` and confirm PASS**

---

### Task 2: Secret Gist State Store, Telegram Client & Instagram Graph Publisher

**Files:**
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\gist-state.mjs`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\telegram.mjs`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\instagram.mjs`
- Test: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\tests\services.test.mjs`

**Interfaces:**
- Produces:
  - `loadState(opts: { gistId: string, githubToken: string, fetchImpl?: typeof fetch }): Promise<BotState>`
  - `saveState(opts: { gistId: string, githubToken: string, state: BotState, fetchImpl?: typeof fetch }): Promise<void>`
  - `pollOwnerUpdates(opts: { botToken: string, allowedChatId: string, offset: number, fetchImpl?: typeof fetch }): Promise<{ nextOffset: number, messages: Array<{ chatId: number, text: string, date: number }> }>`
  - `sendTelegramMessage(opts: { botToken: string, chatId: string | number, text: string, fetchImpl?: typeof fetch }): Promise<void>`
  - `sendTelegramVideo(opts: { botToken: string, chatId: string | number, mp4Path: string, caption: string, fetchImpl?: typeof fetch }): Promise<void>`
  - `publishReelToInstagram(opts: { igUserId: string, accessToken: string, videoUrl: string, caption: string, fetchImpl?: typeof fetch }): Promise<{ mediaId: string, permalink: string | null }>`

- [ ] **Step 1: Write failing unit tests in `tests/services.test.mjs` for unauthorized chat filtering, Gist load/save roundtrip, and Instagram 3-step Reels container flow**
- [ ] **Step 2: Run `node --test tests/services.test.mjs` and confirm FAIL**
- [ ] **Step 3: Implement `src/gist-state.mjs`, `src/telegram.mjs`, and `src/instagram.mjs`**
- [ ] **Step 4: Run `node --test tests/*.test.mjs` and confirm PASS**

---

### Task 3: Cloud Runner Entrypoint & GitHub Actions Workflow

**Files:**
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\src\run-cycle.mjs`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\.github\workflows\kirvemya.yml`
- Create: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\.gitignore`
- Test: `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\tests\run-cycle.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 & 2 modules.
- Produces: `runCycle(env)` orchestrator handling incoming Telegram commands, immediate `/hemen` renders, scheduled posting-hour queue pops, `try/finally` ephemeral GitHub Release asset upload/delete for Instagram ingestion, and weekly IG token refresh.

- [ ] **Step 1: Write failing tests in `tests/run-cycle.test.mjs` verifying queue pop on scheduled tick, duplicate warning, Telegram `sendVideo` fallback when IG token is absent, and guaranteed ephemeral release cleanup**
- [ ] **Step 2: Run `node --test tests/run-cycle.test.mjs` and confirm FAIL**
- [ ] **Step 3: Implement `src/run-cycle.mjs`, `.gitignore`, and `.github/workflows/kirvemya.yml`**
- [ ] **Step 4: Run `node --test tests/*.test.mjs` and confirm all tests PASS**

---

### Task 4: Authenticate Faruk Kose GitHub, Deploy Repo & Secrets, and Live Cloud Test

**Files:**
- Modify: GitHub remote (`Faruk Kose / kirvemya-oto`) & Secret Gist via `gh` CLI (strictly after switching away from `ozetim-muhammet`).

- [ ] **Step 1: Authenticate `gh` CLI to Faruk Kose's GitHub account (`gh auth login --web`) and verify `gh api user` is Faruk Kose (NOT `ozetim-muhammet`)**
- [ ] **Step 2: Capture user's `TELEGRAM_CHAT_ID` from `@KirvemBot` `getUpdates` and send welcome confirmation**
- [ ] **Step 3: Create Secret Gist (`state.json`), push repo `kirvemya-oto` under Faruk Kose, and set encrypted GitHub Secrets (`TELEGRAM_BOT_TOKEN`, `ALLOWED_TELEGRAM_CHAT_ID`, `STATE_GIST_ID`, `GH_PAT`, and `IG_USER_ID`/`IG_ACCESS_TOKEN` when ready)**
- [ ] **Step 4: Trigger live GitHub Actions cloud run (`gh workflow run kirvemya.yml`) and verify 1080p `@Kirvemya` video arrives on Telegram / Instagram from the cloud runner**
