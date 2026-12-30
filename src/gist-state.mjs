const STATE_FILENAME = "kirvemya_state.json";

export function defaultState() {
  return {
    telegramOffset: 0,
    queue: [],
    postedIds: [],
    pendingApprovals: [],
    reelCaption: "",
    igAccessToken: null,
    igSecretFingerprint: null,
    igTokenRefreshedAt: null,
    igRefreshBackoffUntil: null,
    lastScheduledSlotKey: null,
  };
}

export async function loadState({ gistId, githubToken, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "KirvemyaBot/1.0",
    },
  });
  if (!res.ok) {
    throw new Error(`Gist durumu okunamadı (HTTP ${res.status})`);
  }
  const data = await res.json();
  const raw = data?.files?.[STATE_FILENAME]?.content;
  if (!raw) return defaultState();
  const parsed = JSON.parse(raw);
  return { ...defaultState(), ...parsed };
}

export async function saveState({ gistId, githubToken, state, fetchImpl = fetch }) {
  // Keep postedIds bounded to most recent 2,000 IDs and pendingApprovals to 50 so Gist stays compact
  const boundedState = {
    ...state,
    postedIds: Array.isArray(state.postedIds)
      ? state.postedIds.slice(-2000)
      : [],
    pendingApprovals: Array.isArray(state.pendingApprovals)
      ? state.pendingApprovals.slice(-50)
      : [],
  };

  const res = await fetchImpl(`https://api.github.com/gists/${gistId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "KirvemyaBot/1.0",
    },
    body: JSON.stringify({
      files: {
        [STATE_FILENAME]: {
          content: JSON.stringify(boundedState, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Gist durumu kaydedilemedi (HTTP ${res.status})`);
  }
}

export async function loadInboxUpdates({
  gistId,
  githubToken,
  fetchImpl = fetch,
}) {
  const res = await fetchImpl(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "KirvemyaBot/1.0",
    },
  });
  if (!res.ok) {
    throw new Error(`Gist gelen kutusu okunamadı (HTTP ${res.status})`);
  }
  const data = await res.json();
  const files = data?.files || {};
  const items = [];

  for (const [filename, fileObj] of Object.entries(files)) {
    const m = filename.match(/^inbox_(\d+)\.json$/);
    if (!m || !fileObj?.content) continue;
    try {
      const update = JSON.parse(fileObj.content);
      const updateId =
        typeof update?.update_id === "number"
          ? update.update_id
          : Number(m[1]);
      items.push({ filename, updateId, update });
    } catch {
      items.push({ filename, updateId: Number(m[1]), update: null });
    }
  }

  items.sort((a, b) => a.updateId - b.updateId);
  return items;
}

export async function clearInboxFiles({
  gistId,
  githubToken,
  filenames,
  fetchImpl = fetch,
}) {
  if (!Array.isArray(filenames) || filenames.length === 0) return;
  const filesPayload = {};
  for (const fname of filenames) {
    filesPayload[fname] = null;
  }

  const res = await fetchImpl(`https://api.github.com/gists/${gistId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "KirvemyaBot/1.0",
    },
    body: JSON.stringify({ files: filesPayload }),
  });
  if (!res.ok) {
    throw new Error(`Gist gelen kutusu temizlenemedi (HTTP ${res.status})`);
  }
}
