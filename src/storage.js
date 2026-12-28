import { addDays, defaultState } from "./logic.js?v=20261228-01";

const KEY = "tracker.state.v2";
const META_KEY = "tracker.meta.v2";

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// У старых дневников ещё нет measurements и challenges. Их заполняет миграция.
export function isDiary(s) {
  return (
    record(s) &&
    record(s.settings) &&
    record(s.days) &&
    Array.isArray(s.habits) &&
    Array.isArray(s.exercises) &&
    Array.isArray(s.weighIns) &&
    (s.measurements == null || Array.isArray(s.measurements)) &&
    (s.challenges == null || Array.isArray(s.challenges))
  );
}

function challengeId(existing, base) {
  const used = new Set((existing || []).map((item) => item.id));
  let id = base;
  let n = 1;
  while (used.has(id)) id = `${base}-${n++}`;
  return id;
}

function legacyChallengeChecks(challenge) {
  const checks = {};
  const start = challenge.startDate || challenge.anchorDate;
  const duration = Number(challenge.targetDays || challenge.durationDays || 75) || 75;
  if (!start) return checks;
  const yesterday = addDays(todayISO(), -1);
  for (let i = 0; i < duration; i++) {
    const iso = addDays(start, i);
    if (iso > yesterday) break;
    checks[iso] = true;
  }
  return checks;
}

function migrateLegacyChallenge(s) {
  let changed = false;
  if (!Array.isArray(s.challenges)) {
    s.challenges = [];
    changed = true;
  }
  const ch = s.settings && s.settings.challenge;
  if (!ch || !ch.enabled || s.challenges.length) return changed;
  const startDate = ch.startDate || ch.anchorDate || todayISO();
  const durationDays = Number(ch.targetDays || ch.durationDays || 75) || 75;
  s.challenges.push({
    id: challengeId(s.challenges, "legacy-75"),
    templateId: null,
    name: "Челлендж 75",
    durationDays,
    startDate,
    strict: false,
    status: "active",
    checks: legacyChallengeChecks({ ...ch, startDate, durationDays }),
    rules: [],
    accent: "hard",
    photoUrl: typeof ch.photoUrl === "string" ? ch.photoUrl : "",
    shared: null,
  });
  return true;
}

function migrateState(s) {
  let changed = false;
  if (!s.settings) s.settings = {};
  if (s.settings && s.settings.challenge && !s.settings.challenge.startDate) {
    s.settings.challenge.startDate = s.settings.challenge.anchorDate || todayISO();
    changed = true;
  }
  if (s.settings && s.settings.challenge && s.settings.challenge.enabled == null) {
    s.settings.challenge.enabled = false;
    changed = true;
  }
  if (s.settings && s.settings.challenge && s.settings.challenge.targetDays == null) {
    s.settings.challenge.targetDays = 75;
    changed = true;
  }
  if (!Array.isArray(s.settings.counters)) {
    s.settings.counters = [];
    if (s.settings.noAlcoholStart) {
      s.settings.counters.push({ id: "no-alcohol", name: "Без алкоголя", startDate: s.settings.noAlcoholStart, tone: "alco" });
    }
    if (s.settings.noSpraysStart) {
      s.settings.counters.push({ id: "no-sprays", name: "Без спреев", startDate: s.settings.noSpraysStart, tone: "spray" });
    }
    changed = true;
  }
  if (!s.settings.profile || typeof s.settings.profile !== "object") {
    s.settings.profile = { name: "", height: null, weight: null, photo: "", measurements: {} };
    changed = true;
  }
  if (!Array.isArray(s.measurements)) {
    s.measurements = [];
    changed = true;
  }
  // Старые версии приложения добавляют свой набор привычек без этой отметки.
  if (s.settings.routineVersion == null) {
    s.settings.routineVersion = 1;
    changed = true;
  }
  if (migrateLegacyChallenge(s)) {
    changed = true;
  }
  return changed;
}

export function createStore(ls) {
  function getMeta() {
    const raw = ls.getItem(META_KEY);
    return raw ? JSON.parse(raw) : { updatedAt: 0 };
  }
  function setMeta(meta) {
    ls.setItem(META_KEY, JSON.stringify(meta));
  }
  function get() {
    const raw = ls.getItem(KEY);
    if (!raw) {
      const def = defaultState();
      ls.setItem(KEY, JSON.stringify(def));
      return def;
    }
    const s = JSON.parse(raw);
    if (migrateState(s)) {
      ls.setItem(KEY, JSON.stringify(s));
    }
    return s;
  }
  function set(state) {
    const meta = getMeta();
    ls.setItem(KEY, JSON.stringify(state));
    setMeta({ updatedAt: Math.max(Date.now(), meta.updatedAt + 1), dirty: true, baseUpdatedAt: meta.baseUpdatedAt ?? meta.updatedAt });
  }
  function acknowledge(sentAt, updatedAt) {
    const meta = getMeta();
    if (meta.updatedAt === sentAt) setMeta({ updatedAt });
    else if (meta.dirty) setMeta({ ...meta, baseUpdatedAt: updatedAt });
  }
  function applyRemote(state, updatedAt) {
    if (!isDiary(state)) throw new Error("Сервер вернул неполный дневник");
    const changed = migrateState(state);
    ls.setItem(KEY, JSON.stringify(state));
    setMeta({ updatedAt });
    return changed;
  }
  function exportJSON() {
    return JSON.stringify(get(), null, 2);
  }
  function importJSON(text) {
    const parsed = JSON.parse(text);
    if (!isDiary(parsed)) throw new Error("Не похоже на бэкап трекера");
    migrateState(parsed);
    set(parsed);
  }
  return { get, set, getMeta, applyRemote, acknowledge, exportJSON, importJSON };
}
