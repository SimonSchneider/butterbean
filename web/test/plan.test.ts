import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  addMeal,
  enqueue,
  formatDay,
  isDay,
  isQueued,
  lastCooked,
  mealsByDay,
  mealsToShop,
  postpone,
  queue,
  scheduleQueued,
  titleOf,
  weekOf,
} from "../src/plan.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";
import { createRecipe, moveRecipe, removeRecipe } from "../src/recipes/recipes.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;

async function setUp() {
  const store = await Store.open(`user-${++users}`, await Storage.open(`plan-${users}`));
  const book = store.createRoot("book", { name: "Home" });
  const plan = store.createRoot("plan", { name: "Meals" });
  const recipe = (title: string) => store.get("recipe", createRecipe(store, book, { fields: { title }, ingredients: [], steps: [], tags: [] }))!;
  return { store, book, plan, recipe };
}

test("days follow the calendar", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(addDays("2026-03-28", 2), "2026-03-30"); // the clocks change in between
  const week = weekOf("2026-12-27");
  assert.deepEqual([week[0], week[6], week.length], ["2026-12-21", "2026-12-27", 7]);
  assert.equal(weekOf("2026-12-28")[0], "2026-12-28");
  assert.deepEqual(["2026-02-28", "2026-02-29", "2026-2-1", ""].map(isDay), [true, false, false, false]);
  assert.equal(formatDay("1999-12-24"), "Friday 24 December 1999");
});

test("meals are in the order they're eaten", async () => {
  const { store, plan, recipe } = await setUp();
  addMeal(store, plan, "2026-12-24", { title: "Ham" });
  addMeal(store, plan, "2026-12-24", { title: "Porridge" }, { slot: "breakfast" });
  addMeal(store, plan, "2026-12-25", { recipe: recipe("Soup") }, { servings: 6 });
  const days = mealsByDay(store, plan);
  assert.deepEqual(days.get("2026-12-24")!.map((m) => m.title), ["Porridge", "Ham"]);
  assert.equal(days.get("2026-12-25")![0]!.servings, 6);
});

test("a slot from a newer version doesn't get in the way", async () => {
  const { store, plan } = await setUp();
  for (const slot of ["toString", "fika"]) store.create("meal", plan, { date: "2026-12-24", slot, title: slot });
  addMeal(store, plan, "2026-12-24", { title: "Ham" });
  assert.deepEqual(mealsByDay(store, plan).get("2026-12-24")![0]!.title, "Ham");
});

test("a recipe is in the queue once, and leaves when it's planned", async () => {
  const { store, plan, recipe } = await setUp();
  const [soup, stew] = [recipe("Soup"), recipe("Stew")];
  enqueue(store, plan, soup);
  enqueue(store, plan, stew);
  enqueue(store, plan, soup);
  assert.deepEqual(new Set(queue(store, plan).map((q) => q.title)), new Set(["Soup", "Stew"]));
  assert.equal(queue(store, plan).length, 2);

  addMeal(store, plan, "2026-12-24", { recipe: soup });
  scheduleQueued(store, queue(store, plan)[0]!, "2026-12-25");
  assert.equal(queue(store, plan).length, 0);
  const meal = mealsByDay(store, plan).get("2026-12-25")![0]!;
  assert.equal(meal.recipe, stew.id);

  postpone(store, meal);
  assert.equal(mealsByDay(store, plan).get("2026-12-25"), undefined);
  assert.ok(isQueued(store, plan, stew.id));
});

test("past meals tell when a recipe was last cooked", async () => {
  const { store, plan, recipe } = await setUp();
  const other = store.createRoot("plan", { name: "Cabin" });
  const [soup, stew] = [recipe("Soup"), recipe("Stew")];
  addMeal(store, plan, "2026-12-01", { recipe: soup });
  addMeal(store, other, "2026-12-10", { recipe: soup });
  addMeal(store, plan, "2026-12-30", { recipe: soup });
  addMeal(store, plan, "2026-12-25", { recipe: stew });
  assert.deepEqual(lastCooked(store, "2026-12-24"), new Map([[soup.id, "2026-12-10"]]));
  assert.equal(lastCooked(store, "2026-12-25").get(stew.id), "2026-12-25");
});

test("plans follow a recipe to another book, and remember a deleted one", async () => {
  const { store, plan, recipe } = await setUp();
  const [soup, stew] = [recipe("Soup"), recipe("Stew")];
  addMeal(store, plan, "2026-12-01", { recipe: soup });
  enqueue(store, plan, soup);
  enqueue(store, plan, stew);
  const moved = moveRecipe(store, soup, store.createRoot("book", { name: "Party" }));
  assert.deepEqual(store.all("meal").map((m) => m.recipe), [moved]);
  assert.deepEqual(new Set(queue(store, plan).map((q) => q.recipe)), new Set([moved, stew.id]));
  enqueue(store, plan, store.get("recipe", moved)!);
  assert.equal(queue(store, plan).length, 2);

  store.update(store.get("recipe", moved)!, { title: "Better soup" });
  assert.equal(titleOf(store, store.all("meal")[0]!), "Better soup");
  const undo = removeRecipe(store, store.get("recipe", moved)!);
  assert.equal(titleOf(store, store.all("meal")[0]!), "Soup");
  assert.equal(queue(store, plan).length, 1);
  undo();
  assert.equal(queue(store, plan).length, 2);
});

test("what's left of the week is shopped for, at the planned size", async () => {
  const { store, book, plan } = await setUp();
  const cook = (title: string, servings: number | null) =>
    store.get("recipe", createRecipe(store, book, { fields: { title, servings }, ingredients: parseIngredientLines("Base:\n2 dl beans"), steps: [], tags: [] }))!;
  const [stew, soup] = [cook("Stew", 4), cook("Soup", null)];
  addMeal(store, plan, "2026-12-22", { recipe: stew });
  addMeal(store, plan, "2026-12-26", { recipe: soup }, { servings: 2 });
  addMeal(store, plan, "2026-12-24", { recipe: stew }, { servings: 6 });
  addMeal(store, plan, "2026-12-25", { recipe: stew });
  addMeal(store, plan, "2026-12-25", { title: "Leftovers" });
  addMeal(store, plan, "2026-12-28", { recipe: stew });
  const found = mealsToShop(store, plan, weekOf("2026-12-24"), "2026-12-24");
  assert.deepEqual(
    found.map((m) => [m.meal.date, m.meal.title, m.factor, m.ingredients.map((i) => i.text)]),
    [
      ["2026-12-24", "Stew", 1.5, ["2 dl beans"]],
      ["2026-12-25", "Stew", 1, ["2 dl beans"]],
      ["2026-12-26", "Soup", 2, ["2 dl beans"]],
    ],
  );
});
