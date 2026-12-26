import test from "node:test";
import assert from "node:assert/strict";
import { dayStep, swipeAxis, weekPosition } from "../src/day-pager.js";

test("day pager leaves taps, ambiguous diagonals and vertical scrolling alone", () => {
  assert.equal(swipeAxis(3, -1), null);
  assert.equal(swipeAxis(7, -7), null);
  assert.equal(swipeAxis(5, 2), "horizontal");
  assert.equal(swipeAxis(-20, -40), "vertical");
  assert.equal(dayStep(-80, -76, 390, -1), 0);
  assert.equal(dayStep(11, 0, 390, 1.2), 0);
});

test("one day per swipe, with a shorter threshold for a flick in the same direction", () => {
  assert.equal(dayStep(-42, 0, 390, -.6), 1);
  assert.equal(dayStep(42, 0, 390, .6), -1);
  assert.equal(dayStep(-42, 0, 390, .6), 0);
  assert.equal(dayStep(42, 0, 390, 0), 0);
  assert.equal(dayStep(60, 0, 320, 0), -1);
  assert.equal(dayStep(-410, 4, 430, 0), 1);
});

test("only the indicator moves inside a week, the whole strip follows across Sunday", () => {
  assert.equal(weekPosition(0, 1), 0);
  assert.equal(weekPosition(3, -2.5), 0);
  assert.equal(weekPosition(0, -.25), -.25);
  assert.equal(weekPosition(0, -1), -1);
  assert.equal(weekPosition(6, .75), .75);
  assert.equal(weekPosition(6, 1), 1);
  assert.equal(weekPosition(6, 1.5), 1);
  assert.equal(weekPosition(6, 0), 0);
});
