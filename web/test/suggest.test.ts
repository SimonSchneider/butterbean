import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, addMeal, dequeue, enqueue, isQueued, queue, toDate } from "../src/plan.ts";
import { addAtHome } from "../src/recipes/home.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";
import { createRecipe, moveRecipe, rate, readRecipe, setTag, suggestTags } from "../src/recipes/recipes.ts";
import { saveRule } from "../src/recipes/rules.ts";
import { answer, canStartOver, leaveOut, startOver, suggest, type Options } from "../src/suggest.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

const today = "2026-12-24";
const now = toDate(today);
const later = (days: number) => toDate(addDays(today, days));
let users = 0;

async function setUp() {
  const user = `suggest-${++users}`;
  const store = await Store.open(user, await Storage.open(user));
  const book = store.createRoot("book", { name: "Home" });
  const plan = store.createRoot("plan", { name: "Meals" });
  const recipe = (title: string, more: { tags?: string[]; ingredients?: string; book?: string } = {}) =>
    store.get("recipe", createRecipe(store, more.book ?? book, { fields: { title }, ingredients: parseIngredientLines(more.ingredients ?? ""), steps: [], tags: more.tags ?? [] }))!;
  const titles = (options: Options = {}) => suggest(store, plan, { now, ...options }).recipes.map((s) => s.recipe.title);
  const reasons = (title: string, options: Options = {}) => suggest(store, plan, { now, ...options }).recipes.find((s) => s.recipe.title === title)!.reasons;
  return { store, book, plan, recipe, titles, reasons };
}

test("better rated recipes come first", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const [bad, fine, good] = [recipe("Bad"), recipe("Fine"), recipe("Good")];
  rate(store, bad, store.userId, 1);
  rate(store, fine, store.userId, 3);
  rate(store, good, store.userId, 5);
  assert.deepEqual(titles(), ["Good", "Fine", "Bad"]);
  assert.deepEqual(suggest(store, plan, { now }).recipes.map((s) => s.stars), [5, 3, 1]);
});

test("unrated recipes count as much as the best, and can be seen alone", async () => {
  const { store, plan, recipe, titles, reasons } = await setUp();
  const points = (title: string) => suggest(store, plan, { now }).recipes.find((s) => s.recipe.title === title)!.points;
  const [fresh, good, best] = [recipe("New"), recipe("Good"), recipe("Best")];
  assert.deepEqual(reasons("New"), []);
  const before = points("New");
  rate(store, best, store.userId, 5);
  // Someone else's rating counts too.
  rate(store, good, "someone else", 3);
  assert.equal(points("New"), before + 2);
  assert.equal(titles().at(-1), "Good");
  assert.deepEqual(reasons("New"), ["Not rated yet"]);
  assert.deepEqual(titles({ unrated: true }), ["New"]);
  rate(store, fresh, store.userId, 4);
  assert.deepEqual(titles({ unrated: true }), []);
});

test("what was cooked lately comes last", async () => {
  const { store, plan, recipe, titles, reasons } = await setUp();
  addMeal(store, plan, addDays(today, -2), { recipe: recipe("Yesterday's") });
  addMeal(store, plan, addDays(today, -120), { recipe: recipe("Forgotten") });
  recipe("New");
  assert.equal(titles().at(-1), "Yesterday's");
  assert.deepEqual(reasons("Forgotten"), ["Last cooked 26 Aug"]);
  assert.deepEqual(reasons("New"), ["Not cooked yet"]);
});

test("what's planned or queued isn't suggested", async () => {
  const { store, plan, recipe, titles } = await setUp();
  addMeal(store, plan, today, { recipe: recipe("Today's") });
  addMeal(store, plan, addDays(today, 9), { recipe: recipe("Planned") });
  enqueue(store, plan, recipe("Queued"));
  recipe("Free");
  assert.deepEqual(titles(), ["Free"]);
});

test("a yes queues the recipe, and can be taken back", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const soup = recipe("Soup");
  const undo = answer(store, plan, soup, true, now.getTime());
  assert.ok(isQueued(store, plan, soup.id));
  assert.deepEqual(titles(), []);
  undo();
  assert.ok(!isQueued(store, plan, soup.id));
  assert.deepEqual(titles(), ["Soup"]);
  assert.equal(store.all("swipe").length, 0);
});

test("after a no, a recipe rests longer each time", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const soup = recipe("Soup");
  answer(store, plan, soup, false, now.getTime());
  assert.deepEqual(titles({ now: later(6) }), []);
  assert.equal(suggest(store, plan, { now }).resting, 1);
  assert.deepEqual(titles({ now: later(7) }), ["Soup"]);

  const undo = answer(store, plan, soup, false, later(7).getTime());
  assert.deepEqual(titles({ now: later(20) }), []);
  assert.deepEqual(titles({ now: later(21) }), ["Soup"]);
  undo();
  assert.deepEqual(titles({ now: later(8) }), ["Soup"]);
});

test("starting over brings back what the user passed on, and can be taken back", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const [soup, stew, tacos] = [recipe("Soup"), recipe("Stew"), recipe("Tacos")];
  const start = now.getTime();
  answer(store, plan, soup, false, start);
  answer(store, plan, stew, false, start);
  answer(store, plan, stew, false, start);
  answer(store, plan, tacos, true, start);
  const others = store.create("swipe", plan, { recipe: soup.id, user: "someone else", no: 1, passes: 1, at: start });
  assert.ok(canStartOver(store, plan));

  const undo = startOver(store, plan);
  assert.deepEqual(titles().sort(), ["Soup", "Stew"]);
  assert.ok(isQueued(store, plan, tacos.id));
  assert.equal(store.get("swipe", others)!.passes, 1);
  assert.ok(!canStartOver(store, plan));
  undo();
  assert.deepEqual(titles(), []);
  assert.deepEqual(titles({ now: later(7) }), ["Soup"]);

  // The next no counts as the first.
  startOver(store, plan);
  answer(store, plan, stew, false, start);
  assert.deepEqual(titles({ now: later(7) }).sort(), ["Soup", "Stew"]);
});

test("one person's no doesn't hide a recipe from others", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const soup = recipe("Soup");
  store.create("swipe", plan, { recipe: soup.id, user: "someone else", no: 1, passes: 1, at: now.getTime() });
  assert.deepEqual(titles(), ["Soup"]);
});

test("answers count for other recipes with the same tag", async () => {
  const { store, plan, recipe, reasons } = await setUp();
  for (let i = 0; i < 6; i++) {
    answer(store, plan, recipe(`Soup ${i}`, { tags: ["Soup"] }), true);
    answer(store, plan, recipe(`Cake ${i}`, { tags: ["cake"] }), false);
  }
  // With six soups in the queue, variety would count for more.
  for (const { recipe } of queue(store, plan)) dequeue(store, plan, recipe!);
  recipe("Tomato soup", { tags: ["soup"] });
  recipe("Carrot cake", { tags: ["Cake"] });
  assert.deepEqual(reasons("Tomato soup"), ["You often pick soup"]);
  assert.deepEqual(reasons("Carrot cake"), []);
  // The difference is more than luck can make up for.
  const points = new Map(suggest(store, plan, { now }).recipes.map((s) => [s.recipe.title, s.points]));
  assert.ok(points.get("Tomato soup")! > points.get("Carrot cake")!);
});

test("ingredients on offer count, but not what's at home anyway", async () => {
  const { recipe, titles, reasons } = await setUp();
  recipe("Dal", { ingredients: "3 dl lentils\nsalt" });
  recipe("Tacos", { ingredients: "500 g beef\n1 onion\n2 tomatoes\nsalt" });
  const options = { isOnOffer: (name: string) => ["beef", "onion", "tomatoes", "salt"].includes(name) };
  assert.deepEqual(titles(options), ["Tacos", "Dal"]);
  assert.deepEqual(reasons("Tacos", options), ["On offer: beef, onion and 1 more"]);
  assert.deepEqual(reasons("Dal", options), []);
});

test("a week gets some variety", async () => {
  const { store, plan, recipe, titles, reasons } = await setUp();
  const wok = recipe("Kycklingwok");
  const lasagne = recipe("Lasagne");
  const beef = recipe("Biff med ris", { ingredients: "2 msk soja\n1 msk riven ingefära" });
  rate(store, beef, store.userId, 4);
  for (const r of [wok, lasagne]) rate(store, r, store.userId, 3);
  assert.equal(titles()[0], "Biff med ris");

  // One is fine, a third isn't. Cooked, planned and queued dishes all count.
  addMeal(store, plan, addDays(today, -3), { recipe: wok });
  assert.deepEqual(reasons("Biff med ris"), ["Not cooked yet"]);
  addMeal(store, plan, addDays(today, 1), { title: "Thai at Anna's" });
  assert.deepEqual(reasons("Biff med ris"), ["Not cooked yet", "Already 2 Asian dishes"]);
  assert.equal(titles()[0], "Lasagne");
  enqueue(store, plan, lasagne);
  enqueue(store, plan, recipe("Carbonara"));
  recipe("Pasta");
  assert.deepEqual(reasons("Pasta"), ["Not rated yet", "Already 2 pasta dishes"]);

  // Two in a queue for several weeks are no reason to wait.
  for (let i = 0; i < 12; i++) enqueue(store, plan, recipe(`Dish ${i}`));
  assert.deepEqual(reasons("Pasta"), ["Not rated yet"]);
});

test("only the last week counts, leftovers once, and breakfast never", async () => {
  const { store, plan, recipe, reasons } = await setUp();
  recipe("Tomatsoppa");
  const soup = recipe("Fisksoppa");
  addMeal(store, plan, addDays(today, -8), { recipe: recipe("Linssoppa") });
  addMeal(store, plan, addDays(today, 1), { recipe: soup });
  addMeal(store, plan, addDays(today, 2), { recipe: soup }, { slot: "lunch" });
  addMeal(store, plan, today, { title: "Blåbärssoppa" }, { slot: "breakfast" });
  assert.deepEqual(reasons("Tomatsoppa"), ["Not cooked yet"]);
});

test("suggestions can come from one book or tag", async () => {
  const { store, recipe, titles } = await setUp();
  const other = store.createRoot("book", { name: "Baking" });
  recipe("Bread", { book: other, tags: ["Vegan"] });
  recipe("Dal", { tags: ["vegan"] });
  recipe("Tacos");
  assert.deepEqual(titles({ book: other }), ["Bread"]);
  assert.deepEqual(new Set(titles({ tag: "vegan" })), new Set(["Bread", "Dal"]));
});

test("answers follow a recipe to another book", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const soup = recipe("Soup");
  answer(store, plan, soup, false, now.getTime());
  moveRecipe(store, soup, store.createRoot("book", { name: "Party" }));
  assert.deepEqual(titles(), []);
  assert.deepEqual(titles({ now: later(7) }), ["Soup"]);
});

test("offers count for what's used instead, and not for what's skipped", async () => {
  const { store, recipe, reasons } = await setUp();
  recipe("Soup", { ingredients: "1 dl koriander\n50 g smör\n1 lök" });
  saveRule(store, "", { ingredient: "koriander", replacement: "" });
  saveRule(store, "", { ingredient: "smör", replacement: "margarin" });
  assert.deepEqual(reasons("Soup", { isOnOffer: (name) => ["koriander", "smör", "margarin"].includes(name) }), ["On offer: margarin"]);
});

test("offers on staples are no reason to cook something", async () => {
  const { store, recipe, reasons } = await setUp();
  recipe("Bread", { ingredients: "5 dl vetemjöl\n50 g jäst" });
  const isOnOffer = () => true;
  assert.deepEqual(reasons("Bread", { isOnOffer }), ["On offer: vetemjöl, jäst"]);
  addAtHome(store, "", ["vetemjöl"], true);
  assert.deepEqual(reasons("Bread", { isOnOffer }), ["On offer: jäst"]);
});

test("recipes that use what's at home come first, and can be all there is", async () => {
  const { store, plan, recipe, titles } = await setUp();
  recipe("Bread", { ingredients: "5 dl vetemjöl" });
  recipe("Curry", { ingredients: "4 dl kokosmjölk\n1 lök" });
  recipe("Soup", { ingredients: "1 lök" });
  addAtHome(store, "", ["vetemjöl"], true);
  assert.deepEqual(titles({ fromHome: true }), []);
  addAtHome(store, "", ["kokosmjölk"], false);
  assert.equal(titles()[0], "Curry"); // luck alone is less than a point
  assert.deepEqual(titles({ fromHome: true }), ["Curry"]);
  assert.deepEqual(suggest(store, plan, { now }).recipes[0]!.needs, { uses: ["kokosmjölk"], toBuy: 1 });
});

test("tags and books can be left out, unless asked for", async () => {
  const { store, plan, recipe, titles } = await setUp();
  const other = store.createRoot("book", { name: "Party" });
  recipe("Dal", { tags: ["weekday"] });
  recipe("Cake", { tags: ["Dessert"] });
  recipe("Pudding", { tags: ["dessert", "weekday"] });
  recipe("Roast", { book: other, tags: ["weekday"] });
  const sorted = (options: Options = {}) => titles(options).sort();

  leaveOut(store, plan, { tag: "Dessert" }, true);
  leaveOut(store, plan, { book: other }, true);
  assert.deepEqual(sorted(), ["Dal"]);
  assert.equal(suggest(store, plan, { now }).leftOut, 3);
  assert.deepEqual(sorted({ tag: "weekday" }), ["Dal"]);
  assert.deepEqual(sorted({ tag: "dessert" }), ["Cake", "Pudding"]);
  assert.deepEqual(sorted({ book: other }), ["Roast"]);

  // Another plan has its own choice.
  assert.equal(suggest(store, store.createRoot("plan", { name: "Cabin" }), { now }).recipes.length, 4);

  leaveOut(store, plan, { tag: "dessert" }, false);
  leaveOut(store, plan, { book: other }, false);
  assert.equal(sorted().length, 4);
  leaveOut(store, plan, { tag: "dessert" }, true);
  assert.deepEqual(sorted(), ["Dal", "Roast"]);
});

test("a tag is put on once, spelled as before, and taken off", async () => {
  const { store, recipe } = await setUp();
  recipe("Cake", { tags: ["Dessert"] });
  const pie = recipe("Pie", { tags: ["Sweet"] });
  const tags = () => readRecipe(store, pie.id)!.tags.map((t) => t.name);
  setTag(store, pie, " dessert ", true);
  setTag(store, pie, "DESSERT", true);
  setTag(store, pie, "  ", true);
  assert.deepEqual(tags(), ["Dessert", "Sweet"]);
  setTag(store, pie, "sweet", false);
  assert.deepEqual(tags(), ["Dessert"]);
});

test("tags are found by any part of them, the best match first", async () => {
  const { store, recipe } = await setUp();
  recipe("Dal", { tags: ["Hot soup", "Soup", "Weekday"] });
  recipe("Stew", { tags: ["weekday", "Hot soup"] });
  assert.deepEqual(suggestTags(store, ""), ["Hot soup", "Weekday", "Soup"]);
  assert.deepEqual(suggestTags(store, " SO"), ["Soup", "Hot soup"]);
  assert.deepEqual(suggestTags(store, "day"), ["Weekday"]);
  assert.deepEqual(suggestTags(store, "fish"), []);
});

test("undoing Start over preserves a newer answer from another tab", async () => {
  const { store, recipe, plan, titles } = await setUp();
  const pie = recipe("Pie");
  const then = now.getTime();
  answer(store, plan, pie, false, then);
  const undo = startOver(store, plan);
  await store.saved();
  const other = await Store.open(store.userId, await Storage.open(store.userId));
  answer(other, plan, pie, true, then + 1);
  await other.saved();
  await store.reload();
  const pick = () => store.all("swipe", plan).find((s) => s.recipe === pie.id)!;
  assert.equal(pick().yes, 1);
  assert.equal(pick().passes, 0);
  undo();
  assert.equal(pick().yes, 1);
  dequeue(store, plan, pie.id);
  assert.equal(pick().passes, 0);
  assert.deepEqual(titles(), ["Pie"]);
});
