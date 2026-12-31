const STATE_FILENAME = "kirvemya_state.json";

async function patchGistWithRetry({
  gistId,
  githubToken,
  files,
  errorPrefix,
  retryDelayMs = 450,
  maxAttempts = 4,
  fetchImpl = fetch,
}) {
  let lastStatus = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetchImpl(`https://api.github.com/gists/${gistId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "KirvemyaBot/1.0",
      },
      body: JSON.stringify({ files }),
    });
    if (res.ok) return res;
    lastStatus = res.status;
    if (
      ![409, 502, 503, 504].includes(res.status) ||
      attempt === maxAttempts
    ) {
      throw new Error(`${errorPrefix} (HTTP ${res.status})`);
    }
    await new Promise((r) => setTimeout(r, retryDelayMs * attempt));
  }
  throw new Error(`${errorPrefix} (HTTP ${lastStatus})`);
}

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

export async function saveState({
  gistId,
  githubToken,
  state,
  retryDelayMs = 450,
  fetchImpl = fetch,
}) {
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

  await patchGistWithRetry({
    gistId,
    githubToken,
    files: {
      [STATE_FILENAME]: {
        content: JSON.stringify(boundedState, null, 2),
      },
    },
    errorPrefix: "Gist durumu kaydedilemedi",
    retryDelayMs,
    fetchImpl,
  });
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
  retryDelayMs = 450,
  fetchImpl = fetch,
}) {
  if (!Array.isArray(filenames) || filenames.length === 0) return;
  const filesPayload = {};
  for (const fname of filenames) {
    filesPayload[fname] = null;
  }

  await patchGistWithRetry({
    gistId,
    githubToken,
    files: filesPayload,
    errorPrefix: "Gist gelen kutusu temizlenemedi",
    retryDelayMs,
    fetchImpl,
  });
}
