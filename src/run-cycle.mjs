import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // ignore
}

import {
  parseTelegramCommand,
  fetchTweetMedia,
  isTurkishText,
} from "./tweet-parser.mjs";
import {
  fetchInstagramReelMedia,
  parseUserNoteIntent,
  sanitizeIgUsername,
} from "./ig-source.mjs";
import {
  generateKirvemyaCaptions,
  translateTweetToTurkish,
} from "./gemini-captioner.mjs";
import { renderKirvemyaReel, downloadBinary } from "./renderer.mjs";
import {
  loadState,
  saveState,
  loadInboxUpdates,
  clearInboxFiles,
} from "./gist-state.mjs";
import {
  pollOwnerUpdates,
  parseTelegramUpdateObject,
  sendTelegramMessage,
  sendTelegramVideo,
  answerTelegramCallbackQuery,
  downloadTelegramFile,
} from "./telegram.mjs";
import {
  publishReelToInstagram,
  refreshInstagramToken,
  buildInstagramReelCaption,
} from "./instagram.mjs";

function hashFingerprint(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest("hex").slice(0, 16);
}

export const DEFAULT_POSTING_HOURS_TR = [11, 15, 18, 20, 22];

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

function buildApprovalMessageAndKeyboard({
  approvalId,
  options,
  tagUsername,
  tagRequestedButMissing,
  immediate,
}) {
  const lines = [
    `🎬 Onay Bekliyor ${immediate ? "(Onaylanınca HEMEN paylaşılacak)" : "(Onaylanınca saatlik kuyruğa girecek)"}`,
  ];

  if (tagUsername) {
    lines.push(`👤 Etiketlenecek Hesap: @${tagUsername}`);
  } else if (tagRequestedButMissing) {
    lines.push(
      `⚠️ Hesap adı otomatik okunamadı (bu mesaja "@kullaniciadi etiketle" diye yanıt verebilirsin)`
    );
  }

  lines.push("");
  if (options.length === 1) {
    lines.push(`📝 Başlık:\n${options[0]}`);
  } else if (options.length > 1) {
    const emojis = ["1️⃣", "2️⃣", "3️⃣"];
    options.forEach((opt, idx) => {
      lines.push(`${emojis[idx] || `${idx + 1}.`} ${opt}`);
    });
  } else {
    lines.push(
      "📝 Başlık üretilemedi. Kendi başlığını yazmak için bu mesaja yanıt (reply) gönder."
    );
  }

  lines.push("");
  lines.push("💡 Kendi cümleni yazmak istersen bu mesaja yanıt (reply) verebilirsin.");

  let inline_keyboard;
  if (options.length === 1) {
    inline_keyboard = [
      [
        { text: "✅ Onayla", callback_data: `ap:${approvalId}:0` },
        { text: "🪞 Aynala & Onayla", callback_data: `ap:${approvalId}:m0` },
      ],
      [{ text: "❌ Reddet", callback_data: `ap:${approvalId}:reject` }],
    ];
  } else if (options.length > 1) {
    inline_keyboard = [
      options.map((_, idx) => ({
        text: `✅ ${idx + 1}`,
        callback_data: `ap:${approvalId}:${idx}`,
      })),
      options.map((_, idx) => ({
        text: `🪞 ${idx + 1}`,
        callback_data: `ap:${approvalId}:m${idx}`,
      })),
      [{ text: "❌ Reddet", callback_data: `ap:${approvalId}:reject` }],
    ];
  } else {
    inline_keyboard = [
      [{ text: "❌ Reddet", callback_data: `ap:${approvalId}:reject` }],
    ];
  }

  return {
    previewCaption: lines.join("\n"),
    replyMarkup: { inline_keyboard },
  };
}

const defaultDeps = {
  loadState,
  saveState,
  loadInboxUpdates,
  clearInboxFiles,
  pollOwnerUpdates,
  sendTelegramMessage,
  sendTelegramVideo,
  answerTelegramCallbackQuery,
  downloadTelegramFile,
  fetchTweetMedia,
  fetchInstagramReelMedia,
  generateKirvemyaCaptions,
  translateTweetToTurkish,
  renderKirvemyaReel,
  downloadBinary,
  uploadEphemeralReleaseVideo,
  deleteEphemeralReleaseVideo,
  publishReelToInstagram,
  refreshInstagramToken,
};

export async function runCycle(config, customDeps = defaultDeps) {
  const mockedStateOnly =
    customDeps !== defaultDeps &&
    Boolean(customDeps?.loadState) &&
    !customDeps?.loadInboxUpdates;
  const deps = {
    ...defaultDeps,
    ...(mockedStateOnly
      ? {
          loadInboxUpdates: async () => [],
          clearInboxFiles: async () => {},
        }
      : {}),
    ...customDeps,
  };
  const {
    botToken,
    allowedChatId,
    gistId,
    githubToken,
    githubRepo = "",
    igUserId = "",
    igAccessToken = "",
    geminiApiKey = "",
    postingHoursTR = DEFAULT_POSTING_HOURS_TR,
    forceDrainOne = false,
    requireApprovalForAll = true,
    now = new Date(),
  } = config;

  const state = await deps.loadState({ gistId, githubToken });
  state.pendingApprovals = Array.isArray(state.pendingApprovals)
    ? state.pendingApprovals
    : [];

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

  // 1. Weekly Instagram token refresh (skipped automatically for permanent EAA Unified Login tokens)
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

  // 2. Drain instant webhook Gist inbox + fallback pollOwnerUpdates
  const inboxItems = await deps.loadInboxUpdates({ gistId, githubToken });
  const inboxMessages = [];
  const inboxCallbacks = [];
  for (const item of inboxItems) {
    if (item.updateId < state.telegramOffset) continue;
    state.telegramOffset = Math.max(state.telegramOffset, item.updateId + 1);
    if (!item.update) continue;
    const parsed = parseTelegramUpdateObject(item.update, allowedChatId);
    if (parsed.message) inboxMessages.push(parsed.message);
    if (parsed.callback) inboxCallbacks.push(parsed.callback);
  }

  let polled = { nextOffset: state.telegramOffset, messages: [], callbacks: [] };
  try {
    polled = await deps.pollOwnerUpdates({
      botToken,
      allowedChatId,
      offset: state.telegramOffset,
    });
  } catch (pollErr) {
    console.warn(
      "pollOwnerUpdates yedek sorgu uyarısı (inbox devam ediyor):",
      pollErr?.message || pollErr
    );
  }
  state.telegramOffset = Math.max(state.telegramOffset, polled.nextOffset || 0);
  const messages = [...inboxMessages, ...(polled.messages || [])];
  const callbacks = [...inboxCallbacks, ...(polled.callbacks || [])];

  const immediateJobs = [];

  const enqueueApprovedPending = async (
    pending,
    chosenCaption,
    overrideImmediate = false,
    overrideTag = undefined,
    overrideMirror = undefined
  ) => {
    const finalTag = overrideTag !== undefined ? overrideTag : pending.tagUsername || null;
    const isImmediate = Boolean(pending.immediate || overrideImmediate);
    const isMirror = Boolean(
      overrideMirror !== undefined ? overrideMirror : pending.mirror
    );
    const job = {
      tweetId: pending.sourceId,
      tweetUrl: pending.sourceUrl,
      sourceKind: pending.sourceKind,
      telegramFileId: pending.telegramFileId || null,
      videoUrl: pending.videoUrl || null,
      customCaption: chosenCaption,
      tagUsername: finalTag,
      ...(isMirror ? { mirror: true } : {}),
      addedAt: now.toISOString(),
      retries: 0,
    };

    if (isImmediate) {
      immediateJobs.push(job);
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          `⏳ Onaylandı${isMirror ? " (🪞 Aynalı Mod)" : ""}! Şimdi hazırlanıp paylaşılıyor...\n📝 "${chosenCaption}"` +
          (finalTag ? `\n👤 Etiket: @${finalTag}` : ""),
      });
    } else {
      state.queue.push(job);
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          `✅ Onaylandı${isMirror ? " (🪞 Aynalı Mod)" : ""} ve kuyruğa eklendi! (Sıra: #${state.queue.length})\n📝 "${chosenCaption}"` +
          (finalTag ? `\n👤 Etiket: @${finalTag}` : ""),
      });
    }
  };

  // 2a. Process inline button callbacks (Onay 1/2/3, Aynala m0/m1/m2, or Reddet)
  for (const cb of callbacks) {
    const m = String(cb.data || "").match(/^ap:([A-Za-z0-9_-]+):(reject|m?\d+)$/);
    if (!m) continue;
    const [, approvalId, choice] = m;
    const idx = state.pendingApprovals.findIndex(
      (p) => p.approvalId === approvalId
    );
    if (idx === -1) {
      await deps
        .answerTelegramCallbackQuery({
          botToken,
          callbackQueryId: cb.callbackQueryId,
          text: "Bu onay zaten işlendi.",
        })
        .catch(() => {});
      continue;
    }

    const [pending] = state.pendingApprovals.splice(idx, 1);
    if (choice === "reject") {
      await deps
        .answerTelegramCallbackQuery({
          botToken,
          callbackQueryId: cb.callbackQueryId,
          text: "İptal edildi ❌",
        })
        .catch(() => {});
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text: "❌ Video reddedildi, paylaşılmayacak.",
      });
      continue;
    }

    const isMirrorChoice = choice.startsWith("m");
    const optIdx = Number(isMirrorChoice ? choice.slice(1) : choice);
    const chosenCaption = pending.options?.[optIdx] ?? pending.options?.[0] ?? "";
    await deps
      .answerTelegramCallbackQuery({
        botToken,
        callbackQueryId: cb.callbackQueryId,
        text: isMirrorChoice ? "Aynalanıp onaylandı 🪞✅" : "Onaylandı ✅",
      })
      .catch(() => {});
    await enqueueApprovedPending(
      pending,
      chosenCaption,
      false,
      undefined,
      isMirrorChoice || Boolean(pending.mirror)
    );
  }

  // 2b. Process incoming text/video messages
  for (const msg of messages) {
    const cmd = parseTelegramCommand(msg.text, {
      telegramVideoFileId: msg.telegramVideoFileId,
      telegramFileUniqueId: msg.telegramFileUniqueId,
      replyToMessageId: msg.replyToMessageId,
    });

    if (!cmd) {
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          "Kanka geçerli bir X/Instagram video linki veya MP4 video göremedim.\n\n" +
          "• X veya Instagram Reels linki at (veya direkt videoyu ilet)\n" +
          "• Influencer'ı etiketlemek için alt satıra: etiketle\n" +
          "• Hemen paylaşmak için: /hemen <link>\n" +
          "• Kuyruk için: /kuyruk | Durum için: /durum",
      });
      continue;
    }

    if (cmd.kind === "approval_reply") {
      const idx = state.pendingApprovals.findIndex(
        (p) => Number(p.previewMessageId) === Number(cmd.replyToMessageId)
      );
      if (idx === -1) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: "⚠️ Yanıtladığın onay kartı zaten tamamlanmış veya bulunamadı.",
        });
        continue;
      }
      const [pending] = state.pendingApprovals.splice(idx, 1);
      if (/^\/?(?:iptal|red|reddet)$/i.test(cmd.customCaption.trim())) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: "❌ Video reddedildi, paylaşılmayacak.",
        });
        continue;
      }
      const replyIntent = parseUserNoteIntent(cmd.customCaption);
      const chosenCaption =
        replyIntent.customCaption || pending.options?.[0] || "";
      const nextTag =
        replyIntent.explicitTagUsername ||
        (replyIntent.tagAuthor
          ? pending.authorUsername || pending.tagUsername
          : pending.tagUsername);
      await enqueueApprovedPending(
        pending,
        chosenCaption,
        replyIntent.immediate,
        nextTag,
        Boolean(replyIntent.mirror || pending.mirror)
      );
      continue;
    }

    if (cmd.kind === "help") {
      await deps.sendTelegramMessage({
        botToken,
        chatId: allowedChatId,
        text:
          "🎬 @Kirvemya Bulut Otomasyonu Hazır!\n\n" +
          "• X video linki at → Kuyruğa ekler, her saat başı (10:00–00:00) otomatik paylaşır.\n" +
          "• Instagram Reels linki veya direkt MP4 video at → @kirvemya dilinde 3 başlık önerir ve Onay/Red sorar.\n" +
          "• Alt satıra 'etiketle' yazarsan video sahibini Instagram'da otomatik etiketler.\n" +
          "• /hemen <link> → Saat beklemeden hemen paylaşır.\n" +
          "• /kuyruk → Bekleyen videoları gösterir.\n" +
          "• /durum → Sistem durumunu gösterir.",
      });
      continue;
    }

    if (cmd.kind === "queue") {
      if (state.queue.length === 0 && state.pendingApprovals.length === 0) {
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: "📭 Kuyrukta veya onay bekleyen video yok.",
        });
      } else {
        const lines = [];
        if (state.queue.length > 0) {
          lines.push(`📋 Kuyruktaki Videolar (${state.queue.length}):`);
          state.queue.forEach((item, idx) => {
            lines.push(
              `${idx + 1}. ${item.tweetUrl}` +
                (item.customCaption ? ` ("${item.customCaption}")` : "") +
                (item.tagUsername ? ` [@${item.tagUsername}]` : "")
            );
          });
        }
        if (state.pendingApprovals.length > 0) {
          lines.push(`\n⏳ Onay Bekleyenler: ${state.pendingApprovals.length} video`);
        }
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: lines.join("\n"),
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
          `• Onay bekleyen: ${state.pendingApprovals.length} video\n` +
          `• Toplam paylaşılan: ${state.postedIds.length} video\n` +
          `• Instagram Otomatik Reels: ${igMode ? "Aktif ✅" : "Henüz bağlanmadı"}\n` +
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
          text: `Mevcut Reels açıklaması:\n${state.reelCaption || "Posttaki metnin birebir aynısı"}`,
        });
      } else {
        state.reelCaption =
          cmd.reelCaption.toLowerCase() === "sifirla" ? "" : cmd.reelCaption;
        await deps.sendTelegramMessage({
          botToken,
          chatId: allowedChatId,
          text: `✅ Reels açıklaması güncellendi:\n${state.reelCaption || "Posttaki metnin birebir aynısı"}`,
        });
      }
      continue;
    }

    if (cmd.kind === "post") {
      const needsApproval = Boolean(cmd.requireApproval || requireApprovalForAll);

      // If user re-sends a link while an older unapproved preview card exists, replace the old pending card cleanly!
      if (state.pendingApprovals.some((p) => p.sourceId === cmd.tweetId)) {
        state.pendingApprovals = state.pendingApprovals.filter(
          (p) => p.sourceId !== cmd.tweetId
        );
      }

      const inActivePipeline =
        state.queue.some((q) => q.tweetId === cmd.tweetId) ||
        immediateJobs.some((j) => j.tweetId === cmd.tweetId);
      const alreadyDone =
        inActivePipeline ||
        (!needsApproval && state.postedIds.includes(cmd.tweetId));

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

      if (needsApproval) {
        const stageRawPath = path.join(
          os.tmpdir(),
          `kirvemya_stage_${cmd.tweetId}_${Date.now()}.mp4`
        );
        try {
          let authorUsername = null;
          let videoUrl = null;
          let defaultTurkishXCaption = null;
          let foreignReferenceContext = "";

          if (cmd.sourceKind === "instagram") {
            const igMedia = await deps.fetchInstagramReelMedia(cmd.shortcode);
            authorUsername = igMedia.authorUsername;
            videoUrl = igMedia.videoUrl;
            await deps.downloadBinary(videoUrl, stageRawPath);
          } else if (cmd.sourceKind === "telegram_video") {
            await deps.downloadTelegramFile({
              botToken,
              fileId: cmd.telegramVideoFileId,
              destPath: stageRawPath,
            });
          } else {
            const xMedia = await deps.fetchTweetMedia(cmd.tweetId);
            authorUsername = sanitizeIgUsername(xMedia.author);
            videoUrl = xMedia.videoUrl;
            if (isTurkishText(xMedia.text, xMedia.lang)) {
              defaultTurkishXCaption = xMedia.text;
            } else {
              foreignReferenceContext = xMedia.text || "";
            }
            await deps.downloadBinary(videoUrl, stageRawPath);
          }

          const tagUsername =
            cmd.explicitTagUsername ||
            (cmd.tagAuthor ? sanitizeIgUsername(authorUsername) : null);

          let options = [];
          if (cmd.customCaption) {
            options = [cmd.customCaption];
          } else if (defaultTurkishXCaption) {
            options = [defaultTurkishXCaption];
          } else if (foreignReferenceContext && geminiApiKey) {
            const faithfulTr = await deps.translateTweetToTurkish({
              text: foreignReferenceContext,
              apiKey: geminiApiKey,
            });
            options = [faithfulTr];
          } else if (geminiApiKey) {
            options = await deps.generateKirvemyaCaptions({
              mp4Path: stageRawPath,
              apiKey: geminiApiKey,
            });
          }

          const approvalId = crypto.randomBytes(4).toString("hex");
          const { previewCaption, replyMarkup } = buildApprovalMessageAndKeyboard({
            approvalId,
            options,
            tagUsername,
            tagRequestedButMissing: Boolean(cmd.tagAuthor && !tagUsername),
            immediate: Boolean(cmd.immediate),
          });

          const sent = await deps.sendTelegramVideo({
            botToken,
            chatId: allowedChatId,
            mp4Path: stageRawPath,
            caption: previewCaption,
            replyMarkup,
          });

          state.pendingApprovals.push({
            approvalId,
            sourceId: cmd.tweetId,
            sourceUrl: cmd.tweetUrl,
            sourceKind: cmd.sourceKind || "instagram",
            telegramFileId:
              sent?.videoFileId || cmd.telegramVideoFileId || null,
            videoUrl,
            authorUsername: sanitizeIgUsername(authorUsername),
            options,
            tagUsername,
            immediate: Boolean(cmd.immediate),
            ...(cmd.mirror ? { mirror: true } : {}),
            previewMessageId: sent?.messageId || null,
            createdAt: now.toISOString(),
          });
        } catch (err) {
          await deps.sendTelegramMessage({
            botToken,
            chatId: allowedChatId,
            text: `❌ Video önizlemesi hazırlanamadı (${cmd.tweetId}): ${err.message}`,
          });
        } finally {
          try {
            if (fs.existsSync(stageRawPath)) fs.unlinkSync(stageRawPath);
          } catch {
            // ignore
          }
        }
        continue;
      }

      const job = {
        tweetId: cmd.tweetId,
        tweetUrl: cmd.tweetUrl,
        sourceKind: cmd.sourceKind || "x",
        customCaption: cmd.customCaption,
        tagAuthor: Boolean(cmd.tagAuthor),
        explicitTagUsername: cmd.explicitTagUsername || null,
        ...(cmd.mirror ? { mirror: true } : {}),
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
  if (inboxItems.length > 0) {
    await deps.clearInboxFiles({
      gistId,
      githubToken,
      filenames: inboxItems.map((i) => i.filename),
    });
  }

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
    const localInputPath = path.join(
      os.tmpdir(),
      `kirvemya_src_${job.tweetId}_${Date.now()}.mp4`
    );
    let igPublishedOk = false;
    let igPermalink = null;

    try {
      let captionText = job.customCaption;
      let renderVideoUrl = job.videoUrl || null;
      let renderVideoPath = null;
      let effectiveTagUsername =
        job.tagUsername || job.explicitTagUsername || null;

      if (job.telegramFileId) {
        await deps.downloadTelegramFile({
          botToken,
          fileId: job.telegramFileId,
          destPath: localInputPath,
        });
        renderVideoPath = localInputPath;
      } else if (job.sourceKind === "instagram" && renderVideoUrl) {
        // already have direct videoUrl
      } else {
        const media = await deps.fetchTweetMedia(job.tweetId);
        renderVideoUrl = media.videoUrl;
        if (captionText === null || captionText === undefined) {
          captionText = media.text;
        }
        if (!effectiveTagUsername && job.tagAuthor) {
          effectiveTagUsername = sanitizeIgUsername(media.author);
        }
      }

      captionText = captionText ?? "";

      const rendered = await deps.renderKirvemyaReel({
        tweetId: job.tweetId,
        captionText,
        videoUrl: renderVideoUrl,
        videoPath: renderVideoPath,
        outputMp4Path: outPath,
        mirror: Boolean(job.mirror),
      });

      const currentIgToken = state.igAccessToken || igAccessToken;
      const baseReelCaption = state.reelCaption || captionText;
      const finalIgCaption = buildInstagramReelCaption(
        baseReelCaption,
        effectiveTagUsername
      );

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
            caption: finalIgCaption,
            tagUsername: effectiveTagUsername,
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
        ? `🎬 Instagram Reels olarak paylaşıldı! ✅\n🔗 ${igPermalink}` +
          (effectiveTagUsername ? `\n👤 Etiketlendi: @${effectiveTagUsername}` : "")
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
      for (const p of [outPath, localInputPath]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch {
          // ignore cleanup error
        }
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
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    postingHoursTR:
      postingHoursTR.length > 0 ? postingHoursTR : DEFAULT_POSTING_HOURS_TR,
    forceDrainOne: process.env.FORCE_DRAIN_ONE === "true",
  }).catch((err) => {
    console.error("Kritik döngü hatası:", err);
    process.exit(1);
  });
}
