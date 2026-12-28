// src/sync.js — клиент синхронизации с бэкендом.
import { createStore, isDiary } from "./storage.js?v=20261228-01";

const LEGACY_CFG_KEY = "tracker.sync.cfg.v1";
const CFG_KEY = "tracker.sync.cfg.v2";

export function chooseNewer(localUpdatedAt, remoteUpdatedAt) {
  return remoteUpdatedAt > localUpdatedAt ? "remote" : "local";
}

export function loadSyncConfig(ls) {
  const raw = ls.getItem(CFG_KEY) || ls.getItem(LEGACY_CFG_KEY);
  return raw ? JSON.parse(raw) : { apiUrl: "", token: "" };
}

export function saveSyncConfig(ls, cfg) {
  const { apiUrl, token, scope, original, userId, login } = cfg;
  // Старый клиент не знает про отдельные кэши. Не даём ему новый ключ.
  ls.setItem(CFG_KEY, JSON.stringify({ apiUrl: apiUrl || "", token: token || "", scope, original, userId, login }));
  ls.removeItem(LEGACY_CFG_KEY);
}

export function configChanged(key) {
  return key === CFG_KEY || key === LEGACY_CFG_KEY || key === null;
}

export function isConfigured(cfg) {
  return !!(cfg.apiUrl && cfg.token);
}

// Уже установленное приложение сохраняет исходные ключи хранилища. При
// переключении в одном браузере каждому другому аккаунту выделяем свой кэш.
export function accountStorage(ls, cfg) {
  if (!cfg.scope) return ls;
  const prefix = "tracker.account." + cfg.scope + ".";
  return {
    getItem: key => ls.getItem(prefix + key),
    setItem: (key, value) => ls.setItem(prefix + key, value),
    removeItem: key => ls.removeItem(prefix + key),
  };
}

async function accountId(cfg) {
  if (!isConfigured(cfg)) return "local";
  const identity = cfg.userId ? ["user", cfg.userId] : ["key", cfg.token];
  const bytes = new TextEncoder().encode(JSON.stringify([cfg.apiUrl.replace(/\/$/, ""), ...identity]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function checkApiUrl(apiUrl) {
  const url = new URL(apiUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) throw new Error("invalid API");
}

export async function connectAccount(ls, next, fetcher) {
  const current = loadSyncConfig(ls);
  checkApiUrl(next.apiUrl);
  if (!isConfigured(next)) throw new Error("missing credentials");
  if (current.token === next.token && current.apiUrl !== next.apiUrl) throw new Error("key belongs to another API");
  const client = createSyncClient(next, fetcher);
  const remote = await client.pull();
  if (!Number.isFinite(remote?.updatedAt) || remote.updatedAt < 0 ||
      (remote.state !== null && !isDiary(remote.state))) throw new Error("invalid state");
  const identity = remote.state === null ? await client.me() : null;
  if (remote.state === null && !(identity?.legacy === true && identity.profile === null) &&
      !(typeof identity?.profile?.name === "string" && identity.profile.name.trim())) throw new Error("invalid profile");
  const original = current.original || await accountId(current);
  const id = await accountId(next);
  const cfg = { ...next, original, scope: id === original ? "" : id };
  // Пока шёл запрос, другая вкладка могла переключиться на другой аккаунт.
  if (JSON.stringify(loadSyncConfig(ls)) !== JSON.stringify(current)) throw new Error("account changed");
  const store = createStore(accountStorage(ls, cfg));
  const { updatedAt: localTime, dirty } = store.getMeta();
  if (!dirty && (!localTime || remote.updatedAt > localTime)) {
    if (remote.state !== null) store.applyRemote(remote.state, remote.updatedAt);
    else if (identity.profile) {
      const empty = store.get();
      empty.settings.profile = identity.profile;
      store.applyRemote(empty, remote.updatedAt);
    }
  }
  // Данные прежней вкладки нельзя отправлять при подключении, даже если
  // сервер пуст. Ключ меняется лишь после успешной проверки и записи кэша.
  saveSyncConfig(ls, cfg);
}

function requestError(status) {
  return Object.assign(new Error("API " + status), { status });
}

export async function authenticate(ls, apiUrl, credentials, state, fetcher) {
  checkApiUrl(apiUrl);
  const previous = loadSyncConfig(ls);
  const action = state ? "register" : "login";
  const payload = { login: credentials.login.trim().toLowerCase(), password: credentials.password };
  if (state) Object.assign(payload, { profile: state.settings.profile, state });
  const response = await fetcher(apiUrl + "/auth/" + action, {
    method: "POST", cache: "no-store", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw requestError(response.status);
  const { token, userId, login } = await response.json();
  if (!userId || !token || !login || JSON.stringify(previous) !== JSON.stringify(loadSyncConfig(ls))) {
    throw new Error("account changed");
  }
  try {
    await connectAccount(ls, { apiUrl, token, userId, login }, fetcher);
  } catch (error) {
    // Аккаунт уже создан. При обрыве связи не предлагаем создавать его заново.
    error.registered = !!state;
    throw error;
  }
}

export function forgetSession(ls, cfg) {
  if (!cfg.userId || loadSyncConfig(ls).token !== cfg.token) return;
  saveSyncConfig(ls, { apiUrl: cfg.apiUrl, scope: "signed-out", original: cfg.original });
  if (cfg.scope) {
    const cache = accountStorage(ls, cfg);
    for (const key of ["tracker.state.v2", "tracker.meta.v2", "tracker.progress-map.v1", "tracker.progress.view"]) {
      cache.removeItem(key);
    }
  }
}

// fetcher инъектируется (в браузере — window.fetch) для тестируемости.
export function createSyncClient(cfg, fetcher) {
  const base = cfg.apiUrl.replace(/\/$/, "");
  const headers = { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" };
  return {
    async pull() {
      const res = await fetcher(`${base}/state`, { headers, cache: "no-store", redirect: "error" });
      if (!res.ok) throw requestError(res.status);
      return res.json(); // { state, updatedAt }
    },
    async push(state, updatedAt, baseUpdatedAt) {
      const res = await fetcher(`${base}/state`, {
        method: "PUT",
        redirect: "error",
        headers,
        body: JSON.stringify({ state, updatedAt, baseUpdatedAt }),
      });
      if (!res.ok) throw requestError(res.status);
      return res.json(); // { updatedAt }
    },
    async logout() {
      const res = await fetcher(`${base}/auth/logout`, { method: "POST", headers, redirect: "error", cache: "no-store" });
      if (!res.ok && res.status !== 401) throw requestError(res.status);
    },
    async me() {
      const res = await fetcher(`${base}/auth/me`, { headers, cache: "no-store", redirect: "error" });
      if (!res.ok) throw new Error("me failed: " + res.status);
      return res.json();
    },
  };
}
