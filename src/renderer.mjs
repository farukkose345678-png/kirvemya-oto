import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, "..", "assets");

export const THEME_BG_HEX = "#141C28";

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

export function findBrowserBinary() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Headless Chrome/Chromium tarayıcısı bulunamadı.");
}

export function escapeScriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function parseProbeInfo(info) {
  const vStream = (info?.streams || []).find((s) => s.codec_type === "video");
  const aStream = (info?.streams || []).find((s) => s.codec_type === "audio");
  if (!vStream) throw new Error("Geçerli bir video akışı bulunamadı.");

  const sDur = Number(vStream.duration);
  const fDur = Number(info?.format?.duration);
  const rawDuration =
    Number.isFinite(sDur) && sDur > 0
      ? sDur
      : Number.isFinite(fDur) && fDur > 0
        ? fDur
        : 10;

  let width = Number(vStream.width);
  let height = Number(vStream.height);

  let rot = Number(vStream?.tags?.rotate || 0);
  if (!rot && Array.isArray(vStream?.side_data_list)) {
    const rotData = vStream.side_data_list.find(
      (d) => d.rotation !== undefined
    );
    if (rotData) rot = Number(rotData.rotation);
  }
  if (Math.abs(rot) % 180 === 90) {
    [width, height] = [height, width];
  }

  return {
    width,
    height,
    duration: Math.min(90, Math.max(1, rawDuration)),
    hasAudio: Boolean(aStream),
  };
}

export function computeLayoutBounds({
  srcWidth,
  srcHeight,
  lineCount,
  W = 1080,
  H = 1920,
}) {
  const avatarSize = 90;
  const captionLineHeight = 47;
  const gapAvatarToText = lineCount > 0 ? 36 : 0;
  const gapTextToVideo = 32;
  const topMinMargin = 270;
  const bottomMinMargin = 290;

  const textBlockHeight = lineCount * captionLineHeight;
  const headerPlusText =
    avatarSize + gapAvatarToText + textBlockHeight + gapTextToVideo;

  const maxAvailableVidH = Math.max(
    320,
    H - topMinMargin - bottomMinMargin - headerPlusText
  );
  const maxVidW = 884;
  const maxVidH = Math.floor(Math.min(1080, maxAvailableVidH) / 2) * 2;
  const aspect = srcWidth / srcHeight;

  const vidW = maxVidW;
  let vidH = Math.round(vidW / aspect);
  if (vidH > maxVidH) {
    // Tall vertical videos stay full 884px card width and center-crop height to IG Reels safe zone
    vidH = maxVidH;
  }
  vidH = Math.max(2, Math.round(vidH / 2) * 2);

  const totalBlockHeight = headerPlusText + vidH;
  const opticalCenterY = Math.round(H * 0.485);
  let startY = Math.round(opticalCenterY - totalBlockHeight / 2);
  if (startY < topMinMargin) startY = topMinMargin;

  const vidX = Math.round((W - vidW) / 2 / 2) * 2;
  const vidY = Math.round((startY + headerPlusText) / 2) * 2;

  return {
    startY,
    vidX,
    vidY,
    vidW,
    vidH,
    avatarSize,
    captionLineHeight,
    gapAvatarToText,
    gapTextToVideo,
  };
}

export function buildVideoFilterComplex(layout, { mirror = false } = {}) {
  const mirrorPrefix = mirror ? "hflip,setpts=PTS/1.05," : "";
  return (
    `[0:v]${mirrorPrefix}crop=trunc(iw*0.97/2)*2:trunc(ih*0.97/2)*2,eq=contrast=1.03:saturation=1.05,scale=${layout.vidW}:${layout.vidH}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${layout.vidW}:${layout.vidH},setsar=1,pad=1080:1920:${layout.vidX}:${layout.vidY}:color=${THEME_BG_HEX}[bg];` +
    `[bg][2:v]overlay=${layout.timerX}:${layout.timerY}:eof_action=repeat:format=auto[with_timer];` +
    `[with_timer][1:v]overlay=0:0:format=auto,setsar=1,format=yuv420p[outv]`
  );
}

export function buildFfmpegEncodeArgs(outputMp4Path) {
  return [
    "-map_metadata",
    "-1",
    "-r",
    "30",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "18",
    "-maxrate",
    "6000k",
    "-bufsize",
    "12000k",
    "-movflags",
    "+faststart",
    "-shortest",
    outputMp4Path,
  ];
}

export function buildOverlayHtml({
  W,
  H,
  srcWidth,
  srcHeight,
  totalCountdownStart,
  timerFrameCount,
  tweetText,
  avatarBase64,
  chirpRegularB64,
  chirpMediumB64,
  chirpBoldB64,
}) {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: "Chirp"; src: url("data:font/woff2;base64,${chirpRegularB64}") format("woff2"); font-weight: 400; font-style: normal; }
  @font-face { font-family: "Chirp"; src: url("data:font/woff2;base64,${chirpMediumB64}") format("woff2"); font-weight: 500; font-style: normal; }
  @font-face { font-family: "Chirp"; src: url("data:font/woff2;base64,${chirpBoldB64}") format("woff2"); font-weight: 700; font-style: normal; }
</style>
</head>
<body>
<canvas id="c" width="${W}" height="${H}"></canvas>
<canvas id="tc" width="180" height="64"></canvas>
<pre id="result"></pre>
<script>
(async () => {
  const W = ${W}, H = ${H};
  const srcWidth = ${Number(srcWidth)}, srcHeight = ${Number(srcHeight)};
  const totalCountdownStart = ${totalCountdownStart}, timerFrameCount = ${timerFrameCount};
  const tweetText = ${escapeScriptJson(tweetText)};
  const avatarSrc = ${escapeScriptJson(`data:image/png;base64,${avatarBase64}`)};
  const themeBgHex = ${escapeScriptJson(THEME_BG_HEX)};
  const computeLayoutBounds = ${computeLayoutBounds.toString()};

  await Promise.all([
    document.fonts.load('400 28.5px "Chirp"'),
    document.fonts.load('400 22px "Chirp"'),
    document.fonts.load('400 35px "Chirp"'),
    document.fonts.load('700 26px "Chirp"'),
    document.fonts.load('700 30.5px "Chirp"'),
    document.fonts.load('700 35px "Chirp"'),
  ]);
  await document.fonts.ready;

  const img = new Image();
  img.src = avatarSrc;
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });

  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");
  const fontFamily = '"Chirp", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  function roundedRectPath(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.quadraticCurveTo(x + w, y, x + w, y + rr);
    c.lineTo(x + w, y + h - rr);
    c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    c.lineTo(x + rr, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - rr);
    c.lineTo(x, y + rr);
    c.quadraticCurveTo(x, y, x + rr, y);
    c.closePath();
  }

  const headerLeft = 112;
  const headerRight = 968;
  const textMaxWidth = headerRight - headerLeft;
  const captionFontSize = 35;

  ctx.font = \`700 \${captionFontSize}px \${fontFamily}\`;
  const paragraphs = tweetText ? tweetText.split(/\\r?\\n/) : [];
  let lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(""); continue; }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = current + " " + words[i];
      if (ctx.measureText(test).width <= textMaxWidth) current = test;
      else { lines.push(current); current = words[i]; }
    }
    lines.push(current);
  }
  if (lines.length > 10) {
    lines = lines.slice(0, 10);
    lines[9] = lines[9].replace(/\\s*\\S*$/, "") + "…";
  }

  const {
    startY, vidX, vidY, vidW, vidH,
    avatarSize, captionLineHeight, gapAvatarToText
  } = computeLayoutBounds({ srcWidth, srcHeight, lineCount: lines.length, W, H });

  ctx.fillStyle = themeBgHex;
  ctx.fillRect(0, 0, W, H);

  const avX = headerLeft, avY = startY;
  ctx.save();
  ctx.beginPath();
  ctx.arc(avX + avatarSize / 2, avY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, avX, avY, avatarSize, avatarSize);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(avX + avatarSize / 2, avY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const nameX = avX + avatarSize + 19;
  const displayName = "Kirvem Ya";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = \`700 30.5px \${fontFamily}\`;
  ctx.fillText(displayName, nameX, avY + 39);

  const nameW = ctx.measureText(displayName).width;
  const badgeScale = 31 / 22;
  const badgeX = nameX + nameW + 7;
  const badgeY = avY + 28.5 - 11 * badgeScale;
  const verifiedPath = new Path2D("M20.396 11c-.018-.646-.215-1.275-.57-1.816-.354-.54-.852-.972-1.438-1.246.223-.607.27-1.264.14-1.897-.131-.634-.437-1.218-.882-1.687-.47-.445-1.053-.75-1.687-.882-.633-.13-1.29-.083-1.897.14-.273-.587-.704-1.086-1.245-1.44S11.647 1.62 11 1.604c-.646.017-1.273.213-1.813.568s-.969.854-1.24 1.44c-.608-.223-1.267-.272-1.902-.14-.635.13-1.22.436-1.69.882-.445.47-.749 1.055-.878 1.688-.13.633-.08 1.29.144 1.896-.587.274-1.087.705-1.443 1.245-.356.54-.555 1.17-.574 1.817.02.647.218 1.276.574 1.817.356.54.856.972 1.443 1.245-.224.606-.274 1.263-.144 1.896.13.634.433 1.218.877 1.688.47.443 1.054.747 1.687.878.633.132 1.29.084 1.897-.136.274.586.705 1.084 1.246 1.439.54.354 1.17.551 1.816.569.647-.016 1.276-.213 1.817-.567s.972-.854 1.245-1.44c.604.239 1.266.296 1.903.164.636-.132 1.22-.447 1.68-.907.46-.46.776-1.044.908-1.681s.075-1.299-.165-1.903c.586-.274 1.084-.705 1.439-1.246.354-.54.551-1.17.569-1.816zM9.662 14.85l-3.429-3.428 1.293-1.302 2.072 2.072 4.4-4.794 1.347 1.246z");
  ctx.save();
  ctx.translate(badgeX, badgeY);
  ctx.scale(badgeScale, badgeScale);
  ctx.fillStyle = "#1D9BF0";
  ctx.fill(verifiedPath, "evenodd");
  ctx.restore();

  ctx.fillStyle = "#8899A6";
  ctx.font = \`400 28.5px \${fontFamily}\`;
  ctx.fillText("@Kirvemya", nameX, avY + 71);

  const btnLabel = "Takip et";
  ctx.font = \`700 26px \${fontFamily}\`;
  const btnTextW = ctx.measureText(btnLabel).width;
  const btnH = 58;
  const btnW = Math.round(btnTextW + 58);
  const btnX = headerRight - btnW;
  const btnY = Math.round(avY + avatarSize / 2 - btnH / 2);

  ctx.save();
  roundedRectPath(ctx, btnX, btnY, btnW, btnH, btnH / 2);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.fillStyle = "#0F1419";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(btnLabel, btnX + btnW / 2, btnY + btnH / 2 + 1);
  ctx.restore();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = \`700 \${captionFontSize}px \${fontFamily}\`;
  let textY = avY + avatarSize + gapAvatarToText + 32;
  for (const line of lines) {
    ctx.fillText(line, headerLeft, textY);
    textY += captionLineHeight;
  }

  const radius = 32;
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  roundedRectPath(ctx, vidX, vidY, vidW, vidH, radius);
  ctx.fillStyle = "#000000";
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedRectPath(ctx, vidX, vidY, vidW, vidH, radius);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = \`400 35px \${fontFamily}\`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 4;
  ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
  ctx.fillText("@kirvemya", vidX + vidW / 2, vidY + Math.round(vidH * 0.62));
  ctx.restore();

  const badgeInset = 20;
  const spkRadius = 20;
  const spkCx = vidX + vidW - badgeInset - spkRadius;
  const spkCy = vidY + vidH - badgeInset - spkRadius;

  ctx.save();
  ctx.beginPath();
  ctx.arc(spkCx, spkCy, spkRadius, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.64)";
  ctx.fill();

  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 2.1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(spkCx - 8.5, spkCy - 3.4);
  ctx.lineTo(spkCx - 4.4, spkCy - 3.4);
  ctx.lineTo(spkCx + 1.2, spkCy - 8.0);
  ctx.lineTo(spkCx + 1.2, spkCy + 8.0);
  ctx.lineTo(spkCx - 4.4, spkCy + 3.4);
  ctx.lineTo(spkCx - 8.5, spkCy + 3.4);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(spkCx + 2.0, spkCy, 4.7, -0.68, 0.68);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(spkCx + 2.0, spkCy, 8.2, -0.72, 0.72);
  ctx.stroke();
  ctx.restore();

  const tCanvas = document.getElementById("tc");
  const tCtx = tCanvas.getContext("2d");
  const pillH = 36, pillRadius = 8;
  const timerFramesB64 = [];

  for (let sec = 0; sec < timerFrameCount; sec++) {
    const rem = Math.max(0, totalCountdownStart - sec);
    const mins = Math.floor(rem / 60);
    const secs = String(rem % 60).padStart(2, "0");
    const label = \`\${mins}:\${secs}\`;

    tCtx.clearRect(0, 0, tCanvas.width, tCanvas.height);
    tCtx.font = \`400 22px \${fontFamily}\`;
    const textW = tCtx.measureText(label).width;
    const pillW = Math.round(textW + 22);
    const pillX = 0, pillY = tCanvas.height - pillH;

    tCtx.save();
    roundedRectPath(tCtx, pillX, pillY, pillW, pillH, pillRadius);
    tCtx.fillStyle = "rgba(0, 0, 0, 0.64)";
    tCtx.fill();
    tCtx.fillStyle = "rgba(255, 255, 255, 0.96)";
    tCtx.textAlign = "center";
    tCtx.textBaseline = "middle";
    tCtx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 1);
    tCtx.restore();

    timerFramesB64.push(tCanvas.toDataURL("image/png").replace(/^data:image\\/png;base64,/, ""));
  }

  document.getElementById("result").textContent = JSON.stringify({
    vidX, vidY, vidW, vidH,
    timerX: vidX + badgeInset,
    timerY: vidY + vidH - badgeInset - tCanvas.height,
    pngBase64: canvas.toDataURL("image/png").replace(/^data:image\\/png;base64,/, ""),
    timerFramesB64,
  });
})();
</script>
</body>
</html>`;
}

export async function downloadBinary(url, destPath, fetchImpl = fetch) {
  if (!url || typeof url !== "string") {
    throw new Error("İndirilecek geçerli bir video URL'si bulunamadı.");
  }
  const res = await fetchImpl(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; KirvemyaBot/1.0)" },
  });
  if (!res.ok) {
    throw new Error(`Video indirilemedi (HTTP ${res.status})`);
  }
  const contentType = String(res.headers?.get?.("content-type") || "");
  if (/text\/html/i.test(contentType)) {
    throw new Error(
      "Video yerine HTML giriş sayfası döndü; lütfen videoyu direkt Telegram'a ilet."
    );
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, Buffer.from(await res.arrayBuffer()));
  return destPath;
}

function probeVideo(videoPath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "quiet",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      videoPath,
    ],
    { encoding: "utf8" }
  );
  return parseProbeInfo(JSON.parse(out));
}

function generateOverlayAndTimerFrames({
  browserPath,
  tweetText,
  srcWidth,
  srcHeight,
  durationSec,
  workDir,
}) {
  const W = 1080;
  const H = 1920;

  const avatarBase64 = fs
    .readFileSync(path.join(ASSETS_DIR, "avatar.png"))
    .toString("base64");
  const chirpRegularB64 = fs
    .readFileSync(path.join(ASSETS_DIR, "Chirp-Regular.woff2"))
    .toString("base64");
  const chirpMediumB64 = fs
    .readFileSync(path.join(ASSETS_DIR, "Chirp-Medium.woff2"))
    .toString("base64");
  const chirpBoldB64 = fs
    .readFileSync(path.join(ASSETS_DIR, "Chirp-Bold.woff2"))
    .toString("base64");

  const totalCountdownStart = Math.max(1, Math.floor(durationSec));
  const timerFrameCount = Math.ceil(durationSec) + 2;

  const htmlPath = path.join(workDir, "overlay_render.html");
  const html = buildOverlayHtml({
    W,
    H,
    srcWidth,
    srcHeight,
    totalCountdownStart,
    timerFrameCount,
    tweetText,
    avatarBase64,
    chirpRegularB64,
    chirpMediumB64,
    chirpBoldB64,
  });

  fs.writeFileSync(htmlPath, html, "utf8");
  const fileUrl = pathToFileURL(htmlPath).href;

  // Scrub sensitive env vars before launching headless Chrome
  const safeEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    SYSTEMROOT: process.env.SYSTEMROOT,
  };

  const domOut = execFileSync(
    browserPath,
    [
      "--headless=new",
      "--user-data-dir=" + path.join(workDir, ".chrome_profile"),
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--virtual-time-budget=3000",
      "--dump-dom",
      fileUrl,
    ],
    { encoding: "utf8", maxBuffer: 80 * 1024 * 1024, env: safeEnv }
  );

  const match = domOut.match(/<pre id="result">([\s\S]*?)<\/pre>/);
  if (!match || !match[1].trim()) {
    throw new Error("Şablon görseli tarayıcıdan üretilemedi.");
  }

  const parsed = JSON.parse(match[1]);
  const overlayPngPath = path.join(workDir, "overlay.png");
  fs.writeFileSync(overlayPngPath, Buffer.from(parsed.pngBase64, "base64"));

  const timerDir = path.join(workDir, "timer_frames");
  fs.mkdirSync(timerDir, { recursive: true });
  parsed.timerFramesB64.forEach((b64, idx) => {
    fs.writeFileSync(
      path.join(timerDir, `timer_${String(idx).padStart(3, "0")}.png`),
      Buffer.from(b64, "base64")
    );
  });

  return {
    overlayPngPath,
    timerPattern: path.join(timerDir, "timer_%03d.png"),
    vidX: parsed.vidX,
    vidY: parsed.vidY,
    vidW: parsed.vidW,
    vidH: parsed.vidH,
    timerX: parsed.timerX,
    timerY: parsed.timerY,
  };
}

export async function renderKirvemyaReel({
  tweetId,
  captionText,
  videoUrl = null,
  videoPath = null,
  outputMp4Path,
  mirror = false,
  workDir = null,
  fetchImpl = fetch,
}) {
  const ownsWorkDir = !workDir;
  const activeWorkDir =
    workDir || fs.mkdtempSync(path.join(os.tmpdir(), `kirvemya-${tweetId}-`));
  fs.mkdirSync(activeWorkDir, { recursive: true });

  try {
    const rawVideoPath =
      videoPath && fs.existsSync(videoPath)
        ? videoPath
        : path.join(activeWorkDir, `raw_${tweetId}.mp4`);
    if (!videoPath || !fs.existsSync(videoPath)) {
      await downloadBinary(videoUrl, rawVideoPath, fetchImpl);
    }

    const probe = probeVideo(rawVideoPath);
    const effectiveDurationSec = mirror
      ? Math.max(1, probe.duration / 1.05)
      : probe.duration;
    const browserPath = findBrowserBinary();
    const layout = generateOverlayAndTimerFrames({
      browserPath,
      tweetText: captionText,
      srcWidth: probe.width,
      srcHeight: probe.height,
      durationSec: effectiveDurationSec,
      workDir: activeWorkDir,
    });

    const filterComplex = buildVideoFilterComplex(layout, { mirror });

    const args = [
      "-y",
      "-loglevel",
      "error",
      "-t",
      "90",
      "-i",
      rawVideoPath,
      "-i",
      layout.overlayPngPath,
      "-framerate",
      "1",
      "-i",
      layout.timerPattern,
      "-filter_complex",
      filterComplex,
      "-map",
      "[outv]",
    ];

    if (probe.hasAudio) {
      args.push("-map", "0:a:0");
      if (mirror) {
        args.push("-af", "atempo=1.05");
      }
      args.push("-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k");
    }

    fs.mkdirSync(path.dirname(outputMp4Path), { recursive: true });
    args.push(...buildFfmpegEncodeArgs(outputMp4Path));

    execFileSync("ffmpeg", args, { stdio: "inherit" });
    const stat = fs.statSync(outputMp4Path);

    return {
      outputMp4Path,
      durationSec: probe.duration,
      sizeBytes: stat.size,
    };
  } finally {
    if (ownsWorkDir) {
      fs.rmSync(activeWorkDir, { recursive: true, force: true });
    }
  }
}
