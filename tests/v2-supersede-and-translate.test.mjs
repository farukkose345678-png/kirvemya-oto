import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { translateTweetToTurkish } from "../src/gemini-captioner.mjs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("re-sending a link with a custom caption supersedes an existing pendingApprovals card instead of saying 'daha önce paylaşılmış'", async () => {
  let state = {
    ...defaultState(),
    pendingApprovals: [
      {
        approvalId: "old_card",
        sourceId: "2138004869286175072",
        sourceUrl: "https://x.com/gona1x/status/2138004869286175072",
        sourceKind: "x",
        telegramFileId: "OLD_FID",
        options: ["Eski öneri 1", "Eski öneri 2", "Eski öneri 3"],
        tagUsername: null,
        immediate: true,
        previewMessageId: 36,
        createdAt: "2026-12-30T16:43:27Z",
      },
    ],
  };
  const sentMessages = [];
  const stagedVideos = [];

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      now: new Date("2026-12-30T16:48:00Z"),
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      pollOwnerUpdates: async () => ({
        nextOffset: 20,
        messages: [
          {
            chatId: 5715100649,
            messageId: 37,
            text: "/hemen https://x.com/gona1x/status/2138004869286175072?9W=5ArjBOoze1f6-JgI4_c&s=46\n\nRange Rover'ın o engeli aşışını görünce neden bu kadar pahalı olduğunu anlıyorsunuz.",
            date: 2,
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
      sendTelegramVideo: async (opts) => {
        stagedVideos.push(opts);
        return { messageId: 38, videoFileId: "NEW_FID" };
      },
      sendTelegramMessage: async ({ text }) => {
        sentMessages.push(text);
        return { messageId: 39 };
      },
    }
  );

  assert.ok(
    !sentMessages.some((m) => /daha önce paylaşılmış/i.test(m)),
    "must NOT block user when replacing an unapproved pending card"
  );
  assert.equal(state.pendingApprovals.length, 1);
  assert.deepEqual(state.pendingApprovals[0].options, [
    "Range Rover'ın o engeli aşışını görünce neden bu kadar pahalı olduğunu anlıyorsunuz.",
  ]);
});

test("translateTweetToTurkish translates foreign X post text faithfully without inventing unrelated jokes or emojis", async () => {
  let promptSent = "";
  const out = await translateTweetToTurkish({
    text: "The way the Range Rover went through makes you understand why it costs that much.",
    apiKey: "AIza_KEY",
    fetchImpl: async (url, opts) => {
      promptSent = opts.body;
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      translation:
                        "Range Rover'ın oradan geçiş şekli neden bu kadar pahalı olduğunu anlamanızı sağlıyor.",
                    }),
                  },
                ],
              },
            },
          ],
        }),
      };
    },
  });

  assert.match(promptSent, /birebir/i);
  assert.equal(
    out,
    "Range Rover'ın oradan geçiş şekli neden bu kadar pahalı olduğunu anlamanızı sağlıyor."
  );
});
