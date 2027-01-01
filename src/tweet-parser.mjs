import {
  extractInstagramShortcode,
  parseUserNoteIntent,
} from "./ig-source.mjs";

export function cleanTweetText(rawText) {
  return String(rawText || "")
    .replace(/https?:\/\/t\.co\/\S+/gi, "")
    .trim();
}

export function isTurkishText(rawText, langHint = "") {
  const text = cleanTweetText(rawText);
  if (!text) return false;
  if (String(langHint || "").toLowerCase() === "tr") return true;
  if (/[ğüşöçıİĞÜŞÖÇ]/.test(text)) return true;

  const trMatches =
    text.match(
      /\b(bir|bu|su|o|ve|ile|icin|gibi|ama|cok|daha|en|mi|mu|ne|nasil|neden|ben|sen|biz|siz|var|yok|olan|olunca|bizim|senin|onun|kendi|bak|abi|dayi|kral|amk|lan|ya|kanka|ektedir|seviyesi|tarihinin)\b/gi
    ) || [];
  return trMatches.length >= 2;
}

export function extractTweetUrlAndId(input) {
  const urlRegex =
    /https?:\/\/(?:www\.)?(?:x|twitter|fxtwitter|vxtwitter)\.com\/[^\s]+\/status\/(\d+)[^\s]*/i;
  const match = String(input || "").match(urlRegex);
  if (!match) return null;
  return {
    tweetUrl: match[0],
    tweetId: match[1],
  };
}

export function parseTelegramCommand(rawInput, msgMeta = {}) {
  const text = String(rawInput || "").trim();
  const hasTelegramVideo = Boolean(msgMeta?.telegramVideoFileId);

  if (!text && !hasTelegramVideo) return null;

  if (/^\/(start|yardim|help)\b/i.test(text)) {
    return { kind: "help" };
  }
  if (/^\/kuyruk\b/i.test(text)) {
    return { kind: "queue" };
  }
  if (/^\/durum\b/i.test(text)) {
    return { kind: "status" };
  }
  const setCapMatch = text.match(/^\/aciklama(?:\s+([\s\S]+))?$/i);
  if (setCapMatch) {
    return {
      kind: "set_caption",
      reelCaption: (setCapMatch[1] || "").trim(),
    };
  }

  const foundX = extractTweetUrlAndId(text);
  if (foundX) {
    const intent = parseUserNoteIntent(text.replace(foundX.tweetUrl, ""));
    const base = {
      kind: "post",
      immediate: intent.immediate,
      force: intent.force,
      tweetUrl: foundX.tweetUrl,
      tweetId: foundX.tweetId,
      customCaption: intent.customCaption,
      ...(intent.mirror ? { mirror: true } : {}),
    };
    if (intent.requireApproval || intent.tagAuthor || intent.explicitTagUsername) {
      return {
        ...base,
        sourceKind: "x",
        requireApproval: intent.requireApproval,
        tagAuthor: intent.tagAuthor,
        explicitTagUsername: intent.explicitTagUsername,
      };
    }
    return base;
  }

  const foundIg = extractInstagramShortcode(text);
  if (foundIg) {
    const intent = parseUserNoteIntent(text.replace(foundIg.igUrl, ""));
    return {
      kind: "post",
      sourceKind: "instagram",
      immediate: intent.immediate,
      force: intent.force,
      requireApproval: true,
      tagAuthor: intent.tagAuthor,
      explicitTagUsername: intent.explicitTagUsername,
      igUrl: foundIg.igUrl,
      shortcode: foundIg.shortcode,
      tweetUrl: foundIg.igUrl,
      tweetId: `ig_${foundIg.shortcode}`,
      customCaption: intent.customCaption,
      ...(intent.mirror ? { mirror: true } : {}),
    };
  }

  if (hasTelegramVideo) {
    const intent = parseUserNoteIntent(text);
    const uniqueSuffix =
      msgMeta.telegramFileUniqueId || msgMeta.telegramVideoFileId;
    return {
      kind: "post",
      sourceKind: "telegram_video",
      immediate: intent.immediate,
      force: intent.force,
      requireApproval: true,
      tagAuthor: intent.tagAuthor,
      explicitTagUsername: intent.explicitTagUsername,
      telegramVideoFileId: msgMeta.telegramVideoFileId,
      tweetUrl: `telegram://video/${uniqueSuffix}`,
      tweetId: `tg_${uniqueSuffix}`,
      customCaption: intent.customCaption,
      ...(intent.mirror ? { mirror: true } : {}),
    };
  }

  if (msgMeta?.replyToMessageId && text) {
    return {
      kind: "approval_reply",
      replyToMessageId: Number(msgMeta.replyToMessageId),
      customCaption: text,
    };
  }

  return null;
}

export async function fetchTweetMedia(tweetId, fetchImpl = fetch) {
  const id = String(tweetId).trim();
  const apiUrl = `https://api.fxtwitter.com/i/status/${id}`;
  const res = await fetchImpl(apiUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; KirvemyaBot/1.0)" },
  });
  if (!res.ok) {
    throw new Error(`Tweet verisi alınamadı (HTTP ${res.status})`);
  }
  const data = await res.json();
  const tweet = data?.tweet;
  if (!tweet) {
    throw new Error("Tweet bulunamadı veya gizli hesapta.");
  }

  const text = cleanTweetText(tweet.text);
  const videos = tweet?.media?.videos || [];
  const allMedia = tweet?.media?.all || [];
  let videoUrl = null;

  if (videos.length > 0) {
    const v = videos[0];
    const mp4Variants = (v.variants || [])
      .filter((x) => x.content_type === "video/mp4" && x.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    videoUrl = mp4Variants[0]?.url || v.url;
  } else {
    const vidItem = allMedia.find((m) => m.type === "video" || m.type === "gif");
    videoUrl = vidItem?.url || null;
  }

  if (!videoUrl) {
    throw new Error("Bu tweette indirilebilir bir video bulunamadı.");
  }

  return {
    id,
    text,
    ...(tweet.lang ? { lang: tweet.lang } : {}),
    videoUrl,
    author: tweet.author?.screen_name || "unknown",
  };
}
