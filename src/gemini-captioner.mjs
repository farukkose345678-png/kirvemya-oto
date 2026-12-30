import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const MAX_INLINE_VIDEO_BYTES = 13 * 1024 * 1024;

const KIRVEMYA_PROMPT = `Sen @kirvemya adlı çok popüler bir Türk X (Twitter) ve Instagram mizah sayfasının editörüsün.
Ekteki videonun hem görüntüsünü izle hem de içindeki Türkçe konuşmaları, ses tonunu, ortamı ve ince espriyi dinle.

Görevin: Bu videonun üstüne X (Twitter) şablonunda yazılacak, tam @kirvemya üslubunda 3 FARKLI tweet başlığı önerisi üretmek.

@kirvemya'nın gerçek eski paylaşımlarından üslup örnekleri:
- "2027ye girerken bizim heyecan seviyesi ektedir"
- "Sigarasını bile bırakmadan eşini kurtarmıs.. saygı duyduk kral 🫡"
- "Şoföre müsait bir yerde diyemediğim için diyar diyar gezerken"
- "Konu zorbalamak olunca bizim arsızlık"
- "sokak röportajında sorulan sorulara çok ters köşe cevaplar veren dayı"
- "Her avmye gidişte yapılan mediamarkt/teknosa turu"
- "ilk sahsi kredi kartıyla tanısma"

Kesin kurallar:
1. Asla yapay zeka gibi resmi, edebi veya reklamcı dili kullanma. Tam doğal Türk X/Twitter sokak mizahı olsun.
2. ASLA hashtag (#keşfet, #fyp vb.) kullanma.
3. Her seçenek tek cümlelik (en fazla 12-14 kelime), vurucu ve birbirinden farklı açılardan olsun (1. durum/POV tespiti, 2. videodaki olaya doğal tepki, 3. absürt tek satırlık özet).
4. KESİNLİKLE %100 TÜRKÇE YAZ. Tek bir İngilizce veya yabancı cümle bile kullanma.
5. Yanıt olarak SADECE 3 elemanlı geçerli bir JSON string dizisi döndür: ["seçenek 1", "seçenek 2", "seçenek 3"]`;

function cleanGeneratedCaption(raw) {
  return String(raw || "")
    .replace(/#[\p{L}\p{N}_]+/gu, "")
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .trim()
    .replace(/^(?:\d+[.)]\s+|[-*•–—]\s+)/, "")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseThreeOptions(rawText) {
  let cleaned = String(rawText || "").trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  let items = [];
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (Array.isArray(parsed?.captions)) {
      items = parsed.captions;
    }
  } catch {
    const bracketMatch = cleaned.match(/\[[\s\S]*\]/);
    if (bracketMatch) {
      try {
        const parsed = JSON.parse(bracketMatch[0]);
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        // fallback to line split below
      }
    }
    if (items.length === 0) {
      items = cleaned.split(/\r?\n/).filter(Boolean);
    }
  }

  const normalized = items.map(cleanGeneratedCaption).filter(Boolean);
  if (normalized.length === 0) {
    throw new Error("Gemini geçerli başlık önerisi üretemedi.");
  }
  while (normalized.length < 3) {
    normalized.push(normalized[0]);
  }
  return normalized.slice(0, 3);
}

function prepareInlineVideoBuffer(mp4Path) {
  const stat = fs.statSync(mp4Path);
  if (stat.size <= MAX_INLINE_VIDEO_BYTES) {
    return fs.readFileSync(mp4Path);
  }

  const shrunkPath = path.join(
    os.tmpdir(),
    `kirvemya_gemini_shrunk_${Date.now()}.mp4`
  );
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-t",
        "60",
        "-i",
        mp4Path,
        "-vf",
        "scale=480:-2",
        "-r",
        "10",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "32",
        "-c:a",
        "aac",
        "-b:a",
        "64k",
        "-ac",
        "1",
        shrunkPath,
      ],
      { stdio: "inherit" }
    );
    return fs.readFileSync(shrunkPath);
  } finally {
    if (fs.existsSync(shrunkPath)) {
      fs.unlinkSync(shrunkPath);
    }
  }
}

const GEMINI_MODELS = ["gemini-3-flash-preview", "gemini-flash-lite-latest"];

export async function generateKirvemyaCaptions({
  mp4Path,
  apiKey,
  referenceContext = "",
  fetchImpl = fetch,
}) {
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY tanımlı değil.");
  }

  const videoBuf = prepareInlineVideoBuffer(mp4Path);
  const b64Video = videoBuf.toString("base64");
  const cleanRef = String(referenceContext || "").trim();
  const fullPrompt = cleanRef
    ? `${KIRVEMYA_PROMPT}\n\nEk bağlam (bu videonun yabancı dildeki orijinal başlığı): "${cleanRef}"\n1. seçeneği bu orijinal espriyi/anlamı tam @kirvemya Türkçesine doğalca uyarlayarak yaz; 2. ve 3. seçenekleri videoya uygun farklı @kirvemya mizah açılarından Türkçe yaz. Asla İngilizce bırakma!`
    : KIRVEMYA_PROMPT;

  const reqBody = JSON.stringify({
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: "video/mp4",
              data: b64Video,
            },
          },
          { text: fullPrompt },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.85,
    },
  });

  let lastErr = null;
  for (const modelName of GEMINI_MODELS) {
    try {
      const url =
        `https://generativelanguage.googleapis.com/v1beta/models/` +
        `${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: reqBody,
        signal: AbortSignal.timeout(45000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        throw new Error(
          `Gemini API hatası (${modelName} HTTP ${res.status}): ${errText.slice(0, 300)}`
        );
      }

      const data = await res.json();
      const rawText =
        data?.candidates?.[0]?.content?.parts
          ?.filter((p) => !p?.thought)
          ?.map((p) => p.text || "")
          .join("\n") || "";

      return parseThreeOptions(rawText);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gemini başlık üretimi başarısız oldu.");
}

export async function translateTweetToTurkish({
  text,
  apiKey,
  fetchImpl = fetch,
}) {
  const cleanSource = String(text || "").trim();
  if (!cleanSource) {
    throw new Error("Çevrilecek metin boş.");
  }
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY tanımlı değil.");
  }

  const prompt =
    `Aşağıdaki yabancı dildeki X (Twitter) paylaşım metnini anlamını hiç değiştirmeden, ` +
    `ekstra espri, argo, yorum, hashtag veya emoji EKLEMEDEN birebir ve doğal, akıcı bir Türkçeye çevir.\n\n` +
    `Orijinal metin: ${JSON.stringify(cleanSource)}\n\n` +
    `Yanıt olarak SADECE şu JSON nesnesini döndür: {"translation": "Türkçe çeviri"}`;

  const reqBody = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.2,
    },
  });

  let lastErr = null;
  for (const modelName of GEMINI_MODELS) {
    try {
      const url =
        `https://generativelanguage.googleapis.com/v1beta/models/` +
        `${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;

      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: reqBody,
        signal: AbortSignal.timeout(30000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => `HTTP ${res.status}`);
        throw new Error(
          `Gemini çeviri hatası (${modelName} HTTP ${res.status}): ${errText.slice(0, 250)}`
        );
      }

      const data = await res.json();
      const rawText =
        data?.candidates?.[0]?.content?.parts
          ?.filter((p) => !p?.thought)
          ?.map((p) => p.text || "")
          .join("\n")
          .trim() || "";

      const stripped = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      let translated = "";
      try {
        const parsed = JSON.parse(stripped);
        translated =
          typeof parsed === "string"
            ? parsed
            : parsed?.translation || (Array.isArray(parsed) ? parsed[0] : "");
      } catch {
        translated = stripped;
      }
      const cleaned = cleanGeneratedCaption(translated);
      if (!cleaned) {
        throw new Error("Boş çeviri döndü.");
      }
      return cleaned;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Tweet Türkçeye çevrilemedi.");
}
