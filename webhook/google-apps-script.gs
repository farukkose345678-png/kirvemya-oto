/**
 * Kirvemya Zero-Delay Telegram Webhook -> GitHub Actions Dispatcher
 * Runs 24/7 free on Google Apps Script (muhammetyzc2925@gmail.com).
 *
 * Required Script Properties (Project Settings -> Script Properties):
 * - WEBHOOK_SECRET: Random 32-char token checked via ?key=<WEBHOOK_SECRET>
 * - ALLOWED_CHAT_ID: 5715100649
 * - TELEGRAM_BOT_TOKEN: Bot token
 * - GH_PAT: Faruk Kose GitHub PAT (gist + workflow scopes)
 * - STATE_GIST_ID: Secret Gist ID
 * - GITHUB_REPO: farukkose345678-png/kirvemya-oto
 */
function doPost(e) {
  try {
    var props = PropertiesService.getScriptProperties().getProperties();
    if (!e || !e.parameter || e.parameter.key !== props.WEBHOOK_SECRET) {
      return;
    }
    if (!e.postData || !e.postData.contents) {
      return;
    }

    var rawBody = e.postData.contents;
    var upd = JSON.parse(rawBody);
    var ownerId = Number(props.ALLOWED_CHAT_ID);

    var isOwnerMsg =
      upd.message &&
      upd.message.chat &&
      Number(upd.message.chat.id) === ownerId;
    var isOwnerCb =
      upd.callback_query &&
      upd.callback_query.from &&
      Number(upd.callback_query.from.id) === ownerId;

    if (!isOwnerMsg && !isOwnerCb) {
      return;
    }

    // 1. Instant <0.5s feedback on Telegram so the bot feels 100% live
    if (isOwnerCb) {
      UrlFetchApp.fetch(
        "https://api.telegram.org/bot" +
          props.TELEGRAM_BOT_TOKEN +
          "/answerCallbackQuery",
        {
          method: "post",
          contentType: "application/json",
          payload: JSON.stringify({
            callback_query_id: String(upd.callback_query.id),
            text: "⚡ Aldım kanka, bulut hemen işliyor...",
          }),
          muteHttpExceptions: true,
        }
      );
    } else if (isOwnerMsg) {
      UrlFetchApp.fetch(
        "https://api.telegram.org/bot" +
          props.TELEGRAM_BOT_TOKEN +
          "/sendMessage",
        {
          method: "post",
          contentType: "application/json",
          payload: JSON.stringify({
            chat_id: ownerId,
            text: "⚡ Aldım kanka, hemen işliyorum...",
            disable_web_page_preview: true,
          }),
          muteHttpExceptions: true,
        }
      );
    }

    // 2. Lossless queue write into Secret Gist under ScriptLock
    var lock = LockService.getScriptLock();
    lock.waitLock(15000);
    try {
      var fname = "inbox_" + String(upd.update_id) + ".json";
      var filesObj = {};
      filesObj[fname] = { content: rawBody };

      UrlFetchApp.fetch(
        "https://api.github.com/gists/" + props.STATE_GIST_ID,
        {
          method: "patch",
          contentType: "application/json",
          headers: {
            Authorization: "Bearer " + props.GH_PAT,
            Accept: "application/vnd.github+json",
            "User-Agent": "KirvemyaGASWebhook/1.0",
          },
          payload: JSON.stringify({ files: filesObj }),
          muteHttpExceptions: true,
        }
      );
    } finally {
      lock.releaseLock();
    }

    // 3. Fire GitHub Actions workflow_dispatch immediately (0-second wait!)
    UrlFetchApp.fetch(
      "https://api.github.com/repos/" +
        props.GITHUB_REPO +
        "/actions/workflows/kirvemya.yml/dispatches",
      {
        method: "post",
        contentType: "application/json",
        headers: {
          Authorization: "Bearer " + props.GH_PAT,
          Accept: "application/vnd.github+json",
          "User-Agent": "KirvemyaGASWebhook/1.0",
        },
        payload: JSON.stringify({ ref: "main" }),
        muteHttpExceptions: true,
      }
    );
  } catch (err) {
    console.error("Webhook error:", err);
  }
  // IMPORTANT: Return nothing so Google Apps Script responds with HTTP 200 OK (no 302 redirect).
}
