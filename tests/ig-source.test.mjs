import test from "node:test";
import assert from "node:assert/strict";
import {
  extractInstagramShortcode,
  parseUserNoteIntent,
  fetchInstagramReelMedia,
} from "../src/ig-source.mjs";
import { parseTelegramCommand } from "../src/tweet-parser.mjs";

test("extractInstagramShortcode handles /reel/, /reels/, /p/, /tv/, and /username/reel/ URLs", () => {
  assert.deepEqual(
    extractInstagramShortcode("https://www.instagram.com/reel/DhkqOG7o6PD/?igsh=abc"),
    {
      igUrl: "https://www.instagram.com/reel/DhkqOG7o6PD/?igsh=abc",
      shortcode: "DhkqOG7o6PD",
    }
  );
  assert.equal(
    extractInstagramShortcode("bak https://instagram.com/cagritaner/reels/ABC_123-xyz/").shortcode,
    "ABC_123-xyz"
  );
  assert.equal(
    extractInstagramShortcode("https://www.instagram.com/p/C9xYz12/").shortcode,
    "C9xYz12"
  );
  assert.equal(extractInstagramShortcode("https://x.com/u/status/123"), null);
});

test("parseUserNoteIntent strips Turkish etiketle instructions without leaking 'etiketle' into customCaption", () => {
  assert.deepEqual(parseUserNoteIntent("etiketle"), {
    immediate: false,
    force: false,
    requireApproval: false,
    tagAuthor: true,
    explicitTagUsername: null,
    customCaption: null,
  });

  assert.deepEqual(parseUserNoteIntent("(hesabı etiketle.)"), {
    immediate: false,
    force: false,
    requireApproval: false,
    tagAuthor: true,
    explicitTagUsername: null,
    customCaption: null,
  });

  const withCustom = parseUserNoteIntent("/hemen ortamın gerginlik seviyesi\nhesabı etiketle");
  assert.equal(withCustom.immediate, true);
  assert.equal(withCustom.tagAuthor, true);
  assert.equal(withCustom.customCaption, "ortamın gerginlik seviyesi");

  const parenthesized = parseUserNoteIntent("şunun rahatlığa bak (influencerı etiketle)");
  assert.equal(parenthesized.tagAuthor, true);
  assert.equal(parenthesized.customCaption, "şunun rahatlığa bak");

  const explicitBefore = parseUserNoteIntent("@fenomen.hesap etiketle");
  assert.equal(explicitBefore.tagAuthor, true);
  assert.equal(explicitBefore.explicitTagUsername, "fenomen.hesap");
  assert.equal(explicitBefore.customCaption, null);

  const explicitAfter = parseUserNoteIntent("etiketle @fenomen_2");
  assert.equal(explicitAfter.tagAuthor, true);
  assert.equal(explicitAfter.explicitTagUsername, "fenomen_2");
  assert.equal(explicitAfter.customCaption, null);
});

test("parseTelegramCommand parses Instagram links, blank Telegram video uploads, X /onay, and approval replies", () => {
  const igCmd = parseTelegramCommand("https://www.instagram.com/reel/DhkqOG7o6PD/\netiketle");
  assert.equal(igCmd.kind, "post");
  assert.equal(igCmd.sourceKind, "instagram");
  assert.equal(igCmd.shortcode, "DhkqOG7o6PD");
  assert.equal(igCmd.tweetId, "ig_DhkqOG7o6PD");
  assert.equal(igCmd.requireApproval, true);
  assert.equal(igCmd.tagAuthor, true);
  assert.equal(igCmd.customCaption, null);

  const tgVidCmd = parseTelegramCommand("", {
    telegramVideoFileId: "BAACAgIAAxkBAA",
    telegramFileUniqueId: "AgAD123",
  });
  assert.equal(tgVidCmd.kind, "post");
  assert.equal(tgVidCmd.sourceKind, "telegram_video");
  assert.equal(tgVidCmd.tweetId, "tg_AgAD123");
  assert.equal(tgVidCmd.requireApproval, true);
  assert.equal(tgVidCmd.customCaption, null);

  const xDefault = parseTelegramCommand("https://x.com/u/status/555");
  assert.equal(xDefault.sourceKind || "x", "x");
  assert.equal(Boolean(xDefault.requireApproval), false);

  const xOnay = parseTelegramCommand("/onay https://x.com/u/status/555\netiketle");
  assert.equal(xOnay.sourceKind, "x");
  assert.equal(xOnay.requireApproval, true);
  assert.equal(xOnay.tagAuthor, true);
  assert.equal(xOnay.customCaption, null);

  const replyCmd = parseTelegramCommand("kendi yazdığım başlık olsun", {
    replyToMessageId: 42,
  });
  assert.deepEqual(replyCmd, {
    kind: "approval_reply",
    replyToMessageId: 42,
    customCaption: "kendi yazdığım başlık olsun",
  });
});

test("fetchInstagramReelMedia extracts direct mp4 redirect from kkinstagram and authorUsername from IG embed", async () => {
  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes("kkinstagram.com/reel/DhkqOG7o6PD")) {
      return {
        status: 302,
        ok: false,
        headers: {
          get: (k) =>
            k.toLowerCase() === "location"
              ? "https://scontent.cdninstagram.com/v/reel.mp4"
              : null,
        },
        text: async () => "",
      };
    }
    if (u.includes("instagram.com/p/DhkqOG7o6PD/embed/")) {
      return {
        status: 200,
        ok: true,
        text: async () =>
          '<div class="Header"><span class="UsernameText">sizinconi</span></div>',
      };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const media = await fetchInstagramReelMedia("DhkqOG7o6PD", mockFetch);
  assert.deepEqual(media, {
    id: "ig_DhkqOG7o6PD",
    shortcode: "DhkqOG7o6PD",
    videoUrl: "https://scontent.cdninstagram.com/v/reel.mp4",
    authorUsername: "sizinconi",
  });
});
