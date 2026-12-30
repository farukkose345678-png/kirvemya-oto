import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isTurkishText, fetchTweetMedia } from "../src/tweet-parser.mjs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("isTurkishText distinguishes English tweets (Range Rover) from Turkish tweets (including ASCII Turkish slang)", () => {
  assert.equal(
    isTurkishText(
      "The way the Range Rover went through makes you understand why it costs that much.",
      "en"
    ),
    false
  );
  assert.equal(
    isTurkishText("2027ye girerken bizim heyecan seviyesi ektedir", "tr"),
    true
  );
  // ASCII Turkish without ğüşöçı even if X mislabels lang as 'id' or 'und'
  assert.equal(
    isTurkishText("konu zorbalamak olunca bizim arsizlik seviyesi", "und"),
    true
  );
});

test("English X post (2138004869286175072) NEVER publishes in English; stages Onay/Red with 3 Gemini Turkish options adapted from the English context", async () => {
  let state = { ...defaultState() };
  const igPublished = [];
  const stagedVideos = [];
  let geminiCalledWith = null;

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
      now: new Date("2026-12-30T16:33:40Z"),
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      pollOwnerUpdates: async () => ({
        nextOffset: 10,
        messages: [
          {
            chatId: 5715100649,
            messageId: 33,
            text: "/hemen https://x.com/gona1x/status/2138004869286175072?wN=OYX-g1ZBJIHgfkhLiCc&s=46",
            date: 1,
          },
        ],
        callbacks: [],
      }),
      fetchTweetMedia: async () => ({
        id: "2138004869286175072",
        text: "The way the Range Rover went through makes you understand why it costs that much.",
        lang: "en",
        videoUrl: "https://video.twimg.com/rr.mp4",
        author: "Gona1x",
      }),
      downloadBinary: async (url, dest) => {
        fs.writeFileSync(dest, Buffer.from("mp4"));
        return dest;
      },
      generateKirvemyaCaptions: async (args) => {
        geminiCalledWith = args;
        return [
          "Range Rover'ın oradan geçişi neden o kadar para ettiğini tek videoda özetlemiş",
          "Paranın satın alabildiği en net güven hissi şu olabilir",
          "Bizim araba şuraya uzaktan baksa sanayiden çıkamaz",
        ];
      },
      sendTelegramVideo: async (opts) => {
        stagedVideos.push(opts);
        return { messageId: 901, videoFileId: "FID_901" };
      },
      sendTelegramMessage: async () => ({ messageId: 902 }),
      publishReelToInstagram: async (opts) => {
        igPublished.push(opts);
        return { mediaId: "m1", permalink: "https://instagram.com/reel/X/" };
      },
    }
  );

  assert.equal(igPublished.length, 0, "must NEVER auto-publish X link without Onay/Red");
  assert.ok(geminiCalledWith, "must call Gemini to generate Turkish captions for English tweet");
  assert.match(geminiCalledWith.referenceContext, /Range Rover/);
  assert.equal(state.pendingApprovals.length, 1);
  assert.deepEqual(state.pendingApprovals[0].options, [
    "Range Rover'ın oradan geçişi neden o kadar para ettiğini tek videoda özetlemiş",
    "Paranın satın alabildiği en net güven hissi şu olabilir",
    "Bizim araba şuraya uzaktan baksa sanayiden çıkamaz",
  ]);
  assert.ok(
    !state.pendingApprovals[0].options.some((o) => /The way the Range Rover/i.test(o)),
    "English text must never appear in approval options"
  );
});

test("Turkish X post also asks Onay/Red by default before publishing", async () => {
  let state = { ...defaultState() };
  const igPublished = [];

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "farukkose345678-png/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "EAA_LIVE",
      now: new Date("2026-12-30T16:40:00Z"),
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      pollOwnerUpdates: async () => ({
        nextOffset: 11,
        messages: [
          {
            chatId: 5715100649,
            messageId: 34,
            text: "/hemen https://x.com/truser/status/999888777",
            date: 2,
          },
        ],
        callbacks: [],
      }),
      fetchTweetMedia: async () => ({
        id: "999888777",
        text: "Beni bir anda güldüren o video",
        lang: "tr",
        videoUrl: "https://video.twimg.com/tr.mp4",
        author: "truser",
      }),
      downloadBinary: async (url, dest) => {
        fs.writeFileSync(dest, Buffer.from("mp4"));
        return dest;
      },
      sendTelegramVideo: async () => ({ messageId: 905, videoFileId: "FID_905" }),
      sendTelegramMessage: async () => ({ messageId: 906 }),
      publishReelToInstagram: async (opts) => {
        igPublished.push(opts);
        return { mediaId: "m2", permalink: "https://instagram.com/reel/Y/" };
      },
    }
  );

  assert.equal(igPublished.length, 0, "must ask Onay/Red first even for Turkish X links");
  assert.equal(state.pendingApprovals.length, 1);
  assert.deepEqual(state.pendingApprovals[0].options, [
    "Beni bir anda güldüren o video",
  ]);
});
