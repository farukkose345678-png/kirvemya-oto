import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseTelegramCommand } from "../src/tweet-parser.mjs";
import { sendTelegramMessage } from "../src/telegram.mjs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("exact user message with standalone @emre.offfline line treats @emre.offfline as Instagram tag and keeps X template caption clean", () => {
  const raw =
    "/hemen https://www.instagram.com/reel/DgmkvidsRVX/?knvt=Nm05a3NnaXY5b3dq \n\nKimse benim keyfime dahil olamaz \n\n@emre.offfline";
  const cmd = parseTelegramCommand(raw);

  assert.equal(cmd.kind, "post");
  assert.equal(cmd.sourceKind, "instagram");
  assert.equal(cmd.immediate, true);
  assert.equal(cmd.tagAuthor, true);
  assert.equal(cmd.explicitTagUsername, "emre.offfline");
  assert.equal(cmd.customCaption, "Kimse benim keyfime dahil olamaz");
});

test("sendTelegramMessage retries transient AggregateError ETIMEDOUT fetch failures and succeeds", async () => {
  let attempts = 0;
  const mockFetch = async () => {
    attempts += 1;
    if (attempts < 2) {
      const err = new TypeError("fetch failed");
      err.cause = Object.assign(new Error("AggregateError ETIMEDOUT"), {
        code: "ETIMEDOUT",
      });
      throw err;
    }
    return {
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 99 } }),
    };
  };

  const res = await sendTelegramMessage({
    botToken: "tok",
    chatId: "5715100649",
    text: "Selam",
    fetchImpl: mockFetch,
  });

  assert.equal(attempts, 2);
  assert.equal(res.messageId, 99);
});

test("runCycle processes webhook inbox even when pollOwnerUpdates throws transient ETIMEDOUT and allows re-staging a previously posted Instagram Reel after user deleted it", async () => {
  let state = {
    ...defaultState(),
    telegramOffset: 476262669,
    postedIds: ["2138202568249524571", "ig_DgmkvidsRVX"],
  };
  const stagedVideos = [];

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      now: new Date("2026-12-30T13:46:00Z"),
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      loadInboxUpdates: async () => [
        {
          filename: "inbox_476262669.json",
          updateId: 476262669,
          update: {
            update_id: 476262669,
            message: {
              message_id: 14,
              chat: { id: 5715100649 },
              date: 1798637590,
              text: "/hemen https://www.instagram.com/reel/DgmkvidsRVX/?knvt=Nm05a3NnaXY5b3dq \n\nKimse benim keyfime dahil olamaz \n\n@emre.offfline",
            },
          },
        },
      ],
      clearInboxFiles: async () => {},
      pollOwnerUpdates: async () => {
        const err = new TypeError("fetch failed");
        err.cause = { code: "ETIMEDOUT" };
        throw err;
      },
      fetchInstagramReelMedia: async (code) => ({
        id: `ig_${code}`,
        shortcode: code,
        videoUrl: "https://scontent.cdninstagram.com/v/reel.mp4",
        authorUsername: "emre.offfline",
      }),
      downloadBinary: async (url, dest) => {
        fs.writeFileSync(dest, Buffer.from("mp4"));
        return dest;
      },
      sendTelegramVideo: async (opts) => {
        stagedVideos.push(opts);
        return { messageId: 801, videoFileId: "FID_801" };
      },
      sendTelegramMessage: async () => ({ messageId: 802 }),
    }
  );

  assert.equal(stagedVideos.length, 1, "must stage approval preview instead of crashing or blocking");
  assert.equal(state.pendingApprovals.length, 1);
  assert.deepEqual(state.pendingApprovals[0].options, [
    "Kimse benim keyfime dahil olamaz",
  ]);
  assert.equal(state.pendingApprovals[0].tagUsername, "emre.offfline");
});
