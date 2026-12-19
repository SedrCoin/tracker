import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultState, dayNutritionTotals, habitDone, weeklyHabitCount } from "../src/logic.js";
import { applyChess, applyDuolingo, displayedHabitStreak, markImportedDates, withDiaryMeals } from "../src/integrations.js";

const today = "2026-12-20";
const yesterday = "2026-12-19";

test("Duolingo preserves 310 days without filling the calendar or counting a freeze as a lesson", () => {
  const state = defaultState();
  state.settings.integrations = { duolingo: "public-user" };
  assert.equal(applyDuolingo(state, "public-user", { count: 310, date: yesterday }, today), true);
  assert.equal(displayedHabitStreak(state, "fr", today, today), 310);
  assert.equal(displayedHabitStreak(state, "fr", yesterday, today), 310);
  assert.equal(displayedHabitStreak(state, "fr", "2026-12-18", today), 0);
  assert.equal(habitDone(state.days[yesterday], "fr"), true);
  assert.equal(habitDone(state.days[today], "fr"), false);
  assert.equal(habitDone(state.days["2026-12-18"], "fr"), false);

  const freeze = { count: 310, date: today };
  assert.equal(applyDuolingo(state, "public-user", freeze, today), true);
  assert.equal(applyDuolingo(state, "public-user", freeze, today), false);
  assert.equal(habitDone(state.days[today], "fr"), false);
  assert.equal(applyDuolingo(state, "public-user", { count: 311, date: "2026-12-21" }, "2026-12-21"), true);
  assert.equal(habitDone(state.days["2026-12-21"], "fr"), true);
});

test("Chess keeps 287 days, adds at most one per completed day and supports the grace period", () => {
  const state = defaultState();
  applyChess(state, { count: 287, date: yesterday, done: true }, today);
  assert.equal(displayedHabitStreak(state, "chess", today, today), 287);
  state.days[today] = { habits: { chess: true } };
  assert.equal(displayedHabitStreak(state, "chess", today, today), 288);
  applyChess(state, { count: 288, date: today, done: true }, today);
  assert.equal(displayedHabitStreak(state, "chess", today, today), 288);
  assert.equal(displayedHabitStreak(state, "chess", "2026-12-23", "2026-12-23"), 288);
  assert.equal(displayedHabitStreak(state, "chess", "2026-12-24", "2026-12-24"), 0);
});

test("FitMind confirmations count once while respecting a manual correction", () => {
  const state = defaultState();
  const dates = [today, today, "2026-12-21"];
  assert.equal(markImportedDates(state, "meditation", "FitMind", dates, today), true);
  assert.equal(markImportedDates(state, "meditation", "FitMind", dates, today), false);
  assert.equal(weeklyHabitCount(state.days, "meditation", today, today), 1);
  assert.equal(state.days["2026-12-21"], undefined);
  state.days[today].habits.meditation = false;
  assert.equal(weeklyHabitCount(state.days, "meditation", today, today), 0);
});

test("personal diary entries and calories are displayed without writing them into local state", () => {
  const day = { nutrition: { meals: { lunch: [{ name: "Rice", kcal: 100 }] } } };
  const meals = { breakfast: [], lunch: [{ name: "Apple", kcal: 80, p: 2 }], dinner: [], snack: [] };
  assert.deepEqual(dayNutritionTotals(withDiaryMeals(day, meals)), { kcal: 180, p: 2, f: 0, c: 0 });
  assert.equal(day.nutrition.meals.lunch.length, 1);
});
