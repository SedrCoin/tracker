import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseISO,
  toISO,
  addDays,
  daysBetween,
  challengeRemaining,
  challengeDayNumber,
  challengeCompletedCount,
  challengeStreak,
  challengeHasStrictFailure,
  challengeStatus,
  daysSince,
  isWeighInDay,
  nextWeighInDate,
  lastWeighInValue,
  habitStreak,
  repsPerDay,
  totalWorkouts,
  caloriesPerDay,
  dayNutritionTotals,
  lastMeasurementValue,
  defaultState,
  weekDates,
  weeklyHabitCount,
} from "../src/logic.js";
import { createStore } from "../src/storage.js";
import { chooseNewer, createSyncClient } from "../src/sync.js";

// --- Даты ---

test("toISO форматирует дату", () => {
  assert.equal(toISO(new Date(2026, 5, 25)), "2026-06-25"); // месяц 5 = июнь
});

test("parseISO -> toISO роундтрип", () => {
  assert.equal(toISO(parseISO("2026-06-22")), "2026-06-22");
});

test("addDays через границу месяца", () => {
  assert.equal(addDays("2026-06-22", 14), "2026-07-06");
});

test("daysBetween считает целые дни", () => {
  assert.equal(daysBetween("2026-06-22", "2026-06-25"), 3);
  assert.equal(daysBetween("2026-06-25", "2026-06-22"), -3);
});

// --- Счётчики ---

const challenge = { anchorDate: "2026-06-22", remainingAtAnchor: 75 };

test("остаток челленджа на якоре = 75", () => {
  assert.equal(challengeRemaining(challenge, "2026-06-22"), 75);
});

test("остаток челленджа на 25.06 = 72", () => {
  assert.equal(challengeRemaining(challenge, "2026-06-25"), 72);
});

test("остаток не уходит ниже 0", () => {
  assert.equal(challengeRemaining(challenge, "2026-12-31"), 0);
});

test("номер дня челленджа считается от startDate (день 1)", () => {
  const ch = { anchorDate: "2026-06-22", remainingAtAnchor: 75, startDate: "2026-06-21" };
  assert.equal(challengeDayNumber(ch, "2026-06-21"), 1);
  assert.equal(challengeDayNumber(ch, "2026-06-25"), 5);
});

test("номер дня челленджа: fallback на anchorDate без startDate", () => {
  assert.equal(challengeDayNumber(challenge, "2026-06-22"), 1);
  assert.equal(challengeDayNumber(challenge, "2026-06-25"), 4);
});

test("челлендж считает выполненные дни и стрик", () => {
  const ch = {
    startDate: "2026-06-21",
    durationDays: 7,
    status: "active",
    checks: { "2026-06-21": true, "2026-06-23": true, "2026-06-24": true },
  };
  assert.equal(challengeCompletedCount(ch), 3);
  assert.equal(challengeCompletedCount(ch, "2026-06-20"), 0);
  assert.equal(challengeCompletedCount(ch, "2026-06-22"), 1);
  assert.equal(challengeCompletedCount(ch, "2026-06-23"), 2);
  assert.equal(challengeStreak(ch, "2026-06-24"), 2);
  assert.equal(challengeStreak(ch, "2026-06-25"), 2);
});

test("жёсткий челлендж проваливается при пропуске прошедшего дня", () => {
  const ch = {
    startDate: "2026-06-21",
    durationDays: 7,
    strict: true,
    status: "active",
    checks: { "2026-06-21": true, "2026-06-23": true },
  };
  assert.equal(challengeHasStrictFailure(ch, "2026-06-24"), true);
  assert.equal(challengeStatus(ch, "2026-06-24"), "failed");
});

test("челлендж завершается, когда последний день отмечен", () => {
  const ch = {
    startDate: "2026-06-21",
    durationDays: 3,
    strict: false,
    status: "active",
    checks: { "2026-06-23": true },
  };
  assert.equal(challengeStatus(ch, "2026-06-23"), "done");
});

test("daysSince считает прошедшие дни", () => {
  assert.equal(daysSince("2026-05-01", "2026-06-25"), 55);
  assert.equal(daysSince("2026-06-25", "2026-06-25"), 0);
});

// --- Взвешивание ---

const w = { anchorDate: "2026-06-22", intervalDays: 14 };

test("день взвешивания на якоре и через 14 дней", () => {
  assert.equal(isWeighInDay(w, "2026-06-22"), true);
  assert.equal(isWeighInDay(w, "2026-07-06"), true);
  assert.equal(isWeighInDay(w, "2026-06-25"), false);
});

test("следующее взвешивание от 25.06 = 06.07", () => {
  assert.equal(nextWeighInDate(w, "2026-06-25"), "2026-07-06");
});

test("следующее взвешивание, когда сегодня день взвешивания, = сегодня", () => {
  assert.equal(nextWeighInDate(w, "2026-07-06"), "2026-07-06");
});

test("последний вес берётся из самой свежей записи <= сегодня", () => {
  const weighIns = [
    { date: "2026-06-22", weight: 62.5 },
    { date: "2026-07-06", weight: 63.2 },
  ];
  assert.equal(lastWeighInValue(weighIns, "2026-06-30"), 62.5);
  assert.equal(lastWeighInValue(weighIns, "2026-07-10"), 63.2);
  assert.equal(lastWeighInValue([], "2026-07-10"), null);
});

// --- Стрики ---

const streakDays = {
  "2026-06-23": { habits: { fr: true } },
  "2026-06-24": { habits: { fr: true } },
  "2026-06-25": { habits: { fr: true } },
};

test("стрик считает дни подряд до сегодня включительно", () => {
  assert.equal(habitStreak(streakDays, "fr", "2026-06-25"), 3);
});

test("серия жива, если сегодня ещё не отмечено, но вчера было", () => {
  // сегодня = 26.06 (ещё не сделано), серия 23–25 = 3 дня, считается через вчера
  assert.equal(habitStreak(streakDays, "fr", "2026-06-26"), 3);
});

test("серия 0, если и сегодня, и вчера пусто", () => {
  assert.equal(habitStreak(streakDays, "fr", "2026-06-27"), 0);
});

test("стрик прерывается на пропуске", () => {
  const d = {
    "2026-06-23": { habits: { fr: true } },
    "2026-06-25": { habits: { fr: true } },
  };
  assert.equal(habitStreak(d, "fr", "2026-06-25"), 1);
});

// --- Агрегация ---

const statDays = {
  "2026-06-21": {
    workouts: [
      { name: "Турник", type: "reps", sets: [8, 12] },
      { name: "Брусья", type: "reps", sets: [10, 10, 10] },
    ],
  },
  "2026-06-22": {
    workouts: [{ name: "Турник", type: "reps", sets: [6, 7] }],
  },
};

test("repsPerDay суммирует подходы по упражнению и сортирует по дате", () => {
  const series = repsPerDay(statDays, "Турник");
  assert.deepEqual(series, [
    { date: "2026-06-21", value: 20 },
    { date: "2026-06-22", value: 13 },
  ]);
});

test("totalWorkouts считает дни, где была хотя бы одна тренировка", () => {
  assert.equal(totalWorkouts(statDays), 2);
});

test("caloriesPerDay собирает калории по дням и пропускает пустые", () => {
  const days = {
    "2026-06-21": { nutrition: { kcal: 2200, p: 150, f: 70, c: 200 } },
    "2026-06-22": { nutrition: { kcal: 0 } },
    "2026-06-23": {},
    "2026-06-24": { nutrition: { kcal: 1900 } },
  };
  assert.deepEqual(caloriesPerDay(days), [
    { date: "2026-06-21", value: 2200 },
    { date: "2026-06-24", value: 1900 },
  ]);
});

test("dayNutritionTotals суммирует по приёмам пищи", () => {
  const day = {
    nutrition: {
      meals: {
        breakfast: [{ name: "Овсянка", grams: 50, kcal: 180, p: 6, f: 3, c: 30 }],
        lunch: [{ name: "Курица", grams: 200, kcal: 330, p: 62, f: 7, c: 0 }],
        dinner: [],
        snack: [{ name: "Банан", grams: 100, kcal: 89, p: 1.1, f: 0.3, c: 22.8 }],
      },
    },
  };
  assert.deepEqual(dayNutritionTotals(day), { kcal: 599, p: 69.1, f: 10.3, c: 52.8 });
});

test("dayNutritionTotals: старый формат и пустой день", () => {
  assert.deepEqual(dayNutritionTotals({ nutrition: { kcal: 2000, p: 100, f: 50, c: 250 } }), {
    kcal: 2000, p: 100, f: 50, c: 250,
  });
  assert.deepEqual(dayNutritionTotals({}), { kcal: 0, p: 0, f: 0, c: 0 });
});

test("lastMeasurementValue берёт свежий замер на выбранную дату", () => {
  const measurements = [
    { date: "2026-06-20", waist: 84, biceps: 35 },
    { date: "2026-06-25", waist: 82.5 },
    { date: "2026-07-01", waist: 81 },
  ];
  assert.equal(lastMeasurementValue(measurements, "waist", "2026-06-30"), 82.5);
  assert.equal(lastMeasurementValue(measurements, "biceps", "2026-06-30"), 35);
  assert.equal(lastMeasurementValue(measurements, "chest", "2026-06-30"), null);
});

// --- Дефолтный стейт ---

test("дефолтный стейт — чистый новый аккаунт", () => {
  const s = defaultState();
  assert.deepEqual(s.settings.counters, []);
  assert.equal(s.settings.challenge.enabled, false);
  assert.equal(s.settings.challenge.remainingAtAnchor, 75);
  assert.equal(s.settings.weighIn.intervalDays, 14);
  assert.deepEqual(s.habits, []);
  assert.deepEqual(s.exercises, []);
  assert.deepEqual(s.weighIns, []);
  assert.deepEqual(s.measurements, []);
  assert.deepEqual(s.challenges, []);
  assert.deepEqual(s.days, {});
});

// --- Хранилище ---

function memStorage() {
  const m = {};
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => {
      m[k] = String(v);
    },
    removeItem: (k) => {
      delete m[k];
    },
  };
}

function legacyState() {
  const state = defaultState();
  delete state.settings.routineVersion;
  delete state.settings.routineStartedAt;
  state.settings.profile.name = "Тест";
  state.settings.counters = [{ id: "counter-1", name: "Дни", startDate: "2021-01-01" }];
  state.settings.integrations = { duolingo: "test-user" };
  state.habits = [
    { id: "fr", name: "Язык", frequency: "weekly", weeklyTarget: 2 },
    { id: "board", name: "Шахматы" },
    { id: "book-custom", name: "Чтение" },
  ];
  state.exercises = [{ id: "squat", name: "Приседания", type: "reps" }];
  state.days["2021-01-02"] = {
    habits: { board: true, "book-custom": true },
    automaticHabits: { fr: "Duolingo" },
    workouts: [{ exerciseId: "squat", type: "reps", sets: [10, 8] }],
    note: "Тест",
  };
  state.weighIns = [{ date: "2021-01-02", weight: 65 }];
  state.measurements = [{ date: "2021-01-02", waist: 70 }];
  state.challenges = [{ id: "test", templateId: "75-hard", status: "active", checks: { "2021-01-02": true } }];
  return state;
}

test("createStore начинает с пустого списка привычек", () => {
  const store = createStore(memStorage());
  assert.equal(store.get().settings.challenge.enabled, false);
  assert.deepEqual(store.get().habits, []);
});

test("save/get сохраняет изменения", () => {
  const ls = memStorage();
  const store = createStore(ls);
  const s = store.get();
  s.days["2026-06-25"] = { workouts: [], habits: {}, note: "тест" };
  store.set(s);
  const store2 = createStore(ls);
  assert.equal(store2.get().days["2026-06-25"].note, "тест");
});

test("export -> import роундтрип", () => {
  const store = createStore(memStorage());
  const s = store.get();
  s.weighIns.push({ date: "2026-07-03", weight: 80 });
  store.set(s);
  const json = store.exportJSON();
  const target = createStore(memStorage());
  target.importJSON(json);
  assert.equal(target.get().weighIns[0].weight, 80);
});

test("importJSON отклоняет мусор", () => {
  const store = createStore(memStorage());
  assert.throws(() => store.importJSON("{not json"));
  assert.throws(() => store.importJSON(JSON.stringify({ foo: 1 })));
});

test("get() бэкфиллит challenge.startDate в старом состоянии", () => {
  const ls = memStorage();
  const legacy = defaultState();
  delete legacy.settings.challenge.startDate;
  ls.setItem("tracker.state.v2", JSON.stringify(legacy));
  const store = createStore(ls);
  assert.equal(store.get().settings.challenge.startDate, legacy.settings.challenge.anchorDate);
});

test("get() бэкфиллит measurements в старом состоянии", () => {
  const ls = memStorage();
  const legacy = defaultState();
  delete legacy.measurements;
  ls.setItem("tracker.state.v2", JSON.stringify(legacy));
  const store = createStore(ls);
  assert.deepEqual(store.get().measurements, []);
});

test("имя профиля не влияет на привычки, историю и счётчики", () => {
  const store = createStore(memStorage());
  for (const name of ["Artemis", "Артёмий", "Тест"]) {
    const state = defaultState();
    state.settings.profile.name = name;
    store.set(state);
    assert.deepEqual(store.get(), state);
  }
});

test("старые счётчики берут даты только из данных этого профиля", () => {
  const state = defaultState();
  delete state.settings.counters;
  delete state.settings.profile;
  state.settings.noAlcoholStart = "2019-01-03";
  const store = createStore(memStorage());
  store.set(state);
  const migrated = store.get();
  assert.equal(migrated.settings.profile.name, "");
  assert.equal(migrated.settings.counters.length, 1);
  assert.equal(migrated.settings.counters[0].startDate, "2019-01-03");
  migrated.settings.counters = [];
  store.set(migrated);
  assert.deepEqual(store.get().settings.counters, []);
});

test("get() мигрирует старый settings.challenge в state.challenges", () => {
  const ls = memStorage();
  const today = toISO(new Date());
  const startDate = addDays(today, -4);
  const legacy = defaultState();
  legacy.settings.profile.name = "Тест";
  legacy.settings.challenge = {
    enabled: true,
    startDate,
    anchorDate: startDate,
    remainingAtAnchor: 75,
    targetDays: 75,
    photoUrl: "data:image/jpeg;base64,test",
  };
  delete legacy.challenges;
  ls.setItem("tracker.state.v2", JSON.stringify(legacy));
  const store = createStore(ls);
  const migrated = store.get();
  assert.equal(migrated.challenges.length, 1);
  assert.equal(migrated.challenges[0].name, "Челлендж 75");
  assert.equal(migrated.challenges[0].durationDays, 75);
  assert.equal(migrated.challenges[0].startDate, startDate);
  assert.equal(migrated.challenges[0].photoUrl, "data:image/jpeg;base64,test");
  assert.equal(challengeDayNumber(migrated.challenges[0], today), 5);
  assert.equal(challengeCompletedCount(migrated.challenges[0]), 4);
});

// --- Синхронизация ---

test("set штампует meta.updatedAt", () => {
  const ls = memStorage();
  const store = createStore(ls);
  const before = Date.now();
  store.set(store.get());
  const meta = store.getMeta();
  assert.ok(meta.updatedAt >= before);
});

test("applyRemote заменяет состояние и ставит updatedAt", () => {
  const store = createStore(memStorage());
  store.applyRemote({ habits: [], exercises: [], weighIns: [], settings: {}, days: {} }, 777);
  assert.equal(store.getMeta().updatedAt, 777);
  assert.deepEqual(store.get().days, {});
});

test("chooseNewer выбирает источник по updatedAt", () => {
  assert.equal(chooseNewer(100, 200), "remote"); // сервер новее
  assert.equal(chooseNewer(300, 200), "local"); // локально новее
  assert.equal(chooseNewer(200, 200), "local"); // равны — оставляем локальное
  assert.equal(chooseNewer(0, 0), "local"); // оба пустые
});

test("createSyncClient.pull дергает /state с токеном", async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => ({ state: { a: 1 }, updatedAt: 5 }) };
  };
  const client = createSyncClient({ apiUrl: "https://x/trackerapi/", token: "t" }, fakeFetch);
  const out = await client.pull();
  assert.deepEqual(out, { state: { a: 1 }, updatedAt: 5 });
  assert.equal(calls[0].url, "https://x/trackerapi/state"); // хвостовой слэш срезан
  assert.equal(calls[0].opts.headers.Authorization, "Bearer t");
});

test("createSyncClient.push шлёт PUT с телом", async () => {
  let captured;
  const fakeFetch = async (url, opts) => {
    captured = { url, opts };
    return { ok: true, json: async () => ({ updatedAt: 9 }) };
  };
  const client = createSyncClient({ apiUrl: "https://x/trackerapi", token: "t" }, fakeFetch);
  const out = await client.push({ a: 2 }, 9);
  assert.deepEqual(out, { updatedAt: 9 });
  assert.equal(captured.opts.method, "PUT");
  assert.deepEqual(JSON.parse(captured.opts.body), { state: { a: 2 }, updatedAt: 9 });
});

test("неделя медитации: понедельник–воскресенье, включая границу года", () => {
  assert.deepEqual(weekDates("2027-01-03"), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  const days = {
    "2026-12-27": { habits: { meditation: true } },
    "2026-12-28": { habits: { meditation: true } },
    "2026-12-30": { habits: { meditation: true } },
    "2027-01-03": { habits: { meditation: true } },
  };
  assert.equal(weeklyHabitCount(days, "meditation", "2026-12-30", "2026-12-30"), 2);
  assert.equal(weeklyHabitCount(days, "meditation", "2027-01-03", "2027-01-03"), 3);
  delete days["2026-12-30"].habits.meditation;
  assert.equal(weeklyHabitCount(days, "meditation", "2027-01-03", "2027-01-03"), 2);
});

test("миграция сохраняет привычки, цели, интеграции и историю из локальной и облачной копий", () => {
  const legacy = legacyState();
  const expected = structuredClone(legacy);
  expected.settings.routineVersion = 1;
  const store = createStore(memStorage());
  store.set(legacy);
  assert.deepEqual(store.get(), expected);
  store.importJSON(JSON.stringify(legacy));
  assert.deepEqual(store.get(), expected);
  assert.equal(store.applyRemote(structuredClone(legacy), 123), true);
  assert.deepEqual(store.get(), expected);
  assert.equal(store.applyRemote(store.get(), 124), false);
});

test("импорт и синхронизация не восстанавливают удалённые привычки", () => {
  const legacy = legacyState();
  legacy.habits = [];
  const store = createStore(memStorage());
  store.importJSON(JSON.stringify(legacy));
  assert.deepEqual(store.get().habits, []);
  store.applyRemote(structuredClone(legacy), 123);
  assert.deepEqual(store.get().habits, []);
  assert.deepEqual(store.get().days, legacy.days);
});
