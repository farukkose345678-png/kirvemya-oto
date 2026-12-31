import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultState,
  saveState,
  loadInboxUpdates,
  clearInboxFiles,
} from "../src/gist-state.mjs";
import { pollOwnerUpdates } from "../src/telegram.mjs";
import { runCycle } from "../src/run-cycle.mjs";

test("loadInboxUpdates sorts inbox_*.json files ascending by update_id and clearInboxFiles patches them to null", async () => {
  let patchedBody = null;
  const mockFetch = async (url, opts = {}) => {
    if (!opts.method || opts.method === "GET") {
      return {
        ok: true,
        json: async () => ({
          files: {
            "kirvemya_state.json": { content: "{}" },
            "inbox_502.json": {
              content: JSON.stringify({
                update_id: 502,
                message: { chat: { id: 5715100649 }, text: "https://x.com/a/status/2" },
              }),
            },
            "inbox_501.json": {
              content: JSON.stringify({
                update_id: 501,
                message: { chat: { id: 5715100649 }, text: "https://x.com/a/status/1" },
              }),
            },
          },
        }),
      };
    }
    patchedBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({}) };
  };

  const items = await loadInboxUpdates({
    gistId: "g1",
    githubToken: "tok",
    fetchImpl: mockFetch,
  });
  assert.deepEqual(
    items.map((x) => x.updateId),
    [501, 502]
  );

  await clearInboxFiles({
    gistId: "g1",
    githubToken: "tok",
    filenames: items.map((x) => x.filename),
    fetchImpl: mockFetch,
  });

  assert.deepEqual(patchedBody, {
    files: {
      "inbox_501.json": null,
      "inbox_502.json": null,
    },
  });
});

test("pollOwnerUpdates tolerates HTTP 409 Conflict when Telegram webhook is active", async () => {
  const res = await pollOwnerUpdates({
    botToken: "tok",
    allowedChatId: "5715100649",
    offset: 777,
    fetchImpl: async () => ({ status: 409, ok: false }),
  });
  assert.deepEqual(res, { nextOffset: 777, messages: [], callbacks: [] });
});

test("runCycle drains multiple rapid-fire webhook inbox updates in order, deduplicates old update_ids, and clears inbox files", async () => {
  let state = { ...defaultState(), telegramOffset: 500 };
  let cleared = [];

  await runCycle(
    {
      botToken: "bt",
      allowedChatId: "5715100649",
      gistId: "g1",
      githubToken: "gt",
      requireApprovalForAll: false,
      now: new Date("2026-12-30T01:10:00Z"), // 04:10 TR (night hour so queued items remain in queue)
    },
    {
      loadState: async () => structuredClone(state),
      saveState: async ({ state: next }) => {
        state = structuredClone(next);
      },
      loadInboxUpdates: async () => [
        {
          filename: "inbox_499.json",
          updateId: 499,
          update: {
            update_id: 499,
            message: { chat: { id: 5715100649 }, text: "https://x.com/u/status/499" },
          },
        },
        {
          filename: "inbox_500.json",
          updateId: 500,
          update: {
            update_id: 500,
            message: { chat: { id: 5715100649 }, text: "https://x.com/u/status/500" },
          },
        },
        {
          filename: "inbox_501.json",
          updateId: 501,
          update: {
            update_id: 501,
            message: { chat: { id: 5715100649 }, text: "https://x.com/u/status/501" },
          },
        },
      ],
      clearInboxFiles: async ({ filenames }) => {
        cleared.push(...filenames);
      },
      pollOwnerUpdates: async ({ offset }) => ({
        nextOffset: offset,
        messages: [],
        callbacks: [],
      }),
      sendTelegramMessage: async () => ({ messageId: 1 }),
    }
  );

  assert.deepEqual(
    state.queue.map((q) => q.tweetId),
    ["500", "501"],
    "update 499 (< offset 500) skipped, 500 and 501 queued in order"
  );
  assert.equal(state.telegramOffset, 502);
  assert.deepEqual(cleared, [
    "inbox_499.json",
    "inbox_500.json",
    "inbox_501.json",
  ]);
});

test("saveState and clearInboxFiles retry transient GitHub Gist HTTP 409 Conflict from concurrent webhook PATCHes", async () => {
  let saveCalls = 0;
  await saveState({
    gistId: "g1",
    githubToken: "tok",
    state: defaultState(),
    retryDelayMs: 5,
    fetchImpl: async () => {
      saveCalls++;
      if (saveCalls < 3) return { ok: false, status: 409 };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  assert.equal(saveCalls, 3);

  let clearCalls = 0;
  await clearInboxFiles({
    gistId: "g1",
    githubToken: "tok",
    filenames: ["inbox_476262691.json"],
    retryDelayMs: 5,
    fetchImpl: async () => {
      clearCalls++;
      if (clearCalls < 2) return { ok: false, status: 409 };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  assert.equal(clearCalls, 2);
});
