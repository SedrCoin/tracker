export function loadConfig(env = process.env) {
  const token = env.TRACKER_TOKEN;
  if (!token?.trim()) throw new Error("TRACKER_TOKEN is required");
  const fatsecret =
    env.FATSECRET_CLIENT_ID && env.FATSECRET_CLIENT_SECRET
      ? {
          clientId: env.FATSECRET_CLIENT_ID,
          clientSecret: env.FATSECRET_CLIENT_SECRET,
          region: env.FATSECRET_REGION || "RU",
          language: env.FATSECRET_LANGUAGE || "ru",
        }
      : null;
  return {
    token,
    trustRealIp: env.TRACKER_TRUST_REAL_IP === "1",
    port: Number(env.PORT || 8787),
    dbPath: env.DB_PATH || "./data/tracker.json",
    allowOrigin: env.ALLOW_ORIGIN || "https://sedrcoin.github.io",
    maxBody: Number(env.MAX_BODY || 2_000_000),
    fatsecret,
    legacyDuolingo: env.TRACKER_LEGACY_DUOLINGO || "",
    fatsecretDiary: env.FATSECRET_OAUTH_KEY && env.FATSECRET_OAUTH_SECRET
      ? { key: env.FATSECRET_OAUTH_KEY, secret: env.FATSECRET_OAUTH_SECRET }
      : null,
  };
}
