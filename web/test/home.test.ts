import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, chooseSameAs, items, removeItems } from "../src/lists.ts";
import { addAtHome, describeNeeds, findAtHome, homeFirst, needsByRecipe, skipAtHome, staples, stockOf, suggestAtHome } from "../src/recipes/home.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";
import { createRecipe } from "../src/recipes/recipes.ts";
import { saveRule } from "../src/recipes/rules.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;
const newStore = async () => Store.open(`user-${++users}`, await Storage.open(`home-${users}`));

test("staples are recognised under other names, but not other kinds", async () => {
  const store = await newStore();
  addAtHome(store, "", ["vetemjöl", "Olivolja", "röd chili"], true);
  const has = stockOf(store);
  for (const name of ["vetemjöl", "flour", "olive oil", "färsk röd chili", "vatten", "svartpeppar"]) assert.ok(has(name), name);
  for (const name of ["rågmjöl", "rapsolja", "grön chili", "chili", "mjölk"]) assert.ok(!has(name), name);
  assert.equal(findAtHome(store, "olive oil")?.name, "Olivolja");
  assert.equal(findAtHome(store, "smör"), undefined);
});

test("a name that people said is the same as a staple counts too", async () => {
  const store = await newStore();
  const list = store.createRoot("list", { name: "Food" });
  addAtHome(store, "", ["olivolja"], true);
  assert.ok(!stockOf(store)("Zeta Classico"));
  chooseSameAs(store, list, "Zeta Classico", "olivolja");
  assert.ok(stockOf(store)("Zeta Classico"));
});

test("adding a staple twice keeps one, and it can be removed", async () => {
  const store = await newStore();
  addAtHome(store, "", ["Flour"], true);
  addAtHome(store, "", [" flour "], true);
  assert.equal(staples(store).length, 1);
  store.remove(staples(store)[0]!);
  assert.ok(!stockOf(store)("flour"));
});

test("suggestions are the basics that recipes use, or anything that's typed", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const recipe = (ingredients: string) => createRecipe(store, book, { fields: { title: "A" }, ingredients: parseIngredientLines(ingredients), steps: [], tags: [] });
  recipe("5 dl vetemjöl\n2 msk rapsolja\n1 tsk salt\n400 g kokosmjölk\n1 tsk spiskummin");
  recipe("1 dl vetemjöl\n1 tsk spiskummin\n1 lime");
  recipe("2 dl vetemjöl");
  assert.deepEqual(suggestAtHome(store, true), ["vetemjöl", "spiskummin", "rapsolja"]);
  addAtHome(store, "", ["vetemjöl"], true);
  saveRule(store, "", { ingredient: "spiskummin", replacement: "" });
  assert.deepEqual(suggestAtHome(store, true), ["rapsolja"]);
  assert.deepEqual(suggestAtHome(store, true, "KOKOS"), ["kokosmjölk"]);
  assert.deepEqual(suggestAtHome(store, true, "vete"), []);
});

test("recipes say what they use from home and how much is left to buy", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const recipe = (title: string, ingredients: string) => createRecipe(store, book, { fields: { title }, ingredients: parseIngredientLines(ingredients), steps: [], tags: [] });
  const curry = recipe("Curry", "4 dl kokosmjölk\n400 g räkor\n1 lime\n1 msk rapsolja\n1 tsk salt\n1 dl kokosmjölk");
  const stew = recipe("Stew", "250 g halloumi\n4 dl kokosmjölk\n1 lök\n1 lök, till servering\n2 morötter\n1 purjolök");
  const soup = recipe("Soup", "2 dl kokosmjölk\n1 lök");
  const salad = recipe("Salad", "1 gurka");
  addAtHome(store, "", ["rapsolja"], true);
  const describe = () => [curry, stew, soup, salad].map((id) => describeNeeds(needsByRecipe(store).get(id)));
  assert.deepEqual(describe(), [undefined, undefined, undefined, undefined]);
  const entries = [salad, curry, stew, soup, null].map((id) => ({ recipe: id }));
  assert.deepEqual(homeFirst(entries, needsByRecipe(store)), entries);

  addAtHome(store, "", ["kokosmjölk", "halloumi"], false);
  assert.deepEqual(describe(), ["Uses kokosmjölk · 2\u00a0to\u00a0buy", "Uses halloumi and kokosmjölk · 3\u00a0to\u00a0buy", "Uses kokosmjölk · 1\u00a0to\u00a0buy", undefined]);
  assert.deepEqual(homeFirst(entries, needsByRecipe(store)).map((e) => e.recipe), [stew, soup, curry, salad, null]);
});

test("what was bought lately is suggested first", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" });
  createRecipe(store, book, { fields: { title: "A" }, ingredients: parseIngredientLines("1 avokado\n1 lime\n1 dl vetemjöl"), steps: [], tags: [] });
  assert.deepEqual(suggestAtHome(store, false), ["avokado", "lime"]);
  addItem(store, list, { name: "Lime", quantity: "" });
  store.update(items(store, list)[0]!, { checked: true });
  removeItems(store, items(store, list));
  assert.deepEqual(suggestAtHome(store, false), ["lime", "avokado"]);
  assert.deepEqual(suggestAtHome(store, false, "", Date.now() + 40 * 86_400_000), ["avokado", "lime"]);
});

test("a skipped suggestion stays away: a staple for good, and other things for a month or until they're bought", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" });
  createRecipe(store, book, { fields: { title: "A" }, ingredients: parseIngredientLines("5 dl vetemjöl\n1 msk rapsolja\n1 lime\n1 avokado"), steps: [], tags: [] });
  const now = Date.now();
  const later = now + 40 * 86_400_000;
  skipAtHome(store, "", ["vetemjöl"], true, now);
  assert.deepEqual(suggestAtHome(store, true, "", later), ["rapsolja"]);
  assert.deepEqual(suggestAtHome(store, true, "vete"), ["vetemjöl"]);
  assert.ok(!stockOf(store)("vetemjöl"));

  skipAtHome(store, "", ["lime"], false, now - 1000);
  assert.deepEqual(suggestAtHome(store, false, "", now), ["avokado"]);
  assert.deepEqual(suggestAtHome(store, false, "", later), ["avokado", "lime"]);
  addItem(store, list, { name: "Lime", quantity: "" });
  store.update(items(store, list)[0]!, { checked: true });
  removeItems(store, items(store, list));
  assert.deepEqual(suggestAtHome(store, false), ["lime", "avokado"]);
});
