import assert from "node:assert/strict";
import { test } from "node:test";
import { formatClock, ingredientsOfSteps, needsWork, timesIn } from "../src/recipes/cook.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";

const steps = (...texts: string[]) => texts.map((t) => ({ text: t.replace(/^# /, ""), heading: t.startsWith("# ") }));
const amounts = (ingredients: string, ...texts: string[]) => ingredientsOfSteps(steps(...texts), parseIngredientLines(ingredients)).map((all) => all.map((i) => i.text));

test("a step comes with the ingredients it's the first to mention", () => {
  const got = amounts(
    "400 g räkor\n2 msk röd currypaste\n4 dl kokosmjölk\n1 röd paprika\n150 g sockerärtor\n1 gul lök\n2 msk fisksås\n4 dl jasminris\n1 lime",
    "Koka riset enligt anvisningen på paketet.",
    "Skiva löken och strimla paprikan. Fräs dem mjuka i lite olja på medelhög värme, cirka 5 minuter.",
    "Rör ner currypastan och låt den fräsa med en minut. Häll i kokosmjölken och låt puttra i 10 minuter.",
    "Lägg i sockerärtor och räkor. Låt allt bli varmt men inte koka, och smaka av med fisksås och pressad lime.",
    "Servera med riset.",
  );
  assert.deepEqual(got, [["4 dl jasminris"], ["1 röd paprika", "1 gul lök"], ["2 msk röd currypaste", "4 dl kokosmjölk"], ["400 g räkor", "150 g sockerärtor", "2 msk fisksås", "1 lime"], []]);
});

test("words in other forms, and in English", () => {
  assert.deepEqual(amounts("3 morötter\n400 g laxfilé\n2 vitlöksklyftor\n50 g smör", "Skala morötterna och vitlöken.", "Stek laxen i smöret."), [
    ["3 morötter", "2 vitlöksklyftor"],
    ["400 g laxfilé", "50 g smör"],
  ]);
  assert.deepEqual(amounts("2 onions, chopped\n3 eggs\n1 tbsp olive oil", "Fry the onions in the oil.", "Add the eggs."), [["2 onions, chopped", "1 tbsp olive oil"], ["3 eggs"]]);
});

test("what could be one of several isn't guessed", () => {
  assert.deepEqual(amounts("1 rödlök\n1 salladslök", "Hacka löken."), [[]]);
  // Boiling isn't coconut milk.
  assert.deepEqual(amounts("4 dl kokosmjölk", "Koka upp."), [[]]);
});

test("an ingredient under a heading belongs to the steps under the same", () => {
  assert.deepEqual(amounts("Mos:\n50 g smör\nSås:\n25 g smör", "# Sås", "Smält smöret.", "# Mos", "Rör i smör."), [["25 g smör"], ["50 g smör"]]);
});

test("what to do beforehand is in the preparation, or in the line itself", () => {
  const needs = (...texts: string[]) => texts.filter((text) => needsWork({ text }));
  const all = ["1 gul lök, skalad och hackad", "2 lime, i klyftor", "400 g tofu (tärnad)", "2 dl kidneybönor, sköljda och avrunna", "1 citron, saften", "3 onions, thinly sliced"];
  assert.deepEqual(needs(...all), all);
  assert.deepEqual(needs("1 gul lök", "2 dl riven ost", "2 dl svarta bönor, kokta", "1 vitlöksklyfta (eller 1 tsk hackad vitlök)", "1 pkt fisk (ca 4 bitar)", "smör, till stekning"), []);
  assert.equal(needsWork({ text: "1 gul lök", preparation: "finhackad" }), true);
});

test("times become timers", () => {
  const seconds = (text: string) => timesIn(text).map((t) => t.seconds);
  assert.deepEqual(seconds("Låt puttra i 10 minuter."), [600]);
  assert.deepEqual(seconds("Stek 3-4 min per sida, och vila 5 min."), [180, 300]);
  assert.deepEqual(seconds("Ugnsbaka i 1 ½ timme."), [5400]);
  assert.deepEqual(seconds("Bake for 1 hour and 15 minutes."), [4500]);
  assert.deepEqual(seconds("Jäs i 1,5 timmar."), [5400]);
  assert.deepEqual(seconds("Koka 30 sekunder."), [30]);
  assert.deepEqual(seconds("Sätt ugnen på 200 grader. Använd 2 msk mjöl och 3 höns."), []);
  assert.deepEqual(seconds("Låt stå i kylen 24 timmar."), []);
  assert.deepEqual([5, 462, 3900].map(formatClock), ["0:05", "7:42", "1:05:00"]);
});

test("the words before a shared noun distinguish the ingredients", () => {
  const onions = "1 red onion\n2 yellow onions";
  assert.deepEqual(amounts(onions, "Dice the red onion.", "Sauté the yellow onion."), [["1 red onion"], ["2 yellow onions"]]);
  assert.deepEqual(amounts(onions, "Dice the onion.", "Sauté the onions."), [[], []]);
  assert.deepEqual(amounts(onions, "Dice the red onion and yellow onion."), [["1 red onion", "2 yellow onions"]]);
  assert.deepEqual(amounts("1 röd paprika\n1 gul paprika", "Hacka den gula paprikan.", "Stek den röda paprikan."), [["1 gul paprika"], ["1 röd paprika"]]);
});
