import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultState, dayNutritionTotals, habitDone, weeklyHabitCount } from "../src/logic.js";
import { applyChess, applyDuolingo, displayedHabitStreak, markImportedDates, withDiaryMeals } from "../src/integrations.js";

const today = "2026-12-20";
const yesterday = "2026-12-19";

test("Duolingo preserves 15 days without filling the calendar or counting a freeze as a lesson", () => {
  const state = defaultState();
  state.habits.push({ id: "fr", name: "Язык" });
  state.settings.integrations = { duolingo: "public-user" };
  assert.equal(applyDuolingo(state, "public-user", { count: 15, date: yesterday }, today), true);
  assert.equal(displayedHabitStreak(state, "fr", today, today), 15);
  assert.equal(displayedHabitStreak(state, "fr", yesterday, today), 15);
  assert.equal(displayedHabitStreak(state, "fr", "2026-12-18", today), 0);
  assert.equal(habitDone(state.days[yesterday], "fr"), true);
  assert.equal(habitDone(state.days[today], "fr"), false);
  assert.equal(habitDone(state.days["2026-12-18"], "fr"), false);

  const freeze = { count: 15, date: today };
  assert.equal(applyDuolingo(state, "public-user", freeze, today), true);
  assert.equal(applyDuolingo(state, "public-user", freeze, today), false);
  assert.equal(habitDone(state.days[today], "fr"), false);
  assert.equal(applyDuolingo(state, "public-user", { count: 16, date: "2026-12-21" }, "2026-12-21"), true);
  assert.equal(habitDone(state.days["2026-12-21"], "fr"), true);
});

test("Chess keeps 20 days, adds at most one per completed day and supports the grace period", () => {
  const state = defaultState();
  state.habits.push({ id: "chess", name: "Задачи" });
  applyChess(state, { count: 20, date: yesterday, done: true }, today);
  assert.equal(displayedHabitStreak(state, "chess", today, today), 20);
  state.days[today] = { habits: { chess: true } };
  assert.equal(displayedHabitStreak(state, "chess", today, today), 21);
  applyChess(state, { count: 21, date: today, done: true }, today);
  assert.equal(displayedHabitStreak(state, "chess", today, today), 21);
  assert.equal(displayedHabitStreak(state, "chess", "2026-12-23", "2026-12-23"), 21);
  assert.equal(displayedHabitStreak(state, "chess", "2026-12-24", "2026-12-24"), 0);
});

test("FitMind confirmations count once while respecting a manual correction", () => {
  const state = defaultState();
  state.habits.push({ id: "meditation", name: "Практика" });
  const dates = [today, today, "2026-12-21"];
  assert.equal(markImportedDates(state, "meditation", "FitMind", dates, today), true);
  assert.equal(markImportedDates(state, "meditation", "FitMind", dates, today), false);
  assert.equal(weeklyHabitCount(state.days, "meditation", today, today), 1);
  assert.equal(state.days["2026-12-21"], undefined);
  state.days[today].habits.meditation = false;
  assert.equal(weeklyHabitCount(state.days, "meditation", today, today), 0);
});

test("integrations never create habits or mark dates on an empty profile", () => {
  const state = defaultState();
  applyDuolingo(state, "public-user", { count: 1, date: today }, today);
  applyChess(state, { count: 1, date: today, done: true }, today);
  assert.equal(markImportedDates(state, "meditation", "FitMind", [today], today), false);
  assert.deepEqual(state.habits, []);
  assert.deepEqual(state.days, {});
});

test("existing custom IDs can still match integrations by name", () => {
  const state = defaultState();
  state.habits = [
    { id: "language", name: "Французский" },
    { id: "puzzles", name: "Шахматы" },
    { id: "practice", name: "Медитация" },
  ];
  applyDuolingo(state, "public-user", { count: 1, date: today }, today);
  applyChess(state, { count: 1, date: today, done: true }, today);
  markImportedDates(state, "meditation", "FitMind", [today], today);
  assert.deepEqual(state.days[today].automaticHabits, {
    language: "Duolingo", puzzles: "Chess.com", practice: "FitMind",
  });
});

test("personal diary entries and calories are displayed without writing them into local state", () => {
  const day = { nutrition: { meals: { lunch: [{ name: "Rice", kcal: 100 }] } } };
  const meals = { breakfast: [], lunch: [{ name: "Apple", kcal: 80, p: 2 }], dinner: [], snack: [] };
  assert.deepEqual(dayNutritionTotals(withDiaryMeals(day, meals)), { kcal: 180, p: 2, f: 0, c: 0 });
  assert.equal(day.nutrition.meals.lunch.length, 1);
});
