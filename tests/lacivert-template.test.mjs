import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  THEME_BG_HEX,
  computeLayoutBounds,
  buildOverlayHtml,
  buildVideoFilterComplex,
  buildFfmpegEncodeArgs,
  renderKirvemyaReel,
} from "../src/renderer.mjs";

test("THEME_BG_HEX is permanently #141C28 and white mode is removed", () => {
  assert.equal(THEME_BG_HEX, "#141C28");
});

test("computeLayoutBounds center-crops tall 9:16+ videos inside Instagram Reels safe zone (startY >= 270, bottom <= 1630, full 884px width)", () => {
  // 1. Tall 9:16 video with 1-line caption (like 'Clash Royale 7 kat iksir modu') -> full 884 width, cropped to 1080 height inside IG safe zone
  const vert1 = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1280,
    lineCount: 1,
  });
  assert.equal(vert1.vidW, 884);
  assert.equal(vert1.vidH, 1080);
  assert.ok(vert1.startY >= 270, `Expected startY >= 270 to clear IG top-right UI, got ${vert1.startY}`);
  assert.ok(vert1.vidY + vert1.vidH <= 1630, `Expected bottom <= 1630 to clear IG bottom profile/caption UI, got ${vert1.vidY + vert1.vidH}`);
  assert.equal(vert1.vidW % 2, 0);
  assert.equal(vert1.vidH % 2, 0);

  // 2. Ultra-tall 9:19.5 mobile screen-recording with 2-line caption -> still full 884 width and safe bottom <= 1630
  const ultraTall = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1560,
    lineCount: 2,
  });
  assert.equal(ultraTall.vidW, 884);
  assert.equal(ultraTall.vidH, 1080);
  assert.ok(ultraTall.startY >= 270);
  assert.ok(ultraTall.vidY + ultraTall.vidH <= 1630);

  // 3. Landscape 16:9 video -> 884x498 uncropped, optically centered inside safe zone
  const land = computeLayoutBounds({
    srcWidth: 1280,
    srcHeight: 720,
    lineCount: 1,
  });
  assert.equal(land.vidW, 884);
  assert.equal(land.vidH, 498);
  assert.ok(land.startY >= 270);
  assert.ok(land.vidY + land.vidH <= 1630);

  // 4. Long 10-line caption on vertical 9:16 video -> crops height further so bottom still never exceeds 1630
  const longVert = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1280,
    lineCount: 10,
  });
  assert.equal(longVert.vidW, 884);
  assert.ok(longVert.startY >= 270);
  assert.ok(longVert.vidY + longVert.vidH <= 1630, `Expected bottom <= 1630, got ${longVert.vidY + longVert.vidH}`);
  assert.equal(longVert.vidW % 2, 0);
  assert.equal(longVert.vidH % 2, 0);
});

test("buildOverlayHtml renders #141C28 background, 3-dotless white Takip et button, bold 700 caption wrapping, and zero X.com or #FCFCFC", () => {
  const html = buildOverlayHtml({
    W: 1080,
    H: 1920,
    srcWidth: 720,
    srcHeight: 1280,
    totalCountdownStart: 10,
    timerFrameCount: 12,
    tweetText: "Dükkandaki sinek problemine çözüm.",
    avatarBase64: "AAAA",
    chirpRegularB64: "BBBB",
    chirpMediumB64: "CCCC",
    chirpBoldB64: "DDDD",
  });

  assert.ok(html.includes("#141C28"), "must draw #141C28 background");
  assert.ok(html.includes('"Takip et"'), "must draw Takip et button");
  assert.ok(html.includes("M20.396 11") && /#1D9BF0/i.test(html), "must draw official #1D9BF0 Twitter verified blue checkmark");
  assert.ok(!html.includes("#FCFCFC"), "must completely remove #FCFCFC white background");
  assert.ok(!html.includes('".com"'), "must remove X.com label");
  assert.ok(!html.includes("dotsCenterX"), "must NOT draw 3-dots menu next to Takip et");

  const boldFontIdx = html.indexOf("700 ${captionFontSize}px");
  const measureIdx = html.indexOf("ctx.measureText(test)");
  assert.ok(boldFontIdx !== -1 && boldFontIdx < measureIdx, "must set 700 bold font before measuring wrapped caption lines");
});

test("buildVideoFilterComplex and buildFfmpegEncodeArgs apply 6000k Full HD bitrate, metadata scrubbing, and crisp color polish", () => {
  const fc = buildVideoFilterComplex({
    vidX: 98,
    vidY: 410,
    vidW: 884,
    vidH: 1080,
    timerX: 118,
    timerY: 1470,
  });
  assert.ok(fc.includes("force_original_aspect_ratio=increase"));
  assert.ok(fc.includes("crop=884:1080"));
  assert.ok(fc.includes("eq=contrast=1.03:saturation=1.05"));
  assert.ok(fc.includes("color=#141C28"));
  assert.ok(!fc.includes("#FCFCFC"));

  const encodeArgs = buildFfmpegEncodeArgs("/tmp/out.mp4");
  assert.ok(encodeArgs.includes("-map_metadata") && encodeArgs[encodeArgs.indexOf("-map_metadata") + 1] === "-1");
  assert.ok(encodeArgs[encodeArgs.indexOf("-crf") + 1] === "18");
  assert.ok(encodeArgs[encodeArgs.indexOf("-maxrate") + 1] === "6000k");
  assert.ok(encodeArgs[encodeArgs.indexOf("-bufsize") + 1] === "12000k");
});

test("renderKirvemyaReel end-to-end produces a 1080x1920 MP4 with #141C28 background pixels", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kirvemya-e2e-lacivert-"));
  try {
    const srcMp4 = path.join(tmpDir, "src.mp4");
    const outMp4 = path.join(tmpDir, "out.mp4");

    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=#336699:s=360x640:d=1.2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      srcMp4,
    ]);

    const res = await renderKirvemyaReel({
      tweetId: "e2etest",
      captionText: "Bu, kaza olmayan ilk kaza.",
      videoPath: srcMp4,
      outputMp4Path: outMp4,
    });

    assert.ok(fs.existsSync(res.outputMp4Path));
    const rgb = execFileSync(
      "ffmpeg",
      [
        "-v",
        "quiet",
        "-ss",
        "0.2",
        "-i",
        outMp4,
        "-frames:v",
        "1",
        "-vf",
        "format=rgb24,crop=1:1:30:30",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
      ],
      { maxBuffer: 1024 * 1024 }
    );
    // #141C28 = RGB(20, 28, 40); allow ±6 for YUV420p colorspace roundtrip
    assert.ok(Math.abs(rgb[0] - 20) <= 6, `Expected R~20, got ${rgb[0]}`);
    assert.ok(Math.abs(rgb[1] - 28) <= 6, `Expected G~28, got ${rgb[1]}`);
    assert.ok(Math.abs(rgb[2] - 40) <= 6, `Expected B~40, got ${rgb[2]}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
