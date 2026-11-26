import test from "node:test";
import assert from "node:assert/strict";
import { cardioMetrics, cardioSpeed, cardioSummary } from "../src/cardio.js";

test("old cardio notes remain readable while exact legacy distances and durations populate fields", () => {
  assert.deepEqual(cardioMetrics({value: "5,5 км / 30 мин"}), {distance: 5.5, minutes: 30, note: ""});
  assert.equal(cardioSpeed(cardioMetrics({value: "5,5 км / 30 мин"})), 11);
  assert.equal(cardioSummary({value: "Дорожка 8 км/ч с наклоном"}), "Дорожка 8 км/ч с наклоном");
  assert.equal(cardioSummary({value: "20 мин"}), "20 мин");
});
test("structured cardio is authoritative even after clearing a metric", () => {
  const entry = {value: "5 км / 30 мин", cardio: {distance: 5, minutes: null, note: "Парк"}};
  assert.equal(cardioSummary(entry), "5 км · Парк");
  assert.equal(cardioSpeed(cardioMetrics(entry)), null);
  assert.equal(cardioSummary({cardio: {distance: 5, minutes: 30}}), "5 км · 30 мин · 10 км/ч");
});
