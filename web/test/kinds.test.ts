import assert from "node:assert/strict";
import { test } from "node:test";
import { kindsOf } from "../src/recipes/kinds.ts";

test("titles tell the kind of dish, also inside of compounds", () => {
  assert.deepEqual(kindsOf("Enkel kycklingwok"), ["Asian dishes", "stir-fries", "chicken dishes"]);
  assert.deepEqual(kindsOf("Fiskgryta med saffran"), ["stews", "fish dishes"]);
  assert.deepEqual(kindsOf("Laxlasagne"), ["pasta dishes", "fish dishes"]);
  assert.deepEqual(kindsOf("Beef stew"), ["stews"]);
  assert.deepEqual(kindsOf("Antipasti"), []);
  assert.deepEqual(kindsOf("Pannkakor"), []);
});

test("so do tags, and ingredients that give it away", () => {
  assert.deepEqual(kindsOf("Biff med cashewnötter", ["Middag", "Asiatisk"]), ["Asian dishes"]);
  assert.deepEqual(kindsOf("Köttgryta", [], ["soja", "färsk ingefära"]), ["Asian dishes", "stews"]);
  assert.deepEqual(kindsOf("Köttfärslimpa", [], ["soja", "grädde", "sojasås"]), []);
});
