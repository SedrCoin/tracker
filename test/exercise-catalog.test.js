import test from "node:test";
import assert from "node:assert/strict";
import { exerciseSearchTerms, frequentExercises, dayMuscles, muscleProfile } from "../src/exercise-catalog.js";

test("compound exercises count in one group and keep assisting muscles searchable", () => {
  for (const [name, group] of [
    ["Брусья", "Грудь"], ["Пресс с брусьями", "Кор"], ["Жим узким хватом", "Руки"],
    ["Жим плеч (тренажер)", "Плечи"], ["Тяга верхнего блока", "Спина"], ["Пистолеты", "Ноги"],
    ["Синди 20 мин", "Всё тело"], ["Своё название", "Другое"],
  ]) assert.equal(muscleProfile({ name }).group, group);
  assert.ok(exerciseSearchTerms({ name: "Жим лёжа" }).includes("Трицепс"));
  assert.deepEqual(muscleProfile({ name: "Своё название" }).muscles, []);
});

test("quick picks use recorded workouts and retain catalog order for ties", () => {
  const catalog = ["A", "B", "C", "D"].map(name => ({ name }));
  const days = { yesterday: { workouts: [{ name: "d" }] }, today: { workouts: [{ name: "D" }, { name: "B" }] } };
  assert.deepEqual(frequentExercises(catalog, days, name => name.toLowerCase()).map(e => e.name), ["D", "B", "A"]);
});

test("the day figure includes completed entries with custom targets and removes empty sets", () => {
  const day = dayMuscles([
    { name: "Жим лежа", type: "reps", sets: [0] },
    { name: "Своё", target: "triceps", type: "reps", sets: [6] },
    { name: "Бег", type: "cardio", value: "5 км / 30 мин" },
  ]);
  assert.deepEqual(day.groups, ["Руки", "Кардио"]);
  assert.ok(day.primary.has("triceps") && day.muscles.includes("calves"));
  assert.equal(day.muscles.includes("chest"), false);
});
