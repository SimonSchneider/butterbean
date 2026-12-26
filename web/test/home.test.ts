import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseSameAs } from "../src/lists.ts";
import { addAtHome, findAtHome, staples, stockOf, suggestAtHome } from "../src/recipes/home.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";
import { createRecipe } from "../src/recipes/recipes.ts";
import { saveRule } from "../src/recipes/rules.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;
const newStore = async () => Store.open(`user-${++users}`, await Storage.open(`home-${users}`));

test("staples are recognised under other names, but not other kinds", async () => {
  const store = await newStore();
  addAtHome(store, "", ["vetemjöl", "Olivolja", "röd chili"]);
  const has = stockOf(store);
  for (const name of ["vetemjöl", "flour", "olive oil", "färsk röd chili", "vatten", "svartpeppar"]) assert.ok(has(name), name);
  for (const name of ["rågmjöl", "rapsolja", "grön chili", "chili", "mjölk"]) assert.ok(!has(name), name);
  assert.equal(findAtHome(store, "olive oil")?.name, "Olivolja");
  assert.equal(findAtHome(store, "smör"), undefined);
});

test("a name that people said is the same as a staple counts too", async () => {
  const store = await newStore();
  const list = store.createRoot("list", { name: "Food" });
  addAtHome(store, "", ["olivolja"]);
  assert.ok(!stockOf(store)("Zeta Classico"));
  chooseSameAs(store, list, "Zeta Classico", "olivolja");
  assert.ok(stockOf(store)("Zeta Classico"));
});

test("adding a staple twice keeps one, and it can be removed", async () => {
  const store = await newStore();
  addAtHome(store, "", ["Flour"]);
  addAtHome(store, "", [" flour "]);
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
  assert.deepEqual(suggestAtHome(store), ["vetemjöl", "spiskummin", "rapsolja"]);
  addAtHome(store, "", ["vetemjöl"]);
  saveRule(store, "", { ingredient: "spiskummin", replacement: "" });
  assert.deepEqual(suggestAtHome(store), ["rapsolja"]);
  assert.deepEqual(suggestAtHome(store, "KOKOS"), ["kokosmjölk"]);
  assert.deepEqual(suggestAtHome(store, "vete"), []);
});
