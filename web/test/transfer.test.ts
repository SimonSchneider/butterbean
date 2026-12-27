import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, addShop, categories, chooseCategory, chooseShops, chosenCategory, moveCategory, recipesByItem, shops, shopsOf } from "../src/lists.ts";
import { Photos } from "../src/photos/photos.ts";
import { PhotoStorage } from "../src/photos/storage.ts";
import { addMeal, enqueue, isQueued, lastCooked, mealsToShop, swipeId } from "../src/plan.ts";
import { addAtHome, staples } from "../src/recipes/home.ts";
import { savePrice } from "../src/recipes/cost.ts";
import { createRecipe, rate, ratings, readRecipe, removeRecipe } from "../src/recipes/recipes.ts";
import { linkSubrecipe, subrecipesOf } from "../src/recipes/subrecipes.ts";
import { rules, saveRule } from "../src/recipes/rules.ts";
import { answer, isLeftOut, leaveOut } from "../src/suggest.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";
import { HttpError } from "../src/sync/syncer.ts";
import { exportFile, importFile, NotAnExport, previewReplacement, readExport, ReplacementChanged, transferable } from "../src/transfer.ts";

let users = 0;

async function device() {
  const user = `transfer-user-${++users}`;
  const store = await Store.open(user, await Storage.open(user));
  const sent = new Map<string, string>();
  const transport = {
    getPhoto: async () => Promise.reject(new HttpError(404, "not found")),
    putPhoto: async (id: string, photo: Blob) => void sent.set(id, await photo.text()),
    importPhoto: async () => Promise.reject(new HttpError(422, "no photo")),
  };
  const photos = new Photos(store, await PhotoStorage.open(user), transport, async (p) => p);
  return { user, store, photos, sent };
}

/** A household that uses a bit of everything. */
async function household() {
  const d = await device();
  const { store, photos, user } = d;
  const home = store.createRoot("household", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" }, home);
  const [coop, lidl] = [addShop(store, list, "Coop"), addShop(store, list, "Lidl")];
  addItem(store, list, { name: "Oat Milk", quantity: "2" });
  chooseShops(store, list, "Oat Milk", [lidl]);
  chooseCategory(store, list, "Oat Milk", categories(store, list)[3]!.id);
  moveCategory(store, list, 5, 0, coop);

  const book = store.createRoot("book", { name: "Weekdays" }, home);
  const photo = await photos.add(new Blob(["stew"], { type: "image/jpeg" }));
  const recipe = (title: string, fields = {}) =>
    createRecipe(store, book, { fields: { title, ...fields }, ingredients: [{ text: "2 dl beans", heading: false }], steps: [{ text: "Cook.", heading: false }], tags: ["easy"] });
  const [stew, soup] = [recipe("Stew", { photo, servings: 4 }), recipe("Soup", { photo: "lost-photo" })];
  linkSubrecipe(store, store.get("recipe", stew)!, store.get("recipe", soup)!);
  rate(store, { id: stew, scope: book }, user, 5);
  rate(store, { id: stew, scope: book }, "someone-else", 2);
  savePrice(store, book, { name: "beans", kronor: 10, quantity: 500, unit: "g" });

  const ingredient = store.all("ingredient", book).find((i) => i.recipe === stew)!.id;
  addItem(store, list, { name: "Beans" }, { source: stew, ingredient, recipe: store.get("recipe", stew)! });

  const plan = store.createRoot("plan", { name: "Meals" }, home);
  addMeal(store, plan, "2020-01-01", { recipe: store.get("recipe", stew)! });
  addMeal(store, plan, "2999-01-01", { recipe: store.get("recipe", stew)! });
  enqueue(store, plan, store.get("recipe", soup)!);
  answer(store, plan, store.get("recipe", stew)!, false);
  store.put("swipe", swipeId(plan, "someone-else", stew), plan, { recipe: stew, user: "someone-else", no: 1 });
  leaveOut(store, plan, { book }, true);
  leaveOut(store, plan, { tag: "easy" }, true);
  saveRule(store, home, { ingredient: "cilantro", replacement: "" });
  saveRule(store, "", { ingredient: "onion", replacement: "leek" });
  addAtHome(store, home, ["flour"], true);
  addAtHome(store, "", ["cumin"], true);
  return { ...d, home, list, book, plan, photo };
}

const everything = (store: Store) => transferable(store).map((r) => r.id);

test("a whole household is the same on the other server, under new ids", async () => {
  const from = await household();
  const { file, missing } = await exportFile(from.store, from.photos, everything(from.store));
  assert.equal(missing, 1);
  const to = await device();
  const { store } = to;
  const ids = await importFile(store, to.photos, await readExport(file), everything(from.store));
  const [home, list, book, plan] = [from.home, from.list, from.book, from.plan].map((id) => ids.get(id)!) as [string, string, string, string];
  assert.deepEqual([home, list, book, plan].map((id) => store.scope(id)?.households), [[], [home], [home], [home]]);

  const [coop, lidl] = shops(store, list);
  assert.deepEqual([coop!.name, lidl!.name], ["Coop", "Lidl"]);
  assert.deepEqual(shopsOf(store, list, "oat milk").map((s) => s.name), ["Lidl"]);
  assert.equal(chosenCategory(store, list, "Oat Milk"), categories(store, list)[3]!.id);
  const order = (s: Store, l: string, shop: string) => categories(s, l, shop).map((c) => c.name);
  assert.deepEqual(order(store, list, coop!.id), order(from.store, from.list, shops(from.store, from.list)[0]!.id));
  assert.notDeepEqual(order(store, list, coop!.id), order(store, list, lidl!.id));

  const [stew, soup] = ["Stew", "Soup"].map((t) => store.all("recipe", book).find((r) => r.title === t)!);
  const full = readRecipe(store, stew!.id)!;
  assert.deepEqual([full.ingredients[0]!.text, full.steps[0]!.text, full.tags[0]!.name], ["2 dl beans", "Cook.", "easy"]);
  assert.deepEqual(ratings(store).get(stew!.id), { average: 3.5, count: 2 });
  assert.equal(store.get("rating", `${stew!.id}-${to.user}`)?.stars, 5);
  assert.equal(store.all("price", book)[0]!.kronor, 10);
  assert.deepEqual([...recipesByItem(store, list).values()].map((r) => r.map((f) => f.recipe?.id)), [[stew!.id]]);

  assert.deepEqual(subrecipesOf(store, stew!).map((s) => s.uses), [soup!.id]);

  assert.equal(lastCooked(store).get(stew!.id), "2020-01-01");
  assert.equal(mealsToShop(store, plan, ["2999-01-01"]).length, 1);
  assert.ok(isQueued(store, plan, soup!.id));
  assert.ok(isLeftOut(store, plan, { book }) && isLeftOut(store, plan, { tag: "easy" }));
  assert.deepEqual(store.all("swipe").map((s) => [s.id, s.no]), [[swipeId(plan, to.user, stew!.id), 1]]);
  assert.deepEqual(rules(store).map((r) => r.ingredient), ["onion", "cilantro"]);

  // Nothing refers to the other server's ids, except for a photo, which never changes.
  const old = new Set(["household", "list", "book", "plan", "tastes", "recipe", "shop", "product", "ingredient"].flatMap((t) => from.store.all(t as "recipe").map((r) => r.id)));
  for (const type of ["listItem", "itemRecipe", "itemPart", "aisle", "productShop", "product", "rating", "subrecipe", "meal", "queued", "swipe", "leftOut", "ingredientRule", "ingredientCategory"] as const)
    for (const row of store.all(type)) for (const value of Object.values(row)) assert.ok(![...old].some((id) => String(value).startsWith(id)), `${type}: ${value}`);

  await to.photos.sync();
  assert.deepEqual([...to.sent], [[from.photo, "stew"]]);
});

test("a household can be added to one that's there, whose rules stay", async () => {
  const from = await household();
  const { file } = await exportFile(from.store, from.photos, everything(from.store));
  const { store, photos } = await device();
  const mine = store.createRoot("household", { name: "Ours" });
  saveRule(store, mine, { ingredient: "cilantro", replacement: "parsley" });
  saveRule(store, "", { ingredient: "milk", replacement: "" });
  const ids = await importFile(store, photos, await readExport(file), everything(from.store), { into: { [from.home]: mine } });
  assert.deepEqual(store.all("household").map((h) => h.name), ["Ours"]);
  assert.deepEqual(store.scope(ids.get(from.book)!)?.households, [mine]);
  assert.equal(store.all("tastes").length, 1);
  assert.deepEqual(rules(store).map((r) => r.ingredient + r.replacement), ["milk", "onionleek", "cilantroparsley"]);
  assert.deepEqual(staples(store).map((h) => [h.name, h.scope === mine]), [["cumin", false], ["flour", true]]);
});

test("only what's chosen is exported and imported", async () => {
  const from = await household();
  const some = await exportFile(from.store, from.photos, [from.list, from.plan]);
  assert.equal(some.missing, 0);
  const contents = await readExport(some.file);
  assert.deepEqual(contents.households, {}); // it isn't in the file
  assert.equal(contents.photos.length, 0);
  const { store, photos } = await device();
  await importFile(store, photos, contents, [from.plan]);
  assert.deepEqual(transferable(store).map((r) => r.name), ["Meals"]);
  // The recipes aren't here, but it still says what there was to eat.
  assert.equal(store.all("meal")[0]!.title, "Stew");
});

test("importing twice makes two copies, also for whoever made the export", async () => {
  const { store, photos, ...from } = await household();
  const contents = await readExport((await exportFile(store, photos, [from.book])).file);
  await importFile(store, photos, contents, [from.book]);
  await importFile(store, photos, contents, [from.book]);
  assert.equal(store.all("recipe").length, 6);
  assert.equal(store.all("recipe", from.book).length, 2);
});

test("a file that isn't whole, or no export at all, is refused", async () => {
  const from = await household();
  const { file } = await exportFile(from.store, from.photos, everything(from.store));
  for (const wrong of [new Blob([]), new Blob(["hello"]), file.slice(0, 100), file.slice(0, file.size - 1), new Blob([file, "x"])]) {
    await assert.rejects(readExport(wrong), NotAnExport);
  }
});

test("what this version doesn't know is left out", async () => {
  const json = JSON.stringify({
    user: "someone",
    households: {},
    photos: [],
    entities: [
      { id: "list-0001", type: "list", scope: "list-0001", fields: { name: "Food", colour: "red" } },
      { id: "robot-0001", type: "robot", scope: "list-0001", fields: {} },
    ],
  });
  const { entities } = await readExport(new Blob([`Butterbean export 1 ${json.length}\n${json}`]));
  assert.deepEqual(entities, [{ id: "list-0001", type: "list", scope: "list-0001", fields: { name: "Food" } }]);
});

/** All that's there, to compare. */
const contents = (store: Store) =>
  (["household", "list", "listItem", "itemRecipe", "itemPart", "shop", "category", "aisle", "product", "productShop", "book", "recipe", "ingredient", "step", "subrecipe", "recipeTag", "price", "plan", "meal", "queued", "leftOut", "tastes", "ingredientRule", "atHome", "ingredientCategory", "rating", "swipe"] as const)
    .flatMap((type) => store.all(type) as { id: string }[])
    .sort((a, b) => (a.id < b.id ? -1 : 1));

test("replacing with an unchanged file changes nothing", async () => {
  const { store, photos } = await household();
  const before = contents(store);
  const file = await readExport((await exportFile(store, photos, everything(store))).file);
  const replace = previewReplacement(store, file, everything(store));
  assert.deepEqual([replace.removed, replace.changedRecipes, replace.changedOthers], [[], 0, 0]);
  const edits = store.unsyncedCount;
  await importFile(store, photos, file, everything(store), { replace });
  assert.equal(store.unsyncedCount, edits);
  assert.deepEqual(contents(store), before);
});

test("replacing takes back what changed since the export, except ratings and answers", async () => {
  const { store, photos, user, book, list, home } = await household();
  const before = contents(store).filter((e) => !["rating", "swipe"].includes((e as unknown as { type: string }).type));
  const file = await readExport((await exportFile(store, photos, everything(store))).file);
  const [stew, soup] = ["Stew", "Soup"].map((t) => store.all("recipe").find((r) => r.title === t)!);

  store.update(stew!, { title: "Better stew", notes: "New" });
  store.remove(readRecipe(store, stew!.id)!.ingredients[0]!);
  store.create("step", book, { recipe: stew!.id, position: 9, text: "Eat." });
  removeRecipe(store, soup!);
  const ramen = createRecipe(store, book, { fields: { title: "Ramen" }, ingredients: [{ text: "noodles", heading: false }], steps: [], tags: [] });
  rate(store, { id: ramen, scope: book }, user, 3);
  rate(store, { id: stew!.id, scope: book }, user, 1);
  rate(store, { id: stew!.id, scope: book }, "third-person", 4);
  addItem(store, list, { name: "Candles" });
  store.update(store.get("household", home)!, { name: "Castle" });
  const other = store.createRoot("list", { name: "Mine" });

  const roots = everything(store).filter((id) => id !== other);
  const replace = previewReplacement(store, file, roots);
  const { removed, changedRecipes, changedOthers } = replace;
  assert.deepEqual(removed.map((r) => r.type).sort(), ["ingredient", "listItem", "rating", "recipe", "step"]);
  assert.deepEqual([changedRecipes, changedOthers], [1, 1]);

  await importFile(store, photos, file, roots, { replace });
  const after = contents(store).filter((e) => e.id !== other && !["rating", "swipe"].includes((e as unknown as { type: string }).type));
  assert.deepEqual(after, before);
  const stars = Object.fromEntries(store.all("rating", book).map((r) => [r.user, r.stars]));
  assert.deepEqual(stars, { [user]: 1, "someone-else": 2, "third-person": 4 });
  assert.equal(store.all("swipe").length, 2);
  assert.ok(store.get("list", other)); // what isn't in the file stays
});

test("when replacing, what was deleted comes back as a copy that the rest refers to", async () => {
  const { store, photos, book, plan, home } = await household();
  const roots = everything(store);
  const file = await readExport((await exportFile(store, photos, roots)).file);
  store.remove(store.get("book", book)!);
  const ids = await importFile(store, photos, file, roots, { replace: previewReplacement(store, file, roots) });
  const copy = ids.get(book)!;
  assert.notEqual(copy, book);
  assert.deepEqual(store.scope(copy)?.households, [home]);
  const recipes = new Set(store.all("recipe", copy).map((r) => r.id));
  assert.ok(store.all("meal", plan).every((m) => recipes.has(m.recipe!)));
  const soup = store.all("recipe").find((r) => r.title === "Soup")!;
  assert.equal(store.all("queued", plan).length, 1);
  assert.ok(isQueued(store, plan, soup.id));
  assert.ok(isLeftOut(store, plan, { book: copy }));
});

test("someone else in the household can replace it, and ratings stay with who gave them", async () => {
  const { store, photos, user, book } = await household();
  const file = await readExport((await exportFile(store, photos, [book])).file);
  const theirs = { ...file, user: "someone-else" };
  await importFile(store, photos, theirs, [book], { replace: previewReplacement(store, theirs, [book]) });
  assert.deepEqual(store.all("rating").map((r) => r.user).sort(), ["someone-else", user].sort());
});

test("adding a copy into the same household preserves its rules and mine", async () => {
  const { store, photos, home } = await household();
  const roots = [home, store.all("tastes")[0]!.id];
  const file = await readExport((await exportFile(store, photos, roots)).file);
  saveRule(store, home, { ingredient: "milk", replacement: "" });
  saveRule(store, home, { ingredient: "cilantro", replacement: "parsley" });
  saveRule(store, "", { ingredient: "garlic", replacement: "" });
  addAtHome(store, home, ["eggs"], true);
  addAtHome(store, "", ["rice"], true);
  const before = contents(store);
  const edits = store.unsyncedCount;
  await importFile(store, photos, file, roots, { into: { [home]: home } });
  assert.equal(store.unsyncedCount, edits);
  assert.deepEqual(contents(store), before);

  // The missing rule comes back with the original empty replacement.
  const changed = rules(store).find((r) => r.ingredient === "cilantro")!;
  store.remove(changed);
  await importFile(store, photos, file, roots, { into: { [home]: home } });
  assert.equal(store.get("ingredientRule", changed.id)?.replacement, "");
});

test("a replacement preview doesn't authorize removing a later addition", async () => {
  const { store, photos } = await device();
  const list = store.createRoot("list", { name: "Food" });
  const file = await readExport((await exportFile(store, photos, [list])).file);
  const replace = previewReplacement(store, file, [list]);
  assert.deepEqual(replace.removed, []);
  const { id } = addItem(store, list, { name: "Milk" });
  const edits = store.unsyncedCount;
  await assert.rejects(importFile(store, photos, file, [list], { replace }), ReplacementChanged);
  assert.equal(store.get("listItem", id)?.name, "Milk");
  assert.equal(store.unsyncedCount, edits);

  const updated = previewReplacement(store, file, [list]);
  assert.deepEqual(updated.removed.map((row) => row.id), [id]);
  const other = store.createRoot("list", { name: "Elsewhere" });
  addItem(store, other, { name: "Eggs" });
  await importFile(store, photos, file, [list], { replace: updated });
  assert.equal(store.get("listItem", id), undefined);
  assert.equal(store.all("listItem", other)[0]?.name, "Eggs");
});

test("a replacement rechecks fields after the photos, even if the counts stay the same", async () => {
  const { store, photos, list, book } = await household();
  const file = await readExport((await exportFile(store, photos, [list, book])).file);
  const { id } = addItem(store, list, { name: "Milk" });
  store.remove(store.get("book", book)!);
  const replace = previewReplacement(store, file, [list, book]);
  const whileRestoring = {
    restore: async () => store.update(store.get("listItem", id)!, { note: "Organic" }),
  };
  await assert.rejects(importFile(store, whileRestoring, file, [list, book], { replace }), ReplacementChanged);
  assert.equal(store.get("listItem", id)?.note, "Organic");
  assert.equal(store.all("book").length, 0);
});

test("a replacement only authorizes the reviewed file and selection", async () => {
  const { store, photos, book, list } = await household();
  const file = await readExport((await exportFile(store, photos, [book, list])).file);
  const replace = previewReplacement(store, file, [book]);
  await assert.rejects(importFile(store, photos, file, [book, list], { replace }), ReplacementChanged);
  await assert.rejects(importFile(store, photos, { ...file, entities: [] }, [book], { replace }), ReplacementChanged);
});

test("reviving a deleted row restores values that were default at export", async () => {
  const { store, photos } = await device();
  const list = store.createRoot("list", { name: "Food" });
  const book = store.createRoot("book", { name: "Dinners" });
  const id = createRecipe(store, book, { fields: { title: "Pie" }, ingredients: [{ text: "1 egg", heading: false }], steps: [], tags: [] });
  const item = addItem(store, list, { name: "Milk" }).id;
  const file = await readExport((await exportFile(store, photos, [book, list])).file);
  store.update(store.get("recipe", id)!, { notes: "Later", cookMinutes: 90 });
  store.update(store.get("listItem", item)!, { checked: true });
  removeRecipe(store, store.get("recipe", id)!);
  store.remove(store.get("listItem", item)!);
  await importFile(store, photos, file, [book, list], { replace: previewReplacement(store, file, [book, list]) });
  const revived = store.get("recipe", id)!;
  assert.deepEqual([revived.notes, revived.cookMinutes, store.get("listItem", item)!.checked], ["", null, false]);
});
