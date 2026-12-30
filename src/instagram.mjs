import { sanitizeIgUsername } from "./ig-source.mjs";

const IG_GRAPH_BASE = "https://graph.instagram.com/v21.0";
const FB_GRAPH_BASE = "https://graph.facebook.com/v21.0";

function isUnifiedFacebookToken(accessToken) {
  return String(accessToken || "").trim().startsWith("EAA");
}

function resolveGraphApiBase(accessToken) {
  return isUnifiedFacebookToken(accessToken) ? FB_GRAPH_BASE : IG_GRAPH_BASE;
}

export function buildInstagramReelCaption(captionText, tagUsername = null) {
  const base = String(captionText || "").trim();
  const cleanTag = sanitizeIgUsername(tagUsername);
  if (!cleanTag) return base;
  const escaped = cleanTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`@${escaped}(?![A-Za-z0-9._])`, "i").test(base)) {
    return base;
  }
  return base ? `${base}\n\n@${cleanTag}` : `@${cleanTag}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function publishReelToInstagram({
  igUserId,
  accessToken,
  videoUrl,
  caption = "",
  tagUsername = null,
  fetchImpl = fetch,
  pollIntervalMs = 5000,
  maxWaitMs = 150000,
}) {
  const apiBase = resolveGraphApiBase(accessToken);
  const safeCaption = String(caption || "").slice(0, 2200);
  const cleanTag = sanitizeIgUsername(tagUsername);

  const buildCreateParams = (includeUserTags) => {
    const p = new URLSearchParams({
      media_type: "REELS",
      video_url: videoUrl,
      caption: safeCaption,
      share_to_feed: "true",
      access_token: accessToken,
    });
    if (includeUserTags && cleanTag) {
      p.set(
        "user_tags",
        JSON.stringify([{ username: cleanTag, x: 0.5, y: 0.5 }])
      );
    }
    return p;
  };

  let createRes = await fetchImpl(`${apiBase}/${igUserId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: buildCreateParams(Boolean(cleanTag)).toString(),
  });
  let createData = await createRes.json();

  // Fallback without user_tags if target influencer blocks photo/video tagging in privacy settings
  if ((!createRes.ok || !createData?.id) && cleanTag) {
    createRes = await fetchImpl(`${apiBase}/${igUserId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: buildCreateParams(false).toString(),
    });
    createData = await createRes.json();
  }

  if (!createRes.ok || !createData?.id) {
    throw new Error(
      `Instagram container oluşturulamadı: ${JSON.stringify(createData)}`
    );
  }
  const containerId = createData.id;

  const deadline = Date.now() + maxWaitMs;
  let ready = false;
  while (Date.now() <= deadline) {
    const statusRes = await fetchImpl(
      `${apiBase}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`
    );

    if (statusRes.status >= 500) {
      if (Date.now() + pollIntervalMs > deadline) break;
      await sleep(pollIntervalMs);
      continue;
    }

    let statusData;
    try {
      statusData = await statusRes.json();
    } catch {
      throw new Error(`Instagram durum yanıtı okunamadı (HTTP ${statusRes.status})`);
    }

    if (statusRes.ok === false && statusRes.status >= 400 && statusRes.status < 500) {
      throw new Error(
        `Instagram durum sorgusu reddedildi (HTTP ${statusRes.status}): ${JSON.stringify(statusData)}`
      );
    }

    const code = statusData?.status_code;
    if (code === "FINISHED") {
      ready = true;
      break;
    }
    if (code === "ERROR" || code === "EXPIRED") {
      throw new Error(
        `Instagram video işleme hatası (${code}): ${statusData?.status || "Bilinmeyen hata"}`
      );
    }
    if (Date.now() + pollIntervalMs > deadline) break;
    await sleep(pollIntervalMs);
  }

  if (!ready) {
    throw new Error("Instagram video işleme süresi zaman aşımına uğradı.");
  }

  const pubParams = new URLSearchParams({
    creation_id: containerId,
    access_token: accessToken,
  });
  const pubRes = await fetchImpl(`${apiBase}/${igUserId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: pubParams.toString(),
  });
  const pubData = await pubRes.json();
  if (!pubRes.ok || !pubData?.id) {
    throw new Error(
      `Instagram Reels yayınlanamadı: ${JSON.stringify(pubData)}`
    );
  }

  let permalink = null;
  try {
    const linkRes = await fetchImpl(
      `${apiBase}/${pubData.id}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`
    );
    if (linkRes.ok) {
      const linkData = await linkRes.json();
      permalink = linkData?.permalink || null;
    }
  } catch {
    permalink = null;
  }

  return {
    containerId,
    mediaId: pubData.id,
    permalink,
  };
}

export async function refreshInstagramToken(accessToken, fetchImpl = fetch) {
  if (isUnifiedFacebookToken(accessToken)) {
    return {
      access_token: accessToken,
      expires_in: 0,
    };
  }
  const url =
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` +
    `&access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetchImpl(url);
  const data = await res.json();
  if (!res.ok || !data?.access_token) {
    throw new Error(`Instagram token yenilenemedi: ${JSON.stringify(data)}`);
  }
  return {
    access_token: data.access_token,
    expires_in: Number(data.expires_in || 0),
  };
}
