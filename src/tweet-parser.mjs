export function cleanTweetText(rawText) {
  return String(rawText || "")
    .replace(/https?:\/\/t\.co\/\S+/gi, "")
    .trim();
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

export function parseTelegramCommand(rawInput) {
  const text = String(rawInput || "").trim();
  if (!text) return null;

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

  const found = extractTweetUrlAndId(text);
  if (!found) return null;

  let remainder = text.replace(found.tweetUrl, "");
  let immediate = false;
  let force = false;

  if (/(?:^|\s)\/hemen(?=\s|$)/i.test(remainder)) {
    immediate = true;
    remainder = remainder.replace(/(?:^|\s)\/hemen(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)\/zorla(?=\s|$)/i.test(remainder)) {
    force = true;
    remainder = remainder.replace(/(?:^|\s)\/zorla(?=\s|$)/gi, " ");
  }

  const customCaption = remainder.trim() || null;

  return {
    kind: "post",
    immediate,
    force,
    tweetUrl: found.tweetUrl,
    tweetId: found.tweetId,
    customCaption,
  };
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
    videoUrl,
    author: tweet.author?.screen_name || "unknown",
  };
}
