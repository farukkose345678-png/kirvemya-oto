import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

function makeApprovalDeps(overrides = {}) {
  let state = { ...defaultState(), ...(overrides.initialState || {}) };
  const sentMessages = [];
  const sentVideos = [];
  const answeredCallbacks = [];
  const renderedCalls = [];
  const igPublished = [];

  return {
    get state() {
      return state;
    },
    sentMessages,
    sentVideos,
    answeredCallbacks,
    renderedCalls,
    igPublished,
    deps: {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      pollOwnerUpdates: async () => ({
        nextOffset: 50,
        messages: overrides.messages || [],
        callbacks: overrides.callbacks || [],
      }),
      sendTelegramMessage: async ({ text, replyMarkup }) => {
        sentMessages.push({ text, replyMarkup });
        return { messageId: 600 + sentMessages.length };
      },
      sendTelegramVideo: async ({ mp4Path, caption, replyMarkup }) => {
        const msgId = 500 + sentVideos.length + 1;
        sentVideos.push({ mp4Path, caption, replyMarkup, messageId: msgId });
        return { messageId: msgId, videoFileId: `SAVED_FID_${msgId}` };
      },
      answerTelegramCallbackQuery: async ({ callbackQueryId, text }) => {
        answeredCallbacks.push({ callbackQueryId, text });
      },
      downloadTelegramFile: async ({ fileId, destPath }) => {
        fs.writeFileSync(destPath, Buffer.from(`tg-video-${fileId}`));
        return destPath;
      },
      downloadBinary: async (url, destPath) => {
        fs.writeFileSync(destPath, Buffer.from(`ig-video-${url}`));
        return destPath;
      },
      fetchTweetMedia: async (id) => ({
        id,
        text: `X post ${id}`,
        videoUrl: `https://video.twimg.com/${id}.mp4`,
        author: "xauthor",
      }),
      fetchInstagramReelMedia: async (shortcode) => ({
        id: `ig_${shortcode}`,
        shortcode,
        videoUrl: `https://scontent.cdninstagram.com/${shortcode}.mp4`,
        authorUsername: "sizinconi",
      }),
      generateKirvemyaCaptions: async () => [
        "Konu şov olunca bizim rahatlık",
        "dayıdaki özgüven şaka mı",
        "ortamın gerginlik seviyesi ektedir",
      ],
      renderKirvemyaReel: async ({ tweetId, captionText, videoPath, outputMp4Path }) => {
        renderedCalls.push({ tweetId, captionText, videoPath });
        fs.writeFileSync(outputMp4Path, Buffer.from("rendered-mp4"));
        return { outputMp4Path, durationSec: 18, sizeBytes: 12 };
      },
      uploadEphemeralReleaseVideo: async ({ tag }) =>
        `https://github.com/farukkose345678-png/kirvemya-oto/releases/download/${tag}/r.mp4`,
      deleteEphemeralReleaseVideo: async () => {},
      publishReelToInstagram: async (opts) => {
        igPublished.push(opts);
        return { mediaId: "m_ig", permalink: "https://www.instagram.com/reel/NEW/" };
      },
      refreshInstagramToken: async (t) => ({ access_token: t, expires_in: 0 }),
    },
  };
}

test("blank Instagram link + etiketle stages 3 Gemini options with Onay/Red buttons, then button tap publishes clean X template + @influencer IG tag (ignoring duplicate taps)", async () => {
  const ctx = makeApprovalDeps({
    messages: [
      {
        chatId: 5715100649,
        messageId: 10,
        text: "/hemen https://www.instagram.com/reel/DhkqOG7o6PD/\netiketle",
        date: 1,
      },
    ],
  });

  // Cycle 1: Stages approval preview on Telegram; MUST NOT publish to IG yet
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "farukkose345678-png/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "EAA_LIVE",
      geminiApiKey: "AIza_KEY",
      now: new Date("2026-12-30T13:15:00Z"),
    },
    ctx.deps
  );

  assert.equal(ctx.igPublished.length, 0, "must wait for user Onay before publishing");
  assert.equal(ctx.state.pendingApprovals.length, 1);
  const pending = ctx.state.pendingApprovals[0];
  assert.equal(pending.tagUsername, "sizinconi");
  assert.equal(pending.immediate, true);
  assert.equal(ctx.sentVideos.length, 1);
  assert.match(ctx.sentVideos[0].caption, /@sizinconi/);
  assert.ok(ctx.sentVideos[0].replyMarkup?.inline_keyboard);

  // Cycle 2: User taps Option 2 (`ap:<id>:1`), plus duplicate callback in same batch
  ctx.deps.pollOwnerUpdates = async () => ({
    nextOffset: 52,
    messages: [],
    callbacks: [
      {
        callbackQueryId: "cb1",
        messageId: pending.previewMessageId,
        chatId: 5715100649,
        data: `ap:${pending.approvalId}:1`,
      },
      {
        callbackQueryId: "cb2_dup",
        messageId: pending.previewMessageId,
        chatId: 5715100649,
        data: `ap:${pending.approvalId}:1`,
      },
    ],
  });

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "farukkose345678-png/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "EAA_LIVE",
      geminiApiKey: "AIza_KEY",
      now: new Date("2026-12-30T13:16:00Z"),
    },
    ctx.deps
  );

  assert.equal(ctx.state.pendingApprovals.length, 0);
  assert.equal(ctx.renderedCalls.length, 1);
  assert.equal(
    ctx.renderedCalls[0].captionText,
    "dayıdaki özgüven şaka mı",
    "X template top caption must NOT contain @sizinconi or 'etiketle'"
  );
  assert.equal(ctx.igPublished.length, 1);
  assert.equal(
    ctx.igPublished[0].caption,
    "dayıdaki özgüven şaka mı\n\n@sizinconi"
  );
  assert.equal(ctx.igPublished[0].tagUsername, "sizinconi");
  assert.ok(ctx.state.postedIds.includes("ig_DhkqOG7o6PD"));
});

test("replying custom text to approval preview queues with custom caption, and reject button discards cleanly", async () => {
  const ctx = makeApprovalDeps({
    messages: [
      {
        chatId: 5715100649,
        messageId: 20,
        text: "https://www.instagram.com/reel/REEL_A/",
        date: 1,
      },
      {
        chatId: 5715100649,
        messageId: 21,
        text: "https://www.instagram.com/reel/REEL_B/",
        date: 2,
      },
    ],
  });

  // 04:10 TR (night hour so queued items stay in queue for assertion)
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      geminiApiKey: "AIza_KEY",
      now: new Date("2026-12-30T01:10:00Z"),
    },
    ctx.deps
  );

  assert.equal(ctx.state.pendingApprovals.length, 2);
  const [pendA, pendB] = ctx.state.pendingApprovals;

  // Reply custom caption to pendA, and tap Reject on pendB
  ctx.deps.pollOwnerUpdates = async () => ({
    nextOffset: 55,
    messages: [
      {
        chatId: 5715100649,
        messageId: 30,
        replyToMessageId: pendA.previewMessageId,
        text: "benim yazdığım efsane başlık",
        date: 3,
      },
    ],
    callbacks: [
      {
        callbackQueryId: "cb_rej",
        messageId: pendB.previewMessageId,
        chatId: 5715100649,
        data: `ap:${pendB.approvalId}:reject`,
      },
    ],
  });

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      geminiApiKey: "AIza_KEY",
      now: new Date("2026-12-30T01:12:00Z"),
    },
    ctx.deps
  );

  assert.equal(ctx.state.pendingApprovals.length, 0);
  assert.equal(ctx.state.queue.length, 1);
  assert.equal(ctx.state.queue[0].tweetId, "ig_REEL_A");
  assert.equal(ctx.state.queue[0].customCaption, "benim yazdığım efsane başlık");
});
