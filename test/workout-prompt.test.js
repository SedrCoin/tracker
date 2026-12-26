import test from "node:test";
import assert from "node:assert/strict";
import { exercisePrompt, workoutPrompt } from "../src/workout-prompt.js";

const date = "2026-12-26";
const pull = { name: "Подтягивания", type: "reps" };
const run = { name: "Бег", type: "cardio" };
const previous = [25, 21, 17, 13].map(day => ({
  date: `2026-12-${day}`,
  sets: [{ reps: 8, weight: 12.5 }],
}));

test("daily prompt preserves exercise order, individual loads and the three previous days", () => {
  const session = { date, sets: [
    { reps: 10, weight: null }, { reps: 9, weight: 0 },
    { reps: 7, weight: 12.25 }, { reps: 0, weight: 21 }, { reps: 5, weight: 16 },
  ] };
  const text = workoutPrompt(date, [
    { exercise: pull, session, previous: [session, ...previous] },
    { exercise: pull, session: { date, sets: [{ reps: 0, weight: 45 }] }, previous },
    { exercise: run, session: { date, cardio: [{ distance: 5, minutes: 30, note: "" }] } },
    { exercise: pull, session: { date, sets: [{ reps: 4, weight: 10 }] } },
  ]);
  assert.ok(text.includes([
    "1. Подтягивания",
    "26.12.2026 — 10 повт. · 0 кг × 9 · 12,25 кг × 7 · 16 кг × 5",
    "25.12.2026 — 12,5 кг × 8",
    "21.12.2026 — 12,5 кг × 8",
    "17.12.2026 — 12,5 кг × 8",
    "",
    "2. Бег",
    "26.12.2026 — 5 км · 30 мин · 10 км/ч",
    "",
    "3. Подтягивания",
    "26.12.2026 — 10 кг × 4",
  ].join("\n")));
  assert.match(text, /Сравни эту тренировку/);
});

test("exercise prompt retains the entire history, including older training days", () => {
  const text = exercisePrompt(pull, previous);
  assert.match(text, /«Подтягивания»/);
  assert.equal(text.match(/12,5 кг × 8/g).length, 4);
  assert.ok(text.includes("13.12.2026 — 12,5 кг × 8"));
  assert.match(text, /Оцени мой прогресс/);
});

test("cardio-only history retains separate entries, partial metrics and free-form notes", () => {
  const text = exercisePrompt(run, [{ date, cardio: [
    { distance: 2.5, minutes: null, note: "" }, { minutes: 5, note: "Ходьба" }, { note: "Подъём" },
  ] }]);
  assert.ok(text.includes("26.12.2026 — 2,5 км / 5 мин · Ходьба / Подъём"));
  assert.doesNotMatch(text, /км\/ч|повторы|кг/);
});

test("empty workouts do not produce a prompt even with previous results", () => {
  const empty = { date, sets: [{ reps: 0, weight: 15 }], cardio: [{ note: "   " }] };
  assert.equal(workoutPrompt(date, [{ exercise: pull, session: empty, previous }]), "");
  assert.equal(exercisePrompt(run, [empty]), "");
  assert.equal(exercisePrompt(pull, []), "");
});
