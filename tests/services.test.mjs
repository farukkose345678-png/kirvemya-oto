import test from "node:test";
import assert from "node:assert/strict";
import { defaultState, loadState, saveState } from "../src/gist-state.mjs";
import { pollOwnerUpdates, sendTelegramMessage } from "../src/telegram.mjs";
import {
  publishReelToInstagram,
  refreshInstagramToken,
} from "../src/instagram.mjs";

test("pollOwnerUpdates advances offset and filters out unauthorized chat IDs", async () => {
  const mockFetch = async (url) => {
    assert.match(String(url), /offset=100/);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        result: [
          {
            update_id: 100,
            message: { chat: { id: 999999 }, text: "https://x.com/a/status/1", date: 10 },
          },
          {
            update_id: 101,
            message: { chat: { id: 5715100649 }, text: "https://x.com/b/status/2", date: 20 },
          },
        ],
      }),
    };
  };

  const res = await pollOwnerUpdates({
    botToken: "tok",
    allowedChatId: "5715100649",
    offset: 100,
    fetchImpl: mockFetch,
  });

  assert.equal(res.nextOffset, 102);
  assert.equal(res.messages.length, 1);
  assert.equal(res.messages[0].text, "https://x.com/b/status/2");
});

test("loadState and saveState roundtrip JSON state via GitHub Gist API", async () => {
  let savedBody = null;
  const mockFetch = async (url, opts = {}) => {
    if (!opts.method || opts.method === "GET") {
      return {
        ok: true,
        json: async () => ({
          files: {
            "kirvemya_state.json": {
              content: JSON.stringify({
                ...defaultState(),
                telegramOffset: 55,
                queue: [{ tweetId: "777", tweetUrl: "https://x.com/u/status/777", customCaption: null }],
              }),
            },
          },
        }),
      };
    }
    savedBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({}) };
  };

  const st = await loadState({ gistId: "g1", githubToken: "ghp_x", fetchImpl: mockFetch });
  assert.equal(st.telegramOffset, 55);
  assert.equal(st.queue.length, 1);

  st.postedIds.push("777");
  await saveState({ gistId: "g1", githubToken: "ghp_x", state: st, fetchImpl: mockFetch });
  const written = JSON.parse(savedBody.files["kirvemya_state.json"].content);
  assert.deepEqual(written.postedIds, ["777"]);
});

test("publishReelToInstagram creates REELS container, polls until FINISHED, and publishes", async () => {
  const calls = [];
  let pollCount = 0;

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: opts.method || "GET" });

    if (u.endsWith("/1784/media") && opts.method === "POST") {
      return { ok: true, json: async () => ({ id: "cont_1" }) };
    }
    if (u.includes("/cont_1?") && (!opts.method || opts.method === "GET")) {
      pollCount++;
      const code = pollCount === 1 ? "IN_PROGRESS" : "FINISHED";
      return { ok: true, json: async () => ({ status_code: code }) };
    }
    if (u.endsWith("/1784/media_publish") && opts.method === "POST") {
      return { ok: true, json: async () => ({ id: "media_99" }) };
    }
    if (u.includes("/media_99?")) {
      return { ok: true, json: async () => ({ permalink: "https://www.instagram.com/reel/ABC/" }) };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const out = await publishReelToInstagram({
    igUserId: "1784",
    accessToken: "IGAA_TOKEN",
    videoUrl: "https://github.com/faruk/kirvemya-oto/releases/download/temp/reel.mp4",
    caption: "Kirvem ya #keşfet",
    fetchImpl: mockFetch,
    pollIntervalMs: 5,
    maxWaitMs: 500,
  });

  assert.deepEqual(out, {
    containerId: "cont_1",
    mediaId: "media_99",
    permalink: "https://www.instagram.com/reel/ABC/",
  });
  assert.equal(pollCount, 2);
});

test("publishReelToInstagram throws immediately when Meta container reports ERROR", async () => {
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/1784/media")) {
      return { ok: true, json: async () => ({ id: "cont_err" }) };
    }
    return {
      ok: true,
      json: async () => ({ status_code: "ERROR", status: "Media download failed" }),
    };
  };

  await assert.rejects(
    () =>
      publishReelToInstagram({
        igUserId: "1784",
        accessToken: "IGAA_TOKEN",
        videoUrl: "https://example.com/bad.mp4",
        caption: "test",
        fetchImpl: mockFetch,
        pollIntervalMs: 5,
        maxWaitMs: 100,
      }),
    /ERROR/
  );
});

test("refreshInstagramToken exchanges long-lived token via ig_refresh_token", async () => {
  const mockFetch = async (url) => {
    assert.match(String(url), /grant_type=ig_refresh_token/);
    return {
      ok: true,
      json: async () => ({ access_token: "IGAA_NEW", expires_in: 5184000 }),
    };
  };

  const refreshed = await refreshInstagramToken("IGAA_OLD", mockFetch);
  assert.equal(refreshed.access_token, "IGAA_NEW");
});

test("publishReelToInstagram routes EAA Unified Login tokens to graph.facebook.com", async () => {
  const seenUrls = [];
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    seenUrls.push(u);
    if (u.endsWith("/17841472244010011/media") && opts.method === "POST") {
      return { ok: true, json: async () => ({ id: "cont_eaa" }) };
    }
    if (u.includes("/cont_eaa?")) {
      return { ok: true, json: async () => ({ status_code: "FINISHED" }) };
    }
    if (u.endsWith("/17841472244010011/media_publish") && opts.method === "POST") {
      return { ok: true, json: async () => ({ id: "media_eaa" }) };
    }
    if (u.includes("/media_eaa?")) {
      return { ok: true, json: async () => ({ permalink: "https://www.instagram.com/reel/EAA123/" }) };
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const out = await publishReelToInstagram({
    igUserId: "17841472244010011",
    accessToken: "EAA9STF_UNIFIED_SUAT_TOKEN",
    videoUrl: "https://github.com/farukkose345678-png/kirvemya-oto/releases/download/temp/reel.mp4",
    caption: "Kirvem ya #keşfet",
    fetchImpl: mockFetch,
    pollIntervalMs: 5,
    maxWaitMs: 200,
  });

  assert.equal(out.permalink, "https://www.instagram.com/reel/EAA123/");
  assert.ok(seenUrls.every((u) => u.startsWith("https://graph.facebook.com/v21.0/")));
});

test("refreshInstagramToken skips ig_refresh_token for permanent EAA Unified Login tokens", async () => {
  let called = false;
  const mockFetch = async () => {
    called = true;
    throw new Error("Should not call graph.instagram.com for EAA System User token");
  };

  const refreshed = await refreshInstagramToken("EAA9STF_UNIFIED_SUAT_TOKEN", mockFetch);
  assert.equal(called, false);
  assert.equal(refreshed.access_token, "EAA9STF_UNIFIED_SUAT_TOKEN");
});
