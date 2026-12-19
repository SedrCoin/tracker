import { createHmac, randomBytes } from "node:crypto";

const AUTH = "https://authentication.fatsecret.com/oauth";
const DIARY = "https://platform.fatsecret.com/rest/food-entries/v2";
const encode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
  "%" + char.charCodeAt(0).toString(16).toUpperCase());

export function createFatSecretDiary({ key, secret, fetcher = fetch }) {
  async function request(url, method, params, credentials) {
    const oauth = {
      oauth_consumer_key: key,
      oauth_signature_method: "HMAC-SHA1",
      oauth_nonce: randomBytes(16).toString("hex"),
      oauth_timestamp: String(Math.floor(Date.now() / 1000)),
      oauth_version: "1.0",
    };
    if (credentials) oauth.oauth_token = credentials.token;
    const pairs = Object.entries({ ...oauth, ...params }).map(([name, value]) => `${encode(name)}=${encode(value)}`);
    const base = [method, url, pairs.sort().join("&")].map(encode).join("&");
    const signingKey = `${encode(secret)}&${encode(credentials?.secret || "")}`;
    const oauth_signature = createHmac("sha1", signingKey).update(base).digest("base64");
    const query = new URLSearchParams({ ...oauth, ...params, oauth_signature });
    const target = method === "GET" ? `${url}?${query}` : url;
    const response = await fetcher(target, {
      method,
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      ...(method === "POST" && { body: query }),
    });
    if (!response.ok) throw new Error("fatsecret request failed");
    return response;
  }

  async function tokenResponse(url, method, params, credentials) {
    const response = await request(url, method, params, credentials);
    const form = new URLSearchParams(await response.text());
    const token = form.get("oauth_token");
    const secret = form.get("oauth_token_secret");
    if (!token || !secret || (params.oauth_callback && form.get("oauth_callback_confirmed") !== "true")) {
      throw new Error("fatsecret authorization failed");
    }
    return { token, secret };
  }

  return {
    async start() {
      const pending = await tokenResponse(`${AUTH}/request_token`, "POST", { oauth_callback: "oob" });
      return { pending, authorizeUrl: `${AUTH}/authorize?${new URLSearchParams({ oauth_token: pending.token })}` };
    },
    finish(pending, verifier) {
      return tokenResponse(`${AUTH}/access_token`, "GET", { oauth_verifier: verifier }, pending);
    },
    async read(credentials, date) {
      const dayNumber = Date.parse(date) / 86400_000;
      const response = await request(DIARY, "GET", { date: dayNumber, format: "json" }, credentials);
      const data = await response.json();
      if (data.error || !Object.hasOwn(data, "food_entries")) throw new Error("fatsecret diary unavailable");
      const meals = { breakfast: [], lunch: [], dinner: [], snack: [] };
      const raw = data.food_entries?.food_entry;
      for (const item of Array.isArray(raw) ? raw : raw ? [raw] : []) {
        const meal = String(item.meal || "").toLowerCase();
        const key = ["breakfast", "lunch", "dinner"].includes(meal) ? meal : "snack";
        meals[key].push({
          name: item.food_entry_name || item.food_entry_description || "Продукт",
          portion: item.food_entry_description || "",
          kcal: Number(item.calories) || 0,
          p: Number(item.protein) || 0,
          f: Number(item.fat) || 0,
          c: Number(item.carbohydrate) || 0,
        });
      }
      return meals;
    },
  };
}
