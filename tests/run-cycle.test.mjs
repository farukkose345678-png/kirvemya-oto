import test from "node:test";
import assert from "node:assert/strict";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle, checkScheduledPostingSlot, DEFAULT_POSTING_HOURS_TR } from "../src/run-cycle.mjs";

function makeDeps(overrides = {}) {
  let state = { ...defaultState(), ...(overrides.initialState || {}) };
  const sentMessages = [];
  const sentVideos = [];
  const cleanedTags = [];
  const igPublished = [];

  return {
    get state() {
      return state;
    },
    sentMessages,
    sentVideos,
    cleanedTags,
    igPublished,
    deps: {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      pollOwnerUpdates: async () => ({
        nextOffset: 10,
        messages: overrides.messages || [],
      }),
      sendTelegramMessage: async ({ text }) => {
        sentMessages.push(text);
      },
      sendTelegramVideo: async ({ mp4Path, caption }) => {
        sentVideos.push({ mp4Path, caption });
      },
      fetchTweetMedia: async (id) => ({
        id,
        text: `Orijinal tweet ${id}`,
        videoUrl: `https://video.twimg.com/${id}.mp4`,
        author: "testuser",
      }),
      renderKirvemyaReel: async ({ tweetId, captionText, outputMp4Path }) => ({
        outputMp4Path: outputMp4Path || `/tmp/reel_${tweetId}.mp4`,
        captionText,
        durationSec: 15,
        sizeBytes: 2_000_000,
      }),
      uploadEphemeralReleaseVideo: async ({ tag }) =>
        `https://github.com/faruk/kirvemya-oto/releases/download/${tag}/reel.mp4`,
      deleteEphemeralReleaseVideo: async ({ tag }) => {
        cleanedTags.push(tag);
      },
      publishReelToInstagram: async (opts) => {
        if (overrides.igShouldFail) {
          throw new Error("Instagram API geçici hata");
        }
        igPublished.push(opts);
        return { mediaId: "m1", permalink: "https://www.instagram.com/reel/XYZ/" };
      },
      refreshInstagramToken: async (tok) => ({
        access_token: tok,
        expires_in: 5184000,
      }),
      ...overrides.customDeps,
    },
  };
}

test("runCycle warns on duplicate tweetId unless /zorla is provided", async () => {
  const ctx = makeDeps({
    initialState: { postedIds: ["555"] },
    messages: [{ chatId: 5715100649, text: "https://x.com/u/status/555", date: 1 }],
  });

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T11:30:00Z"), // 14:30 TR (not a scheduled hour)
    },
    ctx.deps
  );

  assert.equal(ctx.state.queue.length, 0);
  assert.equal(ctx.sentMessages.length, 1);
  assert.match(ctx.sentMessages[0], /daha önce paylaşılmış/i);
});

test("runCycle queues plain X URL and pops it on a scheduled Turkey posting hour", async () => {
  const ctx = makeDeps({
    messages: [{ chatId: 5715100649, text: "https://x.com/u/status/888\nÖzel espri", date: 1 }],
  });

  // First run outside scheduled hour: queues item
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      requireApprovalForAll: false,
      postingHoursTR: [13, 18, 22],
      now: new Date("2026-12-30T11:20:00Z"), // 14:20 TR
    },
    ctx.deps
  );

  assert.equal(ctx.state.queue.length, 1);
  assert.equal(ctx.state.queue[0].customCaption, "Özel espri");
  assert.equal(ctx.sentVideos.length, 0);

  // Second run at 18:05 TR (15:05 UTC): pops and delivers ready video on Telegram (no IG token set yet)
  ctx.deps.pollOwnerUpdates = async () => ({ nextOffset: 10, messages: [] });
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      requireApprovalForAll: false,
      postingHoursTR: [13, 18, 22],
      now: new Date("2026-12-30T15:05:00Z"), // 18:05 TR
    },
    ctx.deps
  );

  assert.equal(ctx.state.queue.length, 0);
  assert.deepEqual(ctx.state.postedIds, ["888"]);
  assert.equal(ctx.sentVideos.length, 1);
});

test("runCycle with /hemen and IG credentials publishes to Instagram and cleans up ephemeral release even on error", async () => {
  const ctxOk = makeDeps({
    messages: [{ chatId: 5715100649, text: "/hemen https://x.com/u/status/999", date: 1 }],
  });

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "faruk/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "IGAA_LIVE",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T11:20:00Z"),
    },
    ctxOk.deps
  );

  assert.equal(ctxOk.igPublished.length, 1);
  assert.equal(ctxOk.igPublished[0].caption, "Orijinal tweet 999");
  assert.equal(ctxOk.cleanedTags.length, 1);
  assert.deepEqual(ctxOk.state.postedIds, ["999"]);

  // Now test failure cleanup in try/finally
  const ctxFail = makeDeps({
    igShouldFail: true,
    messages: [{ chatId: 5715100649, text: "/hemen https://x.com/u/status/1001", date: 1 }],
  });

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "faruk/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "IGAA_LIVE",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T11:20:00Z"),
    },
    ctxFail.deps
  );

  assert.equal(ctxFail.cleanedTags.length, 1, "ephemeral release must be deleted even when IG throws");
  assert.ok(ctxFail.sentMessages.some((m) => /hata/i.test(m)));
});

test("checkScheduledPostingSlot matches Turkey UTC+3 hours within first 25 minutes once per slot", () => {
  const slot = checkScheduledPostingSlot(
    new Date("2026-12-30T10:08:00Z"), // 13:08 TR
    [13, 18, 22],
    null
  );
  assert.equal(slot, "2026-12-30-13");

  // Already ran this slot
  assert.equal(
    checkScheduledPostingSlot(new Date("2026-12-30T10:18:00Z"), [13, 18, 22], "2026-12-30-13"),
    null
  );
});

test("default checkScheduledPostingSlot uses @kirvemya golden warm-up hours (11, 15, 18, 20, 22 TR) and skips off-hours to prevent cannibalization", () => {
  assert.deepEqual(DEFAULT_POSTING_HOURS_TR, [11, 15, 18, 20, 22]);
  // 22:05 TR (19:05 UTC) prime-time golden hour should trigger
  assert.equal(
    checkScheduledPostingSlot(new Date("2026-12-30T19:05:00Z")),
    "2026-12-30-22"
  );
  // 12:10 TR (09:10 UTC — 1 hour after 11:00) must NOT trigger so posts don't cannibalize
  assert.equal(
    checkScheduledPostingSlot(new Date("2026-12-30T09:10:00Z")),
    null
  );
  // 04:10 TR (01:10 UTC) should NOT trigger
  assert.equal(
    checkScheduledPostingSlot(new Date("2026-12-30T01:10:00Z")),
    null
  );
});
