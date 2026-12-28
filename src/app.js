import { injectLiquidGlassFilter } from "./vendor/liquid-glass/core.js";
import { createStore } from "./storage.js?v=20261228-01";
import * as L from "./logic.js?v=20261228-01";
import * as Charts from "./charts.js?v=20261127-05";
import * as Sync from "./sync.js?v=20261228-01";
import { showAccountForm } from "./account-ui.js?v=20261228-01";
import { CHALLENGE_TEMPLATES, challengeTemplateById } from "./challenge-catalog.js";
import { createProgressMap } from "./progress-map.js?v=20261220-02";

import { exerciseCategory, exerciseLibrary, dayFigure, dayMuscles, muscleProfile } from "./exercise-catalog.js?v=20261227-01";
import { hasTraining, exerciseKey, exerciseLog, quickExercises, trainingHints, nextSetWeight, setWeightAt, promptEntries } from "./exercise-log.js?v=20261227-01";
import { catalogRow, rankedGroups, mountCatalog, mountMuscles, sessionLabel, setLabel } from "./exercise-picker.js?v=20261227-02";
import { mountExerciseHistory } from "./exercise-history-view.js?v=20261227-01";
import { workoutPrompt, exercisePrompt } from "./workout-prompt.js?v=20261226-01";
import { cardioMetrics, cardioNumber, cardioSpeed, cardioSummary } from "./cardio.js";
import { installDayPager } from "./day-pager.js?v=20261227-02";
import { glassTabs } from "./glass-tabs.js";
import {
  applyChess, applyDuolingo, displayedHabitStreak, fetchIntegration, manualNutritionMeals, markImportedDates, withDiaryMeals,
} from "./integrations.js?v=20261228-01";

const selectTabLens = glassTabs(document.getElementById("tabbar"));
let preferredBodySide = null;

function configuredApiUrl() {
  const explicit =
    (window.TRACKER_API_URL && String(window.TRACKER_API_URL).trim()) ||
    (document.querySelector('meta[name="tracker-api-url"]')?.content || "").trim();
  if (explicit) return explicit.replace(/\/$/, "");
  if (window.location.origin === "https://sedrcoin.github.io" && window.location.pathname.startsWith("/tracker/")) {
    return "https://blitsplus.ru/trackerapi";
  }
  if (window.location.protocol === "https:" && !window.location.hostname.endsWith("github.io")) {
    return `${window.location.origin}/trackerapi`;
  }
  return "";
}

function withDetectedSyncConfig(cfg) {
  if (cfg && cfg.apiUrl) return cfg;
  const apiUrl = configuredApiUrl();
  return apiUrl ? { ...(cfg || {}), apiUrl } : cfg;
}

const syncCfg = withDetectedSyncConfig(Sync.loadSyncConfig(window.localStorage));
const accountStorage = Sync.accountStorage(window.localStorage, syncCfg);
const store = createStore(accountStorage);
const progressMap = createProgressMap(accountStorage);
let syncStatus = "idle"; // idle | syncing | ok | offline
const APP_VERSION = "20261228-01";
const showNutrition = false;
let todayRoute = "main"; // main | nutrition
const mapAvailable = false;
let statsView = "stats"; // stats | map
try {
  if (mapAvailable && accountStorage.getItem("tracker.progress.view") === "map") statsView = "map";
} catch { /* The selected tab can also live in memory. */ }
let statsRange = "week"; // week | month
let statsEndDay = null;
let challengeDetailId = null;
let challengeStartDraft = null;
let calendarOpen = false;
let currentTab = "today";
const expandedWorkoutByDay = new Map();
const openStatGroups = new Set();
let onboardingStep = 0;
let onboardingDraft = null;

const MEALS = [
  { key: "breakfast", name: "Завтрак" },
  { key: "lunch", name: "Обед" },
  { key: "dinner", name: "Ужин" },
  { key: "snack", name: "Перекус" },
];
const MEASUREMENT_FIELDS = [
  { key: "biceps", name: "Бицепс", short: "Биц" },
  { key: "waist", name: "Талия", short: "Тал" },
  { key: "thigh", name: "Бедро", short: "Бед" },
  { key: "chest", name: "Грудь", short: "Гр" },
];
let addingMeal = null; // ключ приёма с открытой панелью добавления
let selectedFood = null; // выбранный из поиска продукт { id, name, per100g }
let manualOpen = false;
let activityRefresh;
let lastActivityRefresh = 0;
let lastIntegrationError = false;
const diaryDays = new Map();
let diaryStatus = null;
let diaryAuthUrl = "";

async function refreshActivity(force = false) {
  if (!Sync.isConfigured(syncCfg) || leaving || syncStatus === "conflict") return;
  if (activityRefresh) return activityRefresh;
  if (!force && Date.now() - lastActivityRefresh < 60_000) return;
  lastActivityRefresh = Date.now();
  const config = syncCfg;
  const username = store.get().settings.integrations?.duolingo;
  const duo = username === "" ? null : fetchIntegration(config, username
    ? "activity?" + new URLSearchParams({ username })
    : "activity");
  activityRefresh = Promise.allSettled([
    duo,
    fetchIntegration(config, "chess"),
    fetchIntegration(config, "fitmind"),
  ]).then(([duolingo, chess, fitmind]) => {
    if (leaving || syncCfg !== config) return;
    const state = store.get();
    const today = todayISO();
    lastIntegrationError = [duolingo, chess, fitmind].some(result => result.status === "rejected");
    let duoChanged = false;
    if (duolingo.value?.username && state.settings.integrations?.duolingo === username) {
      if (username === undefined) {
        (state.settings.integrations ||= {}).duolingo = duolingo.value.username;
        duoChanged = true;
      }
      duoChanged = applyDuolingo(state, duolingo.value.username, duolingo.value.streak, today) || duoChanged;
    }
    const chessChanged = chess.value && applyChess(state, chess.value.streak, today);
    const fitmindChanged = fitmind.value && markImportedDates(state, "meditation", "FitMind", fitmind.value.dates, today);
    if (duoChanged || chessChanged || fitmindChanged) {
      saveState(state);
      if (currentTab === "today" && document.getElementById("today-habits")) {
        document.getElementById("today-habits").innerHTML = habitsHtml(state, currentDay);
        wireHabits(state);
        refreshOpenCalendar(state);
      }
      if (currentTab === "stats") renderStats();
    }
  }).finally(() => { activityRefresh = null; });
  return activityRefresh;
}

function refreshDiary(date = currentDay, force = false) {
  if (!showNutrition || !Sync.isConfigured(syncCfg) || date > todayISO() || diaryStatus?.connected === false) return;
  const previous = diaryDays.get(date);
  if (previous?.pending || (!force && previous?.until > Date.now())) return previous.pending;
  const config = syncCfg;
  const entry = { meals: previous?.meals, until: Date.now() + 60_000 };
  diaryDays.set(date, entry);
  if (diaryDays.size > 35) diaryDays.delete(diaryDays.keys().next().value);
  entry.pending = fetchIntegration(config, "fatsecret?" + new URLSearchParams({ date })).then(({ meals }) => {
    if (syncCfg !== config || diaryDays.get(date) !== entry) return;
    entry.meals = meals;
    if (currentTab !== "today" || date !== currentDay) return;
    if (document.getElementById("today-nutrition")) renderNutrition();
    if (document.getElementById("nutrition-detail") && !addingMeal) renderNutritionDetail();
    refreshOpenCalendar(store.get());
  }).catch(error => {
    if (syncCfg !== config || diaryDays.get(date) !== entry) return;
    if (error.status === 409) diaryStatus = { connected: false };
    else entry.error = true;
    if (currentTab === "today" && date === currentDay && document.getElementById("nutrition-detail") && !addingMeal) {
      renderNutritionDetail();
    }
  }).finally(() => { entry.pending = null; });
  return entry.pending;
}

// Локальная запись + отложенная отправка на сервер.
function saveState(state) {
  store.set(state);
  schedulePush();
}

let toastTimer = null;
function notify(message, type = "ok") {
  let el = document.getElementById("app-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.className = `app-toast ${type}`;
  el.textContent = message;
  clearTimeout(toastTimer);
  requestAnimationFrame(() => el.classList.add("show"));
  toastTimer = setTimeout(() => el.classList.remove("show"), 2800);
}

function friendlySaveError(err) {
  const message = String((err && err.message) || err || "");
  if (err && (err.name === "QuotaExceededError" || err.code === 22)) return "Фото слишком тяжёлое для памяти браузера. Попробуй другое или меньше.";
  if (/413|too large/i.test(message)) return "Сохранено на телефоне, но сервер не принял размер данных. Нужно уменьшить фото или поднять лимит API.";
  if (/401|unauthorized/i.test(message)) return "Сохранено на телефоне, но сервер не принял токен. Нужно заново войти или проверить ключ.";
  if (/Failed to fetch|NetworkError|offline|sync failed/i.test(message)) return "Сохранено на телефоне, но сервер сейчас недоступен.";
  return "Не удалось сохранить профиль. Попробуй ещё раз.";
}

async function syncProfileState() {
  if (!Sync.isConfigured(syncCfg)) return "local";
  await pushNow({ throwOnError: true });
  return "synced";
}

function openAccountForm() {
  const local = store.get();
  const existing = profileComplete(local) || local.habits.length || local.weighIns.length ||
    local.settings.counters.length || local.measurements.length || local.challenges.length ||
    local.exercises.length || Object.keys(local.days).length;
  document.body.classList.add("auth-open");
  for (const screen of Object.values(screens)) {
    screen.replaceChildren();
    screen.classList.toggle("hidden", screen !== screens.today);
  }
  currentTab = "today";
  window.scrollTo(0, 0);
  showAccountForm(screens.today, {
    apiUrl: syncCfg.apiUrl,
    initialLogin: syncCfg.scope === "signed-out",
    local: existing ? local : null,
    measurements: MEASUREMENT_FIELDS,
    onDone: reloadAccount,
    onSkip: existing ? () => {
      accountStorage.setItem("tracker.deferRegistration", "1");
      document.body.classList.remove("auth-open");
      show("today");
    } : null,
  });
}

function syncFailure(error) {
  if (error?.status === 409) {
    setSyncStatus("conflict");
    notify("Есть изменения на другом устройстве. Проверь синхронизацию в настройках.", "warn");
  } else if (error?.status === 401) {
    setSyncStatus("expired");
  } else setSyncStatus("offline");
}

function syncStatusLabel() {
  return (
    {
      idle: "не настроено",
      syncing: "синхронизация…",
      ok: "синхронизировано",
      offline: "нет связи",
      conflict: "есть правки на двух устройствах",
      expired: "нужно войти заново",
    }[syncStatus] || ""
  );
}
function setSyncStatus(s) {
  syncStatus = s;
  const el = document.getElementById("sync-status");
  if (el) el.textContent = syncStatusLabel();
  const conflict = document.getElementById("sync-conflict");
  if (conflict) conflict.hidden = s !== "conflict";
  const expired = document.getElementById("auth-expired");
  if (expired) expired.hidden = s !== "expired";
}

const syncClient = Sync.createSyncClient(syncCfg, window.fetch.bind(window));
let pulling = null;
let pushing = null;
let leaving = false;

async function pullOnStart() {
  if (!Sync.isConfigured(syncCfg) || leaving) return;
  if (pulling) return pulling;
  pulling = (async () => {
    setSyncStatus("syncing");
    try {
      if (pushing) await pushing;
      const before = store.getMeta();
      const remote = await syncClient.pull();
      if (leaving || pushing) return;
      const meta = store.getMeta();
      if (before.updatedAt !== meta.updatedAt) return;
      if (meta.dirty) {
        if (remote.updatedAt !== meta.baseUpdatedAt) {
          // Если при записи пропал только ответ, повторная отправка не нужна.
          if (JSON.stringify(remote.state) !== JSON.stringify(store.get())) {
            throw Object.assign(new Error("state changed"), { status: 409 });
          }
          store.acknowledge(meta.updatedAt, remote.updatedAt);
        } else await pushNow({ throwOnError: true });
      } else if (remote.state && remote.updatedAt > meta.updatedAt) {
        store.applyRemote(remote.state, remote.updatedAt);
        show(currentTab);
      } else if (!syncCfg.userId && meta.updatedAt > remote.updatedAt) {
        // Отложенные изменения предыдущей версии клиента без флага dirty.
        await pushNow({ throwOnError: true, baseUpdatedAt: remote.updatedAt });
      }
      setSyncStatus("ok");
      flushAllSharedChallenges();
    } catch (error) {
      syncFailure(error);
    }
  })().finally(() => { pulling = null; });
  return pulling;
}

let pushTimer = null;
function reloadAccount() {
  leaving = true;
  clearTimeout(pushTimer);
  document.body.replaceChildren();
  window.location.reload();
}
window.addEventListener("storage", event => {
  if (event.storageArea === window.localStorage && Sync.configChanged(event.key)) reloadAccount();
});
window.addEventListener("pageshow", event => {
  if (event.persisted && Sync.loadSyncConfig(localStorage).token !== syncCfg.token) reloadAccount();
});
function schedulePush() {
  if (!Sync.isConfigured(syncCfg) || leaving) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 500);
}
async function pushNow(options = {}) {
  if (!Sync.isConfigured(syncCfg) || leaving) return;
  clearTimeout(pushTimer);
  try {
    if (pushing) await pushing;
    if (leaving) return;
    const meta = store.getMeta();
    if (!meta.dirty && options.baseUpdatedAt == null) return;
    setSyncStatus("syncing");
    pushing = syncClient.push(store.get(), meta.updatedAt, options.baseUpdatedAt ?? meta.baseUpdatedAt)
      .then(({ updatedAt }) => {
        if (leaving) return;
        store.acknowledge(meta.updatedAt, updatedAt);
        if (!store.getMeta().dirty) setSyncStatus("ok");
      }).finally(() => { pushing = null; });
    await pushing;
  } catch (error) {
    syncFailure(error);
    if (options.throwOnError) throw error;
  }
}

async function signOut(button) {
  button.disabled = true;
  try {
    await pushNow({ throwOnError: true });
    if (store.getMeta().dirty) throw new Error("pending");
    leaving = true;
    await syncClient.logout();
    Sync.forgetSession(window.localStorage, syncCfg);
    reloadAccount();
  } catch (error) {
    leaving = false;
    button.disabled = false;
    notify("Не удалось завершить синхронизацию. Дневник оставлен на устройстве.", "warn");
  }
}

const screens = {
  workouts: document.getElementById("screen-workouts"),
  today: document.getElementById("screen-today"),
  challenges: document.getElementById("screen-challenges"),
  stats: document.getElementById("screen-stats"),
  settings: document.getElementById("screen-settings"),
};

// ---------- Иконки (inline SVG, без эмодзи) ----------
const ICON = {
  arm: `<svg class="training-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 3.2 4.7 5C3 9.3 2 14 2.4 17.6c.1 1 1 1.8 2 2.1 5.3 1.7 11 1.7 15.9-1.6 1.8-1.3 2-4.1.6-5.8a5.4 5.4 0 0 0-8.8.8 5.3 5.3 0 0 0-4.4.5L7 9.2l2.4.1 2.2-2.1-1.4-3.1a1.9 1.9 0 0 0-2.7-.9Z"/><path d="M10.4 15.3c.4-.9 1-1.6 1.7-2.2M7.7 13.6l-.8.8"/></svg>`,
  chevL: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>`,
  chevR: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c1 3-2 4-2 7a2 2 0 104 0c0-1 0-1 .5-2 1.5 2 3.5 4 3.5 7a6 6 0 11-12 0c0-4 4-5 6-12z"/></svg>`,
  x: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M7 6l1 14h8l1-14"/></svg>`,
  bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 10-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>`,
};

// ---------- Даты ----------
function todayISO() {
  return L.toISO(new Date());
}
let currentDay = todayISO();

const MONTHS = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
const MONTHS_SHORT = ["янв","фев","мар","апр","май","июн","июл","авг","сен","окт","ноя","дек"];
const WEEKDAYS = ["воскресенье","понедельник","вторник","среда","четверг","пятница","суббота"];

function dayMonth(iso) {
  const d = L.parseISO(iso);
  return d.getDate() + " " + MONTHS[d.getMonth()];
}
function shortDate(iso, withYear = true) {
  const d = L.parseISO(iso);
  return d.getDate() + " " + MONTHS_SHORT[d.getMonth()] + (withYear ? " " + d.getFullYear() : "");
}
function weekday(iso) {
  const w = WEEKDAYS[L.parseISO(iso).getDay()];
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function challengePhotoIndex(date = new Date()) {
  return Math.floor(date.getHours() / 6);
}

function accountLabel() {
  if (syncCfg.login) return "@" + syncCfg.login;
  if (Sync.isConfigured(syncCfg)) return "Аккаунт подключён";
  return "Локальный профиль";
}

function profileComplete(state) {
  return !!(state.settings && state.settings.profile && state.settings.profile.name);
}

function profileAvatar(profile) {
  if (profile && profile.photo) return `<img src="${esc(profile.photo)}" alt="">`;
  const letter = ((profile && profile.name) || "?").trim().charAt(0).toUpperCase() || "?";
  return `<span>${esc(letter)}</span>`;
}

function readImageDataUrl(file, maxSide = 512, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать фото"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Не удалось открыть фото"));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pluralRu(n, one, few, many) {
  const v = Math.abs(Number(n)) % 100;
  const last = v % 10;
  if (v > 10 && v < 20) return many;
  if (last > 1 && last < 5) return few;
  return last === 1 ? one : many;
}

function getDay(state, iso) {
  if (!state.days[iso]) state.days[iso] = { workouts: [], habits: {}, note: "" };
  return state.days[iso];
}

function normalizeId(name, existing = []) {
  const base =
    String(name)
      .trim()
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "item";
  let id = base;
  let n = 1;
  const used = new Set(existing.map((x) => x.id));
  while (used.has(id)) id = `${base}-${n++}`;
  return id;
}

function sameName(a, b) {
  return exerciseKey(a) === exerciseKey(b);
}

function cleanExerciseName(name) {
  const cleaned = String(name || "")
    .replace(/[«»"']/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "Упражнение";
}

function ensureChallenges(state) {
  if (!Array.isArray(state.challenges)) state.challenges = [];
  return state.challenges;
}

function randomId(prefix = "c") {
  const bytes = new Uint8Array(4);
  window.crypto.getRandomValues(bytes);
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function challengeAccent(challenge) {
  return String((challenge && challenge.accent) || "hard").replace(/[^a-z0-9-]/gi, "");
}

function challengeDisplayStatus(challenge, refISO = todayISO()) {
  return L.challengeStatus(challenge, refISO);
}

function challengeDayProgress(challenge, refISO = todayISO()) {
  const duration = Number(challenge.durationDays || challenge.targetDays || 1) || 1;
  const raw = L.challengeDayNumber(challenge, refISO);
  return Math.max(1, Math.min(duration, raw));
}

function journalChallenges(state, date) {
  return ensureChallenges(state).filter(ch =>
    (ch.startDate || ch.anchorDate) <= date && date <= L.challengeEndDate(ch) &&
    challengeDisplayStatus(ch, date) === "active"
  );
}

function challengePercent(challenge, refISO = todayISO()) {
  const duration = Number(challenge.durationDays || 1) || 1;
  return Math.round(Math.min(1, Math.max(0, challengeDayProgress(challenge, refISO) / duration)) * 360);
}

function challengeCanCheck(challenge, iso = todayISO()) {
  const start = challenge.startDate;
  const end = L.challengeEndDate(challenge);
  if (!start || iso < start || iso > end || iso > todayISO()) return false;
  if (challenge.status === "stopped") return false;
  if (challenge.checks && challenge.checks[iso] === true) return true;
  return challengeDisplayStatus(challenge, iso) === "active";
}

function toggleChallengeCheck(state, challengeId, iso = todayISO()) {
  const challenge = ensureChallenges(state).find((ch) => ch.id === challengeId);
  if (!challenge || !challengeCanCheck(challenge, iso)) return false;
  if (!challenge.checks || typeof challenge.checks !== "object") challenge.checks = {};
  challenge.checks[iso] = challenge.checks[iso] !== true;
  if (challenge.shared) {
    if (!Array.isArray(challenge.shared.pendingChecks)) challenge.shared.pendingChecks = [];
    challenge.shared.pendingChecks = challenge.shared.pendingChecks.filter((item) => item.date !== iso);
    challenge.shared.pendingChecks.push({ date: iso, done: challenge.checks[iso] === true });
  }
  return true;
}

function templateToChallenge(template, values = {}) {
  const today = todayISO();
  const durationDays = Math.max(1, parseInt(values.durationDays || template.days || 30, 10) || 30);
  const name = String(values.name || template.name || "Челлендж").trim() || "Челлендж";
  const rules = Array.isArray(values.rules)
    ? values.rules
    : String(values.rulesText || "")
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean);
  return {
    id: randomId("c"),
    templateId: template.id === "custom" ? null : template.id,
    name,
    durationDays,
    startDate: values.startDate || today,
    strict: values.strict != null ? !!values.strict : !!template.strict,
    status: "active",
    checks: {},
    rules: rules.length ? rules : [...(template.rules || [])],
    accent: template.accent || "hard",
    photoUrl: "",
    shared: null,
  };
}

function challengeCardHtml(challenge, { compact = false, date = todayISO() } = {}) {
  const duration = Number(challenge.durationDays || 1) || 1;
  const done = L.challengeCompletedCount(challenge, date);
  const streak = L.challengeStreak(challenge, date);
  const status = challengeDisplayStatus(challenge, date);
  const checked = challenge.checks && challenge.checks[date] === true;
  const statusText = status === "done" ? "завершён" : status === "failed" ? "провален" : status === "stopped" ? "остановлен" : `${done}/${duration}`;
  return `<article class="challenge-card ${compact ? "compact" : ""} accent-${challengeAccent(challenge)}" data-open-challenge="${esc(challenge.id)}" style="--challenge-progress:${challengePercent(challenge, date)}deg">
    <div class="challenge-ring"><span>${challengeDayProgress(challenge, date)}</span></div>
    <div class="challenge-card-main">
      <div class="challenge-title">${esc(challenge.name)}</div>
      <div class="challenge-meta">День ${challengeDayProgress(challenge, date)} из ${duration} · стрик ${streak}</div>
      <div class="challenge-status">${esc(statusText)}</div>
    </div>
    ${date === todayISO() && status === "active" ? `<button class="challenge-check ${checked ? "done" : ""}" data-challenge-check="${esc(challenge.id)}" aria-label="Отметить сегодня">${ICON.check}</button>` : ""}
  </article>`;
}

function sharedParticipantsHtml(challenge) {
  const room = challenge.shared && challenge.shared.room;
  if (!room || !room.participants) return "";
  const rows = Object.entries(room.participants)
    .map(([id, p]) => {
      const participantChallenge = { ...challenge, checks: p.checks || {}, status: p.status || "active" };
      const done = L.challengeCompletedCount(participantChallenge);
      const streak = L.challengeStreak(participantChallenge, todayISO());
      const todayDone = p.checks && p.checks[todayISO()] === true;
      return `<div class="participant-row ${id === challenge.shared.participantId ? "me" : ""}">
        <div>
          <span>${esc(p.name)}</span>
          <b>${done}/${challenge.durationDays} · стрик ${streak}</b>
        </div>
        <em class="${todayDone ? "done" : ""}">${todayDone ? "сегодня" : "—"}</em>
      </div>`;
    })
    .join("");
  return `<section class="card participants-card">
    <div class="section-head"><div class="title">Участники</div><div class="stat-pill blue">${esc(room.code)}</div></div>
    ${rows}
  </section>`;
}

function templateCardHtml(template, compact = false) {
  return `<button class="template-card accent-${challengeAccent(template)} ${compact ? "compact" : ""}" data-template="${esc(template.id)}">
    <span>${esc(template.name)}</span>
    <b>${template.days} дней${template.strict ? " · жёсткий" : ""}</b>
  </button>`;
}

// ---------- Навигация по вкладкам ----------
function show(tab) {
  if (tab === "workouts" && !profileComplete(store.get())) tab = "today";
  const changed = currentTab !== tab;
  currentTab = tab;
  if (tab !== "workouts") screens.workouts.replaceChildren();
  for (const [name, el] of Object.entries(screens))
    el.classList.toggle("hidden", name !== tab);
  selectTabLens(tab);
  if (tab === "workouts") renderWorkoutDetailScreen();
  if (tab === "today") renderToday();
  if (tab === "challenges") renderChallenges();
  if (tab === "stats") renderStats();
  if (tab === "settings") renderSettings();
  if (changed) animateIn(screens[tab], 6);
}

document
  .querySelectorAll(".tab")
  .forEach((t) => t.addEventListener("click", () => {
    if (t.dataset.tab === "today") {
      if (currentTab === "today" && screens.today.querySelector(".day-switch")) {
        currentDay = todayISO();
        calendarOpen = false;
      }
      todayRoute = "main";
      addingMeal = null;
      selectedFood = null;
      manualOpen = false;
    }
    if (t.dataset.tab !== "challenges") {
      challengeDetailId = null;
      challengeStartDraft = null;
    }
    show(t.dataset.tab);
    window.scrollTo(0, 0);
  }));

// ---------- Экран «Сегодня» ----------
function todayButton() {
  return `<button type="button" class="return-today" data-go-today>Сегодня</button>`;
}

function goToToday() {
  currentDay = todayISO();
  calendarOpen = false;
  renderToday();
  window.scrollTo(0, 0);
}

function dayParts(s, date) {
  const today = todayISO();
  let big, sub;
  if (date === today) { big = "Сегодня"; sub = weekday(date) + ", " + dayMonth(date); }
  else if (date === L.addDays(today, -1)) { big = "Вчера"; sub = weekday(date) + ", " + dayMonth(date); }
  else if (date === L.addDays(today, 1)) { big = "Завтра"; sub = weekday(date) + ", " + dayMonth(date); }
  else { big = dayMonth(date); sub = weekday(date); }

  const dates = L.weekDates(date);
  const selected = dates.indexOf(date);
  const week = `<div class="date-strip" aria-label="Дни недели">
    <i class="date-indicator" aria-hidden="true" style="--column:${selected}"></i>
    ${dates.map((iso, index) => {
      const trained = hasTraining(s.days[iso]);
      return `<button type="button" data-weekday="${iso}" ${iso === today ? 'aria-current="date"' : ""} aria-label="${weekday(iso)}, ${dayMonth(iso)}${trained ? ", была тренировка" : ""}" aria-pressed="${iso === date}">
        <span>${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"][index]}</span><b>${L.parseISO(iso).getDate()}</b>
        ${trained ? ICON.arm : ""}
      </button>`;
    }).join("")}</div>`;
  return {
    title: `<div><div class="big">${big}</div><div class="sub">${sub}</div></div>`,
    date: `<div class="date-actions">
      <button class="calendar-open-btn" id="open-calendar" aria-label="Открыть календарь">${dayMonth(date)}</button>
      ${date !== today ? todayButton() : ""}
    </div>`,
    week, journal: journalHtml(s, date, today),
  };
}

function journalHtml(s, date, today) {
  const [mainChallenge, ...otherChallenges] = journalChallenges(s, date);
  const challengePhoto = challengePhotoIndex();
  const counters = Array.isArray(s.settings.counters) ? s.settings.counters : [];
  const customChallengeBg = mainChallenge && mainChallenge.photoUrl ? `background-image:url("${esc(mainChallenge.photoUrl)}")` : "";
  const counterCards = counters
    .map((c, i) => {
      const tone = c.tone || (i % 2 ? "spray" : "alco");
      const days = L.daysSince(c.startDate, date);
      const unit = pluralRu(days, "день", "дня", "дней");
      return `<div class="counter ${esc(tone)}">
        <div class="c-label">${esc(c.name)}</div>
        <div class="c-big">${days}</div>
        <div class="c-sub">${unit} · ${date > today ? "прогноз" : "с " + shortDate(c.startDate)}</div>
      </div>`;
    })
    .join("");

  const w = s.settings.weighIn;
  const isWeigh = L.isWeighInDay(w, date);
  const nextW = L.nextWeighInDate(w, date);
  const lastW = L.lastWeighInValue(s.weighIns, date);

  return `<div class="journal-page">
    ${counterCards ? `<div class="counters personal-counters">${counterCards}</div>` : ""}
    <div id="today-habits">${habitsHtml(s, date)}</div>
    <div class="support-heading">Дневник</div>
    <div class="counters">
      ${mainChallenge ? `<div class="counter hero challenge-photo-${challengePhoto}" data-open-challenge="${esc(mainChallenge.id)}" style="--challenge-progress: ${challengePercent(mainChallenge, date)}deg; ${customChallengeBg}">
        <div class="c-label">${esc(mainChallenge.name)}</div>
        <div class="c-row"><div class="c-big">${challengeDayProgress(mainChallenge, date)}</div><div class="c-pill">из ${mainChallenge.durationDays}</div></div>
        <div class="c-sub">${L.challengeCompletedCount(mainChallenge, date)} выполнено · стрик ${L.challengeStreak(mainChallenge, date)}</div>
        ${date === today && challengeCanCheck(mainChallenge, today) ? `<button class="hero-check ${mainChallenge.checks && mainChallenge.checks[today] ? "done" : ""}" data-challenge-check="${esc(mainChallenge.id)}">${mainChallenge.checks && mainChallenge.checks[today] ? "Готово" : "Выполнено"}</button>` : ""}
      </div>` : ""}
    </div>
    ${otherChallenges.length ? `<div class="today-challenge-list">${otherChallenges.map((ch) => challengeCardHtml(ch, { compact: true, date })).join("")}</div>` : ""}

    <div class="card">
      <div class="weigh-head">
        <div>
          <div class="eyebrow">Взвешивание</div>
          <div class="weigh-val"><b data-weigh-value>${lastW != null ? cardioNumber(lastW) : "—"}</b><span class="unit" ${lastW == null ? "hidden" : ""}>кг</span></div>
          <div class="weigh-sub">${isWeigh ? (date === today ? "Пора взвеситься" : "День взвешивания") : "Следующее · " + dayMonth(nextW)}</div>
        </div>
        ${isWeigh && date === today ? `<span class="badge-due">Сегодня</span>` : ""}
      </div>
      <div class="weigh-input">
        <input id="weigh-val" type="number" step="0.1" inputmode="decimal" placeholder="Вес, кг" />
        <button class="btn blue" id="weigh-save">Записать</button></div>
    </div>

    <div id="today-workouts">${workoutsHtml(s, date)}</div>
    <div id="today-measurements">${measurementsHtml(s, date)}</div>
    ${showNutrition ? '<div id="today-nutrition"></div>' : ""}
    <div id="today-note">${noteHtml(s, date)}</div>
    </div>`;
}

function renderToday() {
  const s = store.get();
  if (!profileComplete(s)) {
    renderOnboarding(s);
    return;
  }
  if (showNutrition && todayRoute === "nutrition") {
    renderNutritionDetailScreen();
    return;
  }

  // возврат на главный экран закрывает временные панели
  addingMeal = null;
  selectedFood = null;
  manualOpen = false;
  const { title, date, week, journal } = dayParts(s, currentDay);
  screens.today.innerHTML = `
    <div class="day-switch" data-today="${todayISO()}">
      <div class="account-header">
        <button class="account-hero" id="open-profile" aria-label="Открыть профиль">
          <div class="avatar">${profileAvatar(s.settings.profile)}</div>
          <div class="account-title" data-day-track="title">${title}</div>
        </button>
        <button class="bell-btn" id="account-sync" aria-label="Синхронизировать">${ICON.bell}</button>
      </div>
      <div class="day-nav">
        <button class="navbtn" id="day-prev" aria-label="Назад">${ICON.chevL}</button>
        <div data-day-track="date">${date}</div>
        <button class="navbtn" id="day-next" aria-label="Вперёд">${ICON.chevR}</button>
      </div>
      <div data-day-track="week">${week}</div>
    </div>
    <div id="day-calendar-layer">${calendarOpen ? calendarHtml(s, currentDay) : ""}</div>
    <div data-day-track="journal">${journal}</div>
  `;

  screens.today.querySelectorAll("[data-weekday]").forEach(button => {
    button.onclick = () => { currentDay = button.dataset.weekday; calendarOpen = false; renderToday(); };
  });
  document.getElementById("day-prev").addEventListener("click", () => {
    currentDay = L.addDays(currentDay, -1);
    todayRoute = "main";
    calendarOpen = false;
    renderToday();
  });
  document.getElementById("day-next").addEventListener("click", () => {
    currentDay = L.addDays(currentDay, 1);
    todayRoute = "main";
    calendarOpen = false;
    renderToday();
  });

  {
    document.getElementById("weigh-save").addEventListener("click", () => {
      const val = parseFloat(document.getElementById("weigh-val").value);
      if (!isFinite(val) || val <= 0 || val > 500) { notify("Введи вес от 0 до 500 кг", "error"); return; }
      const st = store.get();
      st.weighIns = st.weighIns.filter((x) => x.date !== currentDay);
      st.weighIns.push({ date: currentDay, weight: val });
      saveState(st);
      screens.today.querySelector("[data-weigh-value]").textContent = cardioNumber(val);
      screens.today.querySelector(".weigh-val .unit").hidden = false;
      document.getElementById("weigh-val").value = "";
      refreshOpenCalendar(st);
    });
  }

  document.getElementById("open-profile").addEventListener("click", () => renderProfileEditor());
  const accountSync = document.getElementById("account-sync");
  if (accountSync) accountSync.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!Sync.isConfigured(syncCfg)) { show("settings"); notify("Подключи синхронизацию в настройках", "warn"); return; }
    await pullOnStart();
    await Promise.all([refreshActivity(true), refreshDiary(currentDay, true)]);
    notify(syncStatus !== "ok" ? syncStatusLabel() :
      lastIntegrationError ? "Часть подключений пока недоступна" : "Данные синхронизированы",
      syncStatus === "ok" && !lastIntegrationError ? "ok" : "warn");
    renderToday();
  });
  screens.today.querySelector(".day-switch [data-go-today]")?.addEventListener("click", goToToday);
  document.getElementById("open-calendar").addEventListener("click", () => {
    calendarOpen = true;
    renderToday();
  });
  screens.today.querySelectorAll("[data-open-challenge]").forEach((el) =>
    el.addEventListener("click", () => {
      challengeDetailId = el.dataset.openChallenge;
      challengeStartDraft = null;
      show("challenges");
    })
  );
  screens.today.querySelectorAll("[data-challenge-check]").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const st = store.get();
      if (toggleChallengeCheck(st, btn.dataset.challengeCheck, currentDay)) {
        saveState(st);
        flushSharedChallenge(btn.dataset.challengeCheck).then((ok) => ok && renderToday());
        renderToday();
      }
    })
  );
  wireDayCalendar();
  wireJournal();
  wireMeasurements();
  if (showNutrition) { renderNutrition(); refreshDiary(); }
  wireHabits(s);
  wireNote();
}

function renderDetailShell({ title, sub, accent, bodyId, screen = screens.today, onBack }) {
  screen.innerHTML = `
    <div class="detail-top">
      <button class="navbtn detail-back" id="detail-back" aria-label="Назад">${ICON.chevL}</button>
      <div>
        <div class="detail-kicker">${esc(sub)}</div>
        <h1>${esc(title)}</h1>
      </div>
    </div>
    <div class="detail-accent ${accent || ""}"></div>
    <div id="${bodyId}"></div>
  `;
  screen.querySelector("#detail-back").addEventListener("click", () => {
    if (onBack) {
      onBack();
      return;
    }
    todayRoute = "main";
    addingMeal = null;
    selectedFood = null;
    manualOpen = false;
    renderToday();
  });
}

function renderOnboarding(state) {
  const existing = (state.settings && state.settings.profile) || {};
  if (!onboardingDraft) onboardingDraft = { name: existing.name || "", height: existing.height || "", weight: existing.weight || "", measurements: {}, photo: existing.photo || "" };
  const step = Math.max(0, Math.min(2, onboardingStep));
  const stepBody = [
    `<div class="onboard-step">
      <h1>Как тебя зовут?</h1>
      <p>Это имя увидят участники общих челленджей.</p>
      <label class="onboard-field">Имя
        <input id="onboard-name" autocomplete="name" value="${esc(onboardingDraft.name)}">
      </label>
    </div>`,
    `<div class="onboard-step">
      <h1>Рост и вес</h1>
      <p>Можно пропустить, но с ними прогресс по телу будет полезнее.</p>
      <div class="onboard-grid big-inputs">
        <label class="onboard-field">Рост
          <input id="onboard-height" type="number" inputmode="decimal" placeholder="см" value="${esc(onboardingDraft.height)}">
        </label>
        <label class="onboard-field">Вес
          <input id="onboard-weight" type="number" step="0.1" inputmode="decimal" placeholder="кг" value="${esc(onboardingDraft.weight)}">
        </label>
      </div>
    </div>`,
    `<div class="onboard-step">
      <h1>Замеры</h1>
      <p>Необязательно. Заполни сейчас или добавишь позже на главной.</p>
      <div class="onboard-grid measure">
        ${MEASUREMENT_FIELDS.map((f) => `<label class="onboard-field">${esc(f.name)}
          <input data-onboard-measure="${esc(f.key)}" type="number" step="0.1" inputmode="decimal" placeholder="см" value="${esc(onboardingDraft.measurements[f.key] || "")}">
        </label>`).join("")}
      </div>
    </div>`,
  ][step];
  screens.today.innerHTML = `
    <div class="onboarding">
      <div class="onboarding-card">
        <div class="onboard-top-actions">
          ${step > 0 ? `<button class="mini-link left" id="onboard-back">Назад</button>` : "<span></span>"}
          ${step > 0 ? `<button class="mini-link" id="onboard-skip">Пропустить</button>` : "<span></span>"}
        </div>
        <div class="onboard-progress">
          ${[0, 1, 2].map((i) => `<span class="${i <= step ? "active" : ""}"></span>`).join("")}
        </div>
        ${stepBody}
        <div class="onboard-actions">
          <button class="btn" id="onboard-next">${step === 2 ? "Сохранить профиль" : "Дальше"}</button>
        </div>
        <div class="onboard-note" id="onboard-note">${syncCfg.apiUrl ? "Профиль и дневник синхронизируются с сервером." : "Профиль и дневник останутся в этом браузере."}</div>
      </div>
    </div>`;

  const collectStep = () => {
    const nameInput = document.getElementById("onboard-name");
    if (nameInput) onboardingDraft.name = nameInput.value.trim();
    const heightInput = document.getElementById("onboard-height");
    if (heightInput) onboardingDraft.height = heightInput.value.trim();
    const weightInput = document.getElementById("onboard-weight");
    if (weightInput) onboardingDraft.weight = weightInput.value.trim();
    document.querySelectorAll("[data-onboard-measure]").forEach((inp) => {
      onboardingDraft.measurements[inp.dataset.onboardMeasure] = inp.value.trim();
    });
  };
  const finish = async () => {
    if (next.disabled) return;
    collectStep();
    if (!onboardingDraft.name) {
      onboardingStep = 0;
      renderOnboarding(store.get());
      setTimeout(() => {
        const note = document.getElementById("onboard-note");
        if (note) note.textContent = "Введите имя, чтобы создать профиль.";
      });
      return;
    }
    const height = parseFloat(onboardingDraft.height);
    const weight = parseFloat(onboardingDraft.weight);
    const measurements = {};
    for (const [key, raw] of Object.entries(onboardingDraft.measurements || {})) {
      const v = parseFloat(raw);
      if (isFinite(v)) measurements[key] = Math.round(v * 10) / 10;
    }
    const st = store.get();
    const profile = {
      name: onboardingDraft.name,
      height: isFinite(height) ? Math.round(height * 10) / 10 : null,
      weight: isFinite(weight) ? Math.round(weight * 10) / 10 : null,
      photo: onboardingDraft.photo || "",
      measurements,
    };
    st.settings.profile = profile;
    if (profile.weight != null && !(st.weighIns || []).some((w) => w.date === currentDay)) {
      st.weighIns.push({ date: currentDay, weight: profile.weight });
    }
    if (Object.keys(measurements).length) {
      const list = ensureMeasurements(st);
      list.push({ date: currentDay, ...measurements });
    }
    let localSaved = false;
    for (const button of screens.today.querySelectorAll(".onboarding button")) button.disabled = true;
    try {
      store.set(st);
      localSaved = true;
      await syncProfileState();
      onboardingDraft = null;
      onboardingStep = 0;
      renderToday();
    } catch (e) {
      const note = document.getElementById("onboard-note");
      if (note) note.textContent = friendlySaveError(e);
      if (localSaved) setTimeout(renderToday, 700);
      else for (const button of screens.today.querySelectorAll(".onboarding button")) button.disabled = false;
    }
  };
  const next = document.getElementById("onboard-next");
  next.addEventListener("click", () => {
    collectStep();
    if (step === 0 && !onboardingDraft.name) {
      document.getElementById("onboard-note").textContent = "Введите имя, чтобы продолжить.";
      return;
    }
    if (step < 2) {
      onboardingStep = step + 1;
      renderOnboarding(store.get());
    } else finish();
  });
  const back = document.getElementById("onboard-back");
  if (back) back.addEventListener("click", () => {
    collectStep();
    onboardingStep = Math.max(0, step - 1);
    renderOnboarding(store.get());
  });
  const skip = document.getElementById("onboard-skip");
  if (skip) skip.addEventListener("click", () => {
    collectStep();
    if (step < 2) {
      onboardingStep = step + 1;
      renderOnboarding(store.get());
    } else finish();
  });
}

function renderProfileEditor() {
  const st = store.get();
  const profile = st.settings.profile || {};
  renderDetailShell({ title: "Аккаунт", sub: accountLabel(), accent: "workout", bodyId: "profile-detail" });
  document.getElementById("profile-detail").innerHTML = `
    <div class="detail-panel profile-panel">
      <div class="profile-photo-row">
        <div class="avatar big" id="profile-photo-preview">${profileAvatar(profile)}</div>
        <button class="btn ghost" id="profile-photo-btn">Сменить фото</button>
        <input type="file" id="profile-photo-file" accept="image/*" hidden>
      </div>
      <label class="onboard-field">Имя<input id="profile-name" value="${esc(profile.name || "")}"></label>
      <div class="onboard-grid">
        <label class="onboard-field">Рост, см<input id="profile-height" type="number" inputmode="decimal" value="${esc(profile.height || "")}" placeholder="178"></label>
        <label class="onboard-field">Вес, кг<input id="profile-weight" type="number" step="0.1" inputmode="decimal" value="${esc(profile.weight || "")}" placeholder="78.5"></label>
      </div>
      <button class="btn" id="profile-save">Сохранить</button>
    </div>`;
  let photo = profile.photo || "";
  document.getElementById("profile-photo-btn").addEventListener("click", () => document.getElementById("profile-photo-file").click());
  document.getElementById("profile-photo-file").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      photo = await readImageDataUrl(file, 512, 0.84);
      document.getElementById("profile-photo-preview").innerHTML = `<img src="${esc(photo)}" alt="">`;
    } catch (e) {
      notify(friendlySaveError(e), "error");
    }
  });
  document.getElementById("profile-save").addEventListener("click", async () => {
    const saveBtn = document.getElementById("profile-save");
    const next = store.get();
    const height = parseFloat(document.getElementById("profile-height").value);
    const weight = parseFloat(document.getElementById("profile-weight").value);
    next.settings.profile = {
      ...(next.settings.profile || {}),
      name: document.getElementById("profile-name").value.trim() || "Профиль",
      height: isFinite(height) ? Math.round(height * 10) / 10 : null,
      weight: isFinite(weight) ? Math.round(weight * 10) / 10 : null,
      photo,
    };
    saveBtn.disabled = true;
    saveBtn.textContent = "Сохраняю...";
    let localSaved = false;
    try {
      store.set(next);
      localSaved = true;
      const syncResult = await syncProfileState();
      if (syncResult === "synced") {
        notify("Профиль сохранён и синхронизирован", "ok");
      } else {
        notify("Профиль сохранён на устройстве", "ok");
      }
      renderToday();
    } catch (e) {
      notify(friendlySaveError(e), localSaved ? "warn" : "error");
      if (localSaved) {
        renderToday();
        return;
      }
      saveBtn.disabled = false;
      saveBtn.textContent = "Сохранить";
    }
  });
}

function ensureMeasurements(state) {
  if (!Array.isArray(state.measurements)) state.measurements = [];
  return state.measurements;
}

function measurementForDate(state, iso) {
  return ensureMeasurements(state).find((m) => m.date === iso) || null;
}

function dayHasActivity(state, iso) {
  const d = state.days[iso];
  const hasWorkout = hasTraining(d);
  const hasHabit = L.completedHabitIds(d).length > 0;
  const hasNote = !!(d && (d.note || "").trim());
  const hasNutrition = showNutrition && L.dayNutritionTotals(withDiaryMeals(d, diaryDays.get(iso)?.meals)).kcal > 0;
  const hasWeight = (state.weighIns || []).some((w) => w.date === iso);
  const hasMeasurement = ensureMeasurements(state).some((m) => m.date === iso);
  const hasChallenge = ensureChallenges(state).some((ch) => ch.checks && ch.checks[iso] === true);
  return hasWorkout || hasHabit || hasNote || hasNutrition || hasWeight || hasMeasurement || hasChallenge;
}

function dayActivityLevel(state, iso) {
  const d = state.days[iso] || {};
  let level = 0;
  if (hasTraining(d)) level += 1;
  if (L.completedHabitIds(d).length) level += 1;
  if (showNutrition && L.dayNutritionTotals(withDiaryMeals(d, diaryDays.get(iso)?.meals)).kcal) level += 1;
  if ((state.weighIns || []).some((w) => w.date === iso)) level += 1;
  if (ensureMeasurements(state).some((m) => m.date === iso)) level += 1;
  if (ensureChallenges(state).some((ch) => ch.checks && ch.checks[iso] === true)) level += 1;
  return Math.min(3, level);
}

function calendarHtml(state, selectedISO) {
  const today = todayISO();
  const selected = L.parseISO(selectedISO);
  const monthStart = new Date(selected.getFullYear(), selected.getMonth(), 1);
  const firstGridDay = new Date(monthStart);
  const mondayOffset = (monthStart.getDay() + 6) % 7;
  firstGridDay.setDate(monthStart.getDate() - mondayOffset);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(firstGridDay);
    d.setDate(firstGridDay.getDate() + i);
    const iso = L.toISO(d);
    const inMonth = d.getMonth() === selected.getMonth();
    const level = dayActivityLevel(state, iso);
    const trained = hasTraining(state.days[iso]);
    cells.push(`<button ${iso === today ? 'aria-current="date"' : ""} aria-label="${shortDate(iso)}${trained ? ", была тренировка" : ""}" class="day-cell ${inMonth ? "" : "muted"} ${iso === selectedISO ? "selected" : ""} ${level ? `active level-${level}` : ""}" data-cal-day="${iso}">
      <span>${d.getDate()}</span>${trained ? ICON.arm : ""}
    </button>`);
  }
  return `<div class="calendar-overlay">
  <div class="calendar-card card">
    <div class="calendar-head">
      <button class="navbtn small" id="cal-prev" aria-label="Предыдущий месяц">${ICON.chevL}</button>
      <div class="calendar-title">${selected.toLocaleDateString("ru-RU", { month: "long" })} ${selected.getFullYear()}</div>
      <button class="navbtn small" id="cal-next" aria-label="Следующий месяц">${ICON.chevR}</button>
      <button class="calendar-close" id="cal-close" aria-label="Закрыть">${ICON.x}</button>
    </div>
    <div class="calendar-weekdays">${["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => `<span>${d}</span>`).join("")}</div>
    <div class="calendar-grid">${cells.join("")}</div>
    ${selectedISO !== today ? todayButton() : ""}
  </div></div>`;
}

function shiftCalendarMonth(delta) {
  const d = L.parseISO(currentDay);
  d.setMonth(d.getMonth() + delta, 1);
  currentDay = L.toISO(d);
  calendarOpen = true;
  renderToday();
}

function refreshOpenCalendar(state) {
  if (!calendarOpen) return;
  document.getElementById("day-calendar-layer").innerHTML = calendarHtml(state, currentDay);
  wireDayCalendar();
}

function wireDayCalendar() {
  if (!calendarOpen) return;
  document.querySelector(".calendar-card [data-go-today]")?.addEventListener("click", goToToday);
  const prev = document.getElementById("cal-prev");
  const next = document.getElementById("cal-next");
  if (prev) prev.addEventListener("click", () => shiftCalendarMonth(-1));
  if (next) next.addEventListener("click", () => shiftCalendarMonth(1));
  const close = document.getElementById("cal-close");
  if (close) close.addEventListener("click", () => {
    calendarOpen = false;
    renderToday();
  });
  document.querySelectorAll("[data-cal-day]").forEach((btn) =>
    btn.addEventListener("click", () => {
      currentDay = btn.dataset.calDay;
      calendarOpen = false;
      todayRoute = "main";
      renderToday();
    })
  );
}

function ensureNutrition(day) {
  if (!day.nutrition || !day.nutrition.meals) {
    day.nutrition = { meals: manualNutritionMeals(day.nutrition) };
  }
  return day.nutrition;
}

function apiBase() {
  return (syncCfg.apiUrl || "").replace(/\/$/, "");
}
function inviteLink(code) {
  const basePath = window.location.pathname.replace(/\/?index\.html$/, "/");
  const api = apiBase();
  const query = api ? `?api=${encodeURIComponent(api)}` : "";
  if (window.location.protocol === "file:") return `challenge.html${query}#${code}`;
  return `${window.location.origin}${basePath}challenge.html${query}#${code}`;
}
function sharedApiBase(shared) {
  return ((shared && shared.api) || apiBase()).replace(/\/$/, "");
}
async function createRoomForChallenge(challenge) {
  if (!syncCfg.apiUrl) throw new Error("api required");
  if (!syncCfg.token) { openAccountForm(); throw new Error("registration required"); }
  const state = store.get();
  const profile = (state.settings && state.settings.profile) || {};
  const res = await window.fetch(`${apiBase()}/rooms`, {
    method: "POST",
    headers: { Authorization: `Bearer ${syncCfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: challenge.name,
      durationDays: challenge.durationDays,
      startDate: challenge.startDate,
      strict: !!challenge.strict,
      rules: challenge.rules || [],
      checks: challenge.checks || {},
      participantName: profile.name || "Участник",
    }),
  });
  if (!res.ok) throw new Error("room create failed: " + res.status);
  return res.json();
}
async function fetchRoom(shared) {
  const res = await window.fetch(`${sharedApiBase(shared)}/rooms/${encodeURIComponent(shared.code)}`);
  if (!res.ok) throw new Error("room fetch failed: " + res.status);
  return (await res.json()).room;
}
async function joinRoomByCode(code, name) {
  const cleanCode = String(code || "").trim().toUpperCase();
  const res = await window.fetch(`${apiBase()}/rooms/${encodeURIComponent(cleanCode)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error("room join failed: " + res.status);
  return res.json();
}
async function postRoomCheck(shared, check) {
  const res = await window.fetch(`${sharedApiBase(shared)}/rooms/${encodeURIComponent(shared.code)}/checkin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      participantId: shared.participantId,
      secret: shared.secret,
      date: check.date,
      done: !!check.done,
    }),
  });
  if (!res.ok) throw new Error("room checkin failed: " + res.status);
  return (await res.json()).room;
}
async function flushSharedChallenge(challengeId) {
  const st = store.get();
  const challenge = ensureChallenges(st).find((ch) => ch.id === challengeId);
  if (!challenge || !challenge.shared) return false;
  const pending = [...(challenge.shared.pendingChecks || [])];
  let room = null;
  try {
    for (const check of pending) room = await postRoomCheck(challenge.shared, check);
    if (!room) room = await fetchRoom(challenge.shared);
    challenge.shared.room = room;
    challenge.shared.pendingChecks = [];
    store.set(st);
    schedulePush();
    return true;
  } catch {
    return false;
  }
}
async function flushAllSharedChallenges() {
  const ids = ensureChallenges(store.get())
    .filter((ch) => ch.shared && Array.isArray(ch.shared.pendingChecks) && ch.shared.pendingChecks.length)
    .map((ch) => ch.id);
  for (const id of ids) await flushSharedChallenge(id);
}
async function foodSearch(q) {
  const r = await window.fetch(`${apiBase()}/foods/search?q=${encodeURIComponent(q)}`, {
    headers: { Authorization: `Bearer ${syncCfg.token}` },
  });
  if (!r.ok) throw new Error("поиск " + r.status);
  return (await r.json()).foods || [];
}
async function foodGet(id) {
  const r = await window.fetch(`${apiBase()}/foods/get?id=${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${syncCfg.token}` },
  });
  if (!r.ok) throw new Error("деталь " + r.status);
  return (await r.json()).food;
}

function renderNutrition() {
  const s = store.get();
  const manual = getDay(s, currentDay);
  ensureNutrition(manual);
  const imported = diaryDays.get(currentDay)?.meals;
  const day = withDiaryMeals(manual, imported);
  const totals = L.dayNutritionTotals(day);
  const mealSummary = MEALS.map((m) => {
    const entries = day.nutrition.meals[m.key] || [];
    const kcal = entries.reduce((a, e) => a + (e.kcal || 0), 0);
    return { ...m, count: entries.length, kcal };
  });
  const summaryRows = mealSummary
    .filter((m) => m.count || m.kcal)
    .map(
      (m) => `<div class="summary-row">
        <span>${m.name}</span>
        <b>${m.kcal} ккал · ${m.count} ${pluralRu(m.count, "продукт", "продукта", "продуктов")}</b>
      </div>`
    )
    .join("");

  document.getElementById("today-nutrition").innerHTML = `
    <button class="card module-card nutrition-card route-card" data-open-nutrition>
      <div class="module-head">
        <div>
          <div class="eyebrow">Питание</div>
          <div class="module-title">${totals.kcal} ккал</div>
        </div>
      </div>
      <div class="macro-grid">
        <div><span>Белки</span><b>${totals.p}</b></div>
        <div><span>Жиры</span><b>${totals.f}</b></div>
        <div><span>Углеводы</span><b>${totals.c}</b></div>
      </div>
      <div class="summary-list">
        ${summaryRows || `<div class="empty-hint">Еда ещё не добавлена.</div>`}
      </div>
    </button>`;

  document.querySelector("[data-open-nutrition]").addEventListener("click", () => {
    todayRoute = "nutrition";
    renderToday();
    window.scrollTo(0, 0);
  });
}

function renderNutritionDetailScreen() {
  renderDetailShell({ title: "Питание", sub: `${weekday(currentDay)}, ${dayMonth(currentDay)}`, accent: "nutrition", bodyId: "nutrition-detail" });
  renderNutritionDetail();
  refreshDiary();
}

function renderNutritionDetail() {
  const s = store.get();
  const manual = getDay(s, currentDay);
  ensureNutrition(manual);
  const diary = diaryDays.get(currentDay);
  const day = withDiaryMeals(manual, diary?.meals);
  const totals = L.dayNutritionTotals(day);
  const mealsHtml = MEALS.map((m) => {
    const entries = day.nutrition.meals[m.key] || [];
    const sub = entries.reduce((a, e) => a + (e.kcal || 0), 0);
    const rows = entries
      .map(
        (e, i) => {
          const imported = i >= (manual.nutrition.meals[m.key] || []).length;
          return `<div class="food-entry">
            <div class="fe-main"><span class="fe-name">${esc(e.name)}</span><span class="fe-sub">${e.grams ? e.grams + " г · " : ""}${cardioNumber(e.kcal)} ккал${imported ? " · FatSecret" : ""}</span>
            ${imported && e.portion && e.portion !== e.name ? `<span class="fe-sub">${esc(e.portion)}</span>` : ""}</div>
            ${imported ? "" : `<button class="x" data-del-food="${m.key}:${i}" aria-label="Удалить ${esc(e.name)}">${ICON.x}</button>`}</div>`;
        }
      )
      .join("");
    return `<div class="meal detail-panel">
      <div class="meal-head"><span class="meal-name">${m.name}</span><span class="meal-sub">${sub} ккал</span></div>
      ${rows || `<div class="empty-hint">Пока пусто.</div>`}
      ${addingMeal === m.key ? addPanelHtml() : `<button class="add-food" data-add-meal="${m.key}">＋ добавить</button>`}
    </div>`;
  }).join("");

  document.getElementById("nutrition-detail").innerHTML = `
    <div class="detail-hero nutrition">
      <div><span>Калории</span><b>${totals.kcal}</b></div>
      <div><span>Белки</span><b>${totals.p}</b></div>
      <div><span>Жиры</span><b>${totals.f}</b></div>
      <div><span>Углеводы</span><b>${totals.c}</b></div>
    </div>
    ${diary?.error ? '<p class="settings-help">Дневник FatSecret сейчас недоступен.</p>' : ""}
    ${mealsHtml}
  `;

  wireNutrition();
}

function addPanelHtml() {
  const configured = Sync.isConfigured(syncCfg);
  return `<div class="nutri-add">
    ${
      configured
        ? `<input id="n-search" placeholder="найти продукт (банан, овсянка…)" autocomplete="off" />
           <div id="n-results"></div><div id="n-selected"></div>`
        : `<div class="empty-hint">Поиск продуктов включится после настройки синхронизации.</div>`
    }
    <button class="link-btn" id="n-manual-toggle">${manualOpen ? "скрыть ручной ввод" : "или ввести вручную"}</button>
    ${
      manualOpen
        ? `<div class="manual-add">
            <input id="nm-name" placeholder="название" autocomplete="off" />
            <div class="nutri-macros">
              <label>Ккал<input id="nm-kcal" type="number" inputmode="numeric"/></label>
              <label>Б<input id="nm-p" type="number" inputmode="decimal"/></label>
              <label>Ж<input id="nm-f" type="number" inputmode="decimal"/></label>
              <label>У<input id="nm-c" type="number" inputmode="decimal"/></label>
            </div>
            <button class="btn" id="nm-add">Добавить</button></div>`
        : ""
    }
    <button class="link-btn close" id="n-close">закрыть</button>
  </div>`;
}

function wireNutrition() {
  document.querySelectorAll("[data-add-meal]").forEach((b) =>
    b.addEventListener("click", () => {
      addingMeal = b.dataset.addMeal;
      selectedFood = null;
      manualOpen = !Sync.isConfigured(syncCfg);
      renderNutritionDetail();
    })
  );
  document.querySelectorAll("[data-del-food]").forEach((b) =>
    b.addEventListener("click", () => {
      const [mealKey, idx] = b.dataset.delFood.split(":");
      const st = store.get();
      const d = getDay(st, currentDay);
      ensureNutrition(d);
      d.nutrition.meals[mealKey].splice(+idx, 1);
      saveState(st);
      renderNutritionDetail();
    })
  );
  if (addingMeal) wireAddPanel();
}

function wireAddPanel() {
  const close = document.getElementById("n-close");
  if (close)
    close.addEventListener("click", () => {
      addingMeal = null;
      selectedFood = null;
      manualOpen = false;
      renderNutritionDetail();
    });

  const mt = document.getElementById("n-manual-toggle");
  if (mt)
    mt.addEventListener("click", () => {
      manualOpen = !manualOpen;
      renderNutritionDetail();
    });

  const ma = document.getElementById("nm-add");
  if (ma)
    ma.addEventListener("click", () => {
      const name = document.getElementById("nm-name").value.trim();
      const kcal = parseInt(document.getElementById("nm-kcal").value, 10) || 0;
      if (!name || kcal <= 0) { notify("Укажи название и калории продукта", "warn"); return; }
      addEntry(addingMeal, {
        name,
        grams: 0,
        kcal,
        p: parseFloat(document.getElementById("nm-p").value) || 0,
        f: parseFloat(document.getElementById("nm-f").value) || 0,
        c: parseFloat(document.getElementById("nm-c").value) || 0,
      });
    });

  const search = document.getElementById("n-search");
  if (search) {
    let timer = null;
    search.addEventListener("input", () => {
      clearTimeout(timer);
      const q = search.value.trim();
      if (q.length < 2) {
        const box = document.getElementById("n-results");
        if (box) box.innerHTML = "";
        return;
      }
      timer = setTimeout(() => runFoodSearch(q), 400);
    });
    search.focus();
  }
}

function parseKcalFromDesc(desc) {
  const m = /Calories:\s*([\d.]+)\s*kcal/i.exec(desc || "");
  return m ? Math.round(parseFloat(m[1])) + " ккал/100г" : "";
}

async function runFoodSearch(q) {
  const box = document.getElementById("n-results");
  if (!box) return;
  box.innerHTML = `<div class="searching">ищу…</div>`;
  try {
    const foods = await foodSearch(q);
    const cur = document.getElementById("n-results");
    if (!cur) return;
    cur.innerHTML =
      foods
        .slice(0, 12)
        .map(
          (f) => `<button class="food-row" data-fid="${esc(f.id)}" data-fname="${esc(f.name)}">
            <span class="fr-name">${esc(f.name)}${f.brand ? " · " + esc(f.brand) : ""}</span>
            <span class="fr-kcal">${parseKcalFromDesc(f.desc)}</span></button>`
        )
        .join("") || `<div class="searching">ничего не нашлось</div>`;
    cur.querySelectorAll(".food-row").forEach((row) =>
      row.addEventListener("click", () => selectFood(row.dataset.fid, row.dataset.fname))
    );
  } catch (e) {
    const cur = document.getElementById("n-results");
    if (cur) cur.innerHTML = `<div class="searching err">ошибка поиска (${esc(e.message)})</div>`;
  }
}

async function selectFood(id, name) {
  const results = document.getElementById("n-results");
  const search = document.getElementById("n-search");
  if (results) results.innerHTML = "";
  if (search) search.value = name;
  const sel = document.getElementById("n-selected");
  if (sel) sel.innerHTML = `<div class="searching">загружаю «${esc(name)}»…</div>`;
  try {
    const food = await foodGet(id);
    const cur = document.getElementById("n-selected");
    if (!cur) return;
    if (!food.per100g) {
      cur.innerHTML = `<div class="searching err">нет данных в граммах — добавь вручную</div>`;
      selectedFood = null;
      return;
    }
    selectedFood = { id: food.id, name: food.name, per100g: food.per100g };
    renderSelected();
  } catch (e) {
    const cur = document.getElementById("n-selected");
    if (cur) cur.innerHTML = `<div class="searching err">ошибка (${esc(e.message)})</div>`;
  }
}

function renderSelected() {
  const sel = document.getElementById("n-selected");
  if (!sel || !selectedFood) return;
  const p = selectedFood.per100g;
  sel.innerHTML = `<div class="selected-food">
    <div class="sf-main">
      <div class="sf-name">${esc(selectedFood.name)}</div>
      <div class="sf-per">${p.kcal} ккал/100г · Б ${p.p} Ж ${p.f} У ${p.c}</div>
    </div>
    <div class="sf-add"><input id="sf-grams" type="number" inputmode="numeric" placeholder="г" value="100" aria-label="Граммы" />
      <button class="btn" id="sf-add-btn">Добавить</button></div></div>`;
  document.getElementById("sf-add-btn").addEventListener("click", () => {
    const g = parseInt(document.getElementById("sf-grams").value, 10) || 0;
    if (!g) return;
    const k = g / 100;
    addEntry(addingMeal, {
      name: selectedFood.name,
      grams: g,
      kcal: Math.round(p.kcal * k),
      p: Math.round(p.p * k * 10) / 10,
      f: Math.round(p.f * k * 10) / 10,
      c: Math.round(p.c * k * 10) / 10,
    });
  });
  document.getElementById("sf-grams").focus();
}

function addEntry(mealKey, entry) {
  const st = store.get();
  const d = getDay(st, currentDay);
  ensureNutrition(d);
  d.nutrition.meals[mealKey].push(entry);
  saveState(st);
  addingMeal = null;
  selectedFood = null;
  manualOpen = false;
  renderNutritionDetail();
}

function sumSets(sets) {
  return (sets || []).reduce((a, b) => a + b, 0);
}

function hasWorkoutWeights(workout) {
  if (!workout || workout.type !== "reps") return false;
  if (workout.weightEnabled != null) return workout.weightEnabled;
  if (workout.weight != null && workout.weight !== "") return true;
  return Array.isArray(workout.setWeights) && workout.setWeights.some((v) => v != null && v !== "");
}


function workoutsHtml(s, date) {
  const day = s.days[date] || {};
  const workouts = day.workouts || [];
  const workoutRows = workouts
    .map((wk) => {
      if (wk.type === "cardio") {
        const value = cardioSummary(wk);
        return `<div class="summary-row"><span>${esc(wk.name)}</span><b>${esc(value) || "Кардио"}</b></div>`;
      }
      const sets = (wk.sets || []).filter(count => count > 0);
      const total = sumSets(sets);
      return `<div class="summary-row">
        <span>${esc(wk.name)}</span>
        <b>${sets.length} ${pluralRu(sets.length, "подход", "подхода", "подходов")} · ${total} ${pluralRu(total, "повторение", "повторения", "повторений")}</b>
      </div>`;
    })
    .join("");
  const workoutTotal = workouts.reduce((a, wk) => a + (wk.type === "reps" ? sumSets(wk.sets) : 0), 0);

  return `
    <button class="card module-card workout-card route-card" data-open-workouts>
      <div class="module-head">
        <div>
          <div class="eyebrow">Тренировка</div>
          <div class="module-title">${workouts.length ? `${workouts.length} ${pluralRu(workouts.length, "упражнение", "упражнения", "упражнений")}` : "Нет записи"}</div>
        </div>
      </div>
      <div class="summary-metric">
        <span>Повторы за день</span>
        <b>${workoutTotal}</b>
      </div>
      <div class="summary-list">
        ${workoutRows || `<div class="empty-hint">Добавь упражнение в подробностях.</div>`}
      </div>
    </button>`;

}

function wireJournal() {
  screens.today.querySelector("[data-open-workouts]").addEventListener("click", () => {
    show("workouts");
    window.scrollTo(0, 0);
  });
}

function measurementsHtml(s, date) {
  const current = measurementForDate(s, date);
  const values = MEASUREMENT_FIELDS.map((f) => ({
    ...f,
    value: current && current[f.key] != null ? current[f.key] : L.lastMeasurementValue(ensureMeasurements(s), f.key, date),
    todayValue: current && current[f.key] != null ? current[f.key] : "",
  }));
  const rows = values
    .map(
      (f) => `<label class="measure-field">
        <span>${f.name}</span>
        <input data-measure="${f.key}" type="number" step="0.1" inputmode="decimal" placeholder="${f.value != null ? esc(f.value) : "—"}" value="${esc(f.todayValue)}" />
        <em>см</em>
      </label>`
    )
    .join("");

  return `
    <div class="card measurements-card">
      <div class="section-head"><div class="title">Замеры</div><div class="measure-date">${dayMonth(date)}</div></div>
      <div class="measure-grid">${rows}</div>
    </div>`;

}

function wireMeasurements() {
  document.querySelectorAll("[data-measure]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const st = store.get();
      const list = ensureMeasurements(st);
      let row = list.find((m) => m.date === currentDay);
      if (!row) {
        row = { date: currentDay };
        list.push(row);
      }
      const key = inp.dataset.measure;
      const raw = inp.value.trim().replace(",", ".");
      if (!raw) delete row[key];
      else {
        const val = Math.round(parseFloat(raw) * 10) / 10;
        if (!isFinite(val)) return;
        row[key] = val;
        inp.value = val;
      }
      if (MEASUREMENT_FIELDS.every((f) => row[f.key] == null)) {
        const idx = list.indexOf(row);
        if (idx >= 0) list.splice(idx, 1);
      }
      saveState(st);
      inp.placeholder = L.lastMeasurementValue(list, key, currentDay) ?? "—";
      refreshOpenCalendar(st);
    })
  );
}

function renderWorkoutDetailScreen() {
  preferredBodySide = null;
  screens.workouts.innerHTML = '<div id="workout-detail"></div>';
  renderWorkoutDetail();
}

function animateIn(element, offset = 9) {
  if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  element.animate([{ opacity: .3, transform: `translateY(${offset}px)` }, { opacity: 1, transform: "none" }],
    { duration: 240, easing: "cubic-bezier(.18,.78,.22,1)" });
}

function cardSummary(workout) {
  if (workout.type === "cardio") return cardioSummary(workout) || "Введи дистанцию или время";
  const sets = workout.sets || [];
  const reps = sumSets(sets);
  if (!reps) return "Введи повторы";
  const completed = sets.filter(n => n > 0).length;
  const weights = sets.map((n, i) => n > 0 ? setWeightAt(workout, i) : null).filter(n => n > 0);
  const max = weights.length ? Math.max(...weights) : null;
  return `${completed} ${pluralRu(completed, "подход", "подхода", "подходов")} · ${reps} повт.${max ? ` · ${cardioNumber(max)} кг` : ""}`;
}

function exerciseHeader(wk, i, collapsed) {
  return `<div class="ex-head">
    <button class="ex-collapse" data-toggle-wk="${i}" aria-expanded="${!collapsed}">
      <span class="ex-group">${esc(exerciseCategory(wk))}</span>
      <span class="ex-name">${esc(wk.name)}</span>
      <span class="ex-summary">${esc(cardSummary(wk))}</span>
      <span class="ex-caret ${collapsed ? "" : "open"}">${ICON.chevR}</span>
    </button>
  </div>`;
}

function deleteWorkoutButton(wk, i) {
  return `<button class="ex-del" data-del-wk="${i}" aria-label="Удалить ${esc(wk.name)} из тренировки">${ICON.trash}</button>`;
}

function setRowHtml(wk, i, si) {
  const weightEnabled = hasWorkoutWeights(wk);
  const setWeight = setWeightAt(wk, si);
  const r = wk.sets[si];
  return `<div class="set-swipe" data-swipe-row>
  <button class="set-delete" data-delset-wk="${i}" data-delset="${si}">${ICON.trash}<span>Удалить</span></button>
  <div class="set-row" data-swipe-content>
    <div class="set-main ${weightEnabled ? "with-weight" : ""}">
      <span class="set-idx">${si + 1}</span>
      <div class="reps-control">
        <button class="step minus" data-wk="${i}" data-set="${si}" data-d="-1" aria-label="Уменьшить повторы">−</button>
        <input class="reps-input" id="val-${i}-${si}" data-wk="${i}" data-set="${si}" type="number" inputmode="numeric" min="0" value="${r}" aria-label="Повторы в подходе ${si + 1}" />
        <button class="step plus" data-wk="${i}" data-set="${si}" data-d="1" aria-label="Увеличить повторы">+</button>
      </div>
      <label class="set-weight-chip" ${weightEnabled ? "" : "hidden"}>
          <input data-set-weight-wk="${i}" data-set-weight="${si}" type="number" step="any" inputmode="decimal" placeholder="—" min="0" value="${setWeight != null ? esc(setWeight) : ""}" aria-label="Вес в подходе ${si + 1}" />
          <span>кг</span>
        </label>
    </div>
  </div></div>`;
}

function workoutEditorHtml(wk, i, log) {
  const hints = trainingHints(log.find(wk)?.sessions || [], currentDay);
  const { best, last, average } = hints;
  const lastDate = last && shortDate(last.date).slice(0, -5);
  const summary = `<button class="entry-history" data-history="${i}">
    <span class="entry-history-link">${pickerIcons.chart} История ${ICON.chevR}</span>
    ${last ? `<span class="entry-bests">
      ${best ? `<span>Максимум<b>${setLabel(best)}</b></span>` : ""}
      <span>${lastDate}<b>${esc(sessionLabel(last))}</b></span>
      ${average ? `<span>Средний вес<b>${cardioNumber(average)} кг</b></span>` : ""}
    </span>` : ""}
  </button>`;
  return summary + workoutFields(wk, i);
}

function workoutFields(wk, i) {
  if (wk.type === "cardio") {
    const metrics = cardioMetrics(wk);
    const speed = cardioSpeed(metrics);
    return `<div class="cardio-fields" data-cardio="${i}">
      <label>Дистанция, км<input data-metric="distance" aria-label="Дистанция, км" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${metrics.distance ?? ""}"></label>
      <label>Время, мин<input data-metric="minutes" aria-label="Время, мин" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${metrics.minutes ?? ""}"></label>
      <div class="cardio-speed"><span>Средняя скорость</span><b><output>${speed ? cardioNumber(speed) : "—"}</output> км/ч</b></div>
      ${metrics.note ? `<label class="cardio-note">Запись<input data-metric="note" value="${esc(metrics.note)}"></label>` : ""}
      ${deleteWorkoutButton(wk, i)}
    </div>`;
  }
  const weightEnabled = hasWorkoutWeights(wk);
  const rows = (wk.sets || []).map((_, si) => setRowHtml(wk, i, si)).join("");
  return `<div class="ex-tools"><strong>Подходы</strong>
    <button class="weight-switch ${weightEnabled ? "active" : ""}" data-toggle-weight="${i}" role="switch" aria-checked="${weightEnabled ? "true" : "false"}">
      <span class="switch-track"><span class="switch-knob"></span></span>
      <span>С весом</span>
    </button>
  </div>
  <div class="weight-hint" hidden></div>
  <div class="set-rows"><div class="set-labels ${weightEnabled ? "with-weight" : ""}" aria-hidden="true"><span>№</span><span>Повторы</span><span data-weight-label ${weightEnabled ? "" : "hidden"}>Вес</span></div>${rows}</div>
  <button class="add-set" data-addset="${i}">${ICON.plus} Добавить подход</button>
  <div class="ex-footer"><span class="ex-total">Всего повторов <b id="total-${i}">${sumSets(wk.sets)}</b></span>${deleteWorkoutButton(wk, i)}</div>`;
}

const pickerIcons = {
  ...ICON, esc,
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17 10 10l4 4 7-9M15 5h6v6"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m3 21 5-1L21 7l-4-4L4 16zM14 6l4 4"/></svg>',
};

function completedSets(workouts) {
  return workouts.reduce((count, w) => count + (w.sets || []).filter(n => n > 0).length, 0);
}

function renderWorkoutDetail() {
  const s = store.get();
  const workouts = getDay(s, currentDay).workouts || [];
  const log = exerciseLog(s, exerciseLibrary);
  const recent = quickExercises(log, workouts, currentDay, L.addDays(currentDay, -30));
  const picks = recent.length || workouts.length ? recent :
    ["Подтягивания", "Жим лёжа", "Приседания", "Тяга верхнего блока", "Бег"]
      .map(name => ({ item: log.find({ name, type: name === "Бег" ? "cardio" : "reps" }) }))
      .filter(({item}) => item && !item.sessions.length && item.source === "library");
  const workoutTotal = workouts.reduce((a, wk) => a + sumSets(wk.sets), 0);
  const expanded = expandedWorkoutByDay.get(currentDay) ?? -1;
  const blocks = workouts.map((wk, i) => `
    <div class="ex-block${wk.type === "cardio" ? " cardio-block" : ""}" data-entry="${i}">
      ${exerciseHeader(wk, i, expanded !== i)}
      <div class="entry-editor">${expanded === i ? workoutEditorHtml(wk, i, log) : ""}</div>
    </div>`).reverse().join("");

  document.getElementById("workout-detail").innerHTML = `
    <header class="training-board">
      <div class="training-volume"><time datetime="${currentDay}">${weekday(currentDay)}, ${dayMonth(currentDay)}</time>
        <h1>Тренировка</h1>
        <div class="board-totals">
          <span><b>${workouts.length}</b> упр.</span>
          <span><b data-workout-sets>${completedSets(workouts)}</b> подх.</span>
          <span><b data-workout-reps>${workoutTotal}</b> повт.</span>
        </div>
        <p data-active-muscles></p>
      </div>
      <button class="board-figure" data-turn-body aria-label="Повернуть схему мышц">
        <span class="body-turn" aria-hidden="true"></span>
        <svg class="turn-icon" aria-hidden="true" viewBox="0 0 32 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="M7 3C4 4 2 5 2 7c0 3 6 5 14 5s14-2 14-5c0-2-2-3-5-4M13 9l3 3-3 3"/></svg>
      </button>
    </header>
    <div class="workout-actions">
      <button id="open-catalog">${ICON.plus}Добавить упражнение</button>
    </div>
    ${blocks}
    ${workouts.length ? `<button class="copy-workout" data-copy-workout>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="8" y="8" width="12" height="13" rx="3"/><path d="M15 8V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h2"/></svg>
      Скопировать для ChatGPT</button>` : ""}
    ${picks.length ? `<section class="quick-exercises"><h2>${recent.length ? "Недавние" : "Популярные"}</h2>
      ${picks.map(({ item, last }, i) => catalogRow(item, i, pickerIcons, last)).join("")}
    </section>` : ""}
  `;

  paintDayMuscles(workouts);
  wireWorkoutEvents(picks, log);
}

function addWorkoutEntry(state, exercise) {
  const day = getDay(state, currentDay);
  day.workouts ||= [];
  const entry = { exerciseId: exercise.id, name: exercise.name, type: exercise.type, target: exercise.target || "", muscleLevels: exercise.muscleLevels };
  day.workouts.push(exercise.type === "cardio" ? { ...entry, value: "" } : { ...entry, type: "reps", sets: [0] });
  expandedWorkoutByDay.set(currentDay, day.workouts.length - 1);
  saveState(state);
  renderWorkoutDetail();
  const card = screens.workouts.querySelector(".ex-block");
  animateIn(card, -15);
  card?.scrollIntoView({ block: "nearest" });
  card?.querySelector(".ex-collapse")?.focus({ preventScroll: true });
}

function pickExercise({ exercise }) {
  const state = store.get();
  let selected = state.exercises.find(ex => ex.id === (exercise.id || exercise.exerciseId) && ex.type === exercise.type);
  if (!selected) {
    const { name, type, target, muscleLevels } = exercise;
    selected = { name, type, target, muscleLevels, id: normalizeId(name, state.exercises), preset: false };
    state.exercises.push(selected);
  }
  addWorkoutEntry(state, selected);
}

async function copyTrainingText(text, button) {
  try {
    if (text) await navigator.clipboard.writeText(text);
    if (!button.isConnected || button.disabled) return;
    const label = button.innerHTML;
    button.disabled = true;
    button.innerHTML = text ? ICON.check + "Скопировано" : "Сначала запиши результат";
    setTimeout(() => { button.innerHTML = label; button.disabled = false; }, 1900);
  } catch {
    const dialog = document.createElement("dialog");
    dialog.className = "exercise-dialog copy-dialog";
    dialog.innerHTML = `<header><h2>Текст для ChatGPT</h2><button class="dialog-close" aria-label="Закрыть">${ICON.x}</button></header>
      <p>Автокопирование недоступно. Выдели и скопируй текст.</p><textarea readonly aria-label="Текст для ChatGPT"></textarea>`;
    dialog.querySelector("textarea").value = text;
    document.body.append(dialog);
    presentExerciseDialog(dialog);
    dialog.querySelector("textarea").select();
  }
}

function openHistory(item, catalog = null, inWorkout = false) {
  const { exercise, sessions } = item;
  const dialog = document.createElement("dialog");
  dialog.className = "exercise-dialog history-dialog";
  const closeStack = () => { dialog.close(); catalog?.close(); };
  mountExerciseHistory(dialog, exercise, sessions, {
    esc, closeIcon: ICON.x,
    onAdd: currentTab === "workouts" && !inWorkout ? () => { closeStack(); pickExercise(item); } : null,
    onCopy: () => copyTrainingText(exercisePrompt(exercise, sessions), dialog.querySelector(".history-copy")),
    onEdit: currentTab === "workouts" ? () => {
      openExerciseForm({ exerciseId: exercise.id, name: exercise.name, defaultKind: exercise.type, onSave: closeStack });
    } : null,
  });
  document.body.append(dialog);
  presentExerciseDialog(dialog);
}

function openExerciseCatalog() {
  const dialog = document.createElement("dialog");
  dialog.className = "exercise-dialog movement-catalog";
  const log = exerciseLog(store.get(), exerciseLibrary);
  mountCatalog(dialog, log.items, {
    icons: pickerIcons,
    onPick: item => { dialog.close(); pickExercise(item); },
    onDetails: item => openHistory(item, dialog),
    onCreate: (name, defaultKind) => openExerciseForm({ name, defaultKind, onSave: () => dialog.close() }),
  });
  document.body.append(dialog);
  presentExerciseDialog(dialog);
}

function openExerciseForm({ name = "", exerciseId = null, settings = false, defaultKind = null, onSave } = {}) {
  const existing = exerciseId && store.get().exercises.find(ex => ex.id === exerciseId);
  const dialog = document.createElement("dialog");
  dialog.className = "exercise-form-dialog";
  dialog.setAttribute("aria-labelledby", "exercise-form-title");
  const title = existing ? "Изменить упражнение" : "Своё упражнение";
  dialog.innerHTML = `<form class="exercise-form">
    <header><h2 id="exercise-form-title">${title}</h2><button type="button" class="dialog-close" aria-label="Закрыть">${ICON.x}</button></header>
    <label class="glass-label" for="exercise-name">Название</label>
    <input class="glass-input" id="exercise-name" required maxlength="100" autocomplete="off" placeholder="Например, жим гантелей" value="${esc(existing?.name || name)}">
    <button class="reuse-exercise" type="button" hidden>Добавить из каталога</button>
    <fieldset class="exercise-kind"><legend>Тип тренировки</legend>
      <label><input type="radio" name="kind" value="reps"><span>Силовая</span></label>
      <label><input type="radio" name="kind" value="cardio"><span>Кардио</span></label>
    </fieldset>
    <div class="muscle-editor"></div>
    ${existing && !settings ? '<button class="remove-from-catalog" type="button">Убрать из моих упражнений</button>' : ""}
    <button class="form-submit" type="submit">${existing ? "Сохранить" : settings ? "Сохранить упражнение" : "Добавить в тренировку"}</button>
  </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const input = form.querySelector("#exercise-name");
  form.elements.kind.value = existing?.type || defaultKind || (muscleProfile({name}).group === "Кардио" ? "cardio" : "reps");
  const applyMuscles = mountMuscles(form, existing);
  const remove = form.querySelector(".remove-from-catalog");
  if (remove) remove.onclick = () => {
    if (!confirm("Убрать упражнение из личного списка? История сохранится.")) return;
    const state = store.get();
    state.exercises = state.exercises.filter(ex => ex.id !== exerciseId);
    saveState(state);
    dialog.close();
    onSave?.();
    renderWorkoutDetail();
  };
  const reuse = form.querySelector(".reuse-exercise");
  const catalog = store.get().exercises;
  reuse.onclick = () => {
    const state = store.get();
    const match = state.exercises.find(ex => sameName(ex.name, input.value));
    if (match) { dialog.close(); onSave?.(); addWorkoutEntry(state, match); }
  };
  let kindChosen = !!existing || !!defaultKind;
  form.querySelector("fieldset").onchange = () => { kindChosen = true; };
  input.oninput = () => {
    input.setCustomValidity("");
    reuse.hidden = settings || !!existing || !catalog.some(ex => sameName(ex.name, input.value));
    if (!kindChosen) form.elements.kind.value = muscleProfile({name: input.value}).group === "Кардио" ? "cardio" : "reps";
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!input.value.trim()) { input.setCustomValidity("Введи название"); input.reportValidity(); return; }
    const clean = cleanExerciseName(input.value);
    const state = store.get();
    const duplicate = state.exercises.find(ex => ex.id !== exerciseId && sameName(ex.name, clean));
    if (duplicate) {
      input.setCustomValidity("Такое упражнение уже есть в каталоге."); input.reportValidity(); return;
    }
    let exercise = state.exercises.find(ex => ex.id === exerciseId);
    if (!exercise) {
      exercise = { id: normalizeId(clean, state.exercises), name: clean, preset: false };
      state.exercises.push(exercise);
    }
    const before = existing && exerciseLog(state);
    const original = existing && before.find(exercise);
    exercise.name = clean;
    exercise.type = form.elements.kind.value;
    applyMuscles(exercise);
    // Keep saved results and historical training types intact, including older name-only entries.
    if (existing) {
      for (const day of Object.values(state.days)) {
        for (const entry of day.workouts || []) {
          if (entry.exerciseId !== exercise.id && (entry.exerciseId || before.find(entry) !== original)) continue;
          entry.exerciseId = exercise.id;
          entry.name = clean;
          entry.target = exercise.target || "";
          entry.muscleLevels = exercise.muscleLevels;
        }
      }
    }
    dialog.close();
    onSave?.();
    if (!settings && !existing) { addWorkoutEntry(state, exercise); return; }
    saveState(state);
    if (settings) renderSettings();
    else renderWorkoutDetail();
  };
  presentExerciseDialog(dialog);
}

function dismissExerciseDialog(dialog) {
  if (dialog.dataset.closing) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { dialog.close(); return; }
  dialog.dataset.closing = "true";
  dialog.inert = true;
  const exit = dialog.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(18px)" }],
    { duration: 155, easing: "ease-in", fill: "forwards" });
  exit.finished.then(() => { if (dialog.open) dialog.close(); });
}

function presentExerciseDialog(dialog) {
  const viewport = window.visualViewport;
  const fit = () => {
    dialog.style.setProperty("--form-height", (viewport?.height || innerHeight) + "px");
    dialog.style.setProperty("--form-top", (viewport?.offsetTop || 0) + "px");
  };
  fit();
  viewport?.addEventListener("resize", fit);
  viewport?.addEventListener("scroll", fit);
  dialog.querySelector(".dialog-close").onclick = () => dismissExerciseDialog(dialog);
  dialog.oncancel = event => { event.preventDefault(); dismissExerciseDialog(dialog); };
  dialog.onclose = () => {
    viewport?.removeEventListener("resize", fit);
    viewport?.removeEventListener("scroll", fit);
    dialog.remove();
    if (!document.querySelector("dialog[open]")) document.body.classList.remove("catalog-visible");
  };
  document.body.classList.add("catalog-visible");
  dialog.showModal();
}

function paintDayMuscles(workouts) {
  const profile = dayMuscles(workouts);
  const figure = screens.workouts.querySelector("[data-turn-body]");
  const rearGroups = ["upper-back", "lower-back", "gluteal", "hamstring", "triceps"];
  const onlyRear = profile.primary.size > 0 && [...profile.primary].every(key => rearGroups.includes(key));
  const bodySide = preferredBodySide || (onlyRear ? "back" : "front");
  const layers = JSON.stringify(profile.levels);
  if (figure.dataset.layers !== layers) {
    figure.dataset.layers = layers;
    figure.querySelector(".body-turn").innerHTML = ["front", "back"]
      .map(side => `<span class="body-face">${dayFigure(profile, side)}</span>`).join("");
  }
  figure.dataset.side = bodySide;
  figure.setAttribute("aria-label", bodySide === "front" ? "Показать мышцы сзади" : "Показать мышцы спереди");
  screens.workouts.querySelector("[data-active-muscles]").textContent = profile.groups.join(" · ");
}

function refreshWorkoutSummary(state, index) {
  const workouts = getDay(state, currentDay).workouts;
  const workout = workouts[index];
  const head = screens.workouts.querySelector(`[data-toggle-wk="${index}"] .ex-summary`);
  if (head) head.textContent = cardSummary(workout);
  paintDayMuscles(workouts);
  const total = document.getElementById(`total-${index}`);
  if (total) total.textContent = sumSets(workout.sets);
  const reps = workouts.reduce((sum, w) => sum + (w.type === "reps" ? sumSets(w.sets) : 0), 0);
  screens.workouts.querySelector("[data-workout-reps]").textContent = reps;
  screens.workouts.querySelector("[data-workout-sets]").textContent = completedSets(workouts);
}

function wireWorkoutEvents(picks, log) {
  screens.workouts.querySelector("[data-turn-body]").onclick = event => {
    preferredBodySide = event.currentTarget.dataset.side === "front" ? "back" : "front";
    paintDayMuscles(getDay(store.get(), currentDay).workouts || []);
  };
  screens.workouts.querySelectorAll("[data-pick]").forEach(button => {
    button.onclick = () => pickExercise(picks[+button.dataset.pick].item);
  });
  screens.workouts.querySelectorAll("[data-details]").forEach(button => {
    button.onclick = () => openHistory(picks[+button.dataset.details].item);
  });
  const copy = screens.workouts.querySelector("[data-copy-workout]");
  if (copy) copy.onclick = () => copyTrainingText(workoutPrompt(currentDay, promptEntries(store.get(), currentDay)), copy);

  screens.workouts.querySelectorAll("[data-toggle-wk]").forEach(button => {
    button.onclick = () => {
      const index = Number(button.dataset.toggleWk);
      const previous = expandedWorkoutByDay.get(currentDay) ?? -1;
      const next = previous === index ? -1 : index;
      expandedWorkoutByDay.set(currentDay, next);
      if (previous !== -1) setEditorOpen(previous, false);
      if (next !== -1) setEditorOpen(next, true);
    };
  });

  document.getElementById("open-catalog").onclick = () => openExerciseCatalog();

  const editor = screens.workouts.querySelector(".entry-editor:not(:empty)");
  if (editor) bindWorkoutEditor(editor, log);
}

function setEditorOpen(index, open) {
  const card = screens.workouts.querySelector(`[data-entry="${index}"]`);
  if (!card) return;
  const button = card.querySelector(".ex-collapse");
  const editor = card.querySelector(".entry-editor");
  const height = card.getBoundingClientRect().height;
  for (const animation of card.getAnimations()) animation.cancel();
  button.setAttribute("aria-expanded", String(open));
  button.querySelector(".ex-caret").classList.toggle("open", open);
  if (open) {
    const state = store.get();
    const wk = getDay(state, currentDay).workouts[index];
    const log = exerciseLog(state);
    editor.innerHTML = workoutEditorHtml(wk, index, log);
    bindWorkoutEditor(editor, log);
  } else {
    editor.replaceChildren();
  }
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    card.animate([{ height: height + "px" }, { height: card.offsetHeight + "px" }],
      { duration: 180, easing: "cubic-bezier(.22,.72,.25,1)" });
  }
}

function updateWeightHint(editor, workout, plan) {
  const hint = editor.querySelector(".weight-hint");
  if (!hint) return;
  const i = workout.sets.length - 1;
  const next = plan[i];
  hint.hidden = !hasWorkoutWeights(workout) || !!workout.sets[i] || i >= plan.length || next !== setWeightAt(workout, i);
  if (!hint.hidden) {
    hint.textContent = i === 0 && (next || 0) < Math.max(...plan)
      ? (next ? "Разминка · " + cardioNumber(next) + " кг" : "Разминка без веса")
      : "Вес из прошлой тренировки";
  }
}

function bindWorkoutEditor(editor, log) {
  const history = editor.querySelector("[data-history]");
  const index = +history.dataset.history;
  history.onclick = () => {
    const state = store.get();
    const workout = getDay(state, currentDay).workouts[index];
    const record = exerciseLog(state).find(workout);
    openHistory(record || { exercise: workout, sessions: [] }, null, true);
  };
  const entry = getDay(store.get(), currentDay).workouts[index];
  const plan = trainingHints(log.find(entry)?.sessions || [], currentDay).plan;
  updateWeightHint(editor, entry, plan);
  const hint = editor.querySelector(".weight-hint");
  editor.oninput = () => { if (hint) hint.hidden = true; };
  editor.onclick = event => {
    if (hint && event.target.closest(".step,[data-delset]")) hint.hidden = true;
  };
  editor.querySelectorAll("[data-toggle-weight]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = store.get();
      const workout = getDay(s, currentDay).workouts[+b.dataset.toggleWeight];
      if (!workout) return;
      const next = !hasWorkoutWeights(workout);
      workout.weightEnabled = next;
      if (next) {
        workout.setWeights ||= [];
        // Never attach a suggested weight to an already completed set.
        for (const [i, reps] of workout.sets.entries()) {
          if (!reps && setWeightAt(workout, i) == null && plan[i] != null) workout.setWeights[i] = plan[i];
        }
        for (const field of editor.querySelectorAll("[data-set-weight]")) {
          field.value = setWeightAt(workout, +field.dataset.setWeight) ?? "";
        }
      }
      saveState(s);
      const card = b.closest("[data-entry]");
      b.classList.toggle("active", next);
      b.setAttribute("aria-checked", String(next));
      for (const field of card.querySelectorAll(".set-weight-chip,[data-weight-label]")) field.hidden = !next;
      for (const row of card.querySelectorAll(".set-main,.set-labels")) row.classList.toggle("with-weight", next);
      updateWeightHint(editor, workout, plan);
      refreshWorkoutSummary(s, +b.dataset.toggleWeight);
    })
  );

  editor.querySelectorAll("[data-addset]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = store.get();
      const workout = getDay(s, currentDay).workouts[+b.dataset.addset];
      const sets = workout.sets;
      sets.push(sets.at(-1) ?? 0);
      if (hasWorkoutWeights(workout)) {
        if (!Array.isArray(workout.setWeights)) workout.setWeights = [];
        const prev = setWeightAt(workout, sets.length - 2);
        const i = sets.length - 1;
        workout.setWeights[i] = nextSetWeight(plan, i, prev);
        updateWeightHint(editor, workout, plan);
      }
      saveState(s);
      const rows = b.closest("[data-entry]").querySelector(".set-rows");
      rows.insertAdjacentHTML("beforeend", setRowHtml(workout, +b.dataset.addset, sets.length - 1));
      bindSetRow(rows.lastElementChild);
      refreshWorkoutSummary(s, +b.dataset.addset);
    })
  );

  editor.querySelectorAll("[data-cardio]").forEach(fields => {
    fields.addEventListener("focusout", event => {
      const input = event.target;
      if (!input.dataset.metric || input.validity.valid) return;
      const entry = getDay(store.get(), currentDay).workouts[Number(fields.dataset.cardio)];
      input.value = cardioMetrics(entry)[input.dataset.metric] ?? "";
      notify("Введи положительное число", "warn");
    });
    fields.oninput = event => {
      const input = event.target;
      if (!input.dataset.metric || !input.validity.valid) return;
      const state = store.get();
      const index = Number(fields.dataset.cardio);
      const entry = getDay(state, currentDay).workouts[index];
      entry.cardio = cardioMetrics(entry);
      entry.cardio[input.dataset.metric] = input.dataset.metric === "note" ? input.value : Number(input.value) || null;
      entry.value = cardioSummary(entry);
      saveState(state);
      const speed = cardioSpeed(entry.cardio);
      fields.querySelector("output").textContent = speed ? cardioNumber(speed) : "—";
      refreshWorkoutSummary(state, index);
    };
  });

  editor.querySelectorAll("[data-del-wk]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = store.get();
      const wk = getDay(s, currentDay).workouts[+b.dataset.delWk];
      const name = wk ? wk.name : "упражнение";
      if (!confirm(`Удалить «${name}» из тренировки?`)) return;
      const workouts = getDay(s, currentDay).workouts;
      const removed = Number(b.dataset.delWk);
      const expanded = expandedWorkoutByDay.get(currentDay) ?? -1;
      workouts.splice(removed, 1);
      expandedWorkoutByDay.set(currentDay, expanded === removed ? -1 : expanded - Number(expanded > removed));
      saveState(s);
      renderWorkoutDetail();
    })
  );

  editor.querySelectorAll("[data-swipe-row]").forEach(bindSetRow);
}

function bindSetRow(row) {
  // степпер — обновление на месте, без перерисовки
  row.querySelectorAll(".step").forEach((b) =>
    b.addEventListener("click", () => {
      const wk = +b.dataset.wk, si = +b.dataset.set, d = +b.dataset.d;
      const s = store.get();
      const day = getDay(s, currentDay);
      let v = (day.workouts[wk].sets[si] || 0) + d;
      if (v < 0) v = 0;
      day.workouts[wk].sets[si] = v;
      saveState(s);
      document.getElementById(`val-${wk}-${si}`).value = v;
      refreshWorkoutSummary(s, wk);
    })
  );

  row.querySelectorAll(".reps-input").forEach((inp) => {
    inp.addEventListener("focus", () => inp.select());
    inp.addEventListener("change", () => {
      const wk = +inp.dataset.wk, si = +inp.dataset.set;
      const s = store.get();
      const day = getDay(s, currentDay);
      const v = Math.max(0, parseInt(inp.value, 10) || 0);
      day.workouts[wk].sets[si] = v;
      inp.value = v;
      saveState(s);
      refreshWorkoutSummary(s, wk);
    });
  });

  row.querySelectorAll("input[data-set-weight]").forEach((inp) =>
    inp.addEventListener("change", () => {
      const s = store.get();
      const workout = getDay(s, currentDay).workouts[+inp.dataset.setWeightWk];
      const setIndex = +inp.dataset.setWeight;
      const raw = inp.value.trim().replace(",", ".");
      if (!Array.isArray(workout.setWeights)) workout.setWeights = [];
      if (workout.weight != null) {
        workout.setWeights = workout.sets.map((_, i) => setWeightAt(workout, i));
        delete workout.weight;
      }
      if (!raw) workout.setWeights[setIndex] = null;
      else {
        const weight = parseFloat(raw);
        if (!isFinite(weight) || weight < 0) { inp.value = setWeightAt(workout, setIndex) ?? ""; return; }
        workout.setWeights[setIndex] = weight;
        inp.value = weight;
      }
      saveState(s);
      refreshWorkoutSummary(s, +inp.dataset.setWeightWk);
    })
  );

  row.querySelectorAll("[data-delset]").forEach((b) =>
    b.addEventListener("click", () => {
      const s = store.get();
      const workout = getDay(s, currentDay).workouts[+b.dataset.delsetWk];
      if (!workout || !workout.sets) return;
      workout.sets.splice(+b.dataset.delset, 1);
      if (Array.isArray(workout.setWeights)) workout.setWeights.splice(+b.dataset.delset, 1);
      if (!workout.sets.length) workout.sets.push(0);
      saveState(s);
      const list = row.parentElement;
      const from = Number(b.dataset.delset);
      const index = Number(b.dataset.delsetWk);
      for (const sibling of [...list.querySelectorAll("[data-swipe-row]")].slice(from)) sibling.remove();
      for (let si = from; si < workout.sets.length; si++) {
        list.insertAdjacentHTML("beforeend", setRowHtml(workout, index, si));
        bindSetRow(list.lastElementChild);
      }
      refreshWorkoutSummary(s, index);
    })
  );

  wireSetSwipe(row);
}

function wireSetSwipe(row) {
  const content = row.querySelector("[data-swipe-content]");
  let startX = 0, startY = 0, dx = 0, dragging = false;
  const close = () => {
    row.classList.remove("open");
    content.style.transform = "";
  };
  content.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    dx = 0;
    dragging = true;
  }, { passive: true });
  content.addEventListener("touchmove", (e) => {
    if (!dragging) return;
    const t = e.touches[0];
    dx = t.clientX - startX;
    const dy = Math.abs(t.clientY - startY);
    if (dy > Math.abs(dx)) return;
    const x = Math.max(-92, Math.min(0, dx));
    content.style.transform = `translateX(${x}px)`;
  }, { passive: true });
  content.addEventListener("touchend", () => {
    dragging = false;
    if (dx < -44) row.classList.add("open");
    else close();
    content.style.transform = "";
  });
}

function habitMeta(done, streak) {
  const status = done ? "Выполнено" : "Каждый день";
  return streak ? `${status} · серия ${streak} ${pluralRu(streak, "день", "дня", "дней")}` : status;
}

function weeklyRemaining(total, target) {
  return total >= target ? "Цель недели выполнена" : `Ещё ${target - total} ${pluralRu(target - total, "практика", "практики", "практик")}`;
}

function habitsHtml(s, selected) {
  if (!s.habits.length) return '<button class="btn ghost" data-new-habit>Добавить привычку</button>';
  const day = s.days[selected] || {};
  const daily = s.habits.filter((h) => h.frequency !== "weekly");
  const weekly = s.habits.filter((h) => h.frequency === "weekly");
  const count = daily.filter(h => L.habitDone(day, h.id)).length;
  const percent = daily.length ? Math.round(count / daily.length * 100) : 0;
  const future = selected > todayISO();
  const row = (h, index) => {
    const done = L.habitDone(day, h.id);
    const streak = displayedHabitStreak(s, h.id, selected, todayISO());
    return `<button class="habit ${done ? "done" : ""}" data-habit="${esc(h.id)}" aria-pressed="${done}" ${future ? "disabled" : ""}>
      <span class="habit-symbol ${esc(h.category || "mind")}">${h.category === "body" ? "↗" : h.id === "chess" ? "♞" : h.id === "fr" ? "Aa" : h.id === "reading" ? "≡" : String(index + 1).padStart(2, "0")}</span>
      <span class="habit-copy"><span class="h-name">${esc(h.name)}</span><span class="habit-meta">${habitMeta(done, streak)}</span></span>
      <span class="check">${ICON.check}</span>
    </button>`;
  };
  const groups = [
    { title: "Тело", habits: daily.filter((h) => h.category === "body") },
    { title: "Ум и развитие", habits: daily.filter((h) => h.category !== "body") },
  ];
  return `
    <section class="rhythm-hero" style="--day-progress:${percent}%">
      <div class="rhythm-main"><div><h2>Привычки</h2><p>${future ? "План на день" : "Выполнено за день"}</p></div><div class="rhythm-score"><strong><b data-daily-count>${count}</b><span>/${daily.length}</span></strong></div></div>
      <div class="rhythm-track"><i></i></div>
    </section>
    ${groups.filter((g) => g.habits.length).map((g) => `<section class="habit-group"><div class="section-head"><h2>${g.title}</h2><span>Ежедневно</span></div><div class="card routine-card">${g.habits.map(row).join("")}</div></section>`).join("")}
    ${weekly.map((h) => {
      const target = h.weeklyTarget || 3;
      const total = L.weeklyHabitCount(s.days, h.id, selected);
      const dates = L.weekDates(selected);
      return `<section class="card weekly-card"><div class="weekly-head"><div><div class="eyebrow">За неделю</div><h2>${esc(h.name)}</h2><p>Минимум ${target} ${pluralRu(target, "раз", "раза", "раз")} в неделю</p></div><div class="weekly-score ${total >= target ? "complete" : ""}"><b data-weekly-count>${total}</b><span> / ${target}</span></div></div>
        <div class="week-days">${dates.map((iso, i) => {
          const done = L.habitDone(s.days[iso], h.id);
          return `<button data-week-habit="${esc(h.id)}" data-week-date="${iso}" class="week-day ${done ? "done" : ""} ${iso === selected ? "selected" : ""}" aria-label="${esc(h.name)}: ${shortDate(iso)}" aria-pressed="${done}" ${iso > todayISO() ? "disabled" : ""}><span>${["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"][i]}</span><b>${done ? ICON.check : L.parseISO(iso).getDate()}</b></button>`;
        }).join("")}</div>
        <div class="weekly-foot">${dayMonth(dates[0])} — ${dayMonth(dates[6])}<span>${weeklyRemaining(total, target)}</span></div>
      </section>`;
    }).join("")}`;
}

function wireHabits(s) {
  const add = document.querySelector("#today-habits [data-new-habit]");
  if (add) add.onclick = () => { if (addHabit()) renderToday(); };
  const daily = s.habits.filter(h => h.frequency !== "weekly");
  const weekly = s.habits.filter(h => h.frequency === "weekly");
  const toggle = (btn, id, date) => {
    if (date > todayISO()) return;
    const st = store.get();
    const d = getDay(st, date);
    const done = !L.habitDone(d, id);
    (d.habits ||= {})[id] = done;
    saveState(st);
    btn.classList.toggle("done", done);
    btn.setAttribute("aria-pressed", String(done));
    if (btn.hasAttribute("data-week-habit")) {
      const card = btn.closest(".weekly-card");
      const target = weekly.find(h => h.id === id).weeklyTarget || 3;
      const total = L.weeklyHabitCount(st.days, id, currentDay);
      btn.querySelector("b").innerHTML = done ? ICON.check : L.parseISO(date).getDate();
      card.querySelector("[data-weekly-count]").textContent = total;
      card.querySelector(".weekly-score").classList.toggle("complete", total >= target);
      card.querySelector(".weekly-foot span").textContent = weeklyRemaining(total, target);
    } else {
      btn.querySelector(".habit-meta").textContent = habitMeta(done, displayedHabitStreak(st, id, date, todayISO()));
      const completed = daily.filter(h => L.habitDone(d, h.id)).length;
      screens.today.querySelector("[data-daily-count]").textContent = completed;
      screens.today.querySelector(".rhythm-hero").style.setProperty("--day-progress", (100 * completed / daily.length) + "%");
      if (date === todayISO() && done && completed === daily.length && !matchMedia("(prefers-reduced-motion: reduce)").matches) celebrate();
    }
    refreshOpenCalendar(st);
  };
  document.getElementById("today-habits").querySelectorAll("[data-habit]").forEach(btn => btn.onclick = () => toggle(btn, btn.dataset.habit, currentDay));
  document.getElementById("today-habits").querySelectorAll("[data-week-habit]").forEach(btn => btn.onclick = () => toggle(btn, btn.dataset.weekHabit, btn.dataset.weekDate));
}

function noteHtml(s, date) {
  const day = s.days[date] || {};
  return `
    <div class="card">
      <div class="section-head"><div class="title">Заметка</div></div>
      <textarea id="note-area" rows="3" placeholder="как прошёл день…">${esc(day.note || "")}</textarea>
    </div>`;
}

function wireNote() {
  document.getElementById("note-area").addEventListener("change", (e) => {
    const st = store.get();
    getDay(st, currentDay).note = e.target.value;
    saveState(st);
  });
}

function celebrate() {
  const layer = document.createElement("div");
  layer.className = "confetti";
  const colors = ["#58cc02", "#1cb0f6", "#ff9a00", "#a560f0", "#ff4b4b"];
  for (let i = 0; i < 36; i++) {
    const p = document.createElement("i");
    p.style.left = (i / 36) * 100 + "%";
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = (i % 12) * 0.04 + "s";
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 1700);
}

// ---------- Экран «Челленджи» ----------
function renderChallenges() {
  if (challengeStartDraft) {
    renderChallengeStart();
    return;
  }
  if (challengeDetailId) {
    renderChallengeDetail(challengeDetailId);
    return;
  }
  const s = store.get();
  const month = new Date().getMonth() + 1;
  const mine = ensureChallenges(s).filter((ch) => !ch.archivedByRoutine);
  const active = mine.filter((ch) => challengeDisplayStatus(ch, todayISO()) === "active");
  const archived = mine.filter((ch) => challengeDisplayStatus(ch, todayISO()) !== "active").slice(0, 4);
  const trending = CHALLENGE_TEMPLATES.filter((template) => (template.trend || []).includes(month));
  const popular = CHALLENGE_TEMPLATES.filter((template) => !(template.trend || []).includes(month));
  screens.challenges.innerHTML = `
    <h1>Челленджи</h1>
    <section class="challenge-section">
      <div class="section-head"><div class="title">Активные</div></div>
      ${active.length ? `<div class="challenge-stack">${active.map((ch) => challengeCardHtml(ch)).join("")}</div>` : `<div class="card empty-challenge"><b>Место для нового старта</b><p>Ежедневный режим уже на главной. Новый челлендж можно создать со своими правилами.</p></div>`}
    </section>
    <section class="card join-room-card">
      <div class="section-head"><div class="title">Код друга</div></div>
      <div class="join-room-row">
        <input id="join-room-code" placeholder="WNTR7F3K" autocomplete="off">
        <button class="btn blue" id="join-room-btn">Войти</button>
      </div>
    </section>
    ${archived.length ? `<section class="challenge-section">
      <div class="section-head"><div class="title">История</div></div>
      <div class="challenge-stack">${archived.map((ch) => challengeCardHtml(ch, { compact: true })).join("")}</div>
    </section>` : ""}
    <section class="challenge-section">
      <div class="section-head"><div class="title">Сейчас в тренде</div></div>
      <div class="template-row">${trending.map((template) => templateCardHtml(template)).join("")}</div>
    </section>
    <section class="challenge-section">
      <div class="section-head"><div class="title">Популярные</div></div>
      <div class="template-grid">${popular.map((template) => templateCardHtml(template, true)).join("")}</div>
    </section>
    <button class="btn challenge-custom" data-template="custom">Свой челлендж</button>
  `;
  wireChallengeList();
}

function wireChallengeList() {
  screens.challenges.querySelectorAll("[data-open-challenge]").forEach((card) =>
    card.addEventListener("click", () => {
      challengeDetailId = card.dataset.openChallenge;
      challengeStartDraft = null;
      renderChallenges();
    })
  );
  screens.challenges.querySelectorAll("[data-challenge-check]").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const st = store.get();
      if (toggleChallengeCheck(st, btn.dataset.challengeCheck, todayISO())) {
        saveState(st);
        flushSharedChallenge(btn.dataset.challengeCheck).then((ok) => ok && renderChallenges());
        renderChallenges();
      }
    })
  );
  screens.challenges.querySelectorAll("[data-template]").forEach((btn) =>
    btn.addEventListener("click", () => {
      challengeStartDraft = { templateId: btn.dataset.template };
      challengeDetailId = null;
      renderChallenges();
    })
  );
  const joinBtn = screens.challenges.querySelector("#join-room-btn");
  if (joinBtn) joinBtn.addEventListener("click", async () => {
    const code = screens.challenges.querySelector("#join-room-code").value.trim().toUpperCase();
    if (!code) { notify("Введи код друга", "warn"); return; }
    if (!syncCfg.apiUrl) {
      notify("Открой приложение с домена, где доступен /trackerapi", "error");
      return;
    }
    joinBtn.disabled = true;
    joinBtn.textContent = "Вхожу...";
    try {
      const st = store.get();
      const profile = (st.settings && st.settings.profile) || {};
      const joined = await joinRoomByCode(code, profile.name || "Участник");
      const room = joined.room;
      const challenge = {
        id: randomId("c"),
        templateId: null,
        name: room.name,
        durationDays: room.durationDays,
        startDate: room.startDate,
        strict: !!room.strict,
        status: "active",
        checks: { ...((room.participants[joined.participantId] || {}).checks || {}) },
        rules: room.rules || [],
        accent: "focus",
        shared: {
          api: apiBase(),
          code: room.code,
          participantId: joined.participantId,
          secret: joined.secret,
          pendingChecks: [],
          room,
        },
      };
      ensureChallenges(st).push(challenge);
      saveState(st);
      challengeDetailId = challenge.id;
      renderChallenges();
      notify("Челлендж добавлен", "ok");
    } catch (e) {
      notify(/409/.test(String(e.message)) ? "Такое имя уже есть в комнате" : "Не удалось войти по коду", "error");
      joinBtn.disabled = false;
      joinBtn.textContent = "Войти";
    }
  });
}

function startTemplate() {
  if (!challengeStartDraft || challengeStartDraft.templateId === "custom") {
    return { id: "custom", name: "", days: 30, strict: false, accent: "focus", rules: [] };
  }
  return challengeTemplateById(challengeStartDraft.templateId) || CHALLENGE_TEMPLATES[0];
}

function renderChallengeStart() {
  const template = startTemplate();
  renderDetailShell({
    title: template.id === "custom" ? "Свой челлендж" : template.name,
    sub: "Новый челлендж",
    accent: "challenge",
    bodyId: "challenge-start",
    screen: screens.challenges,
    onBack: () => {
      challengeStartDraft = null;
      renderChallenges();
    },
  });
  document.getElementById("challenge-start").innerHTML = `
    <div class="detail-panel challenge-form">
      <label class="onboard-field">Название<input id="ch-name" value="${esc(template.name || "")}" placeholder="Например, Месяц режима"></label>
      <div class="onboard-grid">
        <label class="onboard-field">Дней<input id="ch-days" type="number" min="1" max="365" value="${esc(template.days || 30)}"></label>
        <label class="onboard-field">Старт<input id="ch-start" type="date" value="${todayISO()}"></label>
      </div>
      <label class="field toggle-field">Жёсткий режим
        <input type="checkbox" id="ch-strict" ${template.strict ? "checked" : ""}>
      </label>
      <label class="onboard-field">Правила
        <textarea id="ch-rules" rows="6" placeholder="Каждое правило с новой строки">${esc((template.rules || []).join("\n"))}</textarea>
      </label>
      <button class="btn" id="ch-start-btn">Начать</button>
    </div>`;
  document.getElementById("ch-start-btn").addEventListener("click", () => {
    const st = store.get();
    const challenge = templateToChallenge(template, {
      name: document.getElementById("ch-name").value,
      durationDays: document.getElementById("ch-days").value,
      startDate: document.getElementById("ch-start").value,
      strict: document.getElementById("ch-strict").checked,
      rulesText: document.getElementById("ch-rules").value,
    });
    ensureChallenges(st).push(challenge);
    saveState(st);
    challengeDetailId = challenge.id;
    challengeStartDraft = null;
    renderChallenges();
  });
}

async function shareChallengeRoom(id) {
  let st = store.get();
  let challenge = ensureChallenges(st).find((ch) => ch.id === id);
  if (!challenge) return;
  const btn = document.getElementById("challenge-share");
  const oldText = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = challenge.shared ? "Готовлю ссылку..." : "Создаю комнату...";
  }
  try {
    if (!challenge.shared) {
      const created = await createRoomForChallenge(challenge);
      st = store.get();
      challenge = ensureChallenges(st).find((ch) => ch.id === id);
      challenge.shared = {
        api: apiBase(),
        code: created.code,
        participantId: created.participantId,
        secret: created.secret,
        pendingChecks: [],
        room: created.room,
      };
      saveState(st);
    }
    const url = inviteLink(challenge.shared.code);
    const text = `${challenge.name}: код ${challenge.shared.code}`;
    if (navigator.share) {
      await navigator.share({ title: challenge.name, text, url });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      notify("Ссылка скопирована", "ok");
    } else {
      notify(`Код: ${challenge.shared.code}`, "ok");
    }
    renderChallengeDetail(id);
  } catch (e) {
    notify(/api required/i.test(String(e.message)) ? "Сначала открой приложение с домена API" : "Не удалось создать комнату", "error");
    if (btn) {
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }
}

function renderChallengeDetail(id) {
  const s = store.get();
  const challenge = ensureChallenges(s).find((ch) => ch.id === id);
  if (!challenge) {
    challengeDetailId = null;
    renderChallenges();
    return;
  }
  const today = todayISO();
  const duration = Number(challenge.durationDays || 1) || 1;
  const done = L.challengeCompletedCount(challenge);
  const streak = L.challengeStreak(challenge, today);
  const status = challengeDisplayStatus(challenge, today);
  const statusText = status === "done" ? "Завершён" : status === "failed" ? "Провален" : status === "stopped" ? "Остановлен" : `День ${challengeDayProgress(challenge, today)} из ${duration}`;
  const checked = challenge.checks && challenge.checks[today] === true;
  renderDetailShell({
    title: challenge.name,
    sub: statusText,
    accent: "challenge",
    bodyId: "challenge-detail",
    screen: screens.challenges,
    onBack: () => {
      challengeDetailId = null;
      renderChallenges();
    },
  });
  const cells = L.challengeDates(challenge)
    .map((iso, index) => {
      const isDone = challenge.checks && challenge.checks[iso] === true;
      const missed = iso < today && !isDone;
      const future = iso > today;
      return `<span class="challenge-day ${isDone ? "done" : ""} ${missed ? "missed" : ""} ${future ? "future" : ""} ${iso === today ? "today" : ""}" title="${shortDate(iso)}">${index + 1}</span>`;
    })
    .join("");
  document.getElementById("challenge-detail").innerHTML = `
    <div class="challenge-detail-hero accent-${challengeAccent(challenge)}" style="--challenge-progress:${challengePercent(challenge, today)}deg">
      <div class="challenge-ring big"><span>${challengeDayProgress(challenge, today)}</span></div>
      <div>
        <div class="challenge-title">${esc(challenge.name)}</div>
        <div class="challenge-meta">${done} из ${duration} выполнено · стрик ${streak}</div>
      </div>
    </div>
    <button class="btn challenge-done ${checked ? "blue" : ""}" id="challenge-toggle-today" ${challengeCanCheck(challenge, today) || checked ? "" : "disabled"}>${checked ? "Сегодня выполнено" : "Отметить сегодня"}</button>
    <section class="card challenge-calendar-card">
      <div class="section-head"><div class="title">Календарь</div></div>
      <div class="challenge-calendar" style="--challenge-days:${duration}">${cells}</div>
    </section>
    <section class="card challenge-rules">
      <div class="section-head"><div class="title">Правила</div></div>
      ${(challenge.rules || []).length ? `<ul>${challenge.rules.map((rule) => `<li>${esc(rule)}</li>`).join("")}</ul>` : `<div class="empty-hint">Правила не заданы</div>`}
    </section>
    ${challenge.shared ? `<section class="card invite-card">
      <div class="section-head"><div class="title">Код комнаты</div></div>
      <div class="invite-code">${esc(challenge.shared.code)}</div>
      <div class="invite-link">${esc(inviteLink(challenge.shared.code))}</div>
    </section>` : ""}
    ${sharedParticipantsHtml(challenge)}
    <div class="challenge-actions">
      <button class="btn ghost" id="challenge-share">${challenge.shared ? "Поделиться ссылкой" : "Бросить вызов другу"}</button>
      ${status === "failed" ? `<button class="btn blue" id="challenge-restart">Начать заново</button>` : ""}
      ${status === "active" ? `<button class="btn danger" id="challenge-stop">Остановить</button>` : ""}
    </div>
  `;
  document.getElementById("challenge-toggle-today").addEventListener("click", () => {
    const st = store.get();
    if (toggleChallengeCheck(st, id, today)) {
      saveState(st);
      flushSharedChallenge(id).then((ok) => ok && renderChallengeDetail(id));
      renderChallengeDetail(id);
    }
  });
  document.getElementById("challenge-share").addEventListener("click", () => shareChallengeRoom(id));
  const restart = document.getElementById("challenge-restart");
  if (restart) restart.addEventListener("click", () => {
    const st = store.get();
    const ch = ensureChallenges(st).find((item) => item.id === id);
    ch.startDate = today;
    ch.checks = {};
    ch.status = "active";
    saveState(st);
    renderChallengeDetail(id);
  });
  const stop = document.getElementById("challenge-stop");
  if (stop) stop.addEventListener("click", () => {
    if (!confirm("Остановить челлендж?")) return;
    const st = store.get();
    const ch = ensureChallenges(st).find((item) => item.id === id);
    ch.status = "stopped";
    saveState(st);
    renderChallengeDetail(id);
  });
}

// ---------- Экран «Статистика» ----------
function rangeDays(endISO, count) {
  const days = [];
  for (let i = count - 1; i >= 0; i--) days.push(L.addDays(endISO, -i));
  return days;
}

function statsWindowSize() {
  return statsRange === "week" ? 7 : 30;
}

function statsEndISO() {
  return statsEndDay || todayISO();
}

function shiftStatsWindow(delta) {
  const next = L.addDays(statsEndISO(), delta * statsWindowSize());
  statsEndDay = next > todayISO() ? todayISO() : next;
  renderStats();
}

function statsPeriodLabel(dates) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  return first === last ? shortDate(last) : `${shortDate(first, first.slice(0,4) !== last.slice(0,4))} — ${shortDate(last)}`;
}

function chartDayLabel(iso, range) {
  const d = L.parseISO(iso);
  if (range === "week") return ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"][d.getDay()];
  return String(d.getDate());
}

function chartPointLabel(iso, dates) {
  if (statsRange === "week") return chartDayLabel(iso, statsRange);
  const i = dates.indexOf(iso);
  const d = L.parseISO(iso).getDate();
  return i === 0 || i === dates.length - 1 || d === 1 || d % 5 === 0 ? String(d) : "";
}

function workoutCountInRange(days, dates) {
  return dates.filter(iso => hasTraining(days[iso])).length;
}

function exercisePoints(days, exerciseKeyValue, dates) {
  return dates.map((date) => {
    const workouts = ((days[date] && days[date].workouts) || []).filter(
      (w) => w.type === "reps" && exerciseKey(w.name) === exerciseKeyValue
    );
    const value = workouts.reduce((a, w) => a + sumSets(w.sets), 0);
    const sets = completedSets(workouts);
    return {
      date,
      label: chartPointLabel(date, dates),
      value,
      sets,
    };
  });
}

function periodExercises(days, dates) {
  const groups = new Map();
  for (const date of dates) {
    for (const workout of days[date]?.workouts || []) {
      const key = exerciseKey(workout.name);
      if (!key) continue;
      const id = `${workout.type}:${key}`;
      if (!groups.has(id)) groups.set(id, { key, name: cleanExerciseName(workout.name), type: workout.type, target: workout.target, muscleLevels: workout.muscleLevels, sessions: [], weightedSets: [] });
      if (workout.type === "reps") groups.get(id).weightedSets.push(...weightedSets(workout));
      if (workout.type === "cardio" && cardioSummary(workout)) {
        groups.get(id).sessions.push({ date, value: cardioSummary(workout), metrics: cardioMetrics(workout) });
      }
    }
  }
  return [...groups.values()];
}

function percentDelta(current, previous) {
  if (!previous && !current) return 0;
  if (!previous) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}

function deltaClass(value) {
  if (value > 0) return "positive";
  if (value < 0) return "negative";
  return "neutral";
}

function statTile(label, value, sub = "") {
  return `<div class="stat-tile"><span>${label}</span><b>${value}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
}

function nutritionPoints(days, dates) {
  return dates.map((date) => ({
    date,
    label: chartPointLabel(date, dates),
    ...L.dayNutritionTotals(withDiaryMeals(days[date], diaryDays.get(date)?.meals)),
  }));
}

function measurementPoints(measurements, field, dates) {
  const byDate = new Map((measurements || []).map((m) => [m.date, m]));
  return dates
    .map((date) => {
      const value = byDate.get(date) && byDate.get(date)[field.key];
      return value == null ? null : { date, label: chartPointLabel(date, dates), value };
    })
    .filter(Boolean);
}

function habitHeatmapHtml(state, dates) {
  if (!state.habits.length) return "";
  const rows = state.habits
    .map((h) => {
      const doneCount = dates.filter(iso => L.habitDone(state.days[iso], h.id)).length;
      const cells = dates
        .map((iso) => {
          const done = L.habitDone(state.days[iso], h.id);
          return `<span class="heat-cell ${done ? "on" : ""}" title="${esc(h.name)} · ${shortDate(iso)}"></span>`;
        })
        .join("");
      return `<div class="heat-row">
        <div class="heat-name"><span>${esc(h.name)}</span><b>${h.frequency === "weekly" ? `${doneCount} практик · ${h.weeklyTarget || 3}/нед` : `${doneCount}/${dates.length}`}</b></div>
        <div class="heat-cells" style="--heat-count:${dates.length}">${cells}</div>
      </div>`;
    })
    .join("");
  return `<section class="card stat-card habit-stat">
    <div class="stat-card-head">
      <div class="title">Привычки</div>
      <div class="stat-pill" style="--pill-color:var(--green)">Отметки</div>
    </div>
    <div class="habit-heatmap">${rows}</div>
  </section>`;
}

function challengeStatsHtml(state) {
  const challenges = ensureChallenges(state).filter((ch) => !ch.archivedByRoutine);
  if (!challenges.length) return "";
  const today = todayISO();
  const completed = challenges.filter((ch) => challengeDisplayStatus(ch, today) === "done").length;
  const active = challenges.filter((ch) => challengeDisplayStatus(ch, today) === "active").length;
  const bestStreak = challenges.reduce((best, ch) => Math.max(best, L.challengeStreak(ch, today)), 0);
  return `<section class="card stat-card challenge-stat">
    <div class="stat-card-head">
      <div class="title">Челленджи</div>
      <div class="stat-pill" style="--pill-color:var(--blue)">${active} активн.</div>
    </div>
    <div class="stat-tiles">
      ${statTile("Завершено", completed, "всего")}
      ${statTile("Лучший стрик", bestStreak, "дней")}
      ${statTile("Всего", challenges.length, "челленджей")}
    </div>
  </section>`;
}

function wireProgressTabs() {
  const buttons = [...screens.stats.querySelectorAll("[data-progress-view]")];
  const select = (view) => {
    statsView = view;
    try { accountStorage.setItem("tracker.progress.view", view); } catch { /* Optional preference. */ }
    renderStats();
    screens.stats.querySelector(`[data-progress-view="${view}"]`)?.focus({ preventScroll: true });
  };
  buttons.forEach((button, index) => {
    button.addEventListener("click", () => select(button.dataset.progressView));
    button.addEventListener("keydown", (event) => {
      let next;
      if (event.key === "ArrowRight") next = (index + 1) % buttons.length;
      if (event.key === "ArrowLeft") next = (index + buttons.length - 1) % buttons.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = buttons.length - 1;
      if (next == null) return;
      event.preventDefault();
      select(buttons[next].dataset.progressView);
    });
  });
}

function weightedSets(workout) {
  return (workout.sets || []).map((reps, i) => ({ reps, weight: setWeightAt(workout, i) }))
    .filter(set => set.reps > 0 && set.weight > 0);
}

function recentExercises(days, dates) {
  const latest = new Map();
  for (const date of [...dates].reverse()) {
    for (const workout of [...(days[date]?.workouts || [])].reverse()) {
      const key = workout.type + "/" + exerciseKey(workout.name);
      const completed = workout.type === "cardio" ? cardioSummary(workout) : sumSets(workout.sets) > 0;
      if (completed && !latest.has(key)) latest.set(key, { date, workout });
      if (latest.size === 5) return [...latest.values()];
    }
  }
  return [...latest.values()];
}

function renderStats() {
  const s = store.get();
  const navigation = !mapAvailable ? "" : `<h1>Прогресс</h1>
    <div class="progress-tabs" role="tablist" aria-label="Раздел прогресса">
      <button type="button" id="progress-tab-stats" role="tab" data-progress-view="stats" aria-selected="${statsView === "stats"}" aria-controls="progress-stats-panel" tabindex="${statsView === "stats" ? 0 : -1}">Статистика</button>
      <button type="button" id="progress-tab-map" role="tab" data-progress-view="map" aria-selected="${statsView === "map"}" aria-controls="progress-map" tabindex="${statsView === "map" ? 0 : -1}">Карта</button>
    </div>`;
  screens.stats.classList.toggle("stats-map-view", statsView === "map");
  if (statsView === "map") {
    screens.stats.innerHTML = `${navigation}<div id="progress-stats-panel" role="tabpanel" aria-labelledby="progress-tab-stats" hidden></div><div id="progress-map" role="tabpanel" aria-labelledby="progress-tab-map"></div>`;
    progressMap.render(document.getElementById("progress-map"), s, todayISO());
    wireProgressTabs();
    return;
  }
  const count = statsWindowSize();
  const endDay = statsEndISO();
  const dates = rangeDays(endDay, count);
  const previousDates = rangeDays(L.addDays(dates[0], -1), count);
  const totalWorkouts = workoutCountInRange(s.days, dates);
  const previousWorkouts = workoutCountInRange(s.days, previousDates);
  const workoutDelta = totalWorkouts - previousWorkouts;
  const rangeLabel = statsRange === "week" ? "за 7 дней" : "за 30 дней";
  const prevLabel = statsRange === "week" ? "к прошлой неделе" : "к прошлому периоду";
  const colors = ["var(--chart-ink)", "var(--chart-secondary)"];
  // Use the same names and primary muscles as the catalogue, even before a rename.
  const log = exerciseLog(s);
  const days = Object.fromEntries([...previousDates, ...dates].map(date => [date, {
    workouts: (s.days[date]?.workouts || []).map(workout => {
      const current = log.find(workout)?.exercise;
      return current ? { ...workout, name: current.name, type: current.type || "reps",
        target: current.target, muscleLevels: current.muscleLevels } : workout;
    }),
  }]));
  const recent = recentExercises(days, dates);
  const measurementBlocks = MEASUREMENT_FIELDS.map((field, index) => {
    const points = measurementPoints(ensureMeasurements(s), field, dates);
    if (!points.length) return "";
    const color = colors[(index + 1) % colors.length];
    const latest = points[points.length - 1];
    return `<section class="card stat-card measurement-stat">
      <div class="stat-card-head">
        <div class="title">${esc(field.name)}</div>
        <div class="stat-pill" style="--pill-color:${color}">${latest.value} см</div>
      </div>
      ${Charts.lineChart(points, color)}
    </section>`;
  }).join("");

  const exGroups = periodExercises(days, dates);
  const categories = rankedGroups(exGroups.map(exercise => ({
    exercise,
    sessions: (log.find(exercise)?.sessions || []).filter(s => s.date >= dates[0] && s.date <= endDay),
  })));
  const byMuscle = [];
  let chartIndex = 0;
  for (const { name, entries } of categories) {
    const section = { cards: [], reps: 0, sessions: 0 };
    for (const { exercise: group } of entries) {
      if (group.type === "cardio") {
        if (!group.sessions.length) continue;
        section.sessions += group.sessions.length;
        const rows = group.sessions.map(({ date, value }) =>
          `<div class="summary-row"><span>${shortDate(date)}</span><b>${esc(value)}</b></div>`).join("");
        section.cards.push(`<section class="card stat-card exercise-stat"><div class="title">${esc(group.name)}</div>${rows}</section>`);
        continue;
      }
      const points = exercisePoints(days, group.key, dates);
      const previous = exercisePoints(days, group.key, previousDates);
      const total = points.reduce((a, p) => a + p.value, 0);
      const totalSets = points.reduce((a, p) => a + p.sets, 0);
      const previousTotal = previous.reduce((a, p) => a + p.value, 0);
      const active = points.filter((p) => p.value > 0);
      const best = active.reduce((acc, p) => (p.value > acc.value ? p : acc), { value: 0, label: "—" });
      const avg = active.length ? Math.round((total / active.length) * 10) / 10 : 0;
      const delta = percentDelta(total, previousTotal);
      const color = colors[chartIndex++ % colors.length];
      const setsWithWeights = group.weightedSets;
      if (!total) continue;
      section.reps += total;
      section.cards.push(`<section class="card stat-card exercise-stat">
        <div class="stat-card-head">
          <div class="title">${esc(group.name)}</div>
          <div class="stat-pill" style="--pill-color:${color}">${total} повт.</div>
        </div>
        ${Charts.barChart(points, color)}
        <div class="stat-micro" style="--progress-color:${color}">
          <span>В среднем<b>${cardioNumber(avg)} повт.</b><small>за тренировку</small></span>
          <span>Лучший день<b>${best.value} повт.</b><small>${shortDate(best.date, false)}</small></span>
          <span>Подходы<b>${totalSets}</b></span>
          <span class="delta ${deltaClass(delta)}">Изменение<b>${delta > 0 ? "+" : ""}${delta}%</b></span>
        </div>
        ${
          setsWithWeights.length
            ? `<div class="weight-exercise-chart"><div class="mini-title">Вес и повторы</div>${Charts.loadChart(setsWithWeights)}</div>`
            : ""
        }
      </section>`);
    }
    if (section.cards.length) byMuscle.push([name, section]);
  }
  const cardioSessions = exGroups.flatMap(group => group.sessions);
  const distance = cardioSessions.reduce((n, session) => n + (session.metrics.distance || 0), 0);
  const minutes = cardioSessions.reduce((n, session) => n + (session.metrics.minutes || 0), 0);
  const paired = cardioSessions.filter(session => cardioSpeed(session.metrics));
  const averageSpeed = cardioSpeed({
    distance: paired.reduce((n, session) => n + session.metrics.distance, 0),
    minutes: paired.reduce((n, session) => n + session.metrics.minutes, 0),
  });
  const exBlocks = byMuscle.map(([name, section]) =>
    `<details class="muscle-stats" data-stat-group="${esc(name)}" ${openStatGroups.has(name) ? "open" : ""}>
      <summary><span><b>${esc(name)}</b><small>${section.cards.length} ${pluralRu(section.cards.length, "упражнение", "упражнения", "упражнений")}</small></span>
        <span class="group-reps">${[section.reps || !section.sessions ? `${section.reps} повт.` : "", section.sessions ? `${section.sessions} кардио` : ""].filter(Boolean).join(" · ")}</span>${ICON.chevR}</summary>
      ${section.cards.join("")}</details>`).join("");

  const weightSeries = s.weighIns.filter(entry => dates.includes(entry.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => ({ date: x.date, label: chartDayLabel(x.date, statsRange), value: x.weight }));
  const avgWeight = weightSeries.length
    ? Math.round((weightSeries.reduce((a, p) => a + Number(p.value), 0) / weightSeries.length) * 10) / 10
    : 0;
  const weightChange = weightSeries.length > 1
    ? Math.round((weightSeries[weightSeries.length - 1].value - weightSeries[0].value) * 10) / 10
    : 0;
  const minWeight = weightSeries.reduce((acc, p) => (Number(p.value) < Number(acc.value) ? p : acc), weightSeries[0] || { value: 0, label: "—" });

  screens.stats.innerHTML = `
    ${navigation}

    <div id="progress-stats-panel">
    <div class="stats-top">
      ${mapAvailable ? '<h2 class="stats-section-title">Статистика</h2>' : "<h1>Прогресс</h1>"}
      <div class="segmented">
        <button class="${statsRange === "week" ? "active" : ""}" data-stats-range="week">Неделя</button>
        <button class="${statsRange === "month" ? "active" : ""}" data-stats-range="month">Месяц</button>
      </div>
    </div>
    <div class="stats-period">
      <button class="navbtn small" id="stats-prev" aria-label="Прошлый период">${ICON.chevL}</button>
      <div>${statsPeriodLabel(dates)}</div>
      <button class="navbtn small" id="stats-next" aria-label="Следующий период" ${endDay >= todayISO() ? "disabled" : ""}>${ICON.chevR}</button>
    </div>
    <section class="card stat-summary">
      <div class="period-activity" aria-label="Дни тренировок за период" style="--days:${dates.length}">${dates.map(iso =>
        `<span title="${dayMonth(iso)}" class="${hasTraining(s.days[iso]) ? "trained" : ""}"></span>`).join("")}</div>
      <div>
        <div class="eyebrow">Всего тренировок</div>
        <div class="stat-big">${totalWorkouts}</div>
        <div class="muted-line">${rangeLabel}</div>
      </div>
      <div class="stat-compare">
        <b class="${deltaClass(workoutDelta)}">${workoutDelta > 0 ? "+" : ""}${workoutDelta}</b>
        <span>${prevLabel}</span>
      </div>
    </section>
    ${recent.length ? `<section class="recent-stats"><h2>Последние упражнения</h2>
      <div class="recent-list">${recent.map(({date, workout}, i) => `<button data-recent="${i}" aria-label="История · ${esc(workout.name)}"><span><b>${esc(workout.name)}</b><small>${esc(cardSummary(workout))}</small></span><time datetime="${date}">${shortDate(date, false)}</time>${ICON.chevR}</button>`).join("")}</div>
      </section>` : ""}
    ${cardioSessions.length ? `<section class="card cardio-period"><h2>Кардио</h2><div class="stat-tiles">
      ${statTile("Дистанция", distance ? cardioNumber(distance) : "—", "км")}
      ${statTile("Время", minutes ? cardioNumber(minutes) : "—", "мин")}
      ${statTile("Ср. скорость", averageSpeed ? cardioNumber(averageSpeed) : "—", "км/ч")}
    </div></section>` : ""}
    ${exBlocks ? `<section class="stats-by-muscle"><h2>По группам мышц</h2>${exBlocks}</section>` : ""}
    ${challengeStatsHtml(s)}
    ${habitHeatmapHtml(s, dates)}
    <section class="card stat-card">
      <div class="stat-card-head">
        <div class="title">Вес</div>
        <div class="stat-pill blue">Средний · ${weightSeries.length ? cardioNumber(avgWeight) + " кг" : "—"}</div>
      </div>
      ${Charts.lineChart(weightSeries)}
      ${weightSeries.length ? `<div class="stat-tiles">
        ${statTile("Изменение", weightSeries.length > 1 ? `${weightChange > 0 ? "+" : ""}${cardioNumber(weightChange)} кг` : "—", "за период")}
        ${statTile("Минимум", `${cardioNumber(minWeight.value)} кг`, minWeight.label)}
        ${statTile("Записей", weightSeries.length, "за период")}
      </div>` : ""}
    </section>
    ${measurementBlocks}
    </div>
  `;
  screens.stats.querySelectorAll("[data-recent]").forEach(button => {
    button.onclick = () => {
      const { workout } = recent[Number(button.dataset.recent)];
      openHistory(log.find(workout));
    };
  });
  wireProgressTabs();
  document.querySelectorAll("[data-stats-range]").forEach((btn) =>
    btn.addEventListener("click", () => {
      statsRange = btn.dataset.statsRange;
      statsEndDay = todayISO();
      renderStats();
    })
  );
  document.getElementById("stats-prev").addEventListener("click", () => shiftStatsWindow(-1));
  document.getElementById("stats-next").addEventListener("click", () => {
    if (statsEndISO() >= todayISO()) return;
    shiftStatsWindow(1);
  });
  screens.stats.querySelectorAll("[data-stat-group]").forEach(details => {
    details.ontoggle = () => {
      if (!details.isConnected) return;
      if (details.open) openStatGroups.add(details.dataset.statGroup);
      else openStatGroups.delete(details.dataset.statGroup);
    };
  });
  wireStatsSwipe();
}

function wireStatsSwipe() {
  document.querySelectorAll(".exercise-stat").forEach((card) => {
    let startX = 0, startY = 0, dx = 0;
    card.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      dx = 0;
    }, { passive: true });
    card.addEventListener("touchmove", (e) => {
      const t = e.touches[0];
      dx = t.clientX - startX;
    }, { passive: true });
    card.addEventListener("touchend", (e) => {
      const dy = Math.abs((e.changedTouches[0] && e.changedTouches[0].clientY) - startY);
      if (Math.abs(dx) < 56 || dy > Math.abs(dx) * 0.8) return;
      if (dx < 0 && statsEndISO() < todayISO()) shiftStatsWindow(1);
      if (dx > 0) shiftStatsWindow(-1);
    });
  });
}

function renderHabitCalendar() {
  const s = store.get();
  const today = todayISO();
  const days = [];
  for (let i = 13; i >= 0; i--) days.push(L.addDays(today, -i));
  const rows = s.habits
    .map((h) => {
      const cells = days
        .map((iso) => {
          const done = L.habitDone(s.days[iso], h.id);
          return `<span class="cal-cell ${done ? "on" : ""}"></span>`;
        })
        .join("");
      return `<div class="cal-row"><span class="cal-name">${esc(h.name)}</span><div class="cal-cells">${cells}</div></div>`;
    })
    .join("");
  document.getElementById("habit-cal").innerHTML = `
    <div class="card"><div class="eyebrow">Привычки · 14 дней</div>${rows}</div>`;
}

// ---------- Экран «Настройки» ----------
function renderCounterSettings(counters) {
  return (counters || [])
    .map((c, i) => `<div class="edit-row counter-edit">
      <input data-counter-name="${i}" value="${esc(c.name)}" placeholder="Название">
      <input data-counter-date="${i}" type="date" value="${esc(c.startDate)}">
      <button class="icon-x" data-del-counter="${i}" aria-label="Удалить счётчик">${ICON.x}</button>
    </div>`)
    .join("");
}

function renderSettings() {
  const s = store.get();
  if (!Array.isArray(s.settings.counters)) s.settings.counters = [];
  const openPanels = new Set([...screens.settings.querySelectorAll(".settings-panel[open]")].map(panel => panel.dataset.name));
  screens.settings.innerHTML = `
    <h1>Настройки</h1>
    <fieldset class="theme-choice"><legend>Оформление</legend>
      ${[["dark","Тёмная"],["light","Светлая"]].map(([key,label]) => `<label><input type="radio" name="theme" value="${key}" ${(document.documentElement.dataset.theme || "dark") === key ? "checked" : ""}><span><i class="swatch-${key}"></i>${label}</span></label>`).join("")}
    </fieldset>
    <button class="settings-profile" id="settings-profile"><span class="avatar">${profileAvatar(s.settings.profile || {})}</span><span><b>${esc(s.settings.profile?.name || "Профиль")}</b><small>Личные данные</small></span>${ICON.chevR}</button>
    <div class="card">
      <div class="eyebrow">Счётчики и взвешивание</div>
      <div id="counter-list">${renderCounterSettings(s.settings.counters)}</div>
      <button class="btn ghost" id="add-counter">Добавить счётчик</button>
      <div class="settings-subhead">Взвешивание</div>
      <div class="field">Начальная дата<input type="date" id="set-w-anchor" value="${s.settings.weighIn.anchorDate}"></div>
      <div class="field">Интервал, дней<input type="number" id="set-w-int" value="${s.settings.weighIn.intervalDays}"></div>
      <button class="btn" id="save-settings">Сохранить</button>
    </div>
    <div class="card"><div class="eyebrow">Упражнения</div><div id="ex-list"></div>
      <button class="btn ghost" id="add-ex-preset">Добавить упражнение</button></div>
    <div class="card"><div class="eyebrow">Привычки</div><div id="habit-list"></div>
      <button class="btn ghost" id="add-habit">Добавить привычку</button></div>
    <div class="card"><div class="eyebrow">Подключения</div>
      <label class="onboard-field">Профиль Duolingo<input id="duolingo-user" value="${esc(s.settings.integrations?.duolingo || "")}" autocomplete="off" autocapitalize="none" placeholder="Имя пользователя"></label>
      <div class="settings-subhead">Серия Chess.com</div>
      <label class="onboard-field">Дней в серии<input id="chess-count" type="number" min="0" max="100000" inputmode="numeric" value="${s.chessSeries?.count ?? ""}"></label>
      <label class="onboard-field">Последний выполненный день<input id="chess-date" type="date" max="${todayISO()}" value="${esc(s.chessSeries?.done ? s.chessSeries.date : "")}"></label>
      <div class="settings-actions"><button class="btn" id="save-integrations">Сохранить</button></div>
      <div class="settings-subhead">Chess.com и FitMind через «Команды»</div>
      <div class="settings-actions"><button class="btn ghost" id="phone-key">Получить ключ для iPhone</button></div>
      <div id="phone-pairing"></div>
      <div class="settings-subhead">Дневник FatSecret</div>
      <div id="fatsecret-settings"></div>
    </div>
    <div class="card"><div class="eyebrow">Замеры веса</div><div id="weigh-list"></div>
      <button class="btn ghost" id="add-weigh">Добавить замер</button></div>
    <div class="card"><div class="eyebrow">Резервная копия</div><p class="settings-help">Сохрани историю в файл или восстанови её из бэкапа.</p><div class="settings-actions"><button class="btn ghost" id="export">Экспорт</button><button class="btn ghost" id="import">Импорт</button></div><input type="file" id="import-file" accept="application/json,.json" hidden></div>
    <div class="card"><div class="eyebrow">Синхронизация</div>
      <p class="settings-help">${syncCfg.login ? "@" + esc(syncCfg.login) + " · " : ""}<span id="sync-status">${syncStatusLabel()}</span></p>
      <div id="sync-conflict" ${syncStatus !== "conflict" ? "hidden" : ""}>
        <p class="settings-help">Сохрани местные правки через «Экспорт» перед заменой.</p>
        <button class="btn ghost" id="sync-replace">Взять версию с сервера</button>
      </div>
      ${syncCfg.userId ? `<button id="auth-expired" ${syncStatus !== "expired" ? "hidden" : ""} class="btn">Войти заново</button>
        <div class="settings-actions"><button class="btn" id="sync-now">Синхронизировать</button><button class="btn ghost" id="auth-logout">Выйти</button></div>`
        : syncCfg.apiUrl && !syncCfg.token ? '<button class="btn" id="auth-connect">Создать аккаунт или войти</button>'
        : `<label class="onboard-field">Адрес API<input id="sync-url" type="url" placeholder="https://example.com/trackerapi" value="${esc(syncCfg.apiUrl || "")}"></label><label class="onboard-field">Ключ доступа<input id="sync-token" type="password" autocomplete="off" value="${esc(syncCfg.token || "")}"></label><div class="settings-actions"><button class="btn" id="sync-save">Подключить</button><button class="btn ghost" id="sync-now">Синхронизировать</button></div>`}
    </div>
    <div class="app-version">Версия ${APP_VERSION}</div>
  `;
  screens.settings.querySelector(".theme-choice").onchange = event => {
    const theme = event.target.value;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = theme === "light" ? "#ffffff" : "#121316";
    try { localStorage.setItem("tracker.theme", theme); } catch { /* Theme still applies for this visit. */ }
  };
  screens.settings.querySelectorAll(":scope > .card").forEach(card => {
    const title = card.querySelector(".eyebrow");
    const panel = document.createElement("details");
    panel.className = "settings-panel";
    panel.dataset.name = title.textContent;
    panel.open = openPanels.has(title.textContent);
    const summary = document.createElement("summary");
    summary.textContent = title.textContent;
    title.remove();
    card.replaceWith(panel);
    panel.append(summary, card);
  });
  document.getElementById("settings-profile").onclick = () => { show("today"); renderProfileEditor(); window.scrollTo(0, 0); };
  wireSettings();
  wireIntegrationSettings();
}

function wireIntegrationSettings() {
  const config = syncCfg;
  const configured = Sync.isConfigured(config);
  const panel = document.getElementById("fatsecret-settings");
  const setDiaryControls = () => {
    if (!configured) {
      panel.textContent = "Сначала подключи синхронизацию.";
      return;
    }
    if (diaryStatus?.available === false) {
      panel.textContent = "На сервере требуется настройка дневника FatSecret.";
      return;
    }
    panel.innerHTML = diaryStatus?.connected
      ? '<button class="btn ghost" id="fatsecret-disconnect">Отключить FatSecret</button>'
      : diaryAuthUrl
        ? `<a href="${esc(diaryAuthUrl)}" target="_blank" rel="noopener noreferrer">Открыть FatSecret и получить код</a>
          <label class="onboard-field">Код FatSecret<input id="fatsecret-code" autocomplete="off"></label>
          <button class="btn" id="fatsecret-finish">Подключить</button>`
        : '<button class="btn ghost" id="fatsecret-start">Подключить FatSecret</button>';
  };
  setDiaryControls();
  if (configured && !diaryStatus?.available) {
    fetchIntegration(config, "fatsecret").then(status => {
      if (syncCfg !== config || !panel.isConnected) return;
      diaryStatus = status;
      setDiaryControls();
    }).catch(() => {});
  }
  panel.onclick = async ({ target }) => {
    const action = { "fatsecret-start": "start", "fatsecret-finish": "finish", "fatsecret-disconnect": "disconnect" }[target.id];
    if (!action) return;
    const verifier = panel.querySelector("#fatsecret-code")?.value.trim();
    if (action === "finish" && !verifier) return notify("Введи код FatSecret", "warn");
    target.disabled = true;
    try {
      const result = await fetchIntegration(config, "fatsecret", { action, verifier });
      if (leaving || syncCfg !== config) return;
      diaryAuthUrl = result.authorizeUrl || "";
      if (typeof result.connected === "boolean") {
        diaryDays.clear();
        diaryStatus = { available: true, connected: result.connected };
        if (result.connected) refreshDiary();
      }
      if (panel.isConnected) setDiaryControls();
    } catch (error) {
      notify(error.status === 503 ? "На сервере требуется настройка дневника FatSecret" :
        error.status === 409 ? "Запрос устарел. Начни подключение заново" : "FatSecret не принял запрос", "error");
      if (error.status === 409) { diaryAuthUrl = ""; setDiaryControls(); }
    } finally { target.disabled = false; }
  };
  document.getElementById("save-integrations").onclick = async () => {
    const username = document.getElementById("duolingo-user").value.trim().replace(/^@/, "").toLowerCase();
    const countField = document.getElementById("chess-count");
    const dateField = document.getElementById("chess-date");
    const count = countField.valueAsNumber;
    const date = dateField.value;
    if (username && !/^[a-z0-9_-][a-z0-9_.-]{0,39}$/.test(username)) return notify("Проверь имя Duolingo", "warn");
    const state = store.get();
    if (countField.value !== "" && date) {
      if (!Number.isSafeInteger(count) || count < 0 || count > 100_000 || date > todayISO()) {
        return notify("Проверь число и дату серии Chess.com", "warn");
      }
      if (state.chessSeries?.count !== count || state.chessSeries?.date !== date) {
        state.chessSeries = { count, date, done: count > 0 };
        if (count) markImportedDates(state, "chess", "Chess.com", [date], todayISO());
      }
    } else if ((countField.value !== "" && !state.chessSeries) || date) {
      return notify("Укажи число дней и дату Chess.com", "warn");
    }
    (state.settings.integrations ||= {}).duolingo = username;
    saveState(state);
    if (activityRefresh) await activityRefresh;
    await refreshActivity(true);
    notify(!configured && username ? "Профиль сохранён. Подключи синхронизацию" :
      lastIntegrationError ? "Сохранено. Часть подключений пока недоступна" : "Подключения сохранены");
  };
  const phoneKey = document.getElementById("phone-key");
  phoneKey.onclick = async () => {
    if (!configured) return notify("Сначала подключи синхронизацию", "warn");
    if (!/^https:\/\//.test(config.apiUrl)) return notify("Для «Команд» нужен адрес API с HTTPS", "warn");
    phoneKey.disabled = true;
    try {
      const { key } = await fetchIntegration(config, "phone-key", {});
      if (!phoneKey.isConnected || syncCfg !== config) return;
      const box = document.getElementById("phone-pairing");
      box.innerHTML = `<label class="onboard-field">Заголовок Authorization<input readonly value="Bearer ${esc(key)}"></label>
        <label class="onboard-field">Адрес для FitMind<input readonly value="${esc(apiBase())}/integrations/fitmind"></label>
        <label class="onboard-field">Адрес для Chess.com<input readonly value="${esc(apiBase())}/integrations/chess"></label>`;
    } catch { notify("Не удалось получить ключ", "error"); }
    finally { phoneKey.disabled = false; }
  };
}

function wireSettings() {
  const today = todayISO();
  document.getElementById("save-settings").addEventListener("click", () => {
    const s = store.get();
    s.settings.counters = [...document.querySelectorAll("[data-counter-name]")]
      .map((inp) => {
        const i = +inp.dataset.counterName;
        const startDate = document.querySelector(`[data-counter-date="${i}"]`).value;
        return { ...(s.settings.counters[i] || {}), id: (s.settings.counters[i] && s.settings.counters[i].id) || normalizeId(inp.value, s.settings.counters), name: inp.value.trim(), startDate, tone: (s.settings.counters[i] && s.settings.counters[i].tone) || (i % 2 ? "spray" : "alco") };
      })
      .filter((c) => c.name && c.startDate);
    s.settings.noAlcoholStart = (s.settings.counters.find((c) => c.id === "no-alcohol") || {}).startDate || s.settings.noAlcoholStart;
    s.settings.noSpraysStart = (s.settings.counters.find((c) => c.id === "no-sprays") || {}).startDate || s.settings.noSpraysStart;
    const anchor = document.getElementById("set-w-anchor").value;
    const interval = Number(document.getElementById("set-w-int").value);
    if (!anchor || !Number.isInteger(interval) || interval < 1 || interval > 365) { notify("Укажи дату и интервал от 1 до 365 дней", "warn"); return; }
    s.settings.weighIn = { anchorDate: anchor, intervalDays: interval };
    saveState(s);
    notify("Настройки сохранены");
  });
  document.getElementById("add-counter").addEventListener("click", () => {
    const s = store.get();
    s.settings.counters.push({ id: normalizeId("counter", s.settings.counters), name: "Новый счётчик", startDate: today, tone: s.settings.counters.length % 2 ? "spray" : "alco" });
    saveState(s);
    renderSettings();
  });
  document.querySelectorAll("[data-del-counter]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const s = store.get();
      s.settings.counters.splice(+btn.dataset.delCounter, 1);
      saveState(s);
      renderSettings();
    })
  );
  renderEditableList("ex-list", "exercises", "add-ex-preset");
  renderEditableList("habit-list", "habits", "add-habit");
  renderWeighList();

  const exportBtn = document.getElementById("export");
  if (exportBtn) exportBtn.addEventListener("click", exportData);
  const serverBackupBtn = document.getElementById("server-backup");
  if (serverBackupBtn) serverBackupBtn.addEventListener("click", async () => {
    if (!Sync.isConfigured(syncCfg)) {
      alert("Сначала подключи синхронизацию.");
      return;
    }
    try {
      const res = await fetch(apiBase() + "/backup", {
        method: "POST",
        headers: { Authorization: `Bearer ${syncCfg.token}` },
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      alert(body.path ? `Бэкап создан: ${body.path}` : "Бэкап создан");
    } catch {
      alert("Не удалось создать серверный бэкап. Нужен admin token.");
    }
  });
  const importBtn = document.getElementById("import");
  if (importBtn) importBtn.addEventListener("click", () => document.getElementById("import-file").click());
  const importFile = document.getElementById("import-file");
  if (importFile) importFile.addEventListener("change", importData);

  document.getElementById("auth-logout")?.addEventListener("click", e => signOut(e.currentTarget));
  document.getElementById("auth-connect")?.addEventListener("click", openAccountForm);
  document.getElementById("auth-expired")?.addEventListener("click", () => {
    // Оставляем локальную копию в отдельном кэше до повторного входа.
    Sync.saveSyncConfig(localStorage, { apiUrl: syncCfg.apiUrl, scope: "signed-out", original: syncCfg.original });
    reloadAccount();
  });
  document.getElementById("sync-replace").onclick = async () => {
    if (!confirm("Заменить местные правки версией с сервера?")) return;
    try {
      clearTimeout(pushTimer);
      const remote = await syncClient.pull();
      store.applyRemote(remote.state, remote.updatedAt);
      reloadAccount();
    } catch { notify("Не удалось получить дневник с сервера", "error"); }
  };
  const syncSave = document.getElementById("sync-save");
  if (syncSave) syncSave.addEventListener("click", async () => {
    const apiUrl = document.getElementById("sync-url").value.trim().replace(/\/$/, "");
    const token = document.getElementById("sync-token").value.trim();
    if (!apiUrl || !token) { notify("Укажи полный адрес API и ключ доступа", "warn"); return; }
    if (syncCfg.apiUrl === apiUrl && syncCfg.token === token) {
      await pullOnStart();
      return;
    }
    if (syncCfg.token === token) { notify("Для другого адреса нужен отдельный ключ", "warn"); return; }
    syncSave.disabled = true;
    try {
      await Sync.connectAccount(window.localStorage, { apiUrl, token }, window.fetch.bind(window));
      // Прежняя страница продолжает использовать только свою пару ключ/кэш
      // до перезагрузки. Сбрасываем также формы, таймеры и ответы интеграций.
      reloadAccount();
    } catch (error) {
      syncSave.disabled = false;
      notify(error.name === "QuotaExceededError" ? "Не хватает места для второго дневника" : "Проверь HTTPS-адрес API и ключ. Профиль не изменён", "error");
    }
  });
  const syncNow = document.getElementById("sync-now");
  if (syncNow) syncNow.addEventListener("click", async () => {
    if (!Sync.isConfigured(syncCfg)) { notify("Сначала подключи синхронизацию", "warn"); return; }
    await pullOnStart();
    await refreshActivity(true);
    notify(syncStatus === "ok" ? "Данные синхронизированы" : syncStatusLabel(), syncStatus === "ok" ? "ok" : "error");
    renderSettings();
  });
}

function addHabit() {
  const name = prompt("Название привычки")?.trim();
  if (!name) return false;
  const st = store.get();
  st.habits.push({ id: normalizeId(name, st.habits), name, frequency: "daily" });
  saveState(st);
  return true;
}

function renderEditableList(containerId, key, addBtnId) {
  const s = store.get();
  document.getElementById(containerId).innerHTML = s[key]
    .map(
      (item, i) => `<div class="edit-row">
        ${key === "exercises" ? `<button class="edit-catalog-item" data-edit-ex="${esc(item.id)}"><b>${esc(item.name)}</b><small>${esc(exerciseCategory(item))}</small></button>` : `<input data-key="${key}" data-i="${i}" value="${esc(item.name)}" aria-label="Название" />`}
        ${key === "habits" ? `<select data-frequency="${i}" aria-label="Частота привычки"><option value="daily" ${item.frequency !== "weekly" ? "selected" : ""}>Каждый день</option><option value="weekly" ${item.frequency === "weekly" ? "selected" : ""}>За неделю</option></select>${item.frequency === "weekly" ? `<input class="weekly-target-input" type="number" min="1" max="7" data-weekly-target="${i}" value="${item.weeklyTarget || 3}" aria-label="Цель за неделю">` : ""}` : ""}
        <button class="icon-x" aria-label="Удалить" data-del="${key}" data-i="${i}">${ICON.x}</button></div>`
    )
    .join("");
  document.querySelectorAll(`#${containerId} [data-edit-ex]`).forEach(button => {
    button.onclick = () => openExerciseForm({ exerciseId: button.dataset.editEx, settings: true });
  });
  document.querySelectorAll(`#${containerId} input[data-key]`).forEach((inp) =>
    inp.addEventListener("change", () => {
      const st = store.get();
      const nextName = inp.dataset.key === "exercises" ? cleanExerciseName(inp.value) : inp.value.trim();
      if (!nextName) return;
      st[inp.dataset.key][+inp.dataset.i].name = nextName;
      saveState(st);
      renderSettings();
    })
  );
  document.querySelectorAll(`#${containerId} [data-del]`).forEach((b) =>
    b.addEventListener("click", () => {
      const st = store.get();
      st[b.dataset.del].splice(+b.dataset.i, 1);
      saveState(st);
      renderSettings();
    })
  );
  document.querySelectorAll(`#${containerId} [data-frequency], #${containerId} [data-weekly-target]`).forEach((inp) => inp.addEventListener("change", () => {
    const st = store.get();
    if (inp.dataset.frequency != null) { const h = st.habits[+inp.dataset.frequency]; h.frequency = inp.value; h.weeklyTarget ||= 3; }
    else { const value = Number(inp.value); if (!Number.isInteger(value) || value < 1 || value > 7) { notify("Цель: от 1 до 7 дней в неделю", "warn"); return; } st.habits[+inp.dataset.weeklyTarget].weeklyTarget = value; }
    saveState(st); renderSettings();
  }));
  document.getElementById(addBtnId).addEventListener("click", () => {
    if (key === "exercises") { openExerciseForm({ settings: true }); return; }
    if (addHabit()) renderSettings();
  });
}

function renderWeighList() {
  const s = store.get();
  document.getElementById("weigh-list").innerHTML = s.weighIns
    .map(
      (wi, i) => `<div class="edit-row weigh-row">
        <input type="date" data-wi="${i}" data-f="date" value="${wi.date}" />
        <input type="number" step="0.1" inputmode="decimal" data-wi="${i}" data-f="weight" value="${wi.weight}" />
        <button class="icon-x" data-del-wi="${i}">${ICON.x}</button></div>`
    )
    .join("");
  document.querySelectorAll("#weigh-list input").forEach((inp) =>
    inp.addEventListener("change", () => {
      const st = store.get();
      const wi = st.weighIns[+inp.dataset.wi];
      if (inp.dataset.f === "date") wi.date = inp.value;
      else wi.weight = parseFloat(inp.value) || 0;
      saveState(st);
    })
  );
  document.querySelectorAll("#weigh-list [data-del-wi]").forEach((b) =>
    b.addEventListener("click", () => {
      const st = store.get();
      st.weighIns.splice(+b.dataset.delWi, 1);
      saveState(st);
      renderSettings();
    })
  );
  document.getElementById("add-weigh").addEventListener("click", () => {
    const st = store.get();
    st.weighIns.push({ date: todayISO(), weight: 0 });
    saveState(st);
    renderSettings();
  });
}

function exportData() {
  const blob = new Blob([store.exportJSON()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "tracker-backup-" + todayISO() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify("Бэкап подготовлен");
}

function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      store.importJSON(reader.result);
      schedulePush();
      notify("История восстановлена");
      currentDay = todayISO();
      show("today");
    } catch (err) {
      alert("Не удалось импортировать: " + err.message);
    }
  };
  reader.onerror = () => notify("Не удалось прочитать файл", "error");
  reader.readAsText(file);
  e.target.value = "";
}

// WebKit parses URL backdrop filters without rendering their refraction.
if (window.chrome && CSS.supports("backdrop-filter", 'url("#liquid-glass")')) {
  injectLiquidGlassFilter({ scales: [-18, -17, -16] });
  document.getElementById("tabbar").classList.add("refractive");
}

// The installed tracker behaves like an app. Ordinary Safari pages retain pinch zoom.
if (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone) {
  const viewport = document.querySelector('meta[name="viewport"]');
  viewport.content += ", maximum-scale=1, user-scalable=no";
  document.documentElement.classList.add("standalone");
  const preventZoom = event => event.preventDefault();
  document.addEventListener("gesturestart", preventZoom, { passive: false });
  document.addEventListener("gesturechange", preventZoom, { passive: false });
  document.addEventListener("touchmove", event => {
    if (event.touches.length > 1) event.preventDefault();
  }, { passive: false });
}

// ---------- Старт ----------
installDayPager(screens.today, {
  enabled: () => currentTab === "today" && !calendarOpen && !!screens.today.querySelector(".day-switch"),
  prepare: () => {
    // Commit a pending note or measurement while the old date is still selected.
    const active = document.activeElement;
    if (screens.today.contains(active) && active.matches("textarea,input")) active.blur();
    const state = store.get();
    const start = currentDay;
    return {
      preview: offset => dayParts(state, L.addDays(start, offset)),
      select: offset => { currentDay = L.addDays(start, offset); renderToday(); },
    };
  },
});

let renderedChallengePhoto = challengePhotoIndex();
const needsRegistration = syncCfg.apiUrl && !syncCfg.token &&
  (!profileComplete(store.get()) || accountStorage.getItem("tracker.deferRegistration") !== "1");
if (needsRegistration) {
  openAccountForm();
} else {
  show("today");
  if (Sync.isConfigured(syncCfg)) pullOnStart().then(() => refreshActivity());
  else flushAllSharedChallenges();
}

function refreshVisibleIntegrations() {
  if (document.visibilityState !== "visible" || leaving || document.body.classList.contains("auth-open")) return;
  // An installed diary can stay open overnight. Keep an explicitly selected
  // past date, and defer replacing the page while an entry is being edited.
  const header = currentTab === "today" && screens.today.querySelector(".day-switch");
  const today = todayISO();
  if (header && header.dataset.today !== today && !calendarOpen &&
      !screens.today.querySelector("input:focus,textarea:focus,.journal-page[inert]") &&
      !document.getElementById("weigh-val")?.value) {
    if (currentDay === header.dataset.today) currentDay = today;
    renderToday();
  }
  if (!Sync.isConfigured(syncCfg)) return;
  if (!document.activeElement?.matches("input,textarea,select") && !document.querySelector("dialog[open]") &&
      !screens.today.querySelector(".detail-accent") && syncStatus !== "conflict") {
    pullOnStart().then(() => refreshActivity());
  } else refreshActivity();
  if (currentTab === "today") refreshDiary();
}
document.addEventListener("visibilitychange", refreshVisibleIntegrations);
window.addEventListener("online", refreshVisibleIntegrations);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && store.getMeta().dirty) pushNow();
});
setInterval(refreshVisibleIntegrations, 60_000);

setInterval(() => {
  const nextPhoto = challengePhotoIndex();
  if (nextPhoto === renderedChallengePhoto) return;
  renderedChallengePhoto = nextPhoto;
  const hero = screens.today.querySelector(".counter.hero[data-open-challenge]");
  if (hero) {
    for (const token of [...hero.classList]) if (token.startsWith("challenge-photo-")) hero.classList.remove(token);
    hero.classList.add("challenge-photo-" + nextPhoto);
  }
}, 60 * 1000);
