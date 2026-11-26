import test from "node:test";
import assert from "node:assert/strict";
import { exerciseSearchTerms, frequentExercises, musclePanel, muscleProfile } from "../src/exercise-catalog.js";

test("compound exercises count in one group and keep assisting muscles searchable", () => {
  for (const [name, group] of [
    ["Брусья", "Грудь"], ["Пресс с брусьями", "Кор"], ["Жим узким хватом", "Руки"],
    ["Жим плеч (тренажер)", "Плечи"], ["Тяга верхнего блока", "Спина"], ["Пистолеты", "Ноги"],
    ["Синди 20 мин", "Всё тело"], ["Своё название", "Другое"],
  ]) assert.equal(muscleProfile({ name }).group, group);
  assert.ok(exerciseSearchTerms({ name: "Жим лёжа" }).includes("Трицепс"));
  assert.equal(musclePanel({ name: "Своё название" }), "");
});

test("quick picks use recorded workouts and retain catalog order for ties", () => {
  const catalog = ["A", "B", "C", "D"].map(name => ({ name }));
  const days = { yesterday: { workouts: [{ name: "d" }] }, today: { workouts: [{ name: "D" }, { name: "B" }] } };
  assert.deepEqual(frequentExercises(catalog, days, name => name.toLowerCase()).map(e => e.name), ["D", "B", "A"]);
});
