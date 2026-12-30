export function sanitizeIgUsername(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^@+/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(cleaned) ? cleaned : null;
}

export function extractInstagramShortcode(input) {
  const regex =
    /https?:\/\/(?:www\.)?(?:instagram|kkinstagram|ddinstagram)\.com\/(?:(?!reel\/|reels\/|p\/|tv\/)[A-Za-z0-9_.]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)[^\s]*/i;
  const match = String(input || "").match(regex);
  if (!match) return null;
  return {
    igUrl: match[0],
    shortcode: match[1],
  };
}

export function parseUserNoteIntent(rawNote) {
  let rem = String(rawNote || "");
  let immediate = false;
  let force = false;
  let requireApproval = false;
  let tagAuthor = false;
  let explicitTagUsername = null;

  if (/(?:^|\s)\/hemen(?=\s|$)/i.test(rem)) {
    immediate = true;
    rem = rem.replace(/(?:^|\s)\/hemen(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)\/zorla(?=\s|$)/i.test(rem)) {
    force = true;
    rem = rem.replace(/(?:^|\s)\/zorla(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)\/onay(?=\s|$)/i.test(rem)) {
    requireApproval = true;
    rem = rem.replace(/(?:^|\s)\/onay(?=\s|$)/gi, " ");
  }

  // "@username etiketle" or "(@username'i etiketle)"
  rem = rem.replace(
    /\(?@([A-Za-z0-9._]{1,30})(?:['’]?[ıiuü])?\s+etiketle[.!,]*\)?/gi,
    (_, uname) => {
      tagAuthor = true;
      explicitTagUsername = sanitizeIgUsername(uname);
      return " ";
    }
  );

  // "etiketle @username" or "/etiketle @username"
  rem = rem.replace(
    /\(?\/?etiketle\s+@([A-Za-z0-9._]{1,30})[.!,]*\)?/gi,
    (_, uname) => {
      tagAuthor = true;
      explicitTagUsername = sanitizeIgUsername(uname);
      return " ";
    }
  );

  // "(hesabı etiketle)", "influencerı etiketle", "etiketle", "/etiketle"
  rem = rem.replace(
    /(?:^|[\s,])\(?(?:(?:hesab[ıi]|influencer['’]?[ıi]|sayfay[ıi]|kişiyi|kisiyi|sahibini)\s+)?\/?etiketle[.!,]*\)?(?=\s|$|[.,!])/gi,
    () => {
      tagAuthor = true;
      return " ";
    }
  );

  const customCaption =
    rem
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n")
      .replace(/^[,.\-–—\s]+|[,.\s]+$/g, "")
      .trim() || null;

  return {
    immediate,
    force,
    requireApproval,
    tagAuthor,
    explicitTagUsername,
    customCaption,
  };
}

function extractOgVideoFromHtml(html) {
  const m =
    String(html || "").match(
      /property=["']og:video["']\s+content=["']([^"']+)["']/i
    ) ||
    String(html || "").match(
      /content=["']([^"']+)["']\s+property=["']og:video["']/i
    );
  return m ? m[1].replace(/&amp;/g, "&") : null;
}

export async function fetchInstagramReelMedia(shortcode, fetchImpl = fetch) {
  const code = String(shortcode || "").trim();
  if (!code) {
    throw new Error("Geçersiz Instagram video kodu.");
  }

  let videoUrl = null;
  for (const host of [
    "https://www.kkinstagram.com",
    "https://www.ddinstagram.com",
  ]) {
    try {
      const res = await fetchImpl(`${host}/reel/${code}/`, {
        headers: { "User-Agent": "TelegramBot (like TwitterBot)" },
        redirect: "manual",
      });
      const loc = res.headers?.get?.("location");
      if (res.status >= 300 && res.status < 400 && loc && /^https?:\/\//i.test(loc)) {
        videoUrl = loc;
        break;
      }
      if (res.ok) {
        const html = await res.text();
        const ogUrl = extractOgVideoFromHtml(html);
        if (ogUrl) {
          videoUrl = ogUrl;
          break;
        }
      }
    } catch {
      // try next mirror
    }
  }

  if (!videoUrl) {
    throw new Error(
      "Instagram videosu bağlantıdan çekilemedi. Videoyu direkt Telegram'a MP4 dosya olarak iletebilirsin."
    );
  }

  let authorUsername = null;
  try {
    const embRes = await fetchImpl(`https://www.instagram.com/p/${code}/embed/`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
    });
    if (embRes.ok) {
      const html = await embRes.text();
      const uMatch =
        html.match(/class="UsernameText"[^>]*>([^<]+)</i) ||
        html.match(/"username"\s*:\s*"([A-Za-z0-9._]{1,30})"/i);
      if (uMatch) {
        authorUsername = sanitizeIgUsername(uMatch[1]);
      }
    }
  } catch {
    authorUsername = null;
  }

  return {
    id: `ig_${code}`,
    shortcode: code,
    videoUrl,
    authorUsername,
  };
}
