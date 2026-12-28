import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultState } from "../src/logic.js";
import { removableStarterIds, withoutUnusedStarters } from "../src/starter-habits.js";

function legacyDiary() {
  const state = defaultState();
  state.habits = [
    { id: "pushups", name: "Упражнение А", frequency: "daily", category: "body" },
    { id: "abs", name: "Упражнение Б", frequency: "daily", category: "body" },
    { name: "Шахматы", category: "mind", id: "chess", frequency: "daily" },
    { id: "fr", name: "Французский", frequency: "daily", category: "mind" },
    { id: "reading", name: "Чтение", frequency: "daily", category: "mind" },
    { id: "meditation", name: "Медитация", frequency: "weekly", weeklyTarget: 3, category: "calm" },
    { id: "mine", name: "Чтение", frequency: "daily", category: "mind" },
  ];
  state.days["2022-01-03"] = { workouts: [], habits: { mine: true }, note: "Заметка" };
  return state;
}

test("очистка сохраняет переименованные и добавленные привычки, не меняет исходный дневник", () => {
  const state = legacyDiary();
  const initial = structuredClone(state);
  assert.deepEqual(removableStarterIds(state), ["chess", "fr", "reading", "meditation"]);
  const cleaned = withoutUnusedStarters(state);
  assert.deepEqual(cleaned.habits.map(h => h.id), ["pushups", "abs", "mine"]);
  assert.deepEqual(cleaned.days, state.days);
  assert.deepEqual(withoutUnusedStarters(cleaned), cleaned);
  cleaned.habits[0].name = "Новая запись";
  cleaned.days["2022-01-03"].note = "";
  assert.deepEqual(state, initial);
});

test("пустой, неполный, дублирующийся или нераспознанный набор остаётся без изменений", () => {
  assert.deepEqual(removableStarterIds(defaultState()), []);
  for (const edit of [
    s => s.habits.shift(),
    s => s.habits.push({ ...s.habits[2] }),
    s => { s.settings.routineVersion = 2; },
    s => { s.days["2022-01-03"].automaticHabits = []; },
    s => { delete s.days; },
  ]) {
    const state = legacyDiary();
    edit(state);
    assert.deepEqual(removableStarterIds(state), []);
    assert.deepEqual(withoutUnusedStarters(state), state);
  }
});

test("изменение любого поля или дополнительный атрибут защищает конкретную запись", () => {
  for (const patch of [
    { name: "Медитация " }, { category: "mind" }, { frequency: "daily" },
    { weeklyTarget: 4 }, { weeklyTarget: "3" }, { hidden: false },
  ]) {
    const state = legacyDiary();
    Object.assign(state.habits.find(h => h.id === "meditation"), patch);
    assert.deepEqual(removableStarterIds(state), ["chess", "fr", "reading"]);
  }
});

test("даже отменённые, автоматические и давние отметки защищают привычку", () => {
  const state = legacyDiary();
  state.days["2018-03-01"] = { habits: { reading: false, chess: true } };
  state.days["2020-06-07"] = { automaticHabits: { meditation: "FitMind" } };
  assert.deepEqual(removableStarterIds(state), ["fr"]);
  state.days["2021-01-01"] = { automaticHabits: { fr: false } };
  assert.deepEqual(removableStarterIds(state), []);
});

test("интеграции, серии и ссылки из других разделов сохраняются даже без отметок", () => {
  const state = legacyDiary();
  state.settings.integrations = { duolingo: "test-user", fitmind: true };
  state.chessSeries = { count: 0, done: false };
  assert.deepEqual(removableStarterIds(state), ["reading"]);
  state.challenges.push({ id: "custom", rules: [{ habitId: "reading" }] });
  assert.deepEqual(removableStarterIds(state), []);

  const other = legacyDiary();
  other.duolingoSeries = { username: "test-user", streak: null };
  other.settings.progress = { source: "habit:chess" };
  assert.deepEqual(removableStarterIds(other), ["reading", "meditation"]);
});
