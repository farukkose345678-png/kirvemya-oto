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

export function checkScheduledPostingSlot(
  now,
  postingHoursTR = [13, 18, 22],
  lastScheduledSlotKey = null
) {
  // Turkey is permanently UTC+3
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
  } catch {
    // Best-effort cleanup if release creation failed early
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
    postingHoursTR = [13, 18, 22],
    forceDrainOne = false,
    now = new Date(),
  } = config;

  const state = await deps.loadState({ gistId, githubToken });
  const activeIgToken = state.igAccessToken || igAccessToken || "";

  // 1. Weekly Instagram token refresh (every >7 days if token exists)
  if (activeIgToken) {
    const lastRefresh = state.igTokenRefreshedAt
      ? new Date(state.igTokenRefreshedAt).getTime()
      : 0;
    if (now.getTime() - lastRefresh > 7 * 24 * 3600 * 1000) {
      try {
        const refreshed = await deps.refreshInstagramToken(activeIgToken);
        state.igAccessToken = refreshed.access_token;
        state.igTokenRefreshedAt = now.toISOString();
      } catch (err) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `⚠️ Instagram token yenileme uyarısı: ${err.message}`,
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
          `• Reels açıklaması: ${state.reelCaption}`,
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
        state.queue.some((q) => q.tweetId === cmd.tweetId);

      if (alreadyDone && !cmd.force) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text:
            `⚠️ Bu video (${cmd.tweetId}) daha önce paylaşılmış veya zaten kuyrukta!\n` +
            `Yine de paylaşmak istersen başına /zorla ekleyip tekrar gönder.`,
        });
        continue;
      }

      const job = {
        tweetId: cmd.tweetId,
        tweetUrl: cmd.tweetUrl,
        customCaption: cmd.customCaption,
        addedAt: now.toISOString(),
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

  // Persist offset & queue updates right away before heavy video rendering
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
    if (slotKey) state.lastScheduledSlotKey = slotKey;
    jobsToRun.push(nextJob);
  }

  // 4. Execute render & publish jobs
  for (const job of jobsToRun) {
    try {
      const media = await deps.fetchTweetMedia(job.tweetId);
      const captionText =
        job.customCaption !== null && job.customCaption !== undefined
          ? job.customCaption
          : media.text;

      const outPath = path.join(
        os.tmpdir(),
        `kirvemya_${job.tweetId}_${Date.now()}.mp4`
      );
      const rendered = await deps.renderKirvemyaReel({
        tweetId: job.tweetId,
        captionText,
        videoUrl: media.videoUrl,
        outputMp4Path: outPath,
      });

      const currentIgToken = state.igAccessToken || igAccessToken;
      let igPermalink = null;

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
          igPermalink = published.permalink || `Media ID: ${published.mediaId}`;
        } finally {
          await deps.deleteEphemeralReleaseVideo({
            githubRepo,
            githubToken,
            tag,
          });
        }
      }

      // Send ready video + confirmation to Telegram
      const tgCaption = igPermalink
        ? `🎬 Instagram Reels olarak paylaşıldı! ✅\n🔗 ${igPermalink}`
        : `🎬 @Kirvemya 1080p Reels videon hazır! ✅\n📝 "${captionText}"`;

      await deps.sendTelegramVideo({
        botToken,
        chatId: allowedChatId,
        mp4Path: rendered.outputMp4Path,
        caption: tgCaption,
      });

      try {
        if (fs.existsSync(rendered.outputMp4Path)) {
          fs.unlinkSync(rendered.outputMp4Path);
        }
      } catch {
        // ignore temp cleanup errors
      }

      if (!state.postedIds.includes(job.tweetId)) {
        state.postedIds.push(job.tweetId);
      }
      await deps.saveState({ gistId, githubToken, state });
    } catch (err) {
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text: `❌ Video hazırlama/paylaşma hatası (${job.tweetId}): ${err.message}`,
      });
      await deps.saveState({ gistId, githubToken, state });
    }
  }
}

// CLI entrypoint for GitHub Actions
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const hoursRaw = process.env.POSTING_HOURS_TR || "13,18,22";
  const postingHoursTR = hoursRaw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => !Number.isNaN(n));

  runCycle({
    botToken: process.env.TELEGRAM_BOT_TOKEN,
    allowedChatId: process.env.ALLOWED_TELEGRAM_CHAT_ID,
    gistId: process.env.STATE_GIST_ID,
    githubToken: process.env.GH_PAT,
    githubRepo: process.env.GITHUB_REPOSITORY || "",
    igUserId: process.env.IG_USER_ID || "",
    igAccessToken: process.env.IG_ACCESS_TOKEN || "",
    postingHoursTR,
    forceDrainOne: process.env.FORCE_DRAIN_ONE === "true",
  }).catch((err) => {
    console.error("Kritik döngü hatası:", err);
    process.exit(1);
  });
}
