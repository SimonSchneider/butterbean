import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addedFor, takeOff } from "../src/lists.ts";
import { addMeal, mealsToShop } from "../src/plan.ts";
import { addAtHome, needsByRecipe } from "../src/recipes/home.ts";
import { parseIngredientLines, parseStepLines } from "../src/recipes/lines.ts";
import { createRecipe, moveRecipe, readRecipe, removeRecipe } from "../src/recipes/recipes.ts";
import { addToList } from "../src/recipes/shopping.ts";
import { ingredientsByUse, linkSubrecipe, subrecipesOf, unusable, wholeRecipe } from "../src/recipes/subrecipes.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";
import { exportFile, importFile, readExport } from "../src/transfer.ts";

let users = 0;

async function kitchen() {
  const user = `subrecipes-${++users}`;
  const store = await Store.open(user, await Storage.open(user));
  const book = store.createRoot("book", { name: "Weekdays" });
  const write = (title: string, ingredients: string, steps = "") =>
    store.get("recipe", createRecipe(store, book, { fields: { title }, ingredients: parseIngredientLines(ingredients), steps: parseStepLines(steps), tags: [] }))!;
  const pastry = write("Pajdeg", "3 dl vetemjöl\n125 g smör\nsalt", "Nyp ihop.\nFörgrädda.");
  const pie = write("Spenatpaj", "250 g spenat\n3 ägg", "Vispa.");
  const show = (id: string) => {
    const { ingredients, steps } = wholeRecipe(store, id)!;
    const lines = (all: { text: string; heading: boolean }[]) => all.map((l) => (l.heading ? `# ${l.text}` : l.text));
    return [lines(ingredients), lines(steps)];
  };
  return { store, book, write, pastry, pie, show };
}

test("a recipe has the ingredients and steps of its subrecipes, before its own", async () => {
  const { store, pastry, pie, show } = await kitchen();
  assert.deepEqual(show(pie.id), [["250 g spenat", "3 ägg"], ["Vispa."]]);
  const link = linkSubrecipe(store, pie, pastry);
  assert.deepEqual(show(pie.id), [
    ["# Pajdeg", "3 dl vetemjöl", "125 g smör", "salt", "# Spenatpaj", "250 g spenat", "3 ägg"],
    ["# Pajdeg", "Nyp ihop.", "Förgrädda.", "# Spenatpaj", "Vispa."],
  ]);
  // Editing only sees the recipe's own.
  assert.equal(readRecipe(store, pie.id)!.ingredients.length, 2);

  store.update(store.get("subrecipe", link)!, { batches: 1.5 });
  const flour = wholeRecipe(store, pie.id)!.ingredients[1]!;
  assert.deepEqual([flour.text, flour.quantity, flour.recipe], ["4 ½ dl vetemjöl", 4.5, pie.id]);
  // A change to the subrecipe shows at once.
  store.update(readRecipe(store, pastry.id)!.ingredients[2]!, { text: "2 msk vatten" });
  assert.equal(show(pie.id)[0]![3], "3 msk vatten");
});

test("a recipe with headings of its own gets no more", async () => {
  const { store, pastry, write, show } = await kitchen();
  const quiche = write("Quiche", "Fyllning:\n3 ägg", "# Fyllning\nVispa.");
  linkSubrecipe(store, quiche, pastry);
  assert.deepEqual(show(quiche.id)[0]!.slice(-2), ["# Fyllning", "3 ägg"]);
  assert.deepEqual(show(quiche.id)[1]!.slice(-2), ["# Fyllning", "Vispa."]);
});

test("a subrecipe that's gone leaves its heading, and comes back", async () => {
  const { store, pastry, pie, show } = await kitchen();
  linkSubrecipe(store, pie, pastry);
  const undo = removeRecipe(store, pastry);
  assert.deepEqual(show(pie.id), [["# Pajdeg", "# Spenatpaj", "250 g spenat", "3 ägg"], ["Vispa."]]);
  undo();
  assert.equal(show(pie.id)[0]!.length, 7);
});

test("links follow both recipes to another book", async () => {
  const { store, pastry, pie, show } = await kitchen();
  linkSubrecipe(store, pie, pastry);
  const before = show(pie.id);
  const other = store.createRoot("book", { name: "Basics" });
  moveRecipe(store, pastry, other);
  assert.deepEqual(show(pie.id), before);
  const moved = moveRecipe(store, pie, other);
  assert.deepEqual(show(moved), before);
  assert.equal(store.all("subrecipe").length, 1);
});

for (const mode of ["copy", "move parent", "move part", "move middle"]) {
  test("shopping still recognizes nested ingredients after " + mode, async () => {
    const { store, book, write, pie, pastry } = await kitchen();
    const flour = write("Blend", "100 g flour");
    linkSubrecipe(store, pie, pastry);
    linkSubrecipe(store, pastry, flour);
    linkSubrecipe(store, pie, flour); // the same ingredient on two different paths
    const list = store.createRoot("list", { name: "Food" });
    let dish = pie.id;
    const lines = () => wholeRecipe(store, dish)!.ingredients.filter((i) => !i.heading);
    const check = () => assert.deepEqual(addedFor(store, [dish]).map(({ part }) => part.ingredient).sort(), lines().map((i) => i.id).sort());
    addToList(store, list, lines(), 1, dish);
    check();
    if (mode === "copy") {
      const photos = { read: async () => undefined, restore: async () => {} };
      const file = await readExport((await exportFile(store, photos, [book, list])).file);
      const ids = await importFile(store, photos, file, [book, list]);
      dish = ids.get(pie.id)!;
    } else {
      const target = store.createRoot("book", { name: "New" });
      const moved = moveRecipe(store, mode === "move parent" ? pie : mode === "move middle" ? pastry : flour, target);
      if (mode === "move parent") dish = moved;
    }
    check();
    takeOff(store, addedFor(store, [dish]).map(({ part }) => part));
    assert.equal(addedFor(store, [dish]).length, 0);
    if (mode === "copy") assert.equal(addedFor(store, [pie.id]).length, lines().length);
  });
}

test("nothing is made with itself", async () => {
  const { store, pastry, pie, write, show } = await kitchen();
  const dinner = write("Middag", "sallad");
  linkSubrecipe(store, pie, pastry);
  linkSubrecipe(store, dinner, pie);
  assert.deepEqual(unusable(store, pastry), new Set([pastry.id, pie.id, dinner.id]));
  assert.deepEqual(unusable(store, dinner), new Set([dinner.id, pie.id]));
  assert.ok(show(dinner.id)[0]!.includes("3 dl vetemjöl"));
  assert.ok(wholeRecipe(store, dinner.id)!.ingredients.filter((i) => i.link).every((i) => i.link!.recipe === dinner.id));
  // Unless two people did that offline. It can still be shown, and taken back.
  linkSubrecipe(store, pastry, dinner);
  assert.equal(subrecipesOf(store, pastry).length, 1);
  assert.equal(wholeRecipe(store, pastry.id)!.ingredients[0]!.link?.uses, dinner.id);
  assert.ok(ingredientsByUse(store).length > 0);
  assert.equal(unusable(store, pastry).size, 3);
});

test("shopping and what's at home go by the subrecipes too", async () => {
  const { store, pastry, pie } = await kitchen();
  linkSubrecipe(store, pie, pastry);
  const plan = store.createRoot("plan", { name: "Meals" });
  addMeal(store, plan, "2999-01-01", { recipe: pie });
  assert.deepEqual(mealsToShop(store, plan, ["2999-01-01"])[0]!.ingredients.map((i) => i.name), ["vetemjöl", "smör", "salt", "spenat", "ägg"]);
  addAtHome(store, "", ["smör"], false);
  assert.deepEqual(needsByRecipe(store).get(pie.id), { uses: ["smör"], toBuy: 3 });
});
