import assert from "node:assert/strict";
import { test } from "node:test";
import { energyOf, estimateEnergy, roundEnergy, statedEnergy } from "../src/recipes/energy.ts";

test("energy follows the food, the amount and the unit", () => {
  const expected: Record<string, number | undefined> = {
    "100 g smör": 766, "1 msk smör": 109, "2 dl vispgrädde, lättvispad": 748, "2 dl laktosfri vispgrädde": 748, "3 dl vetemjöl": 634,
    "2 ägg": 150, "2 eggs": 150, "2 gula lökar": 86, "1 stor lök": 43, "2 vitlöksklyftor": 10, "2 klyftor vitlök": 10, "3 garlic cloves": 15,
    "1 burk krossade tomater": 88, "2 burkar krossade tomater (à 400 g)": 176, "1 burk kokosmjölk (165 ml)": 394, "4 potatisar (400 g)": 316,
    "600 g kycklingfilé": 624, "2 laxfiléer (à 150 g)": 630, "1-2 dl ris": 449, "1 cup milk": 148, "1 lb ground beef": 826, "1 tsk salt": 0,
    "salt och peppar": 0, "Nymald svartpeppar": 0, "1 hel kyckling": 2040, "2 dl torkade kikärtor": 563, "1 dl chicken stock": 0,
    "2 dl almond milk": 124, "olja till stekning": undefined, "1 paket spenat": undefined, "3 dl gojibär": undefined, "Smör": undefined,
    // The kind can come after a comma, and how to prepare it before one.
    "2 dl Kokosmjölk, lätt": 160, "2 dl lätt kokosmjölk": 160, "2 dl crème fraiche, lätt": 276,
    // A tin is counted without its liquid, unless the size already is.
    "2 burkar, avrunna, Svarta bönor": 511, "1 burk kikärtor (à 400 g)": 307, "1 burk kikärtor (230 g avrunnen vikt)": 294, "1 burk linser": 205, "1 burk tonfisk i olja": 246,
    // Drying takes the water out, so the fresh food's value won't do.
    "1 dl torkade tranbär": 185, "1 torkad chili": undefined, "2 msk torkad oregano": 0, "1 dl torkade linser": 288,
    "2 dl pärlcouscous": 578, "2 dl matyoghurt": 225, "2 dl kokt ris": 147, "1 dl picklad rödlök": 50,
  };
  for (const [line, kcal] of Object.entries(expected)) {
    const got = energyOf(line);
    assert.equal(got === undefined ? got : Math.round(got), kcal, line);
  }
});

test("a recipe's energy says what isn't counted", () => {
  const lines = (...texts: string[]) => texts.map((text) => ({ text, heading: false }));
  const pancakes = estimateEnergy([{ text: "Smet", heading: true }, ...lines("3 dl vetemjöl", "6 dl mjölk", "3 ägg", "1/2 tsk salt", "smör till stekning")]);
  assert.equal(roundEnergy(pancakes.kcal), 1250);
  assert.deepEqual(pancakes.skipped, ["smör till stekning"]);
  assert.deepEqual([pancakes.unsure, pancakes.missing], [false, 0]);
  assert.equal(estimateEnergy(lines("3 dl vetemjöl", "3 ägg", "6 dl mjölk", "2 dl drakfrukt")).missing, 1);
  assert.equal(estimateEnergy(lines("3 dl vetemjöl", "2 dl drakfrukt")).unsure, true);
  assert.equal(estimateEnergy([]).unsure, true);
});

test("the source's own figure is recognised", () => {
  for (const s of ["Energy: 210 kcal", "Calories: 350", "412 kcal"]) assert.equal(statedEnergy(s), s);
  for (const s of ["", "Protein: 20 g", "Low in calories"]) assert.equal(statedEnergy(s), "", s);
  assert.equal(statedEnergy("Per: 100 g\nEnergy: 210 kcal\nFat: 7 g"), "Per: 100 g, Energy: 210 kcal");
  assert.equal(statedEnergy("Calories\n350"), "Calories 350");
});
