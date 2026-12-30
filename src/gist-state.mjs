const STATE_FILENAME = "kirvemya_state.json";

export function defaultState() {
  return {
    telegramOffset: 0,
    queue: [],
    postedIds: [],
    reelCaption: "Takip etmeyi unutmayın @kirvemya",
    igAccessToken: null,
    igTokenRefreshedAt: null,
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
  return { ...defaultState(), ...JSON.parse(raw) };
}

export async function saveState({ gistId, githubToken, state, fetchImpl = fetch }) {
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
          content: JSON.stringify(state, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Gist durumu kaydedilemedi (HTTP ${res.status})`);
  }
}
