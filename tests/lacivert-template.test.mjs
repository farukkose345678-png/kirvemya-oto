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
  renderKirvemyaReel,
} from "../src/renderer.mjs";

test("THEME_BG_HEX is permanently #141C28 and white mode is removed", () => {
  assert.equal(THEME_BG_HEX, "#141C28");
});

test("computeLayoutBounds expands 9:16 vertical videos to full 884px width and >=1400px height while keeping landscape and long-caption bounds safe", () => {
  // 1. Vertical 9:16 video with 2-line caption -> full 884 width and >=1400 height (like DX-Qd6LM0RK)
  const vert = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1280,
    lineCount: 2,
  });
  assert.equal(vert.vidW, 884);
  assert.ok(vert.vidH >= 1400 && vert.vidH <= 1464, `Expected vidH in [1400, 1464], got ${vert.vidH}`);
  assert.ok(vert.vidY + vert.vidH <= 1860, `Expected bottom <= 1860, got ${vert.vidY + vert.vidH}`);
  assert.equal(vert.vidW % 2, 0);
  assert.equal(vert.vidH % 2, 0);

  // 2. Landscape 16:9 video -> 884x498 uncropped, optically centered
  const land = computeLayoutBounds({
    srcWidth: 1280,
    srcHeight: 720,
    lineCount: 1,
  });
  assert.equal(land.vidW, 884);
  assert.equal(land.vidH, 498);

  // 3. Long 10-line caption on vertical 9:16 video -> bounds overscan crop <= 16% and fits canvas
  const longVert = computeLayoutBounds({
    srcWidth: 720,
    srcHeight: 1280,
    lineCount: 10,
  });
  const naturalHeightAtVidW = longVert.vidW / (720 / 1280);
  assert.ok(
    naturalHeightAtVidW / longVert.vidH <= 1.16,
    `Expected overscan <= 1.16, got ${naturalHeightAtVidW / longVert.vidH}`
  );
  assert.ok(longVert.vidY + longVert.vidH <= 1860);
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

test("buildVideoFilterComplex preserves aspect ratio via force_original_aspect_ratio=increase + crop and pads with #141C28", () => {
  const fc = buildVideoFilterComplex({
    vidX: 98,
    vidY: 410,
    vidW: 884,
    vidH: 1444,
    timerX: 118,
    timerY: 1770,
  });
  assert.ok(fc.includes("force_original_aspect_ratio=increase"));
  assert.ok(fc.includes("crop=884:1444"));
  assert.ok(fc.includes("color=#141C28"));
  assert.ok(!fc.includes("#FCFCFC"));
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
