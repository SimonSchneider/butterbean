import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { items, shopsOf } from "../src/lists.ts";
import { importList, importMeals, importRecipes, newLists, newMeals, newRecipes, readAnyList } from "../src/recipes/anylist.ts";
import { plainText } from "../src/recipes/html.ts";
import { ratings, readRecipe } from "../src/recipes/recipes.ts";
import { lastCooked } from "../src/plan.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

// Made-up data, encoded the way AnyList does.

type Value = string | number | { double: number } | Uint8Array;

function varint(n: number): number[] {
  const out = [];
  for (; n >= 128; n = Math.floor(n / 128)) out.push((n % 128) + 128);
  return [...out, n];
}

function message(...fields: [number, Value][]): Uint8Array {
  const out: number[] = [];
  for (const [field, value] of fields) {
    if (typeof value === "number") out.push(...varint(field * 8), ...varint(value));
    else if (typeof value === "object" && "double" in value) {
      out.push(...varint(field * 8 + 1), ...new Uint8Array(new Float64Array([value.double]).buffer));
    } else {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
      out.push(...varint(field * 8 + 2), ...varint(bytes.length), ...bytes);
    }
  }
  return new Uint8Array(out);
}

const stew = message(
  [1, "r1"],
  [2, { double: 1_700_000_000.5 }],
  [3, "Böngryta"],
  [5, "Mormors."],
  [6, "Mat"],
  [7, "https://example.com/gryta"],
  [8, message([1, "Gryta"], [7, 1])],
  [8, message([1, "2 dl bönor, blötlagda"], [2, "bönor"], [3, "2 dl"], [4, "blötlagda"])],
  [8, message([2, "lök"], [3, "1"], [4, "hackad"])],
  [9, "# Dag 1"],
  [9, "Blötlägg.\nVänta."],
  [11, "abc123"],
  [13, "https://example.com/gryta.jpg"],
  [13, "javascript:alert(1)"],
  [15, 4],
  [16, { double: 1_600_000_000 }],
  [18, 5400],
  [19, 600],
  [20, "4 portioner"],
);
const soup = message([1, "r2"], [3, "Soppa"], [15, 0]);
const account = message(
  [
    1,
    message(
      [
        1,
        message(
          [1, "l1"],
          [3, "Mat"],
          [4, message([1, "i1"], [4, "Mjölk"], [5, "laktosfri"], [6, 0], [16, "s1"], [21, message([1, "2"], [2, "l"])])],
          [4, message([1, "i2"], [4, "Bröd"], [6, 1])],
          [4, message([1, "i3"], [4, "Ägg"], [18, "12"])],
        ),
      ],
      [1, message([1, "l2"], [3, "Tom"])],
      [6, message([1, "l1"], [9, message([1, "s1"], [4, "Hemköp"], [5, 1])], [9, message([1, "s2"], [4, "Lidl"], [5, 0])])],
    ),
  ],
  [3, message([3, stew], [3, soup], [5, message([1, "c1"], [3, "Vardag"], [4, "r1"], [4, "r2"])], [5, message([1, "c2"], [3, "Vegetariskt"], [4, "r1"])])],
  [
    4,
    message(
      [1, "calendar"],
      [4, message([1, "e1"], [4, "2026-12-24"], [7, "r1"], [8, "la1"], [9, 2], [10, { double: 1.5 }])],
      [4, message([1, "e2"], [4, "2026-12-24"], [5, "Sill"], [6, "två sorter"], [8, "la2"], [9, 1])],
      [4, message([1, "e3"], [4, "2026-12-20"], [7, "r2"], [10, { double: 1 }], [15, message([1, "x"], [2, "bröd"])])],
      [4, message([1, "e4"], [4, "2026-12-26"], [7, "r1"], [17, 1])],
      [4, message([1, "e5"], [4, "2026-12-27"], [5, "Raderat recept"], [7, "gone"])],
      [4, message([1, "e6"], [4, "2026-12-27"])],
      [4, message([1, "e7"], [4, "soon"], [5, "No day"])],
      [6, message([1, "la1"], [5, "Middag"])],
      [6, message([1, "la2"], [5, "Julbord"])],
    ),
  ],
  [9, message([1, "something else"])],
);

test("reads an account", () => {
  const data = readAnyList(account);
  assert.equal(data.collections, 2);
  assert.deepEqual(data.recipes[0], {
    fields: {
      title: "Böngryta",
      notes: "Mormors.",
      sourceName: "Mat",
      sourceUrl: "https://example.com/gryta",
      photoUrl: "https://example.com/gryta.jpg",
      nutrition: "",
      cookMinutes: 90,
      prepMinutes: 10,
      servings: 4,
      servingsUnit: "",
      importId: "anylist:r1",
      createdAt: 1_600_000_000_000,
    },
    ingredients: [
      { text: "Gryta", heading: true },
      { text: "2 dl bönor, blötlagda", heading: false },
      { text: "1 lök, hackad", heading: false },
    ],
    steps: [
      { text: "Dag 1", heading: true },
      { text: "Blötlägg.", heading: false },
      { text: "Vänta.", heading: false },
    ],
    tags: ["Vardag", "Vegetariskt"],
    photos: ["https://photos.anylist.com/abc123.jpg", "https://example.com/gryta.jpg"],
    stars: 4,
  });
  assert.deepEqual(data.lists, [
    {
      name: "Mat",
      shops: ["Lidl", "Hemköp"],
      items: [
        { name: "Mjölk", quantity: "2 l", note: "laktosfri", shops: ["Hemköp"] },
        { name: "Ägg", quantity: "12", note: "", shops: [] },
      ],
    },
    { name: "Tom", shops: [], items: [] },
  ]);
});

test("imports once, however often it's asked to", async () => {
  const store = await Store.open("anna", await Storage.open("anylist"));
  const data = readAnyList(account);
  const book = store.createRoot("book", { name: "AnyList" });
  importRecipes(store, book, "anna", newRecipes(store, data.recipes));
  for (const list of newLists(store, data.lists)) importList(store, list);

  const recipe = store.all("recipe").find((r) => r.title === "Böngryta")!;
  assert.equal(readRecipe(store, recipe.id)!.ingredients[1]!.unit, "dl");
  assert.deepEqual(ratings(store), new Map([[recipe.id, { average: 4, count: 1 }]]));
  const [list] = store.all("list");
  assert.deepEqual(items(store, list!.id).map((i) => [i.name, i.quantity, i.note]).sort(), [["Mjölk", "2 l", "laktosfri"], ["Ägg", "12", ""]]);
  assert.deepEqual(shopsOf(store, list!.id, "Mjölk").map((s) => s.name), ["Hemköp"]);

  assert.deepEqual(newRecipes(store, data.recipes), []);
  assert.deepEqual(newLists(store, data.lists), []);
});

test("a big account imports quickly", async () => {
  const store = await Store.open("big", await Storage.open("anylist-big"));
  const { recipes } = readAnyList(account);
  const book = store.createRoot("book", { name: "AnyList" });
  const started = performance.now();
  importRecipes(store, book, "big", Array.from({ length: 1000 }, () => recipes[0]!));
  assert.equal(store.all("recipe").length, 1000);
  assert.ok(performance.now() - started < 5000);
});

test("plain text is the same as on the server", () => {
  const cases: { in: string; out: string }[] = JSON.parse(readFileSync(new URL("../../testdata/html.json", import.meta.url), "utf8"));
  for (const c of cases) assert.equal(plainText(c.in), c.out);
});

test("turns HTML into plain text", () => {
  const recipe = message(
    [1, "r&amp;1"],
    [3, "K&aring;lpudding &amp; lingon"],
    [5, "L&auml;ttlagat&hellip; &#246; &#xF6; &#XD6; &#0; &unknown; AT&T; a&b"],
    [7, "https://example.com/?a=1&copy=2"],
    [8, message([1, "&frac12;&nbsp;dl gr&amp;auml;dde"])],
    [8, message([2, "l&ouml;k"], [3, "1&ndash;2"], [4, "r&ouml;d"])],
    [9, "R&amp;ouml;r ihop.&#10;V&auml;nd vid 225&deg;."],
    [9, "&nbsp;"],
    [9, "<b>S&aring;s</b><br>Vispa."],
    [20, "4&nbsp;portioner"],
  );
  const file = message([3, message([3, recipe], [5, message([3, "S&ouml;ndag"], [4, "r&amp;1"])])], [4, message([4, message([1, "e1"], [4, "2026-12-24"], [5, "R&auml;ksm&ouml;rg&aring;s"], [6, "t&aring;rta"])])]);
  const { recipes, meals } = readAnyList(file);
  const { fields, ingredients, steps, tags } = recipes[0]!;
  assert.equal(fields.title, "Kålpudding & lingon");
  assert.equal(fields.notes, "Lättlagat… ö ö Ö &#0; &unknown; AT&T; a&b");
  assert.equal(fields.sourceUrl, "https://example.com/?a=1&copy=2");
  assert.equal(fields.importId, "anylist:r&amp;1");
  assert.equal(fields.servings, 4);
  assert.deepEqual(ingredients.map((l) => l.text), ["½ dl grädde", "1–2 lök, röd"]);
  assert.deepEqual(steps.map((l) => l.text), ["Rör ihop.", "Vänd vid 225°.", "Sås", "Vispa."]);
  assert.deepEqual(tags, ["Söndag"]);
  assert.deepEqual([meals[0]!.title, meals[0]!.note], ["Räksmörgås", "tårta"]);
});

test("refuses other files", () => {
  assert.throws(() => readAnyList(new TextEncoder().encode("<html>Not found</html>")));
  assert.throws(() => readAnyList(new Uint8Array()));
  assert.throws(() => readAnyList(account.subarray(0, account.length - 5)));
});

test("the meal plan comes over once, with its recipes", async () => {
  const store = await Store.open("eva", await Storage.open("anylist-meals"));
  const { recipes, meals } = readAnyList(account);
  assert.deepEqual(meals.map((m) => [m.id, m.date, m.slot, m.title, m.note, m.recipe, m.factor]), [
    ["e3", "2026-12-20", "", "Soppa", "bröd", "anylist:r2", 1],
    ["e2", "2026-12-24", "", "Sill", "Julbord, två sorter", "", 1],
    ["e1", "2026-12-24", "dinner", "Böngryta", "", "anylist:r1", 1.5],
    ["e4", "2026-12-26", "", "Böngryta (leftovers)", "", "", 1],
    ["e5", "2026-12-27", "", "Raderat recept", "", "", 1],
  ]);
  importRecipes(store, store.createRoot("book", { name: "AnyList" }), "eva", recipes);
  const plan = store.createRoot("plan", { name: "Meals" });
  importMeals(store, plan, newMeals(store, meals));

  const stew = store.all("recipe").find((r) => r.title === "Böngryta")!;
  const soup = store.all("recipe").find((r) => r.title === "Soppa")!;
  const meal = store.all("meal").find((m) => m.recipe === stew.id)!;
  assert.deepEqual([meal.date, meal.slot, meal.servings], ["2026-12-24", "dinner", 6]);
  assert.deepEqual(lastCooked(store, "2026-12-31"), new Map([[soup.id, "2026-12-20"], [stew.id, "2026-12-24"]]));
  assert.deepEqual(newMeals(store, meals), []);
});
