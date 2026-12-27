import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { choices, dismiss, useOther } from "../src/overwritten.ts";
import { createRecipe, readRecipe, updateRecipe } from "../src/recipes/recipes.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

async function kitchen() {
  const user = crypto.randomUUID();
  const store = await Store.open(user, await Storage.open(user));
  const book = store.createRoot("book", { name: "Weekdays" });
  const id = createRecipe(store, book, {
    fields: { title: "Pasta", servings: 4 },
    ingredients: [{ text: "2 dl grädde", heading: false }, { text: "1 gul lök", heading: false }],
    steps: [],
    tags: [],
  });
  const lines = () => readRecipe(store, id)!.ingredients;
  /** What the server does. */
  const lose = (kind: string, entity: string, field: string, value: string) => store.create("overwritten", book, { about: id, kind, entity, field, value, at: Date.now() });
  return { store, book, id, lines, lose };
}

test("the other version of a line can be used, and that undone", async () => {
  const { store, book, id, lines, lose } = await kitchen();
  lose("ingredient", lines()[0]!.id, "text", "3 dl mjölk");
  const [choice] = choices(store, book, id);
  assert.deepEqual([choice!.now, choice!.other, choice!.label], ["2 dl grädde", "3 dl mjölk", ""]);
  const undo = useOther(store, choice!);
  assert.deepEqual([lines()[0]!.text, lines()[0]!.quantity, lines()[0]!.name], ["3 dl mjölk", 3, "mjölk"]);
  assert.equal(choices(store, book, id).length, 0);
  undo();
  assert.deepEqual([lines()[0]!.text, lines()[0]!.name], ["2 dl grädde", "grädde"]);
  dismiss(store, choices(store, book, id)[0]!);
  assert.equal(choices(store, book, id).length, 0);
});

test("a deleted line comes back where it was", async () => {
  const { store, book, id, lines, lose } = await kitchen();
  const [cream] = lines();
  store.remove(cream!);
  lose("ingredient", cream!.id, "text", "3 dl grädde");
  const [choice] = choices(store, book);
  assert.equal(choice!.now, undefined);
  const undo = useOther(store, choice!);
  assert.deepEqual(lines().map((l) => l.text), ["3 dl grädde", "1 gul lök"]);
  undo();
  assert.deepEqual(lines().map((l) => l.text), ["1 gul lök"]);
  assert.equal(choices(store, book, id).length, 1);
});

test("numbers stay numbers, and what's settled or old isn't shown", async () => {
  const { store, book, id, lose } = await kitchen();
  lose("recipe", id, "servings", "6");
  lose("recipe", id, "servings", "4"); // is what's there
  const found = choices(store, book, id);
  assert.deepEqual(found.map((c) => [c.label, c.now, c.other]), [["Servings", "4", "6"]]);
  assert.equal(choices(store, book, id, Date.now() + 31 * 24 * 60 * 60 * 1000).length, 0);
  useOther(store, found[0]!);
  assert.equal(store.get("recipe", id)!.servings, 6);
});

test("an edit says what it started from, and only writes what's different", async () => {
  const { store, id, lines } = await kitchen();
  const before = readRecipe(store, id)!;
  const sent = store.unsyncedCount;
  await store.saved();
  updateRecipe(store, before, { fields: { title: "Pasta" }, ingredients: [{ text: "2 dl grädde", heading: false, preparation: "vispad" }, { text: "2 gul lök", heading: false }], steps: [], tags: [] });
  await store.saved();
  const [cream, onion] = store.pending().slice(sent);
  assert.deepEqual([cream!.fields, cream!.was], [{ preparation: "vispad" }, { preparation: "" }]);
  assert.deepEqual([onion!.fields["text"], onion!.fields["quantity"], onion!.was], ["2 gul lök", 2, { text: "1 gul lök" }]);
  assert.equal("preparation" in onion!.fields, false);
  assert.equal(lines()[0]!.name, "grädde");
});
