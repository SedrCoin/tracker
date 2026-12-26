import test from "node:test";
import assert from "node:assert/strict";
import { exerciseLog, hasTraining, quickExercises, trainingHints, nextSetWeight, promptEntries, recordedSession } from "../src/exercise-log.js";

const pull = { id: "turnik", type: "reps", name: "Подтягивания" };
const block = { name: "Старое название", exerciseId: pull.id, type: "reps", sets: [8, 0, 10], setWeights: [4, 99, 16] };
const day = (...workouts) => ({ workouts });

test("calendar marks only recorded training, including legacy cardio", () => {
  assert.equal(hasTraining(), false);
  assert.equal(hasTraining({ note: "Заметка" }), false);
  assert.equal(hasTraining(day({ sets: [0], weight: 20 }, { type: "cardio", cardio: { note: " " } })), false);
  assert.equal(hasTraining(day({ sets: [0, 3] })), true);
  assert.equal(hasTraining(day(block)), true);
  assert.equal(hasTraining(day({ type: "cardio", value: "30 мин" })), true);
  assert.equal(hasTraining(day({ type: "cardio", cardio: { distance: 4.5 } })), true);
});

test("renamed, legacy and repeated entries form one history without changing the saved catalog", () => {
  const state = { exercises: [pull], days: {
    "2026-03-02": day(block, { name: "Турник", sets: [4], weight: 20 }),
    "2026-03-01": day({ name: "подтягивания!", sets: [11, 0] }),
    "2026-03-03": day({ ...block, sets: [0] }),
  }};
  const before = structuredClone(state);
  const log = exerciseLog(state, [{ name: "Турник" }, { name: "Подтягивания узким хватом" }]);
  assert.deepEqual(state, before);
  assert.equal(log.items.length, 2);
  assert.equal(log.find(block).exercise, pull);
  assert.deepEqual(log.find(pull).sessions, [
    { date: "2026-03-02", sets: [{ reps: 8, weight: 4 }, { reps: 10, weight: 16 }, { reps: 4, weight: 20 }], cardio: [] },
    { date: "2026-03-01", sets: [{ reps: 11, weight: null }], cardio: [] },
  ]);
  assert.equal(promptEntries(state, "2026-03-02")[1].previous.length, 1);
});

test("quick picks ignore blanks, stale, future, already added and archived items", () => {
  const log = exerciseLog({ exercises: [pull, {name: "Бег", type: "cardio"}, { name: "Жим" }], days: {
    "2026-02-01": day({ name: "Жим", sets: [10] }),
    "2026-03-01": day(block, { name: "Бег", type: "cardio", value: "30 мин" }),
    "2026-03-02": day({ name: "Жим", sets: [0] }, { name: "Архив", sets: [15] }),
    "2026-04-01": day({ name: "Жим", sets: [1] }),
  }});
  const picks = quickExercises(log, [block], "2026-03-05", "2026-03-01");
  assert.deepEqual(picks.map(p => p.item.exercise.name), ["Бег"]);
  assert.equal(picks[0].last.cardio[0].minutes, 30);
});

test("history hints keep weight and reps paired, exclude current day and use actual warm-up", () => {
  const hints = trainingHints([
    recordedSession({ sets: [6], weight: 50 }, "2026-03-03"),
    recordedSession(block, "2026-03-02"),
    recordedSession({ sets: [17, 8], setWeights: [0, 16] }, "2026-03-01"),
  ], "2026-03-03");
  assert.deepEqual(hints.plan, [4, 16]);
  assert.deepEqual(hints.best, {weight: 16, reps: 10});
  assert.equal(hints.average, 12);
  assert.equal(hints.last.date, "2026-03-02");
});

test("flat loading gets a light suggestion and a hidden weight does not enter stats", () => {
  const last = recordedSession({ sets: [10, 12], weight: 16 }, "2026-03-01");
  assert.deepEqual(trainingHints([last], "2026-03-02").plan, [8, 16, 16]);
  assert.deepEqual(trainingHints([], "2026-03-02").plan, []);
  assert.equal(recordedSession({...block, weightEnabled: false}, "2026-03-02").sets[0].weight, null);
});

test("today's manual weight survives a repeated set and a planned change still works", () => {
  const plan = [6, 16, 16, 12];
  assert.equal(nextSetWeight(plan, 1, 6), 16);
  assert.equal(nextSetWeight(plan, 2, 17.5), 17.5);
  assert.equal(nextSetWeight(plan, 3, 17.5), 12);
  assert.equal(nextSetWeight(plan, 4, 10), 10);
});
