import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { countsServings, lookupName, servingOf, parseIngredient, parseServings, scaleIngredient, splitAmount, toItem } from "../src/recipes/ingredient.ts";

// line, quantity, most, unit, name, note
const lines: [string, number | null, number | null, string, string, string][] = [
  ["2 dl vispgrädde", 2, null, "dl", "vispgrädde", ""],
  ["1,5 dl mjölk", 1.5, null, "dl", "mjölk", ""],
  ["1.5 cups flour", 1.5, null, "cup", "flour", ""],
  ["1 1/2 msk socker", 1.5, null, "tbsp", "socker", ""],
  ["1½ tsk salt", 1.5, null, "tsp", "salt", ""],
  ["½ krm cayennepeppar", 0.5, null, "krm", "cayennepeppar", ""],
  ["1/2 citron", 0.5, null, "", "citron", ""],
  ["2 ägg", 2, null, "", "ägg", ""],
  ["500g köttfärs", 500, null, "g", "köttfärs", ""],
  ["1 000 g potatis", 1000, null, "g", "potatis", ""],
  ["ca 500 g laxfilé, i bitar", 500, null, "g", "laxfilé", "i bitar"],
  ["2-3 klyftor vitlök", 2, 3, "clove", "vitlök", ""],
  ["2 – 3 st morötter", 2, 3, "pcs", "morötter", ""],
  ["2 till 3 tomater", 2, 3, "", "tomater", ""],
  ["1 burk krossade tomater (400 g)", 1, null, "can", "krossade tomater", "400 g"],
  ["2 x 400 g kikärtor", 800, null, "g", "kikärtor", ""],
  ["1 gul lök, finhackad", 1, null, "", "gul lök", "finhackad"],
  ["1 l vatten", 1, null, "l", "vatten", ""],
  ["1 lök", 1, null, "", "lök", ""],
  ["1 msk. olja", 1, null, "tbsp", "olja", ""],
  ["en nypa salt", 1, null, "pinch", "salt", ""],
  ["A pinch of salt", 1, null, "pinch", "salt", ""],
  ["en god olivolja", null, null, "", "en god olivolja", ""],
  ["en halv citron", 0.5, null, "", "citron", ""],
  ["4 port ris", 4, null, "portion", "ris", ""],
  ["salt och peppar", null, null, "", "salt och peppar", ""],
  ["smör till stekning", null, null, "", "smör till stekning", ""],
  ["Smör, 50 g", 50, null, "g", "Smör", ""],
  ["Vetemjöl 3-4 dl", 3, 4, "dl", "Vetemjöl", ""],
  ["3 dl mjölk 1,5 %", 3, null, "dl", "mjölk 1,5 %", ""],
  ["100 % kakao", null, null, "", "100 % kakao", ""],
  ["1 förp. halloumi (à 200 g), skivad", 1, null, "package", "halloumi", "skivad, à 200 g"],
  ["2 burkar, avrunna, Svarta bönor", 2, null, "can", "Svarta bönor", "avrunna"],
  ["", null, null, "", "", ""],
];

for (const [line, quantity, quantityMax, unit, name, note] of lines) {
  test(`reads "${line}"`, () => assert.deepEqual(parseIngredient(line), { quantity, quantityMax, unit, name, note }));
}

const scaled: [string, number, string][] = [
  ["2 dl grädde, vispad", 2, "4 dl grädde, vispad"],
  ["1 msk olja", 1.5, "1 ½ msk olja"],
  ["1½ dl mjölk", 2, "3 dl mjölk"],
  ["1 dl mjölk", 1 / 3, "⅓ dl mjölk"],
  ["500g färs", 0.75, "375 g färs"],
  ["1,5 kg fläsk", 0.5, "0,75 kg fläsk"],
  ["1.5 l stock", 1.5, "2.3 l stock"],
  ["2-3 morötter", 2, "4–6 morötter"],
  ["2 x 400 g kikärtor", 2, "4 x 400 g kikärtor"],
  ["1 burk tomater (400 g)", 2, "2 burk tomater (400 g)"],
  ["en nypa salt", 2, "2 nypa salt"],
  ["Smör, 50 g", 2, "Smör, 100 g"],
  ["ca 2 dl ris", 2, "ca 4 dl ris"],
  ["salt", 2, "salt"],
];

for (const [line, factor, want] of scaled) {
  test(`scales "${line}" by ${factor.toFixed(2)}`, () => assert.equal(scaleIngredient(line, factor), want));
}

const items: [string, number, string, string, string][] = [
  ["2 dl vispgrädde, vispad", 1, "vispgrädde", "2 dl", ""],
  ["1/2 gul lök, finhackad", 3, "gul lök", "1,5", ""],
  ["2–3 klyftor vitlök", 1, "vitlök", "3 klyftor", ""],
  ["ca 500 g laxfilé", 0.5, "laxfilé", "250 g", ""],
  ["1 burk krossade tomater (400 g)", 2, "krossade tomater", "2 burk", "400 g"],
  ["2 x 400 g kikärtor", 1, "kikärtor", "800 g", ""],
  ["Smör, 50 g", 1, "Smör", "50 g", ""],
  ["1 dl ris", 1 / 3, "ris", "0,33 dl", ""],
  ["salt", 2, "salt", "", ""],
];

for (const [line, factor, name, quantity, note] of items) {
  test(`shops for "${line}"`, () => assert.deepEqual(toItem(line, factor), { name, quantity, note }));
}

test("reads servings", () => {
  assert.deepEqual(parseServings("4 portioner"), { servings: 4, servingsUnit: "" });
  assert.deepEqual(parseServings("4-6 servings"), { servings: 4, servingsUnit: "" });
  assert.deepEqual(parseServings("Serves 4"), { servings: 4, servingsUnit: "" });
  assert.deepEqual(parseServings("ca 20 bullar"), { servings: 20, servingsUnit: "bullar" });
  for (const unit of ["portioner som förrätt", "port (som huvudrätt)", "stora portioner", "bufféportioner", "personer"]) assert.ok(countsServings(unit), unit);
  for (const unit of ["bullar", "portionsbitar", "bullar till 4 personer", "l"]) assert.ok(!countsServings(unit), unit);
  assert.deepEqual(parseServings("en stor sats"), { servings: null, servingsUnit: "en stor sats" });
  assert.deepEqual(parseServings(""), { servings: null, servingsUnit: "" });
});

test("a kind after the comma is part of the name to look up", () => {
  const expected = { "2 dl Kokosmjölk, lätt": "lätt Kokosmjölk", "1 lök, röd": "röd lök", "2 dl grädde, vispad": "grädde", "1 msk timjan, torkad, eller färsk": "torkad timjan" };
  for (const [line, name] of Object.entries(expected)) assert.equal(lookupName(parseIngredient(line)), name);
  assert.equal(lookupName(parseIngredient("2 dl Kokosmjölk, lätt"), () => "grädde"), "grädde");
});

test("what a recipe makes is counted in its own unit", () => {
  const per = (text: string) => servingOf(parseServings(text));
  const expected = { "4 portioner": "per serving", "20 bullar": "each", "5 dl": "per dl", "5 dl sås": "per dl", "2 kg": "per kg", "1 sats": undefined, "en sats": undefined };
  for (const [text, want] of Object.entries(expected)) assert.equal(per(text)?.per, want, text);
  assert.deepEqual(per("500 g"), { share: 0.2, per: "per 100 g" });
});

test("splits a line into the amount and the rest", () => {
  assert.deepEqual(splitAmount("3 dl röda linser"), { amount: "3 dl", rest: "röda linser" });
  assert.deepEqual(splitAmount("1 ½ gul lök, hackad"), { amount: "1 ½", rest: "gul lök, hackad" });
  // Without an amount in front, the line stays whole.
  for (const line of ["salt", "lax 400 g"]) assert.deepEqual(splitAmount(line), { amount: "", rest: line });
});

test("shopping names agree with the server when an assistant edits a recipe", () => {
  const cases: [string, string][] = JSON.parse(readFileSync(new URL("../../testdata/ingredient-names.json", import.meta.url), "utf8"));
  for (const [line, name] of cases) assert.equal(toItem(line, 1).name, name, line);
});
