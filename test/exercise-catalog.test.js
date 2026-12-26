import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  dayFigure, dayMuscles, exerciseCategory, exerciseLibrary, exerciseSearchTerms,
  muscleLabels, muscleLevels, muscleProfile,
} from "../src/exercise-catalog.js";

test("catalogue groups distinguish arm muscles and use the main muscle of custom exercises", () => {
  for (const [name, category] of [
    ["Подтягивания", "Спина"], ["Жим лёжа", "Грудь"], ["Подъём на бицепс", "Бицепс"],
    ["Жим узким хватом", "Трицепс"], ["Сгибание запястий", "Предплечья"],
  ]) assert.equal(exerciseCategory({ name }), category);
  assert.equal(exerciseCategory({ name: "Своё", muscleLevels: { biceps: 1, triceps: 3 } }), "Трицепс");
  assert.equal(exerciseCategory({ name: "Своё", target: "biceps" }), "Бицепс");
  assert.equal(exerciseCategory({ name: "Бег", type: "cardio", muscleLevels: { calves: 3 } }), "Кардио");
});

test("compound exercises count in one group and keep assisting muscles searchable", () => {
  for (const [name, group] of [
    ["Брусья", "Грудь"], ["Пресс с брусьями", "Кор"], ["Жим узким хватом", "Руки"],
    ["Жим плеч (тренажер)", "Плечи"], ["Тяга верхнего блока", "Спина"], ["Пистолеты", "Ноги"],
    ["Синди 20 мин", "Всё тело"], ["Своё название", "Другое"],
  ]) assert.equal(muscleProfile({ name }).group, group);
  assert.ok(exerciseSearchTerms({ name: "Жим лёжа" }).includes("Трицепс"));
  assert.deepEqual(muscleProfile({ name: "Своё название" }).muscles, []);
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

test("library names are unique and resolve to SVG muscles without storing the defaults", () => {
  const keys = exerciseLibrary.map(ex => ex.name.toLowerCase().replaceAll("ё", "е").replace(/[^a-zа-я0-9]/g, ""));
  assert.ok(keys.length >= 90);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(exerciseLibrary.some(ex => ex.name === "Бег" && ex.type === "cardio"));
  assert.ok(exerciseLibrary.some(ex => ex.name === "Подтягивания" && ex.type === "reps"));
  for (const ex of exerciseLibrary) {
    assert.ok(!ex.muscleLevels);
    const levels = muscleLevels(ex);
    assert.ok(Object.values(levels).includes(3), ex.name);
    for (const [id, level] of Object.entries(levels)) {
      assert.ok(muscleLabels[id], `${ex.name} / ${id}`);
      assert.ok([1, 2, 3].includes(level));
    }
  }
  const levels = Object.fromEntries(Object.keys(muscleLabels).map(id => [id, 3]));
  const views = ["front", "back"].map(side => dayFigure({ levels }, side)).join("");
  const svg = readFileSync(new URL("../assets/anatomy/body.svg", import.meta.url), "utf8");
  for (const [, id] of views.matchAll(/body\.svg#([^"]+)"/g)) assert.ok(svg.includes(`id="${id}"`), id);
  for (const id of Object.keys(muscleLabels)) assert.ok(views.includes(`-${id}"`), id);
});

test("free-text workouts get defaults and can be found by old names and assisting muscles", () => {
  const pull = { name: "Подтягивания" };
  assert.deepEqual(muscleLevels(pull), { "upper-back": 3, biceps: 2, forearm: 1 });
  assert.deepEqual(muscleLevels({ ...pull, target: "back" }), muscleLevels(pull));
  assert.deepEqual(muscleLevels({ ...pull, target: "biceps" }), { biceps: 3 });
  assert.deepEqual(muscleLevels({ name: "Турник + 16 кг" }), muscleLevels(pull));
  assert.ok(exerciseSearchTerms(pull).includes("Турник"));
  assert.ok(exerciseSearchTerms(pull).includes("Бицепс"));
  assert.equal(muscleProfile({ name: "тяга" }).group, "Спина");
  assert.equal(muscleProfile({ name: "Становая тяга 5×5" }).group, "Ноги");
  assert.equal(muscleProfile({ name: "Бицепс бедра" }).group, "Ноги");
  assert.ok(!exerciseSearchTerms({ name: "Приседания" }).some(term => term.includes("Бицепс")));
  assert.ok(exerciseSearchTerms({ name: "Жим лёжа" }).includes("Жим штанги лёжа"));
  assert.ok(exerciseSearchTerms({ name: "Жим штанги лежа" }).includes("Жим лёжа"));
  const edited = muscleLevels(pull);
  edited.biceps = 3;
  assert.equal(muscleLevels(pull).biceps, 2);
});

test("manual levels override a legacy target and preserve one group even with shared top load", () => {
  const old = { name: "Жим лёжа", target: "core" };
  assert.deepEqual(muscleProfile(old), { group: "Кор", muscles: ["abs", "obliques"] });
  const ex = { ...old, muscleLevels: { triceps: 1, "upper-back": 3, biceps: 3, calves: 0, neck: 3, abs: -1 } };
  assert.deepEqual(muscleLevels(ex), { "upper-back": 3, biceps: 3, triceps: 1 });
  assert.deepEqual(muscleProfile(ex), { group: "Спина", muscles: ["upper-back", "biceps", "triceps"] });
  assert.equal(muscleProfile({ ...ex, type: "cardio" }).group, "Кардио");
  assert.deepEqual(muscleLevels({ ...old, muscleLevels: {} }), {});
  assert.ok(!exerciseSearchTerms(ex).includes("Пресс"));
});

test("day diagram uses the highest recorded role on each muscle and omits empty sets", () => {
  const entries = [
    { sets: [10], name: "Подтягивания" },
    { sets: [8], muscleLevels: { triceps: 2, biceps: 3, forearm: 1 } },
    { sets: [0], muscleLevels: { triceps: 3 } },
  ];
  const day = dayMuscles(entries);
  assert.deepEqual(day.levels, { "upper-back": 3, biceps: 3, forearm: 1, triceps: 2 });
  assert.deepEqual(day.levels, dayMuscles(entries.reverse()).levels);
  assert.deepEqual(day.primary, new Set(["upper-back", "biceps"]));
  assert.deepEqual(day.groups, ["Спина", "Руки"]);
  const front = dayFigure(day, "front");
  assert.doesNotMatch(front, /upper-back/);
  assert.match(dayFigure(day, "back"), /back-upper-back/);
  const fills = [...front.matchAll(/front-\S+" fill="([^"]+)"/g)].map(([, fill]) => fill);
  assert.equal(new Set(fills).size, 3);
});
