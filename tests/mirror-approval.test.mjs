import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { defaultState } from "../src/gist-state.mjs";
import { runCycle } from "../src/run-cycle.mjs";
import {
  buildVideoFilterComplex,
  renderKirvemyaReel,
} from "../src/renderer.mjs";
import { parseUserNoteIntent } from "../src/ig-source.mjs";

test("single-option and multi-option approval cards include '🪞 Aynala & Onayla' buttons and tapping m0 passes mirror: true to renderer", async () => {
  let state = { ...defaultState() };
  let capturedMarkup = null;
  let renderedMirrorValues = [];

  const baseDeps = {
    loadState: async () => structuredClone(state),
    saveState: async ({ state: next }) => {
      state = structuredClone(next);
    },
    loadInboxUpdates: async () => [],
    clearInboxFiles: async () => {},
    sendTelegramMessage: async () => ({ messageId: 10 }),
    sendTelegramVideo: async ({ replyMarkup }) => {
      if (replyMarkup) capturedMarkup = replyMarkup;
      return { messageId: 91, videoFileId: "vid_file_91" };
    },
    answerTelegramCallbackQuery: async () => {},
    downloadBinary: async (_url, dest) => {
      fs.writeFileSync(dest, Buffer.from("fake-mp4"));
      return dest;
    },
    downloadTelegramFile: async ({ destPath }) => {
      fs.writeFileSync(destPath, Buffer.from("fake-mp4"));
      return destPath;
    },
    fetchTweetMedia: async (id) => ({
      id,
      text: "Trafikte çok hızlı R yapan sürücü",
      lang: "tr",
      videoUrl: "https://video.twimg.com/v.mp4",
      author: "kirve",
    }),
    renderKirvemyaReel: async ({ tweetId, mirror }) => {
      renderedMirrorValues.push(Boolean(mirror));
      return {
        outputMp4Path: `/tmp/r_${tweetId}.mp4`,
        durationSec: 12,
        sizeBytes: 1000,
      };
    },
  };

  // 1. Stage single-option X link with /hemen
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      now: new Date("2027-01-01T13:30:00Z"),
    },
    {
      ...baseDeps,
      pollOwnerUpdates: async () => ({
        nextOffset: 2,
        messages: [
          {
            chatId: 5715100649,
            text: "/hemen https://x.com/u/status/777888",
            date: 1,
          },
        ],
        callbacks: [],
      }),
    }
  );

  assert.ok(capturedMarkup, "approval card must attach inline_keyboard");
  const flatButtons = capturedMarkup.inline_keyboard.flat();
  const mirrorBtn = flatButtons.find((b) => b.text.includes("🪞"));
  assert.ok(mirrorBtn, "approval card must include 🪞 Aynala & Onayla button");
  assert.match(mirrorBtn.callback_data, /^ap:[A-Za-z0-9_-]+:m0$/);

  // 2. Tap 🪞 Aynala & Onayla button -> must invoke renderKirvemyaReel with mirror: true
  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      now: new Date("2027-01-01T13:31:00Z"),
    },
    {
      ...baseDeps,
      pollOwnerUpdates: async () => ({
        nextOffset: 3,
        messages: [],
        callbacks: [
          {
            callbackQueryId: "cb_m1",
            chatId: 5715100649,
            data: mirrorBtn.callback_data,
          },
        ],
      }),
    }
  );

  assert.deepEqual(renderedMirrorValues, [true]);
});

test("parseUserNoteIntent supports /ayna and aynala without polluting existing non-mirror return shape", () => {
  const plain = parseUserNoteIntent("etiketle");
  assert.equal("mirror" in plain, false, "non-mirror calls keep exact legacy keys");

  const withMirror = parseUserNoteIntent("Trafikte R yapan adam\n/ayna");
  assert.equal(withMirror.mirror, true);
  assert.equal(withMirror.customCaption, "Trafikte R yapan adam");
});

test("buildVideoFilterComplex and renderKirvemyaReel({ mirror: true }) horizontally flip inner video + 1.05x tempo while keeping #141C28 frame intact", async () => {
  const fc = buildVideoFilterComplex(
    { vidX: 98, vidY: 494, vidW: 884, vidH: 1080, timerX: 118, timerY: 1490 },
    { mirror: true }
  );
  assert.ok(fc.includes("hflip,setpts=PTS/1.05"));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kirvemya-mirror-e2e-"));
  try {
    const srcMp4 = path.join(tmpDir, "split_lr.mp4");
    const outMp4 = path.join(tmpDir, "mirrored_out.mp4");

    // Left half pure RED (#FF0000), right half pure GREEN (#00FF00), with sine audio
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=#FF0000:s=180x640:d=1.5",
      "-f",
      "lavfi",
      "-i",
      "color=c=#00FF00:s=180x640:d=1.5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1.5",
      "-filter_complex",
      "[0:v][1:v]hstack=inputs=2[v]",
      "-map",
      "[v]",
      "-map",
      "2:a",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      srcMp4,
    ]);

    await renderKirvemyaReel({
      tweetId: "mirrore2e",
      captionText: "Aynalama testi",
      videoPath: srcMp4,
      outputMp4Path: outMp4,
      mirror: true,
    });

    const samplePixel = (x, y) =>
      execFileSync(
        "ffmpeg",
        [
          "-v",
          "quiet",
          "-ss",
          "0.3",
          "-i",
          outMp4,
          "-frames:v",
          "1",
          "-vf",
          `format=rgb24,crop=1:1:${x}:${y}`,
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgb24",
          "pipe:1",
        ],
        { maxBuffer: 1024 * 1024 }
      );

    // After horizontal mirror, LEFT side of video card (x=260, y=900) must be GREEN and RIGHT side (x=820, y=900) must be RED!
    const leftRgb = samplePixel(260, 900);
    const rightRgb = samplePixel(820, 900);
    assert.ok(
      leftRgb[1] > 170 && leftRgb[0] < 70,
      `Expected mirrored LEFT to be GREEN, got RGB(${leftRgb[0]},${leftRgb[1]},${leftRgb[2]})`
    );
    assert.ok(
      rightRgb[0] > 170 && rightRgb[1] < 70,
      `Expected mirrored RIGHT to be RED, got RGB(${rightRgb[0]},${rightRgb[1]},${rightRgb[2]})`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
