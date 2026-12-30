import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import net from "node:net";

try {
  dns.setDefaultResultOrder("ipv4first");
  net.setDefaultAutoSelectFamilyAttemptTimeout?.(3000);
} catch {
  // ignore on older runtimes
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTelegramWithRetry(
  fetchImpl,
  url,
  opts = undefined,
  maxAttempts = 3
) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = opts !== undefined ? await fetchImpl(url, opts) : await fetchImpl(url);
      if (res.status >= 502 && res.status <= 504 && attempt < maxAttempts) {
        await sleep(150 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(150 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function readTelegramError(res) {
  try {
    const txt = await res.text();
    const parsed = JSON.parse(txt);
    return parsed?.description || txt;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export function parseTelegramUpdateObject(upd, ownerId) {
  const numOwner = Number(ownerId);
  const updateId = typeof upd?.update_id === "number" ? upd.update_id : 0;

  if (upd?.callback_query) {
    const cb = upd.callback_query;
    const fromOk = Number(cb.from?.id) === numOwner;
    const chatOk = !cb.message?.chat?.id || Number(cb.message.chat.id) === numOwner;
    if (fromOk && chatOk && cb.data) {
      return {
        updateId,
        message: null,
        callback: {
          callbackQueryId: String(cb.id),
          messageId: Number(cb.message?.message_id || 0),
          chatId: Number(cb.message?.chat?.id || numOwner),
          data: String(cb.data),
        },
      };
    }
    return { updateId, message: null, callback: null };
  }

  const msg = upd?.message;
  if (!msg || Number(msg.chat?.id) !== numOwner) {
    return { updateId, message: null, callback: null };
  }

  const text = (msg.text || msg.caption || "").trim();
  const vidObj =
    msg.video ||
    (msg.document?.mime_type?.startsWith("video/") ? msg.document : null);

  if (!text && !vidObj?.file_id) {
    return { updateId, message: null, callback: null };
  }

  const parsedMsg = {
    chatId: msg.chat.id,
    text,
    date: msg.date || 0,
  };
  if (msg.message_id !== undefined) {
    parsedMsg.messageId = msg.message_id;
  }
  if (msg.reply_to_message?.message_id) {
    parsedMsg.replyToMessageId = msg.reply_to_message.message_id;
  }
  if (vidObj?.file_id) {
    parsedMsg.telegramVideoFileId = vidObj.file_id;
    parsedMsg.telegramFileUniqueId = vidObj.file_unique_id || vidObj.file_id;
  }

  return { updateId, message: parsedMsg, callback: null };
}

export async function pollOwnerUpdates({
  botToken,
  allowedChatId,
  offset = 0,
  fetchImpl = fetch,
}) {
  const url = `https://api.telegram.org/bot${botToken}/getUpdates?offset=${offset}&timeout=2`;
  const res = await fetchTelegramWithRetry(fetchImpl, url);
  if (res.status === 409) {
    // Active Telegram webhook handles instant updates via Gist inbox
    return { nextOffset: offset, messages: [], callbacks: [] };
  }
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram getUpdates hatası: ${detail}`);
  }
  const data = await res.json();
  const updates = data?.result || [];
  let nextOffset = offset;
  const messages = [];
  const callbacks = [];

  for (const upd of updates) {
    if (typeof upd.update_id === "number" && upd.update_id >= nextOffset) {
      nextOffset = upd.update_id + 1;
    }
    const parsed = parseTelegramUpdateObject(upd, allowedChatId);
    if (parsed.message) messages.push(parsed.message);
    if (parsed.callback) callbacks.push(parsed.callback);
  }

  return { nextOffset, messages, callbacks };
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  text,
  replyMarkup = null,
  fetchImpl = fetch,
}) {
  const safeText = String(text || "").slice(0, 4096);
  const payload = {
    chat_id: chatId,
    text: safeText,
    disable_web_page_preview: true,
  };
  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }
  const res = await fetchTelegramWithRetry(
    fetchImpl,
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram mesaj gönderilemedi: ${detail}`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return {
    messageId: data?.result?.message_id ?? null,
  };
}

export async function sendTelegramVideo({
  botToken,
  chatId,
  mp4Path,
  caption = "",
  replyMarkup = null,
  fetchImpl = fetch,
}) {
  const stat = fs.statSync(mp4Path);
  if (stat.size > 49 * 1024 * 1024) {
    throw new Error("Video boyutu Telegram 50 MB bot limitini aşıyor.");
  }
  const fileBuf = fs.readFileSync(mp4Path);
  const safeCaption = String(caption || "").slice(0, 1024);

  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (safeCaption) form.append("caption", safeCaption);
  if (replyMarkup) {
    form.append("reply_markup", JSON.stringify(replyMarkup));
  }
  form.append("supports_streaming", "true");
  form.append("width", "1080");
  form.append("height", "1920");
  form.append(
    "video",
    new Blob([fileBuf], { type: "video/mp4" }),
    path.basename(mp4Path)
  );

  const res = await fetchTelegramWithRetry(
    fetchImpl,
    `https://api.telegram.org/bot${botToken}/sendVideo`,
    {
      method: "POST",
      body: form,
    }
  );
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram video gönderilemedi: ${detail}`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return {
    messageId: data?.result?.message_id ?? null,
    videoFileId: data?.result?.video?.file_id ?? null,
  };
}

export async function answerTelegramCallbackQuery({
  botToken,
  callbackQueryId,
  text = "",
  fetchImpl = fetch,
}) {
  const res = await fetchTelegramWithRetry(
    fetchImpl,
    `https://api.telegram.org/bot${botToken}/answerCallbackQuery`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text: String(text || "").slice(0, 190),
      }),
    }
  );
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram callback yanıtlanamadı: ${detail}`);
  }
}

export async function downloadTelegramFile({
  botToken,
  fileId,
  destPath,
  fetchImpl = fetch,
}) {
  const metaRes = await fetchTelegramWithRetry(
    fetchImpl,
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  if (!metaRes.ok) {
    const detail = await readTelegramError(metaRes);
    throw new Error(`Telegram getFile hatası: ${detail}`);
  }
  const metaData = await metaRes.json();
  const filePath = metaData?.result?.file_path;
  if (!filePath) {
    throw new Error("Telegram dosya yolu alınamadı (video 20 MB bot indirme sınırını aşıyor olabilir).");
  }

  const dlRes = await fetchTelegramWithRetry(
    fetchImpl,
    `https://api.telegram.org/file/bot${botToken}/${filePath}`
  );
  if (!dlRes.ok) {
    throw new Error(`Telegram video dosyası indirilemedi (HTTP ${dlRes.status})`);
  }
  const buf = Buffer.from(await dlRes.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return destPath;
}
