# Kirvemya V2 (Instagram Video Source, Gemini Captioning & Telegram Approval) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable `@KirvemBot` to ingest Instagram Reels URLs and direct Telegram MP4 videos, understand natural Turkish tagging instructions (`etiketle`), generate 3 `@kirvemya`-style humor captions via free Gemini 2.5 Flash multimodal video analysis, and require Telegram `Onay / Red` confirmation before queuing or publishing to `@kirvemya`.

**Architecture:** Incoming Telegram updates are extended to capture raw video attachments, inline button `callback_query` clicks, and replies to pending approval cards. Instagram URLs resolve direct MP4 media (`kkinstagram.com`) and author `@username` (`instagram.com/p/{code}/embed/`), stage a preview video on Telegram with `[✅ 1/2/3]` / `[❌ Reddet]` inline buttons, persist Telegram's reusable `file_id` in Secret Gist `pendingApprovals`, and upon approval render the clean `1080×1920` `@Kirvemya` X template (`renderer.mjs` extended to accept local `videoPath`) while tagging `@influencer` in both Instagram's Reels caption and `user_tags` API (with automatic fallback if the target account blocks `user_tags`).

**Tech Stack:** Node.js 24 ESM (`node:test`), Headless Chrome + FFmpeg, Telegram Bot API (`getUpdates`, `sendVideo`, `callback_query`, `getFile`), Google Gemini REST API (`gemini-2.5-flash` free tier), Meta Graph API v21.0, GitHub Secret Gist & GitHub Actions (`ubuntu-latest`).

**Spec:** `C:\Users\iamju\.gemini\antigravity\scratch\kirvemya-automation\docs\superpowers\specs\2026-12-30-kirvemya-ig-source-and-approval-design.md`

## Global Constraints

- **Maliyet:** `0 TL` (Google AI Studio ücretsiz `GEMINI_API_KEY` katmanı + GitHub Actions ücretsiz bulut dakikaları).
- **İzolasyon:** `ozetim` hesaplarından ve Cloudflare'dan tamamen bağımsız; tüm sırlar `farukkose345678-png/kirvemya-oto` Encrypted Secrets içinde, yerel git commit kimliği `Faruk Kose <muhammetyzc2925@gmail.com>`.
- **Şablon vs Açıklama Kuralı:** X şablonunun üstünde sadece temiz tweet esprisi yer alır (`@influencer` veya `"etiketle"` kelimesi asla şablona basılmaz); `etiketle` istendiğinde `@kullaniciadi` yalnızca Instagram Reels açıklamasının alt satırına ve Instagram `user_tags` alanına eklenir.
- **Onay Kuralı:** Instagram kaynaklı (veya `/onay` bayraklı) hiçbir içerik Telegram'dan Onay alınmadan kuyruğa veya yayına girmez.

## Review Focus

1. **Instagram URL variants & Turkish `"etiketle"` phrasing (`instagram.com/user/reel/CODE/`, `/reels/`, `"(etiketle)"`, `"hesabı etiketle"`):** Must extract shortcode accurately and strip command phrases so `"etiketle"` never leaks into `customCaption`.
2. **Owner sends a blank MP4 video to Telegram (`msg.video` with empty `caption`):** `pollOwnerUpdates` must not drop empty-text messages when a video attachment is present.
3. **Target influencer disables Instagram tagging in privacy settings (`POST /{igUserId}/media` rejects `user_tags`):** `publishReelToInstagram` must retry container creation without `user_tags` while preserving `@influencer` in the Reels caption text so publishing still succeeds.
4. **Gemini returns markdown-fenced JSON (` ```json ... ``` `) or stray `#hashtags`:** `generateKirvemyaCaptions` must unwrap fences, strip `#hashtags`, and return clean single-sentence strings.
5. **Duplicate button clicks or text reply override on a pending approval card:** Tapping `[✅ 1]` twice must not double-queue/double-post, and replying text to the approval preview message must approve using the replied custom sentence.

---

### Task 1: Instagram Source, Influencer Extractor & Smart Command Parser

**Files:**
- Create: `src/ig-source.mjs`
- Modify: `src/tweet-parser.mjs`
- Test: `tests/ig-source.test.mjs`

**Interfaces:**
- Produces:
  - `extractInstagramShortcode(input: string) -> { igUrl: string, shortcode: string } | null`
  - `parseUserNoteIntent(rawNote: string) -> { immediate: boolean, force: boolean, requireApproval: boolean, tagAuthor: boolean, explicitTagUsername: string | null, customCaption: string | null }`
  - `fetchInstagramReelMedia(shortcode: string, fetchImpl?: typeof fetch) -> Promise<{ id: string, shortcode: string, videoUrl: string, authorUsername: string | null }>`
  - `parseTelegramCommand(rawInput: string, msgMeta?: { telegramVideoFileId?: string, telegramFileUniqueId?: string, replyToMessageId?: number }) -> object | null`

- [ ] **Step 1: Write failing tests in `tests/ig-source.test.mjs`**

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import {
  extractInstagramShortcode,
  parseUserNoteIntent,
  fetchInstagramReelMedia,
} from "../src/ig-source.mjs";
import { parseTelegramCommand } from "../src/tweet-parser.mjs";

test("extractInstagramShortcode handles /reel/, /reels/, /p/, and /username/reel/ URLs", () => {
  assert.deepEqual(
    extractInstagramShortcode("https://www.instagram.com/reel/DhkqOG7o6PD/?igsh=abc"),
    { igUrl: "https://www.instagram.com/reel/DhkqOG7o6PD/?igsh=abc", shortcode: "DhkqOG7o6PD" }
  );
  assert.equal(
    extractInstagramShortcode("bak https://instagram.com/cagritaner/reels/ABC_123-xyz/").shortcode,
    "ABC_123-xyz"
  );
});

test("parseUserNoteIntent strips Turkish etiketle instructions without leaking 'etiketle' into customCaption", () => {
  assert.deepEqual(parseUserNoteIntent("etiketle"), {
    immediate: false,
    force: false,
    requireApproval: false,
    tagAuthor: true,
    explicitTagUsername: null,
    customCaption: null,
  });

  const withCustom = parseUserNoteIntent("/hemen ortamın gerginlik seviyesi\nhesabı etiketle");
  assert.equal(withCustom.immediate, true);
  assert.equal(withCustom.tagAuthor, true);
  assert.equal(withCustom.customCaption, "ortamın gerginlik seviyesi");

  const explicit = parseUserNoteIntent("@fenomenhesap etiketle");
  assert.equal(explicit.tagAuthor, true);
  assert.equal(explicit.explicitTagUsername, "fenomenhesap");
  assert.equal(explicit.customCaption, null);
});

test("parseTelegramCommand parses Instagram links, blank Telegram video uploads, and approval replies", () => {
  const igCmd = parseTelegramCommand("https://www.instagram.com/reel/DhkqOG7o6PD/\netiketle");
  assert.equal(igCmd.kind, "post");
  assert.equal(igCmd.sourceKind, "instagram");
  assert.equal(igCmd.shortcode, "DhkqOG7o6PD");
  assert.equal(igCmd.requireApproval, true);
  assert.equal(igCmd.tagAuthor, true);
  assert.equal(igCmd.customCaption, null);

  const tgVidCmd = parseTelegramCommand("", {
    telegramVideoFileId: "BAACAgIAAxkBAA",
    telegramFileUniqueId: "AgAD123",
  });
  assert.equal(tgVidCmd.kind, "post");
  assert.equal(tgVidCmd.sourceKind, "telegram_video");
  assert.equal(tgVidCmd.requireApproval, true);

  const replyCmd = parseTelegramCommand("kendi yazdığım başlık olsun", {
    replyToMessageId: 42,
  });
  assert.deepEqual(replyCmd, {
    kind: "approval_reply",
    replyToMessageId: 42,
    customCaption: "kendi yazdığım başlık olsun",
  });
});

test("fetchInstagramReelMedia extracts direct mp4 redirect from kkinstagram and authorUsername from IG embed", async () => {
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes("kkinstagram.com/reel/DhkqOG7o6PD")) {
      return {
        status: 302,
        ok: false,
        headers: { get: (k) => (k.toLowerCase() === "location" ? "https://scontent.cdninstagram.com/v/reel.mp4" : null) },
        text: async () => "",
      };
    }
    if (u.includes("instagram.com/p/DhkqOG7o6PD/embed/")) {
      return {
        status: 200,
        ok: true,
        text: async () => '<div class="Header"><span class="UsernameText">sizinconi</span></div>',
      };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const media = await fetchInstagramReelMedia("DhkqOG7o6PD", mockFetch);
  assert.deepEqual(media, {
    id: "ig_DhkqOG7o6PD",
    shortcode: "DhkqOG7o6PD",
    videoUrl: "https://scontent.cdninstagram.com/v/reel.mp4",
    authorUsername: "sizinconi",
  });
});
```

- [ ] **Step 2: Run tests to verify RED failure**

Run: `node --test tests/ig-source.test.mjs`
Expected: FAIL with `Cannot find module '../src/ig-source.mjs'`

- [ ] **Step 3: Implement `src/ig-source.mjs` and extend `parseTelegramCommand` in `src/tweet-parser.mjs`**

Ensure `parseTelegramCommand(rawInput)` with a single argument remains 100% compatible with existing X tests (`sourceKind: "x"`, `requireApproval: Boolean(intent.requireApproval)`). Strip standalone or parenthesized Turkish tag commands (`/(?:^|\n|\s)\(?\/?(?:hesab[ıi]|influencer[ıi]|sayfay[ıi]|kişiyi)?\s*etiketle(?:\s+@([A-Za-z0-9._]{1,30}))?\)?(?=\s|$|[.,!])/gi` and `/@([A-Za-z0-9._]{1,30})\s+etiketle/gi`).

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `npm test`
Expected: PASS (all existing + new Task 1 tests green, 0 failures)

- [ ] **Step 5: Commit**

```bash
git add src/ig-source.mjs src/tweet-parser.mjs tests/ig-source.test.mjs
git commit -m "feat(ig-source): parse Instagram links, smart etiketle intent, and author handle"
```

---

### Task 2: Gemini `@kirvemya` Captioner, Telegram Inline Callbacks & Resilient Instagram `user_tags`

**Files:**
- Create: `src/gemini-captioner.mjs`
- Modify: `src/telegram.mjs`
- Modify: `src/instagram.mjs`
- Modify: `src/renderer.mjs`
- Test: `tests/v2-services.test.mjs`

**Interfaces:**
- Produces:
  - `generateKirvemyaCaptions({ mp4Path, apiKey, fetchImpl }) -> Promise<string[]>` (3 clean single-sentence captions in `@kirvemya` voice)
  - `pollOwnerUpdates({ botToken, allowedChatId, offset, fetchImpl }) -> Promise<{ nextOffset: number, messages: Array<object>, callbacks: Array<{ callbackQueryId: string, messageId: number, chatId: number, data: string }> }>`
  - `sendTelegramVideo({ botToken, chatId, mp4Path, caption, replyMarkup, fetchImpl }) -> Promise<{ messageId: number | null, videoFileId: string | null }>`
  - `answerTelegramCallbackQuery({ botToken, callbackQueryId, text, fetchImpl }) -> Promise<void>`
  - `downloadTelegramFile({ botToken, fileId, destPath, fetchImpl }) -> Promise<string>`
  - `buildInstagramReelCaption(captionText: string, tagUsername?: string | null) -> string`
  - `publishReelToInstagram({ igUserId, accessToken, videoUrl, caption, tagUsername, fetchImpl, pollIntervalMs, maxWaitMs })` (adds `user_tags` and retries without `user_tags` if container creation rejects tagging)
  - `renderKirvemyaReel({ tweetId, captionText, videoUrl, videoPath, outputMp4Path })` (uses local `videoPath` directly when provided instead of downloading `videoUrl`)

- [ ] **Step 1: Write failing tests in `tests/v2-services.test.mjs`**

Test:
1. `generateKirvemyaCaptions` sends video bytes to Gemini `gemini-2.5-flash:generateContent`, unwraps ```json fences, strips `#hashtags`, and returns 3 `@kirvemya`-style strings.
2. `pollOwnerUpdates` captures blank-caption `msg.video` attachments AND owner `callback_query` button clicks while ignoring non-owner callbacks.
3. `publishReelToInstagram` sends `user_tags` when `tagUsername` is set, and automatically retries without `user_tags` when Meta returns HTTP 400 on tagged container creation.
4. `buildInstagramReelCaption("ortamın gerginliği", "influencer")` outputs `"ortamın gerginliği\n\n@influencer"` without duplicating if already present.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `node --test tests/v2-services.test.mjs`
Expected: FAIL with `Cannot find module '../src/gemini-captioner.mjs'`

- [ ] **Step 3: Implement `src/gemini-captioner.mjs` and update `src/telegram.mjs`, `src/instagram.mjs`, and `src/renderer.mjs`**

In `src/gemini-captioner.mjs`, prompt `gemini-2.5-flash` with `@kirvemya`'s real examples (*"2027ye girerken bizim heyecan seviyesi ektedir"*, *"Sigarasını bile bırakmadan eşini kurtarmıs.. saygı duyduk kral 🫡"*, *"Şoföre müsait bir yerde diyemediğim için diyar diyar gezerken"*, *"Konu zorbalamak olunca bizim arsızlık"*, *"sokak röportajında sorulan sorulara çok ters köşe cevaplar veren dayı"*), instructing it to watch both visuals and Turkish speech/dialogue and return a JSON array of 3 distinct, natural, hashtag-free Turkish X captions. In `src/renderer.mjs`, if `videoPath` is supplied and exists on disk, copy/use it directly instead of `downloadFile(videoUrl, rawVideoPath)`.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `npm test`
Expected: PASS (0 failures)

- [ ] **Step 5: Commit**

```bash
git add src/gemini-captioner.mjs src/telegram.mjs src/instagram.mjs src/renderer.mjs tests/v2-services.test.mjs
git commit -m "feat(v2-services): add Gemini video captioner, Telegram inline callbacks, and IG user_tags"
```

---

### Task 3: Telegram Approval State Machine, Cloud Workflow & Live Deployment

**Files:**
- Modify: `src/gist-state.mjs`
- Modify: `src/run-cycle.mjs`
- Modify: `.github/workflows/kirvemya.yml`
- Test: `tests/v2-approval-cycle.test.mjs`

**Interfaces:**
- Consumes: Task 1 & Task 2 functions above.
- Produces:
  - `defaultState().pendingApprovals: Array<{ approvalId: string, sourceId: string, sourceKind: string, telegramFileId: string, options: string[], tagUsername: string | null, immediate: boolean, previewMessageId: number, createdAt: string }>`
  - End-to-end `runCycle` supporting:
    1. Staging blank Instagram Reel + `etiketle` → Gemini 3 options → Telegram video preview with `[✅ 1] [✅ 2] [✅ 3] [❌ Reddet]` inline keyboard + `👤 Etiketlenecek Hesap: @...`.
    2. Approving via button callback `ap:<id>:1` (or custom text reply to `previewMessageId`) → queues for hourly slot (or renders & publishes immediately if `immediate === true`), keeping X template text clean and adding `@influencer` + `user_tags` only on Instagram.
    3. Rejecting via `ap:<id>:reject` & ignoring duplicate callbacks for already-resolved `approvalId`s.

- [ ] **Step 1: Write failing tests in `tests/v2-approval-cycle.test.mjs`**

Cover:
1. Blank Instagram URL + `etiketle` stages 3 Gemini options with `[✅ 1] [✅ 2] [✅ 3] [❌ Reddet]` buttons and does NOT publish before approval.
2. Callback `ap:<id>:1` renders X template with clean `options[1]` (no `@influencer` in `renderKirvemyaReel.captionText`), publishes to Instagram with `caption: "${options[1]}\n\n@sizinconi"` and `tagUsername: "sizinconi"`, and duplicate callback `ap:<id>:1` is safely ignored.
3. Reply message to `previewMessageId` approves using the user's custom replied sentence; `ap:<id>:reject` removes pending approval without queuing or publishing.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `node --test tests/v2-approval-cycle.test.mjs`
Expected: FAIL (pendingApprovals / callback handling not yet implemented in `runCycle`)

- [ ] **Step 3: Implement `pendingApprovals` in `src/gist-state.mjs`, approval orchestration in `src/run-cycle.mjs`, and `GEMINI_API_KEY` in `.github/workflows/kirvemya.yml`**

Keep `pendingApprovals` bounded to the latest 50 entries in `saveState`. Wire `GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}` in `.github/workflows/kirvemya.yml`.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `npm test`
Expected: PASS (all tests across all 6 test files green, 0 failures)

- [ ] **Step 5: Commit, configure `GEMINI_API_KEY` secret on `farukkose345678-png/kirvemya-oto`, push, and verify cloud workflow**

```bash
git add src/gist-state.mjs src/run-cycle.mjs .github/workflows/kirvemya.yml tests/v2-approval-cycle.test.mjs
git commit -m "feat(approval): wire Instagram source, Gemini 3-option approval buttons, and influencer tagging"
```
Obtain free Google AI Studio `GEMINI_API_KEY` via Chrome (`https://aistudio.google.com/apikey`), set `gh secret set GEMINI_API_KEY --repo farukkose345678-png/kirvemya-oto`, push `main`, and verify via `gh workflow run kirvemya.yml`.

---

### Task 4: Zero-Wait Instant Telegram Webhook Bridge (`0s` Pickup, No 10-Min Delay)

**Files:**
- Create: `webhook/google-apps-script.gs`
- Modify: `src/gist-state.mjs`
- Modify: `src/telegram.mjs`
- Modify: `src/run-cycle.mjs`
- Test: `tests/v2-webhook-inbox.test.mjs`

**Interfaces:**
- Produces:
  - `parseTelegramUpdateObject(upd: object, ownerId: number) -> { updateId: number, message: object | null, callback: object | null }`
  - `loadState({ gistId, githubToken, fetchImpl })` additionally returns `inboxUpdates: Array<{ filename: string, update: object }>` sorted ascending by `update_id` (non-breaking property alongside state fields; or `loadStateWithInbox`).
  - `clearInboxFiles({ gistId, githubToken, filenames: string[], fetchImpl }) -> Promise<void>` (sends `PATCH /gists/{gistId}` mapping each processed `inbox_*.json` filename to `null`).
  - `pollOwnerUpdates` gracefully tolerates HTTP `409` (active Telegram webhook) by returning `{ nextOffset: offset, messages: [], callbacks: [] }` instead of throwing.
  - `webhook/google-apps-script.gs`: standalone Google Apps Script Web App (`doPost(e)`) verifying `e.parameter.key === SCRIPT_PROP.WEBHOOK_SECRET`, filtering `ownerId === 5715100649`, writing `inbox_<update_id>.json` into Secret Gist under `LockService.getScriptLock()`, sending instant `<1s` Telegram acknowledgement, triggering GitHub `workflow_dispatch`, and returning `undefined` (`HTTP 200 OK` without `302` redirect).

- [ ] **Step 1: Write failing tests in `tests/v2-webhook-inbox.test.mjs`**

Test:
1. `loadInboxUpdates` reads `inbox_102.json` and `inbox_101.json` from Gist files, sorts ascending (`101`, `102`), and `clearInboxFiles` patches them to `null` without overwriting `kirvemya_state.json`.
2. `pollOwnerUpdates` returns empty `{ messages: [], callbacks: [] }` instead of throwing when Telegram returns HTTP `409 Conflict` (`webhook is active`).
3. `runCycle` processes multiple rapid-fire `inbox_*.json` updates in order, deduplicates against `state.telegramOffset`, and clears processed `inbox_*.json` files from the Gist.

- [ ] **Step 2: Run tests to verify RED failure**

Run: `node --test tests/v2-webhook-inbox.test.mjs`
Expected: FAIL (functions not exported / `pollOwnerUpdates` throws on 409)

- [ ] **Step 3: Implement Gist inbox helpers, 409-safe `pollOwnerUpdates`, `runCycle` inbox draining, and `webhook/google-apps-script.gs`**

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `npm test`
Expected: PASS (0 failures)

- [ ] **Step 5: Commit, deploy Google Apps Script Web App + `GEMINI_API_KEY` in user's Chrome (`muhammetyzc2925@gmail.com`), register Telegram `setWebhook`, push `main`, and verify `<1s` live response**
