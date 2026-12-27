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
  routineHabits,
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
  assert.equal(daysSince("2026-05-02", "2026-06-25"), 54);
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
    { date: "2026-06-22", weight: 78.8 },
    { date: "2026-07-06", weight: 78.1 },
  ];
  assert.equal(lastWeighInValue(weighIns, "2026-06-30"), 78.8);
  assert.equal(lastWeighInValue(weighIns, "2026-07-10"), 78.1);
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
      { name: "Турник", type: "reps", sets: [6, 4, 4, 2, 4] },
      { name: "Брусья", type: "reps", sets: [5, 4, 4, 5, 6] },
    ],
  },
  "2026-06-22": {
    workouts: [{ name: "Турник", type: "reps", sets: [2, 3, 2, 3, 3] }],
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
  assert.deepEqual(s.habits, routineHabits());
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

function oldPersonalStarterState(profileName = "Друг") {
  const days = {};
  const ensure = (iso) => (days[iso] || (days[iso] = { workouts: [], habits: {}, note: "" }));
  ["2026-06-25", "2026-06-24"].forEach((iso) => {
    ensure(iso).habits.fr = true;
    ensure(iso).habits.chess = true;
  });
  ensure("2026-06-21").workouts = [
    { exerciseId: "turnik", name: "Турник", type: "reps", sets: [6, 4, 4, 2, 4] },
    { exerciseId: "brusya", name: "Брусья", type: "reps", sets: [5, 4, 4, 5, 6] },
  ];
  ensure("2026-06-22").workouts = [
    { exerciseId: "turnik", name: "Турник", type: "reps", sets: [2, 3, 2, 3, 3] },
    { exerciseId: "brusya", name: "Брусья", type: "reps", sets: [8, 3, 5, 3, 3] },
  ];
  ensure("2026-06-23").workouts = [
    { exerciseId: "turnik", name: "Турник", type: "reps", sets: [2, 2, 3, 2, 2] },
    { exerciseId: "brusya", name: "Брусья", type: "reps", sets: [4, 7, 7, 6, 5] },
  ];
  ensure("2026-06-24").workouts = [
    { exerciseId: "turnik", name: "Турник", type: "reps", sets: [3, 5, 6, 4, 5] },
    { exerciseId: "brusya", name: "Брусья", type: "reps", sets: [4, 7, 8, 6, 6] },
  ];
  return {
    settings: {
      noAlcoholStart: "2025-09-27",
      noSpraysStart: "2026-05-02",
      counters: [
        { id: "no-alcohol", name: "Без алкоголя", startDate: "2025-09-27", tone: "alco" },
        { id: "no-sprays", name: "Без спреев", startDate: "2026-05-02", tone: "spray" },
      ],
      profile: { name: profileName, height: 180, weight: 80, photo: "", measurements: {} },
      challenge: { anchorDate: "2026-06-22", remainingAtAnchor: 75, startDate: "2026-06-21", targetDays: 75, enabled: true, photoUrl: "" },
      weighIn: { anchorDate: "2026-06-22", intervalDays: 14 },
    },
    exercises: [
      { id: "turnik", name: "Турник", type: "reps", preset: true },
      { id: "brusya", name: "Брусья", type: "reps", preset: true },
    ],
    habits: [
      { id: "fr", name: "Французский" },
      { id: "chess", name: "Шахматы" },
      { id: "pushups", name: "10 отжиманий" },
      { id: "meditation", name: "Медитация" },
    ],
    weighIns: [{ date: "2026-06-22", weight: 78.8 }],
    measurements: [],
    days,
  };
}

test("createStore сидит дефолт при пустом хранилище", () => {
  const store = createStore(memStorage());
  assert.equal(store.get().settings.challenge.enabled, false);
  assert.deepEqual(store.get().habits, routineHabits());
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

test("get() очищает старый персональный сид у нового пользователя", () => {
  const ls = memStorage();
  ls.setItem("tracker.state.v2", JSON.stringify(oldPersonalStarterState("Друг")));
  const store = createStore(ls);
  const s = store.get();
  assert.deepEqual(s.settings.counters, []);
  assert.equal(s.settings.challenge.enabled, false);
  assert.deepEqual(s.habits, routineHabits());
  assert.deepEqual(s.exercises, []);
  assert.deepEqual(s.weighIns, []);
  assert.deepEqual(s.days, {});
  assert.equal(s.settings.profile.name, "Друг");
});

test("get() не очищает старый персональный сид у профиля Артём", () => {
  const ls = memStorage();
  ls.setItem("tracker.state.v2", JSON.stringify(oldPersonalStarterState("Артем Седракан")));
  const store = createStore(ls);
  const s = store.get();
  assert.equal(s.settings.counters.length, 2);
  assert.equal(s.settings.challenge.enabled, false);
  assert.equal(s.habits.length, 6);
  assert.equal(s.exercises.length, 2);
  assert.equal(s.weighIns[0].weight, 78.8);
});

test("get() мигрирует старый settings.challenge в state.challenges", () => {
  const ls = memStorage();
  const today = toISO(new Date());
  const startDate = addDays(today, -4);
  const legacy = defaultState();
  legacy.settings.profile = { name: "Артем", height: null, weight: null, photo: "", measurements: {} };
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

test("новый режим сохраняет историю и ID, архивирует 75 и применяется один раз", () => {
  const ls = memStorage();
  const legacy = oldPersonalStarterState("Артём");
  legacy.habits.push({ id: "book-custom", name: "Чтение" });
  legacy.days["2026-06-25"].habits["book-custom"] = true;
  const oldDays = structuredClone(legacy.days);
  legacy.challenges = [{ id: "my75", templateId: "75-hard", name: "75 Hard", status: "active", checks: { "2026-06-25": true } }];
  ls.setItem("tracker.state.v2", JSON.stringify(legacy));
  const store = createStore(ls);
  const migrated = store.get();
  assert.deepEqual(migrated.days, oldDays);
  assert.equal(migrated.habits.find((h) => h.id === "pushups").name, "30 отжиманий");
  assert.equal(migrated.habits.find((h) => h.id === "meditation").weeklyTarget, 3);
  assert.equal(migrated.habits.filter((h) => h.name === "Чтение").length, 1);
  assert.equal(migrated.habits.find((h) => h.name === "Чтение").id, "book-custom");
  assert.equal(migrated.challenges[0].status, "stopped");
  assert.equal(migrated.challenges[0].archivedByRoutine, true);
  assert.deepEqual(migrated.challenges[0].checks, { "2026-06-25": true });
  migrated.habits = migrated.habits.filter((h) => h.id !== "abs");
  store.set(migrated);
  assert.ok(!store.get().habits.some((h) => h.id === "abs"));
});

test("новый режим применяется к импорту и старой облачной копии", () => {
  const legacy = oldPersonalStarterState("Артём");
  const store = createStore(memStorage());
  store.importJSON(JSON.stringify(legacy));
  assert.equal(store.get().settings.routineVersion, 1);
  assert.equal(store.get().habits.length, 6);
  assert.equal(store.applyRemote(structuredClone(legacy), 123), true);
  assert.equal(store.get().habits.length, 6);
  assert.equal(store.applyRemote(store.get(), 124), false);
});

test("личные счётчики Артёма восстановлены: 374 и 157 дней на 6 октября", () => {
  const ls = memStorage();
  const state = defaultState();
  state.settings.profile.name = "Артём";
  ls.setItem("tracker.state.v2", JSON.stringify(state));
  const store = createStore(ls);
  const counters = store.get().settings.counters;
  assert.equal(counters.length, 2);
  assert.equal(daysSince(counters.find((c) => c.id === "no-alcohol").startDate, "2026-10-06"), 374);
  assert.equal(daysSince(counters.find((c) => c.id === "no-sprays").startDate, "2026-10-06"), 157);
  assert.equal(daysSince(counters.find((c) => c.id === "no-sprays").startDate, "2026-10-07"), 158);
  const edited = store.get();
  edited.settings.counters[0].startDate = "2026-01-01";
  store.set(edited);
  assert.equal(store.get().settings.counters[0].startDate, "2026-01-01");
  assert.equal(store.get().settings.counters.length, 2);
});

test("восстановление не дублирует существующие счётчики и не добавляет их другим профилям", () => {
  const ls = memStorage();
  const state = defaultState();
  state.settings.profile.name = "Артём";
  state.settings.counters = [{ id: "custom-alco", name: "Без алкоголя", startDate: "2025-09-27", tone: "alco" }];
  ls.setItem("tracker.state.v2", JSON.stringify(state));
  const store = createStore(ls);
  assert.equal(store.get().settings.counters.length, 2);
  assert.equal(store.get().settings.counters[0].id, "custom-alco");
  const other = defaultState();
  other.settings.profile.name = "Друг";
  ls.setItem("tracker.state.v2", JSON.stringify(other));
  assert.equal(store.get().settings.counters.length, 0);
});
