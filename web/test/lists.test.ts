import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { guessCategory } from "../src/guess.ts";
import * as lists from "../src/lists.ts";
import { createRecipe, moveRecipe } from "../src/recipes/recipes.ts";
import { addToList } from "../src/recipes/shopping.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;

async function newList() {
  const user = `lists-${++users}`;
  const store = await Store.open(user, await Storage.open(user));
  return { store, list: store.createRoot("list", { name: "Groceries" }) };
}

test("categories are guessed in Swedish and English", () => {
  const expected = {
    Mjölk: "dairy", Havremjölk: "dairy", "Mjölk ekologisk": "dairy", Kokosmjölk: "pantry", mjölkchoklad: "snacks", "chocolate milk": "dairy",
    Ägg: "dairy", Eggs: "dairy", "Rye bread": "bakery", Rågbröd: "bakery", Knäckebröd: "pantry", Rödlök: "produce", Tomater: "produce",
    Tomatoes: "produce", Körsbärstomater: "produce", "krossade tomater": "pantry", "Chopped tomatoes": "pantry", Gurkor: "produce",
    "Butter beans": "pantry", Kycklingfilé: "meat", "Frozen peas": "frozen", "Frysta hallon": "frozen", Vetemjöl: "baking", "Black pepper": "baking",
    Potatis: "produce", Prästost: "dairy", Juice: "drinks", Öl: "drinks", Toalettpapper: "cleaning", Blöjor: "baby", Kattmat: "pets",
    "Tonfisk i vatten": "pantry", "Yoghurt jordgubb": "dairy", "Chips onion": "snacks", "Torkad timjan": "baking", "Färsk timjan": "produce",
    "Torkade aprikoser": "snacks", "Inlagd rödlök": "pantry", Klementiner: "produce", Fusilli: "pantry", "Färsk tagliatelle": "dairy", Gorgonzola: "dairy",
    Pannkaksmix: "pantry", Vitvin: "drinks", Diskborste: "cleaning", Näsdukar: "care", Sesamfrön: "baking", Kolja: "meat", "Flax seeds": "baking",
    "saft av 1 citron": "produce", Chokladknappar: "snacks", "Tvättmedel color": "cleaning", Hundfoder: "pets", Fläsklägg: "meat",
    Shampoo: "care", Strawberries: "produce", Popcorn: "snacks", Foil: "cleaning", "Peanut butter": "pantry", Vitlök: "produce", "Kaffe": "drinks",
  };
  for (const [name, category] of Object.entries(expected)) assert.equal(guessCategory(name), category, name);
  for (const name of ["", "Nails", "12", "Present till mamma"]) assert.equal(guessCategory(name), undefined, name);
});

test("quantities are split off and added up", () => {
  assert.deepEqual(lists.parseItem(" 500 g flour"), { name: "flour", quantity: "500 g" });
  assert.deepEqual(lists.parseItem("2x milk"), { name: "milk", quantity: "2" });
  assert.deepEqual(lists.parseItem("2 lemons"), { name: "lemons", quantity: "2" });
  assert.deepEqual(lists.parseItem("1,5 dl grädde"), { name: "grädde", quantity: "1,5 dl" });
  assert.deepEqual(lists.parseItem("3% milk"), { name: "3% milk", quantity: "" });
  assert.deepEqual(lists.parseItem("7up"), { name: "7up", quantity: "" });
  assert.equal(lists.addQuantities("2", "3"), "5");
  assert.equal(lists.addQuantities("1,5 dl", "1 dl"), "2,5 dl");
  assert.equal(lists.addQuantities("2", "500 g"), "2 + 500 g");
  assert.equal(lists.addQuantities("2 + 500 g", "250 g"), "2 + 750 g");
  assert.equal(lists.addQuantities("", "2"), "2");
  assert.equal(lists.addQuantities("a few", "1/2"), "a few + 1/2");
});

test("adding something twice doesn't duplicate it", async () => {
  const { store, list } = await newList();
  const { id } = lists.addItem(store, list, { name: "Milk", quantity: "1 l" });
  assert.deepEqual(lists.addItem(store, list, { name: " milk", quantity: "2 l", note: "for pancakes" }), { id, name: "Milk", result: "combined" });
  assert.equal(lists.addItem(store, list, { name: "Milk" }).result, "unchanged");
  assert.equal(store.get("listItem", id)!.quantity, "3 l");
  store.update(store.get("listItem", id)!, { checked: true });
  assert.deepEqual(lists.addItem(store, list, { name: "Milk" }), { id, name: "Milk", result: "added" });
  const [milk, ...others] = lists.items(store, list);
  assert.deepEqual([milk!.checked, milk!.quantity, milk!.note, others.length], [false, "", "", 0]);
});

test("a list remembers what it learned about a name", async () => {
  const { store, list } = await newList();
  const coop = lists.addShop(store, list, "Coop Forum");
  const lidl = lists.addShop(store, list, "Lidl");
  const drinks = lists.categories(store, list).find((c) => c.name === "Drinks")!.id;
  const { id } = lists.addItem(store, list, { name: "Oat milk" });
  lists.chooseCategory(store, list, "Oat milk", drinks);
  lists.chooseShops(store, list, "Oat milk", [coop, lidl]);
  lists.chooseShops(store, list, "Oat milk", [lidl]);
  const found = (text: string) => lists.suggestions(store, list, text).map((s) => [s.name, ...s.shops.map((at) => at.name)].join(" at "));
  store.update(store.get("listItem", id)!, { checked: true });
  lists.removeItems(store, lists.items(store, list));

  assert.deepEqual(found("mil"), ["Oat milk", "Oat milk at Lidl"]);
  assert.deepEqual(found("oat milk"), ["Oat milk at Lidl"]); // the text itself needs no suggestion
  lists.addItem(store, list, { name: "oat  MILK" });
  assert.deepEqual(found("mil"), ["Oat milk at Lidl"]);
  lists.addItem(store, list, { name: "oat milk", shops: [lidl] });
  assert.deepEqual(found("mil"), []);
  assert.equal(lists.chosenCategory(store, list, "oat  MILK"), drinks);
  assert.deepEqual(lists.shopsOf(store, list, "oat milk").map((s) => s.name), ["Lidl"]);
  lists.chooseShops(store, list, "oat milk", [coop]);
  assert.deepEqual(lists.shopsOf(store, list, "oat milk").map((s) => s.name), ["Coop Forum"]);
  store.remove(store.get("shop", coop)!);
  assert.deepEqual(lists.shopsOf(store, list, "oat milk"), []);
});

test("shops know their chain", () => {
  assert.equal(lists.chainOf("Hemköp"), "hemkop");
  assert.equal(lists.chainOf("hemkop city"), "hemkop");
  assert.equal(lists.chainOf("ICA Maxi"), "ica");
  assert.equal(lists.chainOf("Coopers Hardware"), "");
});

test("categories can be renamed, removed, added and ordered per shop", async () => {
  const { store, list } = await newList();
  const names = (shop?: string) => lists.categories(store, list, shop).map((c) => c.name);
  const before = names();
  const [first] = lists.categories(store, list);
  lists.updateCategory(store, list, first!.id, { name: "Greens" });
  lists.addCategory(store, list, "Garden");
  assert.deepEqual(names(), ["Greens", ...before.slice(1), "Garden"]);

  const shop = lists.addShop(store, list, "Hemköp");
  lists.moveCategory(store, list, before.length, 0, shop);
  assert.equal(names(shop)[0], "Garden");
  assert.equal(names()[0], "Greens");
  lists.moveCategory(store, list, 2, 0);
  assert.equal(names()[0], before[2]);

  lists.updateCategory(store, list, first!.id, { hidden: true });
  assert.ok(!names().includes("Greens"));
  lists.addCategory(store, list, "greens");
  assert.ok(names().includes("Greens"));
});

test("moving works in every direction, however often", () => {
  let rows = ["a", "b", "c", "d"].map((id, position) => ({ id, position }));
  const apply = (from: number, to: number) => {
    const want = rows.map((r) => r.id);
    want.splice(to, 0, ...want.splice(from, 1));
    const changed = new Map(lists.move(rows, from, to).map((r) => [r.id, r.position]));
    rows = rows.map((r) => ({ id: r.id, position: changed.get(r.id) ?? r.position })).sort((x, y) => x.position - y.position);
    assert.deepEqual(rows.map((r) => r.id), want);
  };
  for (let from = 0; from < 4; from++) for (let to = 0; to < 4; to++) apply(from, to);
  for (let i = 0; i < 200; i++) apply(3, 1);
});

test("items keep the order they were added in", async () => {
  const { store, list } = await newList();
  const names = Array.from({ length: 50 }, (_, i) => `Item ${i}`);
  for (const name of names) lists.addItem(store, list, { name });
  assert.deepEqual(lists.items(store, list).map((i) => i.name), names);
});

test("other names for the same thing share a line", async () => {
  const { store, list } = await newList();
  const add = (name: string, quantity = "") => lists.addItem(store, list, { name, quantity });
  const lines = () => lists.items(store, list).map((i) => [i.name, i.quantity].join(" ").trim());
  add("potatisar", "2");
  add("stora potatisar", "3");
  assert.deepEqual(lines(), ["potatisar 5"]);
  assert.deepEqual([add("fast potatis", "1 kg").name, lines()], ["fast potatis", ["fast potatis 5 + 1 kg"]]); // now it matters which
  add("mjölig potatis", "500 g");
  add("potatis", "1");
  add("sötpotatis");
  assert.deepEqual(lines(), ["fast potatis 6 + 1 kg", "mjölig potatis 500 g", "sötpotatis"]);
  add("King Edward potatis");
  assert.equal(lines().length, 4);
});

test("what's bought comes back under the new name only if it's the same", async () => {
  const { store, list } = await newList();
  const { id } = lists.addItem(store, list, { name: "gul lök" });
  store.update(store.get("listItem", id)!, { checked: true });
  assert.notEqual(lists.addItem(store, list, { name: "lök" }).id, id);
  assert.equal(lists.addItem(store, list, { name: "rödlök" }).result, "added");
  assert.deepEqual(lists.items(store, list).map((i) => [i.name, i.checked]), [["gul lök", true], ["lök", false], ["rödlök", false]]);
});

test("choices are kept for every name of a thing", async () => {
  const { store, list } = await newList();
  const [coop, lidl] = [lists.addShop(store, list, "Coop"), lists.addShop(store, list, "Lidl")];
  const [produce, , dairy] = lists.categories(store, list).map((c) => c.id);
  const about = (name: string) => [lists.chosenCategory(store, list, name), lists.shopsOf(store, list, name).map((s) => s.id)];
  lists.chooseCategory(store, list, "potatisar", dairy);
  lists.chooseShops(store, list, "potatisar", [coop]);
  assert.deepEqual(about("Potatis"), [dairy, [coop]]);
  lists.chooseCategory(store, list, "potatis", produce);
  lists.chooseShops(store, list, "potatis", [lidl]);
  assert.deepEqual([about("potatisar"), about("stora potatisar")], [[produce, [lidl]], [produce, [lidl]]]);
  lists.chooseShops(store, list, "potatis", []);
  assert.deepEqual(about("potatisar"), [produce, []]);

  lists.chooseShops(store, list, "potatis", [coop]);
  lists.addItem(store, list, { name: "potatis", shops: [coop] });
  lists.addItem(store, list, { name: "fast potatis", shops: [coop] });
  assert.deepEqual(about("fast potatis"), [produce, [coop]]); // the line keeps its place
  assert.equal(lists.items(store, list).length, 1);
});

test("something for one store is another line than the same for any store", async () => {
  const { store, list } = await newList();
  const [coop, lidl] = [lists.addShop(store, list, "Coop"), lists.addShop(store, list, "Lidl")];
  const lines = () => lists.items(store, list).map((i) => [i.name, i.quantity, ...lists.itemShops(store, i).map((s) => s.name)].filter(Boolean).join(" "));
  store.create("listItem", list, { name: "Potatis" }); // as older versions of the app did
  lists.addItem(store, list, { name: "Potatis", shops: [coop] });
  assert.deepEqual(lines(), ["Potatis", "Potatis Coop"]);
  lists.addItem(store, list, { name: "potatis", quantity: "2" });
  assert.deepEqual(lines(), ["Potatis 2", "Potatis Coop"]);
  // Another store's offer moves the one that's for a store.
  assert.deepEqual(lists.addItem(store, list, { name: "fast potatis", shops: [lidl] }).name, "fast potatis");
  assert.deepEqual(lines(), ["Potatis 2", "fast potatis Lidl"]);

  // What was bought comes back as it's wanted now.
  for (const i of lists.items(store, list)) store.update(i, { checked: true });
  lists.addItem(store, list, { name: "fast potatis" });
  assert.deepEqual(lines(), ["Potatis 2", "fast potatis"]);
});

test("people say what a name is the same as", async () => {
  const { store, list } = await newList();
  lists.addItem(store, list, { name: "mjölig potatis", quantity: "1 kg" });
  const { id } = lists.addItem(store, list, { name: "King Edward", quantity: "500 g" });
  lists.chooseSameAs(store, list, "King Edward", "mjölig potatis");
  const combined = lists.combine(store, store.get("listItem", id)!)!;
  const lines = () => lists.items(store, list).map((i) => `${i.name} ${i.quantity}`);
  assert.deepEqual([combined.name, lines()], ["mjölig potatis", ["mjölig potatis 1 kg + 500 g"]]);
  combined.undo();
  assert.deepEqual(lines(), ["mjölig potatis 1 kg", "King Edward 500 g"]);
  assert.equal(lists.meaning(store, "stora king edward"), "mjölig potatis");
  assert.equal(lists.combine(store, lists.items(store, list)[0]!)?.name, "King Edward");

  lists.chooseSameAs(store, list, "mjölig potatis", "King Edward"); // in a circle
  assert.ok(lists.meaning(store, "King Edward"));
  lists.chooseSameAs(store, list, "king edward", "");
  assert.equal(lists.meaning(store, "King Edward", list), "King Edward");
});

const categoryId = (store: Store, list: string, name: string) => lists.categories(store, list).find((c) => c.name === name)!.id;
const shownUnder = (store: Store, list: string, name: string) => lists.categories(store, list).find((c) => c.id === lists.categoryOf(store, list, name))?.name ?? "Other";

test("an ingredient has its category on all lists of the household", async () => {
  const { store, list: old } = await newList();
  lists.chooseCategory(store, old, "Honey", categoryId(store, old, "Drinks")); // before there was a household
  const home = store.createRoot("household", { name: "Home" });
  const [weekly, party] = [store.createRoot("list", { name: "Weekly" }, home), store.createRoot("list", { name: "Party" }, home)];
  assert.equal(shownUnder(store, party, "honung"), "Drinks"); // better than a guess

  lists.chooseCategory(store, weekly, "Tomater", categoryId(store, weekly, "Pantry"));
  assert.deepEqual([weekly, party, old].map((l) => shownUnder(store, l, "stora tomater")), ["Pantry", "Pantry", "Pantry"]);
  assert.equal(shownUnder(store, party, "kvisttomat"), "Pantry"); // a kind of it
  lists.chooseCategory(store, party, "kvisttomat", categoryId(store, party, "Snacks & sweets"));
  assert.deepEqual([shownUnder(store, weekly, "kvisttomat"), shownUnder(store, weekly, "tomat")], ["Snacks & sweets", "Pantry"]);

  // The latest choice goes, whichever list it's made on.
  lists.chooseCategory(store, party, "tomat", lists.otherCategory(party));
  assert.deepEqual([shownUnder(store, weekly, "tomat"), shownUnder(store, old, "tomat")], ["Other", "Other"]);
  lists.chooseCategory(store, weekly, "tomat", undefined);
  assert.deepEqual([shownUnder(store, weekly, "tomat"), shownUnder(store, party, "tomat")], ["Fruit & veg", "Fruit & veg"]);
});

test("a category that people added goes for lists that have one of that name", async () => {
  const { store } = await newList();
  const home = store.createRoot("household", { name: "Home" });
  const [a, b] = [store.createRoot("list", { name: "A" }, home), store.createRoot("list", { name: "B" }, home)];
  const garden = lists.addCategory(store, a, "Garden");
  lists.chooseCategory(store, a, "Basil", garden);
  assert.deepEqual([shownUnder(store, a, "basilika"), shownUnder(store, b, "basilika")], ["Garden", "Fruit & veg"]);
  lists.addCategory(store, b, "garden");
  assert.equal(shownUnder(store, b, "basilika"), "garden");
  lists.updateCategory(store, a, garden, { name: "Balcony" });
  assert.equal(shownUnder(store, a, "basilika"), "Balcony");
});

test("a household doesn't hear what's on a private list", async () => {
  const { store, list } = await newList();
  const home = store.createRoot("household", { name: "Home" });
  const shared = store.createRoot("list", { name: "Shared" }, home);
  lists.chooseCategory(store, list, "Surprise cake", categoryId(store, list, "Frozen"));
  assert.equal(store.all("ingredientCategory", home).length, 0);
  assert.equal(shownUnder(store, shared, "surprise cake"), "Frozen"); // but the user does

  lists.chooseCategory(store, shared, "Rice", categoryId(store, shared, "Baking & spices"));
  lists.chooseCategory(store, list, "Rice", categoryId(store, list, "Snacks & sweets")); // which it knows already
  assert.equal(shownUnder(store, shared, "Rice"), "Snacks & sweets");
});

/** What each open or crossed-off item is for, such as "gul lök: Soup, Stew". */
const purposes = (store: Store, list: string) => {
  const recipes = lists.recipesByItem(store, list);
  return lists.items(store, list).map((i) => `${i.name}: ${(recipes.get(i.id) ?? []).map((r) => r.title).join(", ")}`);
};

async function withRecipes() {
  const { store, list } = await newList();
  const book = store.createRoot("book", { name: "Weekdays" });
  const recipe = (title: string, ...texts: string[]) => {
    const id = createRecipe(store, book, { fields: { title }, ingredients: texts.map((text) => ({ text, heading: false })), steps: [], tags: [] });
    return { id, shop: () => addToList(store, list, store.all("ingredient", book).filter((i) => i.recipe === id), 1, id) };
  };
  return { store, list, recipe };
}

test("items say which recipes they're for", async () => {
  const { store, list, recipe } = await withRecipes();
  const [stew, soup] = [recipe("Stew", "1 gul lök"), recipe("Soup", "2 gula lökar")];
  lists.addItem(store, list, { name: "Kaffe" });
  stew.shop();
  soup.shop();
  soup.shop(); // twice is still one recipe
  assert.deepEqual(purposes(store, list), ["Kaffe: ", "gul lök: Soup, Stew"]);

  store.update(store.get("recipe", stew.id)!, { title: "Bean stew" });
  assert.deepEqual(purposes(store, list)[1], "gul lök: Bean stew, Soup");
  const moved = moveRecipe(store, store.get("recipe", stew.id)!, store.createRoot("book", { name: "Party" }));
  const [first] = lists.recipesByItem(store, list).get(lists.items(store, list)[1]!.id)!;
  assert.equal(first!.recipe?.id, moved);
  // Without the recipe, as for those who can't see its book, the title is left.
  store.remove(store.get("recipe", soup.id)!);
  assert.deepEqual(purposes(store, list)[1], "gul lök: Bean stew, Soup");
});

test("what an item was for goes when it's bought, and comes back with undo", async () => {
  const { store, list, recipe } = await withRecipes();
  const [stew, soup] = [recipe("Stew", "1 gul lök"), recipe("Soup", "1 gul lök")];
  stew.shop();
  const undo = lists.removeItems(store, lists.items(store, list));
  assert.equal(store.all("itemRecipe", list).length, 0);
  undo();
  assert.deepEqual(purposes(store, list), ["gul lök: Stew"]);

  store.update(lists.items(store, list)[0]!, { checked: true });
  assert.deepEqual(purposes(store, list), ["gul lök: Stew"]);
  soup.shop();
  assert.deepEqual(purposes(store, list), ["gul lök: Soup"]);
});

test("combined items are for the recipes of both", async () => {
  const { store, list, recipe } = await withRecipes();
  recipe("Mash", "1 kg mjölig potatis").shop();
  recipe("Gratin", "500 g King Edward").shop();
  lists.chooseSameAs(store, list, "King Edward", "mjölig potatis");
  const { undo } = lists.combine(store, lists.items(store, list)[1]!)!;
  assert.deepEqual(purposes(store, list), ["mjölig potatis: Gratin, Mash"]);
  undo();
  assert.deepEqual(purposes(store, list), ["mjölig potatis: Mash", "King Edward: Gratin"]);
});

test("quantities are taken off again", () => {
  const cases: [from: string, taken: string, needed: string, left: string][] = [
    ["800 g", "500 g", "", "300 g"],
    ["500 g", "500 g", "", ""],
    ["2 + 500 g", "500 g", "", "2"],
    ["200 g", "300 g", "", ""],
    ["1,5 dl", "0,3 dl", "", "1,2 dl"],
    ["2 påsar", "500 g", "", "2 påsar"],
    ["a few + 2", "a few", "", "2"],
    ["", "2", "", ""],
    // Someone lowered 800 g to 600 g, and another recipe still needs 300 g.
    ["600 g", "500 g", "300 g", "300 g"],
    ["200 g", "500 g", "300 g", "200 g"],
  ];
  for (const [from, taken, needed, left] of cases) assert.equal(lists.subtractQuantities(from, taken, needed), left, `${from} - ${taken}`);
});

/** What's on the list, such as "gul lök 2: Soup, Stew". */
const contents = (store: Store, list: string) => {
  const recipes = lists.recipesByItem(store, list);
  return lists.items(store, list).map((i) => `${i.name} ${i.quantity}: ${(recipes.get(i.id) ?? []).map((r) => r.title).join(", ")}`);
};

const takeOff = (store: Store, ...sources: string[]) => lists.takeOff(store, lists.addedFor(store, sources).map((a) => a.part));

test("a recipe's ingredients can be taken off again, but not what others need", async () => {
  const { store, list, recipe } = await withRecipes();
  const [stew, soup] = [recipe("Stew", "500 g potatis", "1 purjolök"), recipe("Soup", "300 g potatis", "2 dl grädde")];
  stew.shop();
  soup.shop();
  const before = contents(store, list);
  assert.deepEqual(before, ["potatis 800 g: Soup, Stew", "purjolök 1: Stew", "grädde 2 dl: Soup"]);
  const undo = takeOff(store, stew.id);
  assert.deepEqual(contents(store, list), ["potatis 300 g: Soup", "grädde 2 dl: Soup"]);
  assert.equal(lists.addedFor(store, [stew.id]).length, 0);
  undo();
  assert.deepEqual(contents(store, list), before);
  takeOff(store, stew.id, soup.id);
  assert.deepEqual(contents(store, list), []);
  assert.equal(store.all("itemPart").length + store.all("itemRecipe").length, 0);
});

test("undoing a recipe removal preserves later quantities and notes", async () => {
  const { store, list, recipe } = await withRecipes();
  const pie = recipe("Pie", "1 egg");
  const item = lists.addItem(store, list, { name: "egg", quantity: "2" }).id;
  const current = () => store.get("listItem", item)!;
  pie.shop();
  assert.equal(current().quantity, "3");
  const undo = takeOff(store, pie.id);
  assert.equal(current().quantity, "2");
  lists.addItem(store, list, { name: "egg", quantity: "4", note: "organic" });
  assert.equal(current().quantity, "6");
  undo();
  assert.deepEqual([current().quantity, current().note], ["7", "organic"]);
});

test("undo only adds back the quantity actually removed when another recipe still needs some", async () => {
  const { store, list, recipe } = await withRecipes();
  const pie = recipe("Pie", "4 eggs");
  pie.shop();
  recipe("Pancakes", "3 eggs").shop();
  const item = lists.items(store, list)[0]!;
  store.update(item, { quantity: "5" });
  const undo = takeOff(store, pie.id);
  assert.equal(store.get("listItem", item.id)!.quantity, "3");
  lists.addItem(store, list, { name: "eggs", quantity: "1" });
  undo();
  assert.equal(store.get("listItem", item.id)!.quantity, "6");
});

test("shopping recognizes a changed product, quantity or package even when the ingredient id stays", async () => {
  const { store, list } = await newList();
  const original = { name: "Tomater", quantity: "1", note: "400 g" };
  lists.addItem(store, list, original, { source: "meal", ingredient: "line", recipe: undefined });
  lists.addItem(store, list, { name: "Tomater", quantity: "2" });
  const [added] = lists.addedFor(store, ["meal"]);
  assert.equal(added!.part.name, "Tomater");
  assert.equal(lists.stillWanted(store, added!, { ...original, name: "tomater" }), true);
  assert.equal(lists.stillWanted(store, added!, { ...original, name: "äpplen" }), false);
  assert.equal(lists.stillWanted(store, added!, { ...original, quantity: "2" }), false);
  assert.equal(lists.stillWanted(store, added!, { ...original, note: "500 g" }), false);
  // A part from an older app still has its original quantity and the item's name.
  store.update(added!.part, { name: "" });
  const [legacy] = lists.addedFor(store, ["meal"]);
  assert.equal(lists.stillWanted(store, legacy!, original), true);
  assert.equal(lists.stillWanted(store, legacy!, { ...original, name: "äpplen" }), false);
});

test("the server hears what was added and taken off, not only the new total", async () => {
  const { store, list, recipe } = await withRecipes();
  const [stew, soup] = [recipe("Stew", "500 g potatis"), recipe("Soup", "300 g potatis")];
  stew.shop();
  const edits = async (f: () => void) => {
    await store.saved();
    const sent = store.unsyncedCount;
    f();
    await store.saved();
    return store.pending().slice(sent).flatMap(({ type, was, fields, add, take }) => (type === "listItem" ? [{ was, fields, add, take }] : []));
  };
  assert.deepEqual(await edits(soup.shop), [{ was: { quantity: "500 g" }, fields: { quantity: "800 g" }, add: { quantity: "300 g" }, take: undefined }]);
  let undo = () => {};
  assert.deepEqual(await edits(() => (undo = takeOff(store, soup.id))), [{ was: { quantity: "800 g" }, fields: { quantity: "500 g" }, add: undefined, take: { quantity: "300 g" } }]);
  assert.deepEqual(await edits(undo), [{ was: { quantity: "500 g" }, fields: { quantity: "800 g" }, add: { quantity: "300 g" }, take: undefined }]);
  assert.deepEqual(contents(store, list), ["potatis 800 g: Soup, Stew"]);
});

test("what someone added or changed by hand stays", async () => {
  const { store, list, recipe } = await withRecipes();
  const stew = recipe("Stew", "500 g potatis", "1 purjolök", "2 dl grädde", "1 citron");
  lists.addItem(store, list, { name: "potatis" }); // before
  stew.shop();
  lists.addItem(store, list, { name: "purjolök" }); // and after
  const [, , cream, lemon] = lists.items(store, list);
  store.update(cream!, { quantity: "3 dl" });
  store.update(lemon!, { quantity: "ett nät" });
  takeOff(store, stew.id);
  assert.deepEqual(contents(store, list), ["potatis : ", "purjolök : ", "grädde 1 dl: ", "citron ett nät: "]);
});

test("what's crossed off stays, and starts over when it's needed again", async () => {
  const { store, list, recipe } = await withRecipes();
  const [stew, soup] = [recipe("Stew", "1 purjolök"), recipe("Soup", "2 purjolökar")];
  stew.shop();
  store.update(lists.items(store, list)[0]!, { checked: true });
  takeOff(store, stew.id);
  assert.deepEqual(contents(store, list), ["purjolök 1: Stew"]);
  soup.shop();
  assert.equal(lists.addedFor(store, [stew.id]).length, 0);
  takeOff(store, soup.id);
  assert.deepEqual(contents(store, list), []);
});

test("notes from a recipe go with it", async () => {
  const { store, list } = await newList();
  const add = (source: string, note: string) => lists.addItem(store, list, { name: "Tomater", quantity: "1", note }, { source, ingredient: source, recipe: undefined });
  add("a", "400 g");
  add("b", "500 g");
  const undo = takeOff(store, "a");
  assert.deepEqual(lists.items(store, list).map((i) => [i.quantity, i.note]), [["1", "500 g"]]);
  add("c", "750 g");
  undo();
  assert.deepEqual(lists.items(store, list).map((i) => [i.quantity, i.note]), [["3", "500 g, 750 g, 400 g"]]);
});

test("ingredients can be taken off after items were combined, or the recipe moved", async () => {
  const { store, list, recipe } = await withRecipes();
  const [mash, gratin] = [recipe("Mash", "1 kg mjölig potatis"), recipe("Gratin", "500 g King Edward")];
  mash.shop();
  gratin.shop();
  lists.chooseSameAs(store, list, "King Edward", "mjölig potatis");
  const { undo } = lists.combine(store, lists.items(store, list)[1]!)!;
  undo();
  takeOff(store, mash.id);
  assert.deepEqual(contents(store, list), ["King Edward 500 g: Gratin"]);
  mash.shop();
  assert.deepEqual(contents(store, list), ["King Edward 500 g + 1 kg: Gratin, Mash"]);

  const moved = moveRecipe(store, store.get("recipe", gratin.id)!, store.createRoot("book", { name: "Party" }));
  const [part] = lists.addedFor(store, [moved]).map((a) => a.part);
  assert.equal(store.get("ingredient", part!.ingredient!)?.recipe, moved);
  takeOff(store, moved);
  assert.deepEqual(contents(store, list), ["King Edward 1 kg: Mash"]);
  takeOff(store, mash.id);
  assert.deepEqual(contents(store, list), []);
});

test("an offer that people choose makes an item only for that store, until it's undone", async () => {
  const { store, list } = await newList();
  const [coop, lidl] = [lists.addShop(store, list, "Coop"), lists.addShop(store, list, "Lidl")];
  const offer = { deal: "2 för 30 kr", name: "Mellanmjölk", to: "2027-01-03", member: true, shop: coop };
  const { id } = lists.addItem(store, list, { name: "Mjölk", quantity: "1 l" });
  const milk = () => store.get("listItem", id)!;
  const at = () => lists.itemShops(store, milk()).map((s) => s.name);

  const undo = lists.chooseOffer(store, milk(), offer);
  assert.deepEqual([at(), lists.chosenOffer(store, milk())], [["Coop"], offer]);
  undo();
  assert.deepEqual([at(), lists.chosenOffer(store, milk())], [[], undefined]);

  // Another store's offer takes its place.
  lists.chooseOffer(store, milk(), offer);
  lists.chooseOffer(store, milk(), { ...offer, deal: "10 kr", shop: lidl });
  assert.deepEqual([at(), lists.chosenOffer(store, milk())?.deal], [["Lidl"], "10 kr"]);
  lists.chooseShops(store, list, "Mjölk", [coop]);
  assert.equal(lists.chosenOffer(store, milk()), undefined);
  lists.chooseOffer(store, milk(), offer);
  lists.chooseOffer(store, milk(), undefined);
  assert.deepEqual([at(), milk().offerDeal, milk().offerShop], [[], "", null]);
});

test("choosing an offer joins the line that's for that store already, and undo parts them", async () => {
  const { store, list } = await newList();
  const coop = lists.addShop(store, list, "Coop");
  const offer = { deal: "10 kr/kg", name: "Gul lök", to: "", member: false, shop: coop };
  lists.addItem(store, list, { name: "Gul lök", quantity: "1", shops: [coop], offer });
  const { id } = lists.addItem(store, list, { name: "gul lök", quantity: "2" });
  const lines = () => lists.items(store, list).map((i) => [i.quantity, i.anywhere, lists.chosenOffer(store, i)?.deal]);
  assert.deepEqual(lines(), [["1", false, "10 kr/kg"], ["2", true, undefined]]);

  const undo = lists.chooseOffer(store, store.get("listItem", id)!, { ...offer, deal: "8 kr/kg" });
  assert.deepEqual(lines(), [["3", false, "8 kr/kg"]]);
  undo();
  assert.deepEqual(lines(), [["1", false, "10 kr/kg"], ["2", true, undefined]]);
});

test("an offer goes when its item is crossed off and wanted again", async () => {
  const { store, list } = await newList();
  const coop = lists.addShop(store, list, "Coop");
  const offer = { deal: "20 kr", name: "Smör", to: "", member: false, shop: coop };
  const { id } = lists.addItem(store, list, { name: "Smör", shops: [coop], offer });
  store.update(store.get("listItem", id)!, { checked: true });
  assert.equal(lists.addItem(store, list, { name: "Smör" }).id, id);
  assert.equal(store.get("listItem", id)!.offerDeal, "");
});
