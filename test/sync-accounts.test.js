import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultState } from "../src/logic.js";
import { createStore } from "../src/storage.js";
import { accountStorage, authenticate, connectAccount, createSyncClient, forgetSession, loadSyncConfig } from "../src/sync.js";

const owner = { apiUrl: "https://tracker.example/api", token: "test-owner-secret" };
const guest = { ...owner, token: "test-guest-secret" };

function diary(name, note) {
  const state = defaultState();
  state.settings.profile.name = name;
  state.habits = [{ id: "habit", name: "Запись " + name }];
  state.days["2022-01-03"] = { habits: { habit: true }, note };
  return state;
}

function storage(legacy = true) {
  const entries = new Map();
  const ls = {
    entries,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
  };
  if (legacy) ls.setItem("tracker.sync.cfg.v1", JSON.stringify(owner));
  createStore(ls).applyRemote(diary("A", "Локальные правки"), 500);
  return ls;
}

function activeStore(ls) {
  return createStore(accountStorage(ls, loadSyncConfig(ls)));
}

// Подключение может только читать данные выбранного аккаунта.
function readOnlyFetch(cfg, state, me) {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push(url);
    assert.equal(opts.method ?? "GET", "GET");
    assert.equal(opts.body, undefined);
    assert.equal(opts.headers.Authorization, "Bearer " + cfg.token);
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.redirect, "error");
    const body = url === cfg.apiUrl + "/state" ? state :
      url === cfg.apiUrl + "/auth/me" ? me : undefined;
    assert.notEqual(body, undefined, "Неожиданный запрос " + url);
    return { ok: true, json: async () => structuredClone(body) };
  };
  return { calls, fetcher };
}

test("смена ключа v1 на пустой аккаунт загружает только новый профиль и оставляет исходный дневник на месте", async () => {
  const ls = storage();
  const initial = activeStore(ls).get();
  ls.setItem("tracker.progress.view", "map");
  const profile = { ...defaultState().settings.profile, name: "B" };
  const { calls, fetcher } = readOnlyFetch(guest, { state: null, updatedAt: 0 }, { profile });
  await connectAccount(ls, guest, fetcher);
  assert.deepEqual(calls, [guest.apiUrl + "/state", guest.apiUrl + "/auth/me"]);
  assert.equal(ls.getItem("tracker.sync.cfg.v1"), null);
  assert.equal(loadSyncConfig(ls).token, guest.token);
  const current = activeStore(ls);
  assert.deepEqual(current.get().settings.profile, profile);
  assert.deepEqual(current.get().habits, []);
  assert.deepEqual(current.get().days, {});
  assert.equal(current.getMeta().updatedAt, 0);
  assert.deepEqual(createStore(ls).get(), initial);
  assert.equal(createStore(ls).getMeta().updatedAt, 500);
  const scoped = accountStorage(ls, loadSyncConfig(ls));
  assert.equal(scoped.getItem("tracker.progress.view"), null);
  scoped.setItem("tracker.progress.view", "stats");
  assert.equal(scoped.getItem("tracker.progress.view"), "stats");
  scoped.removeItem("tracker.progress.view");
  assert.equal(scoped.getItem("tracker.progress.view"), null);
  assert.equal(ls.getItem("tracker.progress.view"), "map");
  for (const key of ls.entries.keys()) {
    assert.ok(!key.includes(owner.token) && !key.includes(guest.token));
  }
});

test("старый ключ без профиля и данных открывает пустой дневник", async () => {
  const ls = storage();
  const { calls, fetcher } = readOnlyFetch(guest, { state: null, updatedAt: 0 }, { legacy: true, profile: null });
  await connectAccount(ls, guest, fetcher);
  assert.deepEqual(calls, [guest.apiUrl + "/state", guest.apiUrl + "/auth/me"]);
  const current = activeStore(ls).get();
  assert.equal(current.settings.profile.name, "");
  assert.deepEqual(current.days, {});
  assert.deepEqual(current.habits, []);
});

test("давность записей сравнивается только внутри аккаунта, включая возврат к владельцу с более свежими правками", async () => {
  const ls = storage();
  const initial = activeStore(ls).get();
  const other = diary("B", "Другой дневник");
  const api = readOnlyFetch(guest, { state: other, updatedAt: 10 });
  await connectAccount(ls, guest, api.fetcher);
  assert.deepEqual(api.calls, [guest.apiUrl + "/state"]);
  assert.deepEqual(activeStore(ls).get(), other);
  assert.equal(activeStore(ls).getMeta().updatedAt, 10);
  const edits = diary("B", "Несохранённые правки B");
  activeStore(ls).applyRemote(edits, 50);

  const prior = readOnlyFetch(owner, { state: diary("A", "Старая копия"), updatedAt: 20 });
  await connectAccount(ls, owner, prior.fetcher);
  assert.deepEqual(prior.calls, [owner.apiUrl + "/state"]);
  assert.equal(loadSyncConfig(ls).token, owner.token);
  assert.deepEqual(activeStore(ls).get(), initial);
  assert.equal(activeStore(ls).getMeta().updatedAt, 500);

  await connectAccount(ls, guest, api.fetcher);
  assert.deepEqual(activeStore(ls).get(), edits);
  assert.equal(activeStore(ls).getMeta().updatedAt, 50);
  const fresh = diary("A", "Обновление с другого устройства");
  await connectAccount(ls, owner, readOnlyFetch(owner, { state: fresh, updatedAt: 600 }).fetcher);
  assert.deepEqual(activeStore(ls).get(), fresh);
  assert.equal(activeStore(ls).getMeta().updatedAt, 600);
});

test("при первом подключении локальная история остаётся только на устройстве", async () => {
  const ls = storage(false);
  const local = activeStore(ls).get();
  const other = diary("B", "Облачная запись");
  const { calls, fetcher } = readOnlyFetch(guest, { state: other, updatedAt: 1 });
  await connectAccount(ls, guest, fetcher);
  assert.deepEqual(calls, [guest.apiUrl + "/state"]);
  assert.deepEqual(activeStore(ls).get(), other);
  assert.deepEqual(createStore(ls).get(), local);
  assert.equal(createStore(ls).getMeta().updatedAt, 500);
});

test("даже при более свежем локальном кэше повреждённый ответ не переключает аккаунт", async () => {
  const ls = storage();
  await connectAccount(ls, guest, readOnlyFetch(guest, { state: diary("B", "Запись"), updatedAt: 50 }).fetcher);
  const before = new Map(ls.entries);
  await assert.rejects(connectAccount(ls, owner, readOnlyFetch(owner, { state: {}, updatedAt: 5 }).fetcher));
  assert.deepEqual(ls.entries, before);
});

test("при 401 ключ и дневник остаются прежними", async () => {
  const ls = storage();
  const before = new Map(ls.entries);
  const fetcher = async () => ({ ok: false, status: 401 });
  await assert.rejects(connectAccount(ls, guest, fetcher), /401/);
  assert.deepEqual(ls.entries, before);
});

for (const [label, body, me] of [
  ["нет поля state", { updatedAt: 1 }],
  ["отрицательное время", { state: null, updatedAt: -1 }],
  ["повреждён дневник", { state: {}, updatedAt: 1 }],
  ["нет профиля у пустого аккаунта", { state: null, updatedAt: 0 }, {}],
]) {
  test("ошибочный ответ не меняет активный аккаунт и кэш — " + label, async () => {
    const ls = storage();
    const before = new Map(ls.entries);
    const { fetcher } = readOnlyFetch(guest, body, me);
    await assert.rejects(connectAccount(ls, guest, fetcher), error => error.code !== "ERR_ASSERTION");
    assert.deepEqual(ls.entries, before);
  });
}

test("прежний ключ не отправляется на другой адрес API", async () => {
  const ls = storage();
  const before = new Map(ls.entries);
  const another = { ...owner, apiUrl: "https://another.example/api" };
  const { calls, fetcher } = readOnlyFetch(another, { state: diary("B", "Тест"), updatedAt: 1 });
  await assert.rejects(connectAccount(ls, another, fetcher));
  assert.deepEqual(calls, []);
  assert.deepEqual(ls.entries, before);
});

test("запоздалый ответ не отменяет переключение в другой вкладке", async () => {
  const ls = storage();
  const third = { ...owner, token: "third-test-key" };
  const other = diary("C", "Данные третьего аккаунта");
  const delayed = readOnlyFetch(guest, { state: diary("B", "Данные B"), updatedAt: 1 });
  let afterSwitch;
  await assert.rejects(connectAccount(ls, guest, async (...args) => {
    await connectAccount(ls, third, readOnlyFetch(third, { state: other, updatedAt: 5 }).fetcher);
    afterSwitch = new Map(ls.entries);
    return delayed.fetcher(...args);
  }));
  assert.deepEqual(ls.entries, afterSwitch);
  assert.deepEqual(activeStore(ls).get(), other);
});

test("при входе дневник браузера не отправляется, пароль не сохраняется, выход очищает сессию", async () => {
  const ls = storage(false);
  const remote = diary("Другой", "Запись другого профиля");
  const credentials = { login: " New.User ", password: "example session password" };
  const fetcher = async (url, opts) => {
    if (url.endsWith("/auth/login")) {
      assert.deepEqual(JSON.parse(opts.body), { login: "new.user", password: credentials.password });
      assert.equal(opts.headers.Authorization, undefined);
      return Response.json({ login: "new.user", userId: "new-user-id", token: guest.token });
    }
    assert.equal(opts.headers.Authorization, "Bearer " + guest.token);
    if (url.endsWith("/auth/logout")) {
      assert.equal(opts.method, "POST");
      return Response.json({ ok: true });
    }
    assert.equal(url, guest.apiUrl + "/state");
    assert.equal(opts.body, undefined);
    return Response.json({ state: remote, updatedAt: 123 });
  };
  await authenticate(ls, guest.apiUrl, credentials, null, fetcher);
  assert.deepEqual(activeStore(ls).get(), remote);
  assert.equal(JSON.stringify([...ls.entries]).includes(credentials.password), false);
  const config = loadSyncConfig(ls);
  await createSyncClient(config, fetcher).logout();
  forgetSession(ls, config);
  const stored = JSON.stringify([...ls.entries]);
  assert.ok(!stored.includes(guest.token) && !stored.includes("Запись другого профиля"));
  assert.equal(loadSyncConfig(ls).token, "");
  assert.deepEqual(activeStore(ls).get().days, {});
});

test("отложенное подтверждение не теряет следующую правку и продвигает версию сервера", async () => {
  const ls = storage(false);
  const store = activeStore(ls);
  store.set(diary("A", "Раз"));
  const first = store.getMeta();
  assert.equal(first.baseUpdatedAt, 500);
  store.set(diary("A", "Два"));
  const next = store.getMeta();
  store.acknowledge(first.updatedAt, 1000);
  assert.equal(store.getMeta().baseUpdatedAt, 1000);
  assert.equal(store.getMeta().dirty, true);
  assert.equal(store.get().days["2022-01-03"].note, "Два");
  store.acknowledge(next.updatedAt, 1001);
  assert.deepEqual(store.getMeta(), { updatedAt: 1001 });
});

test("недоступная регистрация не превращается в локальный успех и не меняет прежний профиль", async () => {
  const ls = storage(false);
  const before = new Map(ls.entries);
  const payload = { login: "one", password: "example password" };
  await assert.rejects(authenticate(ls, guest.apiUrl, payload, diary("B", "Новая запись"),
    async () => new Response(null, { status: 409 })), { status: 409 });
  await assert.rejects(authenticate(ls, "http://example.org", payload, null, () => assert.fail()), /invalid API/);
  assert.deepEqual(ls.entries, before);
});
