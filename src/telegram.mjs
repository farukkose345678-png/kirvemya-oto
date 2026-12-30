import fs from "node:fs";
import path from "node:path";

async function readTelegramError(res) {
  try {
    const txt = await res.text();
    const parsed = JSON.parse(txt);
    return parsed?.description || txt;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export async function pollOwnerUpdates({
  botToken,
  allowedChatId,
  offset = 0,
  fetchImpl = fetch,
}) {
  const url = `https://api.telegram.org/bot${botToken}/getUpdates?offset=${offset}&timeout=2`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram getUpdates hatası: ${detail}`);
  }
  const data = await res.json();
  const updates = data?.result || [];
  let nextOffset = offset;
  const messages = [];
  const ownerId = Number(allowedChatId);

  for (const upd of updates) {
    if (typeof upd.update_id === "number" && upd.update_id >= nextOffset) {
      nextOffset = upd.update_id + 1;
    }
    const msg = upd.message;
    if (!msg || Number(msg.chat?.id) !== ownerId) {
      continue;
    }
    const text = (msg.text || msg.caption || "").trim();
    if (!text) continue;
    messages.push({
      chatId: msg.chat.id,
      text,
      date: msg.date || 0,
    });
  }

  return { nextOffset, messages };
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  text,
  fetchImpl = fetch,
}) {
  const safeText = String(text || "").slice(0, 4096);
  const res = await fetchImpl(
    `https://api.telegram.org/bot${botToken}/sendMessage`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: safeText,
        disable_web_page_preview: true,
      }),
    }
  );
  if (!res.ok) {
    const detail = await readTelegramError(res);
    throw new Error(`Telegram mesaj gönderilemedi: ${detail}`);
  }
}

export async function sendTelegramVideo({
  botToken,
  chatId,
  mp4Path,
  caption = "",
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
  form.append("supports_streaming", "true");
  form.append("width", "1080");
  form.append("height", "1920");
  form.append(
    "video",
    new Blob([fileBuf], { type: "video/mp4" }),
    path.basename(mp4Path)
  );

  const res = await fetchImpl(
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
}
