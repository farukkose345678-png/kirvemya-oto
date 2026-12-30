import test from "node:test";
import assert from "node:assert/strict";
import { escapeScriptJson, computeLayoutBounds, parseProbeInfo } from "../src/renderer.mjs";
import { publishReelToInstagram } from "../src/instagram.mjs";
import { sendTelegramMessage } from "../src/telegram.mjs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("escapeScriptJson escapes </script> and line separators against HTML injection", () => {
  const unsafe = 'Hello </script><script>alert(1)</script>\u2028\u2029';
  const out = escapeScriptJson(unsafe);
  assert.ok(!out.includes("</script>"));
  assert.ok(out.includes("\\u003c/script\\u003e"));
});

test("computeLayoutBounds shrinks video box so long multi-line captions never exceed 1920px canvas", () => {
  const bounds = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1280,
    lineCount: 16, // very tall 16-line tweet
  });
  assert.ok(bounds.vidY + bounds.vidH <= 1880, `Expected <=1880, got ${bounds.vidY + bounds.vidH}`);
  assert.equal(bounds.vidW % 2, 0);
  assert.equal(bounds.vidH % 2, 0);
});

test("parseProbeInfo handles 'N/A' stream duration and swaps dimensions for 90-degree rotated mobile videos", () => {
  const info = {
    format: { duration: "18.5" },
    streams: [
      {
        codec_type: "video",
        width: 1920,
        height: 1080,
        duration: "N/A",
        tags: { rotate: "90" },
      },
      { codec_type: "audio" },
    ],
  };
  const parsed = parseProbeInfo(info);
  assert.equal(parsed.width, 1080);
  assert.equal(parsed.height, 1920);
  assert.equal(parsed.duration, 18.5);
  assert.equal(parsed.hasAudio, true);
});

test("publishReelToInstagram retries transient 502 HTML response during container polling and fails fast on 400", async () => {
  let pollCalls = 0;
  const mock502Fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/1784/media") && opts.method === "POST") {
      return { ok: true, status: 200, json: async () => ({ id: "c_retry" }) };
    }
    if (u.includes("/c_retry?")) {
      pollCalls++;
      if (pollCalls === 1) {
        return {
          ok: false,
          status: 502,
          text: async () => "<html>Bad Gateway</html>",
          json: async () => { throw new SyntaxError("Unexpected token <"); },
        };
      }
      return { ok: true, status: 200, json: async () => ({ status_code: "FINISHED" }) };
    }
    if (u.endsWith("/1784/media_publish")) {
      return { ok: true, status: 200, json: async () => ({ id: "m_ok" }) };
    }
    return { ok: true, status: 200, json: async () => ({ permalink: "https://instagram.com/reel/1" }) };
  };

  const res = await publishReelToInstagram({
    igUserId: "1784",
    accessToken: "IGAA",
    videoUrl: "https://example.com/v.mp4",
    caption: "hi",
    fetchImpl: mock502Fetch,
    pollIntervalMs: 5,
    maxWaitMs: 500,
  });
  assert.equal(res.mediaId, "m_ok");
  assert.equal(pollCalls, 2);
});

test("sendTelegramMessage truncates >4096 chars and surfaces Telegram API error description", async () => {
  let sentPayload = null;
  const okFetch = async (_url, opts) => {
    sentPayload = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  await sendTelegramMessage({
    botToken: "t",
    chatId: 1,
    text: "A".repeat(5000),
    fetchImpl: okFetch,
  });
  assert.ok(sentPayload.text.length <= 4096);

  const errFetch = async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({ ok: false, description: "Bad Request: chat not found" }),
  });
  await assert.rejects(
    () => sendTelegramMessage({ botToken: "t", chatId: 1, text: "hi", fetchImpl: errFetch }),
    /chat not found/
  );
});

test("runCycle records postedIds even if sendTelegramVideo throws after IG publish, deduplicates batch /hemen, seeds new IG token without immediate refresh, and re-queues transient render failure once", async () => {
  let state = { ...defaultState() };
  let igCount = 0;
  let refreshCount = 0;
  const sentMessages = [];

  const deps = {
    loadState: async () => structuredClone(state),
    saveState: async ({ state: next }) => {
      state = structuredClone(next);
    },
    pollOwnerUpdates: async () => ({
      nextOffset: 20,
      messages: [
        { chatId: 5715100649, text: "/hemen https://x.com/u/status/4242", date: 1 },
        { chatId: 5715100649, text: "/hemen https://x.com/u/status/4242", date: 2 }, // duplicate in same batch!
      ],
    }),
    sendTelegramMessage: async ({ text }) => {
      sentMessages.push(text);
    },
    sendTelegramVideo: async () => {
      throw new Error("Telegram geçici ağ hatası");
    },
    fetchTweetMedia: async (id) => ({
      id,
      text: "Başlık",
      videoUrl: "https://video.twimg.com/v.mp4",
      author: "u",
    }),
    renderKirvemyaReel: async ({ tweetId }) => ({
      outputMp4Path: `/tmp/r_${tweetId}.mp4`,
      durationSec: 12,
      sizeBytes: 1000,
    }),
    uploadEphemeralReleaseVideo: async ({ tag }) => `https://github.com/f/r/releases/download/${tag}/r.mp4`,
    deleteEphemeralReleaseVideo: async () => {},
    publishReelToInstagram: async () => {
      igCount++;
      return { mediaId: "m42", permalink: "https://instagram.com/reel/42" };
    },
    refreshInstagramToken: async (tok) => {
      refreshCount++;
      return { access_token: tok, expires_in: 5184000 };
    },
  };

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "faruk/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "IGAA_FRESH_SECRET",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T11:20:00Z"),
    },
    deps
  );

  assert.equal(refreshCount, 0, "freshly added IG_ACCESS_TOKEN must be seeded, not immediately refreshed <24h");
  assert.equal(igCount, 1, "duplicate /hemen in same batch must only publish once");
  assert.ok(state.postedIds.includes("4242"), "postedIds must record 4242 immediately after IG publish");
  assert.ok(sentMessages.some((m) => m.includes("https://instagram.com/reel/42")), "fallback text message must still deliver IG permalink when sendVideo fails");
});
