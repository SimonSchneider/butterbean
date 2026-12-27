import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chosenCategory } from "../src/lists.ts";
import { diffLines, parseIngredientLines, parseStepLines, toText, type LineRow } from "../src/recipes/lines.ts";
import {
  createRecipe,
  formatMinutes,
  moveRecipe,
  rate,
  ratings,
  readRecipe,
  removeRecipe,
  sortRecipes,
  tagUsage,
  updateRecipe,
  webAddress,
  type RecipeContent,
} from "../src/recipes/recipes.ts";
import { allIngredients } from "../src/recipes/ingredient.ts";
import { addToList, isPantry } from "../src/recipes/shopping.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;

async function newStore() {
  return Store.open(`user-${++users}`, await Storage.open(`recipes-${users}`));
}

const stew: RecipeContent = {
  fields: { title: "Bean stew", servings: 4 },
  ingredients: parseIngredientLines("2 dl beans\n1 onion\nTopping:\n1 dl cream, whipped"),
  steps: parseStepLines("1. Chop.\n2. Cook."),
  tags: ["Weekday", "weekday ", "", "vegetarian"],
};

const rows = (...texts: string[]): LineRow[] => texts.map((text, position) => ({ id: `id-${text}`, text, heading: false, position }));
const lines = (...texts: string[]) => texts.map((text) => ({ text, heading: false }));

test("reads headings and bullets", () => {
  assert.deepEqual(parseIngredientLines("# Sauce\n- 2 dl cream\n\nTo serve:\n400 g pasta"), [
    { text: "Sauce", heading: true },
    { text: "2 dl cream", heading: false },
    { text: "To serve", heading: true },
    { text: "400 g pasta", heading: false },
  ]);
  assert.deepEqual(parseStepLines("1. Chop:\n2) Fry\n200 degrees is enough"), lines("Chop:", "Fry", "200 degrees is enough"));
  assert.equal(toText(parseIngredientLines("Sås:\n1 ägg")), "# Sås\n1 ägg");
});

test("unchanged text changes nothing", () => {
  assert.deepEqual(diffLines(rows("a", "b"), lines("a", "b")), { created: [], updated: [], removed: [] });
});

test("only the lines that differ are written", () => {
  assert.deepEqual(diffLines(rows("a", "b", "c"), lines("a", "B", "c")), {
    created: [],
    updated: [{ id: "id-b", line: { text: "B", heading: false } }],
    removed: [],
  });
  assert.deepEqual(diffLines(rows("a", "b", "c"), lines("a", "c")), { created: [], updated: [], removed: ["id-b"] });
  assert.deepEqual(diffLines(rows("a", "b"), lines("new", "a", "x", "y", "b", "end")), {
    created: [
      { text: "new", heading: false, position: -1 },
      { text: "x", heading: false, position: 1 / 3 },
      { text: "y", heading: false, position: 2 / 3 },
      { text: "end", heading: false, position: 2 },
    ],
    updated: [],
    removed: [],
  });
});

test("any edit gives the edited text", () => {
  const letters = "abcde";
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 500; round++) {
    // Repeated texts, and positions that are taken twice.
    const before = Array.from({ length: random(7) }, (_, i) => ({ id: `${i}`, text: letters[random(5)]!, heading: false, position: random(6) }));
    const after = Array.from({ length: random(7) }, () => ({ text: letters[random(5)]!, heading: false }));
    const { created, updated, removed } = diffLines(before, after);
    const result = [
      ...before
        .filter((r) => !removed.includes(r.id))
        .map((r) => {
          const u = updated.find((x) => x.id === r.id);
          return { text: u?.line?.text ?? r.text, position: u?.position ?? r.position };
        }),
      ...created,
    ].sort((a, b) => a.position - b.position);
    assert.deepEqual(result.map((r) => r.text), after.map((l) => l.text));
    assert.equal(new Set(result.map((r) => r.position)).size, result.length);
  }
});

test("a recipe is saved in one go and reads back", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  let renders = 0;
  store.subscribe(() => renders++);
  const id = createRecipe(store, book, stew);
  assert.equal(renders, 1);
  await store.reload();
  const saved = readRecipe(store, id)!;
  assert.equal(saved.recipe.title, "Bean stew");
  assert.deepEqual(saved.ingredients.map((i) => i.text), ["2 dl beans", "1 onion", "Topping", "1 dl cream, whipped"]);
  assert.deepEqual(saved.ingredients.map((i) => i.heading), [false, false, true, false]);
  const { quantity, unit, name, note } = saved.ingredients[3]!;
  assert.deepEqual({ quantity, unit, name, note }, { quantity: 1, unit: "dl", name: "cream", note: "whipped" });
  assert.deepEqual(saved.steps.map((s) => s.text), ["Chop.", "Cook."]);
  assert.deepEqual(saved.tags.map((t) => t.name), ["vegetarian", "Weekday"]);
});

test("a failed batch leaves nothing behind", async () => {
  const store = await newStore();
  assert.throws(() =>
    store.batch(() => {
      store.createRoot("book", { name: "Half" });
      throw new Error("no");
    }),
  );
  assert.equal(store.all("book").length, 0);
  store.createRoot("book", { name: "Whole" });
  assert.equal(store.all("book").length, 1);
});

test("saving an edit keeps what others changed meanwhile", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const id = createRecipe(store, book, stew);
  const before = readRecipe(store, id)!;
  // Someone else renames the recipe and changes the onions.
  store.update(before.recipe, { title: "Best bean stew" });
  store.update(before.ingredients[1]!, { text: "2 onions" });
  updateRecipe(store, before, {
    ...stew,
    fields: { title: "Bean stew", servings: 6 },
    ingredients: parseIngredientLines("3 dl beans\n1 onion\nTopping:\n1 dl cream, whipped\nsalt"),
    tags: ["vegetarian", "winter"],
  });
  const after = readRecipe(store, id)!;
  assert.equal(after.recipe.title, "Best bean stew");
  assert.equal(after.recipe.servings, 6);
  assert.deepEqual(after.ingredients.map((i) => i.text), ["3 dl beans", "2 onions", "Topping", "1 dl cream, whipped", "salt"]);
  assert.equal(after.ingredients[0]!.quantity, 3);
  assert.deepEqual(after.tags.map((t) => t.name), ["vegetarian", "winter"]);
});

test("deleting can be undone, and moving takes everything along", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const other = store.createRoot("book", { name: "Party" });
  const id = createRecipe(store, book, stew);
  const { recipe } = readRecipe(store, id)!;
  rate(store, recipe, "anna", 4);
  rate(store, recipe, "bert", 1);
  rate(store, recipe, "bert", 5);
  assert.deepEqual(ratings(store).get(id), { average: 4.5, count: 2 });

  const undo = removeRecipe(store, recipe);
  assert.equal(readRecipe(store, id), undefined);
  assert.equal(store.all("ingredient").length, 0);
  undo();
  assert.equal(readRecipe(store, id)!.ingredients.length, 4);

  const moved = moveRecipe(store, recipe, other);
  assert.equal(store.all("recipe", book).length, 0);
  assert.equal(store.all("ingredient", book).length, 0);
  const after = readRecipe(store, moved)!;
  assert.equal(after.recipe.scope, other);
  assert.equal(after.recipe.title, "Bean stew");
  assert.deepEqual(after.ingredients.map((i) => i.text), ["2 dl beans", "1 onion", "Topping", "1 dl cream, whipped"]);
  assert.deepEqual(ratings(store).get(moved), { average: 4.5, count: 2 });
  rate(store, after.recipe, "bert", null);
  assert.deepEqual(ratings(store).get(moved), { average: 4, count: 1 });
});

test("ingredients go on a list, combined with what's there", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" });
  store.create("listItem", list, { name: "Onion", quantity: "1" });
  const id = createRecipe(store, book, { ...stew, ingredients: parseIngredientLines("2 dl cream\n1 onion\n1 dl cream, whipped\nsalt") });
  const { ingredients } = readRecipe(store, id)!;
  addToList(store, list, ingredients.filter((i) => !isPantry(i.name)), 2, id);
  assert.deepEqual(
    store.all("listItem", list).map((i) => [i.name, i.quantity]).sort(),
    [["Onion", "3"], ["cream", "6 dl"]],
  );
});

test("only web addresses become links", () => {
  assert.equal(webAddress("https://example.com/a")?.hostname, "example.com");
  assert.equal(webAddress("javascript:alert(1)"), undefined);
  assert.equal(webAddress("grandma"), undefined);
});

test("formats times", () => {
  assert.deepEqual([45, 60, 95].map(formatMinutes), ["45 min", "1 h", "1 h 35 min"]);
});

test("how to prepare an ingredient is edited with its line", async () => {
  const text = "# Sauce\n1 onion > finely chopped\n2 dl cream";
  assert.equal(toText(parseIngredientLines(text)), text);
  assert.deepEqual(parseIngredientLines("1 onion >\n> 60 g"), lines("1 onion", "> 60 g"));
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const id = createRecipe(store, book, { ...stew, ingredients: parseIngredientLines(text) });
  const edit = (to: string) => {
    const before = readRecipe(store, id)!;
    updateRecipe(store, before, { fields: {}, ingredients: parseIngredientLines(to), steps: before.steps, tags: [] });
    return readRecipe(store, id)!.ingredients.map((i) => [i.text, i.name, i.preparation]);
  };
  const [, onion] = readRecipe(store, id)!.ingredients;
  assert.deepEqual(edit("# Sauce\n1 onion > grated\n2 dl cream"), [["Sauce", "", ""], ["1 onion", "onion", "grated"], ["2 dl cream", "cream", ""]]);
  assert.equal(readRecipe(store, id)!.ingredients[1]!.id, onion!.id);
  assert.deepEqual(edit("1 onion\n2 dl cream"), [["1 onion", "onion", ""], ["2 dl cream", "cream", ""]]);
});

test("what the server couldn't read of an ingredient is read here", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  store.create("ingredient", book, { recipe: "some-recipe", text: "2 dl vispgrädde, kall" });
  assert.deepEqual(allIngredients(store).map((i) => [i.quantity, i.unit, i.name, i.note]), [[2, "dl", "vispgrädde", "kall"]]);
});

test("recipes are sorted, with what's unknown last", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Weekdays" });
  const plan = store.createRoot("plan", { name: "Meals" });
  const add = (title: string, fields: RecipeContent["fields"]) =>
    createRecipe(store, book, { fields: { title, ...fields }, ingredients: [], steps: [], tags: [] });
  const curry = add("Curry", { createdAt: 3, prepMinutes: 10, cookMinutes: 30 });
  const apple = add("Apple pie", { createdAt: 1, cookMinutes: 50 });
  const dal = add("Dal", { createdAt: 4 });
  const bread = add("Bread", { createdAt: 2, prepMinutes: 15 });
  const stars = (id: string, user: string, n: number) => rate(store, { id, scope: book }, user, n);
  stars(curry, "a", 5);
  stars(dal, "a", 5);
  stars(dal, "b", 5);
  stars(apple, "a", 2);
  store.create("meal", plan, { recipe: apple, date: "2020-02-01" });
  store.create("meal", plan, { recipe: curry, date: "2020-01-01" });
  store.create("meal", plan, { recipe: curry, date: "2020-03-01" });
  store.create("meal", plan, { recipe: bread, date: "2999-01-01" }); // only planned

  const sorted = (order: Parameters<typeof sortRecipes>[2]) => sortRecipes(store, store.all("recipe"), order).map((r) => r.title);
  assert.deepEqual(sorted("name"), ["Apple pie", "Bread", "Curry", "Dal"]);
  assert.deepEqual(sorted("newest"), ["Dal", "Curry", "Bread", "Apple pie"]);
  assert.deepEqual(sorted("rating"), ["Dal", "Curry", "Apple pie", "Bread"]);
  assert.deepEqual(sorted("unrated"), ["Bread", "Apple pie", "Curry", "Dal"]);
  assert.deepEqual(sorted("time"), ["Bread", "Curry", "Apple pie", "Dal"]);
  assert.deepEqual(sorted("cooked"), ["Bread", "Dal", "Apple pie", "Curry"]);
});

test("a literal greater-than sign survives a title-only edit", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Dinners" });
  const text = "1 l milk (>3% fat)";
  const id = createRecipe(store, book, { fields: { title: "Milk" }, ingredients: [{ text, heading: false }], steps: [], tags: [] });
  const before = readRecipe(store, id)!;
  updateRecipe(store, before, { fields: { title: "New title" }, ingredients: parseIngredientLines(toText(before.ingredients)), steps: [], tags: [] });
  const line = readRecipe(store, id)!.ingredients[0]!;
  assert.deepEqual([line.text, line.preparation], [text, ""]);
});

test("a category assigned to the full ingredient line follows it to shopping", async () => {
  const store = await newStore();
  const list = store.createRoot("list", { name: "Groceries" });
  const scope = store.createRoot("tastes", { name: "Only me" });
  store.create("ingredientCategory", scope, { name: "300 g flour", category: "other", at: 1 });
  assert.equal(chosenCategory(store, list, "flour"), list + "-c-other");
  store.create("ingredientCategory", scope, { name: "flour", category: "baking", at: 2 });
  assert.equal(chosenCategory(store, list, "flour"), list + "-c-baking");
});

test("literal comparisons and backslashes round-trip separately from preparation", () => {
  const text = "1 l milk > 3% fat, path C:\\kitchen \\> 1";
  const line = { text, heading: false, preparation: "in pieces > 2 cm" };
  assert.deepEqual(parseIngredientLines(toText([line])), [line]);
  assert.deepEqual(parseIngredientLines("1 l milk (>3% fat)"), lines("1 l milk (>3% fat)"));
  assert.deepEqual(parseIngredientLines("1 l milk (fat > 3%)"), lines("1 l milk (fat > 3%)"));
  assert.deepEqual(parseIngredientLines("1 l milk > 3% fat"), lines("1 l milk > 3% fat"));
  assert.deepEqual(parseIngredientLines("1 l milk > cold", "import"), lines("1 l milk > cold"));
  assert.deepEqual(toText(lines("Cook > 10 minutes"), "steps"), "Cook > 10 minutes");
});

test("tag counts and filters combine alternate spellings once per recipe", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Dinners" });
  const a = createRecipe(store, book, { ...stew, tags: ["Quick"] });
  store.create("recipeTag", book, { recipe: a, name: "quick" });
  const b = createRecipe(store, book, { ...stew, tags: ["QUICK"] });
  const { uses, tagsOf } = tagUsage(store, book);
  assert.deepEqual([...uses.values()], [{ name: "Quick", count: 2 }]);
  assert.deepEqual([...tagsOf.get(a)!], ["quick"]);
  assert.ok(tagsOf.get(b)?.has("quick"));
});
