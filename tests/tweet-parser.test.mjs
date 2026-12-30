import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanTweetText,
  parseTelegramCommand,
  fetchTweetMedia,
} from "../src/tweet-parser.mjs";

test("cleanTweetText strips trailing t.co links and trims whitespace", () => {
  assert.equal(
    cleanTweetText("Küçükken pcyi güç düğmesinden kapatınca https://t.co/EEnevLigRm"),
    "Küçükken pcyi güç düğmesinden kapatınca"
  );
});

test("parseTelegramCommand parses bare x.com status URL as queued post with null customCaption", () => {
  const res = parseTelegramCommand(
    "https://x.com/Tarkik8899/status/2137605467756994957?EC=NmwO1SUPgU2e-MfMGCs&s=20"
  );
  assert.deepEqual(res, {
    kind: "post",
    immediate: false,
    force: false,
    tweetUrl: "https://x.com/Tarkik8899/status/2137605467756994957?EC=NmwO1SUPgU2e-MfMGCs&s=20",
    tweetId: "2137605467756994957",
    customCaption: null,
  });
});

test("parseTelegramCommand extracts multi-line custom caption and /hemen + /zorla flags", () => {
  const res = parseTelegramCommand(
    "/hemen /zorla https://twitter.com/user/status/9876543210?s=46\nSigarasını bile bırakmadan kurtarmış kral"
  );
  assert.deepEqual(res, {
    kind: "post",
    immediate: true,
    force: true,
    tweetUrl: "https://twitter.com/user/status/9876543210?s=46",
    tweetId: "9876543210",
    customCaption: "Sigarasını bile bırakmadan kurtarmış kral",
  });
});

test("parseTelegramCommand recognizes /kuyruk, /durum, /start, and /aciklama commands", () => {
  assert.deepEqual(parseTelegramCommand("/kuyruk"), { kind: "queue" });
  assert.deepEqual(parseTelegramCommand("/durum"), { kind: "status" });
  assert.deepEqual(parseTelegramCommand("/start"), { kind: "help" });
  assert.deepEqual(parseTelegramCommand("/aciklama Takip etmeyi unutmayın @kirvemya #keşfet"), {
    kind: "set_caption",
    reelCaption: "Takip etmeyi unutmayın @kirvemya #keşfet",
  });
  assert.equal(parseTelegramCommand("rastgele sohbet mesajı"), null);
});

test("fetchTweetMedia selects highest bitrate mp4 and throws clear Turkish error when video is missing", async () => {
  const okFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tweet: {
        id: "111",
        text: "Test başlık https://t.co/xyz",
        author: { screen_name: "deneme" },
        media: {
          videos: [
            {
              url: "https://video.twimg.com/low.mp4",
              variants: [
                { content_type: "application/x-mpegURL", url: "https://video.twimg.com/pl.m3u8" },
                { content_type: "video/mp4", bitrate: 500000, url: "https://video.twimg.com/med.mp4" },
                { content_type: "video/mp4", bitrate: 2100000, url: "https://video.twimg.com/high.mp4" },
              ],
            },
          ],
        },
      },
    }),
  });

  const media = await fetchTweetMedia("111", okFetch);
  assert.deepEqual(media, {
    id: "111",
    text: "Test başlık",
    videoUrl: "https://video.twimg.com/high.mp4",
    author: "deneme",
  });

  const noVideoFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tweet: {
        id: "222",
        text: "Sadece fotoğraf",
        author: { screen_name: "deneme" },
        media: { photos: [{ url: "https://pbs.twimg.com/a.jpg" }] },
      },
    }),
  });

  await assert.rejects(
    () => fetchTweetMedia("222", noVideoFetch),
    /indirilebilir bir video bulunamadı/
  );
});
