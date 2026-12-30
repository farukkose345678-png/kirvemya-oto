import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKirvemyaCaptions } from "../src/gemini-captioner.mjs";
import {
  parseUserNoteIntent,
  fetchInstagramReelMedia,
  extractInstagramShortcode,
} from "../src/ig-source.mjs";
import { downloadBinary } from "../src/renderer.mjs";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("generateKirvemyaCaptions preserves leading digits like '2027ye girerken...', ignores thought parts, and targets gemini-flash-latest", async () => {
  const tmpMp4 = path.join(os.tmpdir(), `rev_gem_${Date.now()}.mp4`);
  fs.writeFileSync(tmpMp4, Buffer.from("mp4"));

  let calledUrl = "";
  const mockFetch = async (url) => {
    calledUrl = String(url);
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: "Thinking through jokes: [not json]" },
                {
                  text: JSON.stringify([
                    "2027ye girerken bizim heyecan seviyesi ektedir",
                    "1. 3 gündür uyumayan ben",
                    "- ortamın gerginlik seviyesi",
                  ]),
                },
              ],
            },
          },
        ],
      }),
    };
  };

  try {
    const out = await generateKirvemyaCaptions({
      mp4Path: tmpMp4,
      apiKey: "AIza_KEY",
      fetchImpl: mockFetch,
    });
    assert.match(calledUrl, /gemini-3-flash-preview:generateContent/);
    assert.deepEqual(out, [
      "2027ye girerken bizim heyecan seviyesi ektedir",
      "3 gündür uyumayan ben",
      "ortamın gerginlik seviyesi",
    ]);
  } finally {
    fs.unlinkSync(tmpMp4);
  }
});

test("parseUserNoteIntent handles Turkish uppercase ETİKETLE, '@sizinconi\\'yi etiketle', trailing dots, and 'hemen at ve etiketle'", () => {
  const upper = parseUserNoteIntent("HESABI ETİKETLE");
  assert.equal(upper.tagAuthor, true);
  assert.equal(upper.customCaption, null);

  const vowelSuffix = parseUserNoteIntent("@sizinconi'yi etiketle");
  assert.equal(vowelSuffix.tagAuthor, true);
  assert.equal(vowelSuffix.explicitTagUsername, "sizinconi");
  assert.equal(vowelSuffix.customCaption, null);

  const trailingDot = parseUserNoteIntent("etiketle @fenomen.");
  assert.equal(trailingDot.tagAuthor, true);
  assert.equal(trailingDot.explicitTagUsername, "fenomen");
  assert.equal(trailingDot.customCaption, null);

  const naturalHemen = parseUserNoteIntent("hemen at ve etiketle");
  assert.equal(naturalHemen.immediate, true);
  assert.equal(naturalHemen.tagAuthor, true);
  assert.equal(naturalHemen.customCaption, null);
});

test("fetchInstagramReelMedia skips HTML login 302 redirects to try fallback mirror, and downloadBinary rejects text/html responses", async () => {
  assert.equal(
    extractInstagramShortcode("https://www.instagram.com/reels/audio/123456/"),
    null
  );

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes("kkinstagram.com")) {
      return {
        status: 302,
        ok: false,
        headers: {
          get: (k) =>
            k.toLowerCase() === "location"
              ? "https://www.instagram.com/accounts/login/?next=/reel/ABC/"
              : null,
        },
        text: async () => "",
      };
    }
    if (u.includes("ddinstagram.com")) {
      return {
        status: 302,
        ok: false,
        headers: {
          get: (k) =>
            k.toLowerCase() === "location"
              ? "https://scontent.cdninstagram.com/v/valid.mp4"
              : null,
        },
        text: async () => "",
      };
    }
    return { status: 404, ok: false, text: async () => "" };
  };

  const media = await fetchInstagramReelMedia("ABC", mockFetch);
  assert.equal(media.videoUrl, "https://scontent.cdninstagram.com/v/valid.mp4");

  await assert.rejects(
    () =>
      downloadBinary(
        "https://example.com/login",
        path.join(os.tmpdir(), "bad.mp4"),
        async () => ({
          ok: true,
          status: 200,
          headers: { get: () => "text/html; charset=utf-8" },
          arrayBuffer: async () => new TextEncoder().encode("<html>login</html>").buffer,
        })
      ),
    /HTML/i
  );
});

test("runCycle calls clearInboxFiles strictly once per cycle even when an immediate job renders and publishes to Instagram", async () => {
  let state = { ...defaultState(), telegramOffset: 100 };
  let clearCallCount = 0;

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      githubRepo: "farukkose345678-png/kirvemya-oto",
      igUserId: "1784",
      igAccessToken: "EAA_LIVE",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T13:20:00Z"),
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      loadInboxUpdates: async () => [
        {
          filename: "inbox_101.json",
          updateId: 101,
          update: {
            update_id: 101,
            message: {
              chat: { id: 5715100649 },
              text: "/hemen https://x.com/u/status/777",
            },
          },
        },
      ],
      clearInboxFiles: async () => {
        clearCallCount += 1;
      },
      pollOwnerUpdates: async ({ offset }) => ({
        nextOffset: offset,
        messages: [],
        callbacks: [],
      }),
      fetchTweetMedia: async () => ({
        id: "777",
        text: "2027ye girerken bizim heyecan",
        videoUrl: "https://video.twimg.com/777.mp4",
        author: "u",
      }),
      renderKirvemyaReel: async ({ outputMp4Path }) => {
        fs.writeFileSync(outputMp4Path, Buffer.from("mp4"));
        return { outputMp4Path, durationSec: 10, sizeBytes: 3 };
      },
      uploadEphemeralReleaseVideo: async () => "https://example.com/r.mp4",
      deleteEphemeralReleaseVideo: async () => {},
      publishReelToInstagram: async () => ({
        mediaId: "m1",
        permalink: "https://www.instagram.com/reel/OK/",
      }),
      sendTelegramVideo: async () => ({ messageId: 1, videoFileId: "f1" }),
      sendTelegramMessage: async () => ({ messageId: 2 }),
    }
  );

  assert.equal(clearCallCount, 1, "clearInboxFiles must only run once per cycle");
});
