import test from "node:test";
import assert from "node:assert/strict";
import { exerciseLog } from "../src/exercise-log.js";
import { rankedGroups } from "../src/exercise-picker.js";

test("catalogue ranks by distinct training days, including renamed exercises and excluding empty sets", () => {
  const exercises = [
    { id: "fly", name: "Бабочка" }, { id: "press", name: "Жим лёжа" },
    { id: "pull", name: "Подтягивания" }, { id: "idle", name: "Брусья" },
  ];
  const fly = { exerciseId: "fly", sets: [8, 8, 7, 7] };
  const press = { exerciseId: "press", name: "Жим старый", sets: [10] };
  const pull = { exerciseId: "pull", sets: [4] };
  const log = exerciseLog({ exercises, days: {
    "2026-03-03": { workouts: [fly, fly, press, { exerciseId: "idle", sets: [0] }, pull] },
    "2026-03-02": { workouts: [press, pull] },
    "2026-03-01": { workouts: [pull] },
  } });
  const result = rankedGroups(log.items);
  assert.deepEqual(result.map(g => g.name), ["Спина", "Грудь"]);
  assert.equal(result[1].dates.size, 2);
  assert.deepEqual(result[1].entries.map(x => x.exercise.id), ["press", "fly", "idle"]);
  assert.deepEqual(log.items.map(x => x.exercise.id), ["fly", "press", "pull", "idle"]);
});

test("ties prefer recent training and keep personal exercises before unused templates", () => {
  const log = exerciseLog({ exercises: [{ name: "Отжимания" }], days: {
    "2026-03-02": { workouts: [{ name: "Жим лёжа", sets: [5] }, { name: "Подтягивания", sets: [10] }] },
    "2026-03-01": { workouts: [{ name: "Брусья", sets: [7] }] },
  } }, [{ name: "Бабочка" }]);
  assert.deepEqual(rankedGroups(log.items)[0].entries.map(x => x.exercise.name),
    ["Жим лёжа", "Брусья", "Отжимания", "Бабочка"]);
});
