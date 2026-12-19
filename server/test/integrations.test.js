import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createApp } from "../app.js";
import { openDb } from "../db.js";
import { createActivityReader } from "../activity.js";
import { createFatSecretDiary } from "../fatsecret-diary.js";

test("phone key only submits observations for its own tracker and does not expose the diary", async (t) => {
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const db = openDb(":memory:");
  const account = db.createUser({ name: "Test" }, { chessSeries: { date: yesterday, count: 287, done: true } }, 1);
  const diary = {
    start: async () => ({ authorizeUrl: "https://authentication.fatsecret.com/oauth/authorize", pending: { token: "pending", secret: "private" } }),
    finish: async () => ({ token: "access", secret: "private" }),
    read: async () => ({ lunch: [{ name: "Apple", kcal: 80 }] }),
  };
  const handler = createApp({
    db, diary, token: "admin", allowOrigin: "https://tracker.example", maxBody: 8192,
    legacyDuolingo: "owner-profile",
    activity: { async duolingo() { return { streak: { count: 310, date: yesterday } }; } },
  });
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/trackerapi`;
  const call = (path, token, body) => fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const phone = await (await call("/integrations/phone-key", account.token, {})).json();
  assert.match(phone.key, /^phone_[0-9a-f]{64}$/);
  assert.equal((await call("/state", phone.key)).status, 401);
  assert.equal((await call("/integrations/fatsecret", phone.key)).status, 401);
  assert.deepEqual(await (await call("/integrations/activity", account.token)).json(), { username: "", streak: null });
  assert.deepEqual(await (await call("/integrations/activity", "admin")).json(), {
    username: "owner-profile", streak: { count: 310, date: yesterday },
  });
  assert.deepEqual(await (await call("/integrations/activity?username=", "admin")).json(), { username: "", streak: null });
  assert.equal((await call("/integrations/fitmind", account.token, { date: today })).status, 401);
  assert.equal((await call("/integrations/fitmind", phone.key, { date: "2026-02-31" })).status, 400);
  assert.equal((await call("/integrations/fitmind", phone.key, { dates: [today, today] })).status, 200);
  assert.deepEqual(await (await call("/integrations/fitmind", account.token)).json(), { dates: [today] });
  assert.deepEqual(await (await call("/integrations/fitmind", "admin")).json(), { dates: [] });
  assert.equal((await call("/integrations/chess", phone.key, { date: today, count: 288 })).status, 200);
  const chess = await (await call("/integrations/chess", account.token)).json();
  assert.deepEqual(chess, { streak: { date: today, count: 288, done: true } });

  assert.equal((await call("/integrations/fatsecret?date=" + yesterday, account.token)).status, 409);
  const start = await (await call("/integrations/fatsecret", account.token, { action: "start" })).json();
  assert.deepEqual(Object.keys(start), ["authorizeUrl"]);
  assert.equal((await call("/integrations/fatsecret", account.token, { action: "finish", verifier: "12345" })).status, 200);
  const meal = await call("/integrations/fatsecret?date=" + yesterday, account.token);
  assert.equal(meal.headers.get("cache-control"), "no-store");
  assert.deepEqual(await meal.json(), { meals: { lunch: [{ name: "Apple", kcal: 80 }] } });
  assert.equal((await call("/integrations/fatsecret?date=" + yesterday, "admin")).status, 409);
});

test("public Duolingo reads are cached and return only the dated series", async () => {
  let calls = 0;
  const reader = createActivityReader(async (url) => {
    calls += 1;
    assert.equal(new URL(url).searchParams.get("username"), "public-user");
    return Response.json({ users: [{ username: "PUBLIC-user", streakData: {
      currentStreak: { length: 310, startDate: "2026-01-15", endDate: "2026-12-19" },
    } }] });
  });
  assert.deepEqual(await reader.duolingo("public-user"), { streak: { count: 310, date: "2026-12-19" } });
  await reader.duolingo("public-user");
  assert.equal(calls, 1);
});

test("FatSecret request flow uses delegated credentials and returns the food diary by meal", async () => {
  const diary = createFatSecretDiary({
    key: "consumer",
    secret: "shared",
    fetcher: async (target, options) => {
      const url = new URL(target);
      const params = options.body || url.searchParams;
      assert.ok(params.get("oauth_signature"));
      assert.equal(params.get("oauth_consumer_key"), "consumer");
      if (url.pathname.endsWith("/request_token")) {
        assert.equal(options.method, "POST");
        assert.equal(params.get("oauth_callback"), "oob");
        return new Response("oauth_token=pending&oauth_token_secret=private&oauth_callback_confirmed=true");
      }
      if (url.pathname.endsWith("/access_token")) {
        assert.equal(params.get("oauth_token"), "pending");
        assert.equal(params.get("oauth_verifier"), "123");
        return new Response("oauth_token=access&oauth_token_secret=private-access");
      }
      assert.equal(params.get("oauth_token"), "access");
      assert.equal(params.get("date"), String(Date.parse("2026-12-19") / 86400_000));
      return Response.json({ food_entries: { food_entry: [
        { meal: "Lunch", food_entry_name: "Soup", calories: "120.5", protein: "8" },
        { meal: "Other", food_entry_name: "Apple", calories: "80" },
      ] } });
    },
  });
  const start = await diary.start();
  assert.equal(new URL(start.authorizeUrl).searchParams.get("oauth_token"), "pending");
  const access = await diary.finish(start.pending, "123");
  const meals = await diary.read(access, "2026-12-19");
  assert.deepEqual(meals.lunch, [{ name: "Soup", portion: "", kcal: 120.5, p: 8, f: 0, c: 0 }]);
  assert.equal(meals.snack[0].name, "Apple");
});
