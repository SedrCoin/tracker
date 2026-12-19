const DUOLINGO_USERS = "https://www.duolingo.com/2017-06-30/users";
const CACHE_DURATION = 5 * 60_000;

export function validActivityDate(value) {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function createActivityReader(fetcher = fetch) {
  const cache = new Map();

  async function get(url, headers = {}) {
    const cached = cache.get(url);
    if (cached?.until > Date.now()) return cached.data;
    const data = (async () => {
      const response = await fetcher(url, { headers, signal: AbortSignal.timeout(8000), redirect: "error" });
      if (!response.ok) throw Object.assign(new Error("provider unavailable"), { status: response.status });
      return response.json();
    })();
    if (cache.size >= 256) cache.delete(cache.keys().next().value);
    const entry = { until: Date.now() + CACHE_DURATION, data };
    cache.set(url, entry);
    try {
      return await data;
    } catch (error) {
      if (cache.get(url) === entry) cache.delete(url);
      throw error;
    }
  }

  return {
    async duolingo(username) {
      const params = new URLSearchParams({ username, fields: "users{username,streakData}" });
      const { users } = await get(`${DUOLINGO_USERS}?${params}`);
      const user = users?.find((item) => item.username.toLowerCase() === username);
      if (!user || !Object.hasOwn(user.streakData || {}, "currentStreak")) {
        throw Object.assign(new Error("profile data unavailable"), { status: 404 });
      }
      const streak = user.streakData.currentStreak;
      if (streak === null) return { streak: null };
      if (!Number.isSafeInteger(streak.length) || streak.length <= 0 || !validActivityDate(streak.endDate)) {
        throw new Error("invalid streak");
      }
      return { streak: { count: streak.length, date: streak.endDate } };
    },
  };
}
