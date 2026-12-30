import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKirvemyaCaptions } from "../src/gemini-captioner.mjs";
import {
  pollOwnerUpdates,
  sendTelegramVideo,
  answerTelegramCallbackQuery,
  downloadTelegramFile,
} from "../src/telegram.mjs";
import {
  publishReelToInstagram,
  buildInstagramReelCaption,
} from "../src/instagram.mjs";

test("generateKirvemyaCaptions sends MP4 to Gemini 2.5 Flash, unwraps fenced JSON, strips hashtags, and returns 3 @kirvemya options", async () => {
  const tmpMp4 = path.join(os.tmpdir(), `test_gemini_${Date.now()}.mp4`);
  fs.writeFileSync(tmpMp4, Buffer.from("fake-mp4-bytes"));

  let capturedBody = null;
  let capturedUrl = null;
  const mockFetch = async (url, opts) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n["Konu tatil olunca bizim yüzsüzlük #keşfet", "şoföre müsait bir yerde diyemeyince ben", "dayıdaki rahatlık seviyesi şaka mı 😂 #fyp"]\n```',
                },
              ],
            },
          },
        ],
      }),
    };
  };

  try {
    const captions = await generateKirvemyaCaptions({
      mp4Path: tmpMp4,
      apiKey: "AIza_TEST",
      fetchImpl: mockFetch,
    });

    assert.match(capturedUrl, /gemini-3-flash-preview:generateContent/);
    assert.ok(
      JSON.stringify(capturedBody).includes("Sigarasını bile bırakmadan"),
      "prompt should include @kirvemya real few-shot examples"
    );
    assert.deepEqual(captions, [
      "Konu tatil olunca bizim yüzsüzlük",
      "şoföre müsait bir yerde diyemeyince ben",
      "dayıdaki rahatlık seviyesi şaka mı 😂",
    ]);
  } finally {
    fs.unlinkSync(tmpMp4);
  }
});

test("pollOwnerUpdates captures blank-caption video messages and owner callback_query events while ignoring strangers", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      ok: true,
      result: [
        {
          update_id: 200,
          message: {
            message_id: 11,
            chat: { id: 5715100649 },
            date: 100,
            video: { file_id: "VID_FILE_1", file_unique_id: "UNIQ_1" },
          },
        },
        {
          update_id: 201,
          callback_query: {
            id: "cb_stranger",
            from: { id: 9999 },
            message: { message_id: 12, chat: { id: 9999 } },
            data: "ap:x:0",
          },
        },
        {
          update_id: 202,
          callback_query: {
            id: "cb_owner",
            from: { id: 5715100649 },
            message: { message_id: 13, chat: { id: 5715100649 } },
            data: "ap:abc:1",
          },
        },
      ],
    }),
  });

  const res = await pollOwnerUpdates({
    botToken: "tok",
    allowedChatId: "5715100649",
    offset: 200,
    fetchImpl: mockFetch,
  });

  assert.equal(res.nextOffset, 203);
  assert.equal(res.messages.length, 1);
  assert.equal(res.messages[0].telegramVideoFileId, "VID_FILE_1");
  assert.equal(res.messages[0].telegramFileUniqueId, "UNIQ_1");
  assert.equal(res.callbacks.length, 1);
  assert.deepEqual(res.callbacks[0], {
    callbackQueryId: "cb_owner",
    messageId: 13,
    chatId: 5715100649,
    data: "ap:abc:1",
  });
});

test("sendTelegramVideo attaches reply_markup and returns messageId + videoFileId; downloadTelegramFile fetches MP4", async () => {
  const tmpIn = path.join(os.tmpdir(), `tg_send_${Date.now()}.mp4`);
  const tmpOut = path.join(os.tmpdir(), `tg_dl_${Date.now()}.mp4`);
  fs.writeFileSync(tmpIn, Buffer.from("mp4-data"));

  let sawReplyMarkup = false;
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/sendVideo")) {
      sawReplyMarkup = Boolean(opts.body.get("reply_markup"));
      return {
        ok: true,
        json: async () => ({
          ok: true,
          result: { message_id: 77, video: { file_id: "SAVED_TG_FILE_ID" } },
        }),
      };
    }
    if (u.includes("/getFile?")) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          result: { file_path: "videos/file_0.mp4", file_size: 8 },
        }),
      };
    }
    if (u.includes("/file/bottok/videos/file_0.mp4")) {
      return {
        ok: true,
        arrayBuffer: async () => new TextEncoder().encode("dl-bytes").buffer,
      };
    }
    if (u.endsWith("/answerCallbackQuery")) {
      return { ok: true, json: async () => ({ ok: true }) };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  try {
    const sent = await sendTelegramVideo({
      botToken: "tok",
      chatId: "5715100649",
      mp4Path: tmpIn,
      caption: "Onay?",
      replyMarkup: { inline_keyboard: [[{ text: "Onayla", callback_data: "ap:1:0" }]] },
      fetchImpl: mockFetch,
    });
    assert.equal(sawReplyMarkup, true);
    assert.deepEqual(sent, { messageId: 77, videoFileId: "SAVED_TG_FILE_ID" });

    await downloadTelegramFile({
      botToken: "tok",
      fileId: "SAVED_TG_FILE_ID",
      destPath: tmpOut,
      fetchImpl: mockFetch,
    });
    assert.equal(fs.readFileSync(tmpOut, "utf8"), "dl-bytes");

    await answerTelegramCallbackQuery({
      botToken: "tok",
      callbackQueryId: "cb_1",
      text: "Onaylandı",
      fetchImpl: mockFetch,
    });
  } finally {
    if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  }
});

test("buildInstagramReelCaption appends @username cleanly and publishReelToInstagram falls back if user_tags is rejected", async () => {
  assert.equal(
    buildInstagramReelCaption("2027ye girerken bizim heyecan", "sizinconi"),
    "2027ye girerken bizim heyecan\n\n@sizinconi"
  );
  assert.equal(
    buildInstagramReelCaption("zaten var @sizinconi", "@sizinconi"),
    "zaten var @sizinconi"
  );

  const createBodies = [];
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/1784/media") && opts.method === "POST") {
      createBodies.push(opts.body);
      if (opts.body.includes("user_tags")) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { message: "Target user does not allow tagging" } }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ id: "cont_fallback" }) };
    }
    if (u.includes("/cont_fallback?")) {
      return { ok: true, status: 200, json: async () => ({ status_code: "FINISHED" }) };
    }
    if (u.endsWith("/1784/media_publish")) {
      return { ok: true, status: 200, json: async () => ({ id: "m_ok" }) };
    }
    if (u.includes("/m_ok?")) {
      return { ok: true, status: 200, json: async () => ({ permalink: "https://www.instagram.com/reel/TAGGED/" }) };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const pub = await publishReelToInstagram({
    igUserId: "1784",
    accessToken: "EAA_TOKEN",
    videoUrl: "https://example.com/v.mp4",
    caption: buildInstagramReelCaption("başlık", "kapalihesap"),
    tagUsername: "kapalihesap",
    fetchImpl: mockFetch,
    pollIntervalMs: 5,
    maxWaitMs: 100,
  });

  assert.equal(createBodies.length, 2, "must attempt with user_tags first, then retry without user_tags");
  assert.match(createBodies[0], /user_tags/);
  assert.doesNotMatch(createBodies[1], /user_tags/);
  assert.equal(pub.permalink, "https://www.instagram.com/reel/TAGGED/");
});
