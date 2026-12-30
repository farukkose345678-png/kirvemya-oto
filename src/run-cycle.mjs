import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { parseTelegramCommand, fetchTweetMedia } from "./tweet-parser.mjs";
import { renderKirvemyaReel } from "./renderer.mjs";
import { loadState, saveState } from "./gist-state.mjs";
import {
  pollOwnerUpdates,
  sendTelegramMessage,
  sendTelegramVideo,
} from "./telegram.mjs";
import {
  publishReelToInstagram,
  refreshInstagramToken,
} from "./instagram.mjs";

function hashFingerprint(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest("hex").slice(0, 16);
}

export const DEFAULT_POSTING_HOURS_TR = [
  10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0,
];

export function checkScheduledPostingSlot(
  now,
  postingHoursTR = DEFAULT_POSTING_HOURS_TR,
  lastScheduledSlotKey = null
) {
  const trTime = new Date(now.getTime() + 3 * 3600 * 1000);
  const yyyy = trTime.getUTCFullYear();
  const mm = String(trTime.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(trTime.getUTCDate()).padStart(2, "0");
  const hour = trTime.getUTCHours();
  const minute = trTime.getUTCMinutes();

  if (!postingHoursTR.includes(hour)) return null;
  if (minute > 45) return null;

  const slotKey = `${yyyy}-${mm}-${dd}-${String(hour).padStart(2, "0")}`;
  if (slotKey === lastScheduledSlotKey) return null;
  return slotKey;
}

export async function uploadEphemeralReleaseVideo({
  githubRepo,
  githubToken,
  tag,
  mp4Path,
}) {
  const env = { ...process.env, GH_TOKEN: githubToken };
  execFileSync(
    "gh",
    [
      "release",
      "create",
      tag,
      mp4Path,
      "--repo",
      githubRepo,
      "--title",
      tag,
      "--notes",
      "Temporary media container for Instagram Graph API ingestion",
    ],
    { env, stdio: "inherit" }
  );
  const fileName = path.basename(mp4Path);
  return `https://github.com/${githubRepo}/releases/download/${tag}/${fileName}`;
}

export async function deleteEphemeralReleaseVideo({
  githubRepo,
  githubToken,
  tag,
}) {
  const env = { ...process.env, GH_TOKEN: githubToken };
  try {
    execFileSync(
      "gh",
      [
        "release",
        "delete",
        tag,
        "--repo",
        githubRepo,
        "--yes",
        "--cleanup-tag",
      ],
      { env, stdio: "inherit" }
    );
  } catch (err) {
    console.warn(`Geçici release silinirken uyarı (${tag}):`, err?.message || err);
  }
}

const defaultDeps = {
  loadState,
  saveState,
  pollOwnerUpdates,
  sendTelegramMessage,
  sendTelegramVideo,
  fetchTweetMedia,
  renderKirvemyaReel,
  uploadEphemeralReleaseVideo,
  deleteEphemeralReleaseVideo,
  publishReelToInstagram,
  refreshInstagramToken,
};

export async function runCycle(config, deps = defaultDeps) {
  const {
    botToken,
    allowedChatId,
    gistId,
    githubToken,
    githubRepo = "",
    igUserId = "",
    igAccessToken = "",
    postingHoursTR = DEFAULT_POSTING_HOURS_TR,
    forceDrainOne = false,
    now = new Date(),
  } = config;

  const state = await deps.loadState({ gistId, githubToken });

  // Detect new or rotated IG_ACCESS_TOKEN secret and seed without immediate <24h refresh
  if (igAccessToken) {
    const fp = hashFingerprint(igAccessToken);
    if (state.igSecretFingerprint !== fp) {
      state.igSecretFingerprint = fp;
      state.igAccessToken = igAccessToken;
      state.igTokenRefreshedAt = now.toISOString();
      state.igRefreshBackoffUntil = null;
    }
  }

  const activeIgToken = state.igAccessToken || igAccessToken || "";

  // 1. Weekly Instagram token refresh (with 24h backoff on errors so Telegram is never spammed)
  if (activeIgToken) {
    const lastRefresh = state.igTokenRefreshedAt
      ? new Date(state.igTokenRefreshedAt).getTime()
      : 0;
    const backoffUntil = state.igRefreshBackoffUntil
      ? new Date(state.igRefreshBackoffUntil).getTime()
      : 0;

    if (
      now.getTime() - lastRefresh > 7 * 24 * 3600 * 1000 &&
      now.getTime() >= backoffUntil
    ) {
      try {
        const refreshed = await deps.refreshInstagramToken(activeIgToken);
        state.igAccessToken = refreshed.access_token;
        state.igTokenRefreshedAt = now.toISOString();
        state.igRefreshBackoffUntil = null;
      } catch (err) {
        state.igRefreshBackoffUntil = new Date(
          now.getTime() + 24 * 3600 * 1000
        ).toISOString();
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `⚠️ Instagram token yenileme uyarısı (24 saat sonra tekrar denenecek): ${err.message}`,
        });
      }
    }
  }

  // 2. Poll incoming Telegram commands from owner
  const { nextOffset, messages } = await deps.pollOwnerUpdates({
    botToken,
    allowedChatId,
    offset: state.telegramOffset,
  });
  state.telegramOffset = nextOffset;

  const immediateJobs = [];

  for (const msg of messages) {
    const cmd = parseTelegramCommand(msg.text);
    if (!cmd) {
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          "Kanka geçerli bir X/Twitter video linki göremedim.\n\n" +
          "• Sıraya eklemek için: X linkini gönder (istersen alt satıra kendi başlığını yaz)\n" +
          "• Hemen hazırlayıp paylaşmak için: /hemen <x_linki>\n" +
          "• Kuyruğu görmek için: /kuyruk\n" +
          "• Durum için: /durum",
      });
      continue;
    }

    if (cmd.kind === "help") {
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          "🎬 @Kirvemya Bulut Otomasyonu Hazır!\n\n" +
          "• X video linki at → Kuyruğa ekler, saatinde otomatik paylaşır.\n" +
          "• Linkin alt satırına yazı yazarsan tweet başlığı olarak onu kullanır.\n" +
          "• /hemen <x_linki> → Beklemeden hemen üretir ve paylaşır.\n" +
          "• /kuyruk → Sırada bekleyen videoları gösterir.\n" +
          "• /aciklama <metin> → Reels açıklamasını günceller.\n" +
          "• /durum → Sistem durumunu gösterir.",
      });
      continue;
    }

    if (cmd.kind === "queue") {
      if (state.queue.length === 0) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: "📭 Kuyrukta bekleyen video yok.",
        });
      } else {
        const lines = state.queue.map(
          (item, idx) =>
            `${idx + 1}. ${item.tweetUrl}` +
            (item.customCaption ? ` ("${item.customCaption}")` : "")
        );
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `📋 Kuyruktaki Videolar (${state.queue.length}):\n` + lines.join("\n"),
        });
      }
      continue;
    }

    if (cmd.kind === "status") {
      const igMode = Boolean((state.igAccessToken || igAccessToken) && igUserId);
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          `📊 @Kirvemya Durum:\n` +
          `• Kuyrukta bekleyen: ${state.queue.length} video\n` +
          `• Toplam paylaşılan: ${state.postedIds.length} video\n` +
          `• Instagram Otomatik Reels: ${igMode ? "Aktif ✅" : "Henüz bağlanmadı (Telegram'a hazır MP4 atılır)"}\n` +
          `• Paylaşım saatleri (TR): ${postingHoursTR.map((h) => `${h}:00`).join(", ")}\n` +
          `• Reels açıklaması: ${state.reelCaption || "Posttaki metnin birebir aynısı (etiketsiz)"}`,
      });
      continue;
    }

    if (cmd.kind === "set_caption") {
      if (!cmd.reelCaption) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `Mevcut Reels açıklaması:\n${state.reelCaption}`,
        });
      } else {
        state.reelCaption = cmd.reelCaption;
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `✅ Reels açıklaması güncellendi:\n${state.reelCaption}`,
        });
      }
      continue;
    }

    if (cmd.kind === "post") {
      const alreadyDone =
        state.postedIds.includes(cmd.tweetId) ||
        state.queue.some((q) => q.tweetId === cmd.tweetId) ||
        immediateJobs.some((j) => j.tweetId === cmd.tweetId);

      if (alreadyDone && !cmd.force) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text:
            `⚠️ Bu video (${cmd.tweetId}) daha önce paylaşılmış veya zaten sırada!\n` +
            `Yine de paylaşmak istersen başına /zorla ekleyip tekrar gönder.`,
        });
        continue;
      }

      const job = {
        tweetId: cmd.tweetId,
        tweetUrl: cmd.tweetUrl,
        customCaption: cmd.customCaption,
        addedAt: now.toISOString(),
        retries: 0,
      };

      if (cmd.immediate) {
        immediateJobs.push(job);
      } else {
        state.queue.push(job);
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text:
            `✅ Kuyruğa eklendi! (Sıra: #${state.queue.length})\n` +
            (cmd.customCaption
              ? `📝 Özel başlık: "${cmd.customCaption}"\n`
              : "📝 Tweetin kendi yazısı kullanılacak.\n") +
            `Hemen paylaşılmasını istersen /hemen ile gönderebilirsin.`,
        });
      }
    }
  }

  await deps.saveState({ gistId, githubToken, state });

  // 3. Determine jobs to execute in this cycle
  const jobsToRun = [...immediateJobs];
  const slotKey = checkScheduledPostingSlot(
    now,
    postingHoursTR,
    state.lastScheduledSlotKey
  );

  if ((slotKey || forceDrainOne) && state.queue.length > 0 && jobsToRun.length === 0) {
    const nextJob = state.queue.shift();
    nextJob.fromQueue = true;
    if (slotKey) state.lastScheduledSlotKey = slotKey;
    jobsToRun.push(nextJob);
  }

  // 4. Execute render & publish jobs
  for (const job of jobsToRun) {
    const outPath = path.join(
      os.tmpdir(),
      `kirvemya_${job.tweetId}_${Date.now()}.mp4`
    );
    let igPublishedOk = false;
    let igPermalink = null;

    try {
      const media = await deps.fetchTweetMedia(job.tweetId);
      const captionText =
        job.customCaption !== null && job.customCaption !== undefined
          ? job.customCaption
          : media.text;

      const rendered = await deps.renderKirvemyaReel({
        tweetId: job.tweetId,
        captionText,
        videoUrl: media.videoUrl,
        outputMp4Path: outPath,
      });

      const currentIgToken = state.igAccessToken || igAccessToken;

      if (currentIgToken && igUserId && githubRepo) {
        const tag = `temp-reel-${job.tweetId}-${crypto.randomBytes(3).toString("hex")}`;
        try {
          const publicVideoUrl = await deps.uploadEphemeralReleaseVideo({
            githubRepo,
            githubToken,
            tag,
            mp4Path: rendered.outputMp4Path,
          });
          const published = await deps.publishReelToInstagram({
            igUserId,
            accessToken: currentIgToken,
            videoUrl: publicVideoUrl,
            caption: state.reelCaption || captionText,
          });
          igPublishedOk = true;
          igPermalink = published.permalink || `Media ID: ${published.mediaId}`;

          // Record postedIds IMMEDIATELY after IG publish so a later Telegram hiccup never double-posts on IG
          if (!state.postedIds.includes(job.tweetId)) {
            state.postedIds.push(job.tweetId);
          }
          await deps.saveState({ gistId, githubToken, state });
        } finally {
          await deps.deleteEphemeralReleaseVideo({
            githubRepo,
            githubToken,
            tag,
          });
        }
      }

      const tgCaption = igPermalink
        ? `🎬 Instagram Reels olarak paylaşıldı! ✅\n🔗 ${igPermalink}`
        : `🎬 @Kirvemya 1080p Reels videon hazır! ✅\n📝 "${captionText}"`;

      try {
        await deps.sendTelegramVideo({
          botToken,
          chatId: allowedChatId,
          mp4Path: rendered.outputMp4Path,
          caption: tgCaption,
        });
      } catch (tgVidErr) {
        if (igPublishedOk) {
          await deps.sendTelegramMessage({
            botToken,
            chatId: allowedChatId,
            text: `${tgCaption}\n(Not: Video önizlemesi Telegram'a yüklenemedi: ${tgVidErr.message})`,
          });
        } else {
          throw tgVidErr;
        }
      }

      if (!state.postedIds.includes(job.tweetId)) {
        state.postedIds.push(job.tweetId);
      }
      await deps.saveState({ gistId, githubToken, state });
    } catch (err) {
      // Re-queue once if a scheduled queue job hit a transient download/API error before IG publish
      if (job.fromQueue && !igPublishedOk && (job.retries || 0) < 1) {
        state.queue.unshift({ ...job, retries: (job.retries || 0) + 1 });
      }
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text: `❌ Video hazırlama/paylaşma hatası (${job.tweetId}): ${err.message}`,
      });
      await deps.saveState({ gistId, githubToken, state });
    } finally {
      try {
        if (fs.existsSync(outPath)) {
          fs.unlinkSync(outPath);
        }
      } catch {
        // ignore cleanup error
      }
    }
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const hoursRaw =
    process.env.POSTING_HOURS_TR || DEFAULT_POSTING_HOURS_TR.join(",");
  const postingHoursTR = hoursRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .map((s) => Number(s))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 23);

  runCycle({
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    allowedChatId: process.env.ALLOWED_TELEGRAM_CHAT_ID,
    gistId: process.env.STATE_GIST_ID,
    githubToken: process.env.GH_PAT,
    githubRepo: process.env.GITHUB_REPOSITORY || "",
    igUserId: process.env.IG_USER_ID || "",
    igAccessToken: process.env.IG_ACCESS_TOKEN || "",
    postingHoursTR:
      postingHoursTR.length > 0 ? postingHoursTR : DEFAULT_POSTING_HOURS_TR,
    forceDrainOne: process.env.FORCE_DRAIN_ONE === "true",
  }).catch((err) => {
    console.error("Kritik döngü hatası:", err);
    process.exit(1);
  });
}
