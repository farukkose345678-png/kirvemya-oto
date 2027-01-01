export function sanitizeIgUsername(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^@+/, "")
    .replace(/\.+$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(cleaned) ? cleaned : null;
}

export function extractInstagramShortcode(input) {
  const regex =
    /https?:\/\/(?:(?:www|m)\.)?(?:instagram|kkinstagram|ddinstagram)\.com\/(?:(?!reel\/|reels\/|p\/|tv\/)[A-Za-z0-9_.]+\/)?(?:reel|reels|p|tv)\/(?!audio(?:\/|$|\?))([A-Za-z0-9_-]+)[^\s]*/i;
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
  let mirror = false;

  if (/(?:^|\s)\/hemen(?=\s|$)/i.test(rem)) {
    immediate = true;
    rem = rem.replace(/(?:^|\s)\/hemen(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)hemen\s+(?:at|payla[şsSŞ])(?:\s+ve)?(?=\s|$|[.,!])/i.test(rem)) {
    immediate = true;
    rem = rem.replace(
      /(?:^|\s)hemen\s+(?:at|payla[şsSŞ])(?:\s+ve)?(?=\s|$|[.,!])/gi,
      " "
    );
  }
  if (/(?:^|\s)\/zorla(?=\s|$)/i.test(rem)) {
    force = true;
    rem = rem.replace(/(?:^|\s)\/zorla(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)\/onay(?=\s|$)/i.test(rem)) {
    requireApproval = true;
    rem = rem.replace(/(?:^|\s)\/onay(?=\s|$)/gi, " ");
  }
  if (/(?:^|\s)\/?(?:ayna|aynala)(?=\s|$|[.,!])/i.test(rem)) {
    mirror = true;
    rem = rem.replace(/(?:^|\s)\/?(?:ayna|aynala)[.!,]*(?=\s|$)/gi, " ");
  }

  // "@username etiketle", "@username'yi etiketle", "(@username'i ETİKETLE)"
  rem = rem.replace(
    /\(?@([A-Za-z0-9._]{1,30})(?:['’]?[yY]?[ıiuüIİUÜ])?\s+et[iİıI]ketle[.!,]*\)?/gi,
    (_, uname) => {
      tagAuthor = true;
      explicitTagUsername = sanitizeIgUsername(uname);
      return " ";
    }
  );

  // "etiketle @username." or "/etiketle @username"
  rem = rem.replace(
    /\(?\/?et[iİıI]ketle\s+@([A-Za-z0-9._]{1,30})[,!]*\)?/gi,
    (_, uname) => {
      tagAuthor = true;
      explicitTagUsername = sanitizeIgUsername(uname);
      return " ";
    }
  );

  // "(hesabı etiketle)", "HESABI ETİKETLE", "influencer'ı etiketle", "etiketle"
  rem = rem.replace(
    /(?:^|[\s,])\(?(?:ve\s+)?(?:(?:hesab[ıiIİ]|[iİıI]nfluencer['’]?[ıiIİ]|sayfay[ıiIİ]|k[iİıI][şsSŞ][iİıI]y[iİıI]|sah[iİıI]b[iİıI]n[iİıI])\s+)?\/?et[iİıI]ketle[.!,]*\)?(?=\s|$|[.,!])/gi,
    () => {
      tagAuthor = true;
      return " ";
    }
  );

  // Standalone "@username" line (e.g. user wrote caption on line 1 and "@emre.offfline" on line 2 without writing "etiketle")
  const remainingLines = [];
  for (const rawLine of rem.split(/\r?\n/)) {
    const trimmedLine = rawLine.replace(/\s+/g, " ").trim();
    if (!trimmedLine) continue;
    const standaloneHandle = trimmedLine.match(
      /^(?:(?:🎥|📹|📷|👤|via|cr:?|credit:?)\s*)?@([A-Za-z0-9._]{1,30})[.!,]*$/i
    );
    if (standaloneHandle) {
      const cleanHandle = sanitizeIgUsername(standaloneHandle[1]);
      if (cleanHandle) {
        tagAuthor = true;
        explicitTagUsername = cleanHandle;
        continue;
      }
    }
    remainingLines.push(trimmedLine);
  }

  const customCaption =
    remainingLines
      .join("\n")
      .replace(/^[,.\-–—\s]+|[,\s]+$/g, "")
      .trim() || null;

  return {
    immediate,
    force,
    requireApproval,
    tagAuthor,
    explicitTagUsername,
    customCaption,
    ...(mirror ? { mirror: true } : {}),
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

function isLikelyHtmlPageRedirect(loc) {
  if (!loc || !/^https?:\/\//i.test(loc)) return true;
  return /(?:^|\/\/)(?:www\.|m\.)?instagram\.com\/(?:accounts|login|reel|reels|p|tv|challenge)\b/i.test(
    loc
  );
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
      if (
        res.status >= 300 &&
        res.status < 400 &&
        loc &&
        !isLikelyHtmlPageRedirect(loc)
      ) {
        videoUrl = loc;
        break;
      }
      if (res.ok) {
        const html = await res.text();
        const ogUrl = extractOgVideoFromHtml(html);
        if (ogUrl && !isLikelyHtmlPageRedirect(ogUrl)) {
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
