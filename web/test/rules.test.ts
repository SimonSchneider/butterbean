import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, chooseSameAs, items } from "../src/lists.ts";
import { estimateCost } from "../src/recipes/cost.ts";
import { estimateEnergy } from "../src/recipes/energy.ts";
import { applyRules, isPersonal, replace, rules, saveRule, suggestIngredients } from "../src/recipes/rules.ts";
import { parseIngredientLines } from "../src/recipes/lines.ts";
import { createRecipe } from "../src/recipes/recipes.ts";
import { toItem } from "../src/recipes/ingredient.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";

let users = 0;
const newStore = async () => Store.open(`user-${++users}`, await Storage.open(`rules-${users}`));
const lines = (...texts: string[]) => texts.map((text) => ({ text, heading: false }));
const used = (store: Store, ...texts: string[]) => applyRules(store, lines(...texts)).map((i) => (i.skip ? "-" : i.text));

test("amounts are converted where the rule says how", () => {
  const chili = { ingredient: "1 chili", replacement: "1 tsk sambal oelek" };
  const expected: [string, { ingredient: string; replacement: string }, string][] = [
    ["2 röda chili, finhackade", chili, "2 tsk sambal oelek"],
    ["½ chili", chili, "½ tsk sambal oelek"],
    ["1-2 chili", chili, "1 ½ tsk sambal oelek"],
    ["30 g chili", chili, "2 tsk sambal oelek"], // 15 g apiece
    ["chili efter smak", chili, "sambal oelek"],
    ["1 påse chili", chili, "sambal oelek"],
    ["2 chili", { ingredient: "chili", replacement: "1 tsk sambal oelek" }, "2 tsk sambal oelek"],
    ["2 chili", { ingredient: "chili", replacement: "sambal oelek" }, "sambal oelek"],
    ["2 dl vispgrädde, lättvispad", { ingredient: "grädde", replacement: "havregrädde" }, "2 dl havregrädde"],
    ["smör, 100 g", { ingredient: "smör", replacement: "margarin" }, "100 g margarin"],
    ["2 x 400 g smör", { ingredient: "smör", replacement: "margarin" }, "2 x 400 g margarin"],
    ["2 gula lökar", { ingredient: "lök", replacement: "rödlök" }, "2 rödlök"],
    ["1 msk smör", { ingredient: "100 g smör", replacement: "80 g olja" }, "11,4 g olja"],
  ];
  for (const [line, rule, result] of expected) assert.equal(replace(line, rule), result, line);
});

test("rules change what's used, not what the recipe says", async () => {
  const store = await newStore();
  saveRule(store, "", { ingredient: "koriander", replacement: "" });
  saveRule(store, "", { ingredient: "1 chili", replacement: "1 tsk sambal oelek" });
  const [heading, cilantro, chili, rice] = applyRules(store, [{ text: "Koriander", heading: true }, ...lines("1 kruka färsk koriander", "2 röda chili", "3 dl ris")]);
  assert.equal(heading!.skip, undefined);
  assert.deepEqual([cilantro!.skip, cilantro!.text], [true, "1 kruka färsk koriander"]);
  assert.deepEqual([chili!.skip, chili!.text, chili!.was], [undefined, "2 tsk sambal oelek", "2 röda chili"]);
  assert.deepEqual(rice, { text: "3 dl ris", heading: false });
  // Spices and sauces of the same name are something else.
  assert.deepEqual(used(store, "1 tsk chiliflakes", "1 dl sweet chilisås", "1 tsk korianderfrön", "1 tsk malen koriander"), ["1 tsk chiliflakes", "1 dl sweet chilisås", "1 tsk korianderfrön", "1 tsk malen koriander"]);
  assert.deepEqual(used(store, "1 fresh chili pepper", "1 grön chilifrukt", "1 bunch cilantro"), ["1 tsk sambal oelek", "1 tsk sambal oelek", "-"]);
});

test("a rule about one kind goes before one about any kind", async () => {
  const store = await newStore();
  saveRule(store, "", { ingredient: "chili", replacement: "" });
  saveRule(store, "", { ingredient: "röd chili", replacement: "paprika" });
  assert.deepEqual(used(store, "chili", "röd chili", "grön chili"), ["-", "paprika", "-"]);
});

test("how to prepare something doesn't go for its replacement", async () => {
  const store = await newStore();
  saveRule(store, "", { ingredient: "chili", replacement: "sambal oelek" });
  const [chili, onion] = applyRules(store, [{ text: "1 chili", heading: false, preparation: "sliced" }, { text: "1 onion", heading: false, preparation: "chopped" }]);
  assert.equal(chili!.preparation, "");
  assert.equal(onion!.preparation, "chopped");
});

test("a replacement isn't replaced again", async () => {
  const store = await newStore();
  saveRule(store, "", { ingredient: "smör", replacement: "margarin" });
  saveRule(store, "", { ingredient: "margarin", replacement: "smör" });
  assert.deepEqual(used(store, "50 g smör", "20 g margarin"), ["50 g margarin", "20 g smör"]);
});

test("estimates and shopping go by the replacement", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" });
  saveRule(store, "", { ingredient: "smör", replacement: "olivolja" });
  for (const [name, kronor] of [["smör", 80], ["olivolja", 120]] as const) store.create("price", book, { name, kronor, quantity: 1000, unit: "g" });
  const after = applyRules(store, lines("100 g smör"));
  assert.equal(estimateEnergy(after).kcal, 884);
  const cost = estimateCost(after, book, { prices: store.all("price") });
  assert.deepEqual([cost.kronor, cost.lines[0]!.name], [12, "olivolja"]);
  addItem(store, list, toItem(after[0]!.text, 2));
  assert.deepEqual(items(store, list).map((i) => [i.name, i.quantity]), [["olivolja", "200 g"]]);
});

test("a person's own rule goes before the household's", async () => {
  const store = await newStore();
  const household = store.createRoot("household", { name: "Us" });
  saveRule(store, household, { ingredient: "koriander", replacement: "" });
  assert.deepEqual(used(store, "1 dl koriander"), ["-"]);
  saveRule(store, "", { ingredient: "koriander", replacement: "persilja" });
  assert.deepEqual(used(store, "1 dl koriander"), ["1 dl persilja"]);
  assert.deepEqual(rules(store).map((r) => isPersonal(store, r)), [true, false]);
});

test("there's one rule for each ingredient, which can move and be renamed", async () => {
  const store = await newStore();
  const household = store.createRoot("household", { name: "Us" });
  saveRule(store, household, { ingredient: "Koriander", replacement: "" });
  saveRule(store, household, { ingredient: "1 koriander", replacement: "persilja" });
  assert.equal(rules(store).length, 1);
  saveRule(store, "", { ingredient: "koriander", replacement: "" }, rules(store)[0]);
  assert.deepEqual(rules(store).map((r) => [isPersonal(store, r), r.ingredient]), [[true, "koriander"]]);
  saveRule(store, "", { ingredient: "dill", replacement: "" }, rules(store)[0]);
  assert.deepEqual(rules(store).map((r) => r.ingredient), ["dill"]);
  assert.equal(store.all("tastes").length, 1);
});

test("rules follow what people said is the same", async () => {
  const store = await newStore();
  const list = store.createRoot("list", { name: "Food" });
  saveRule(store, "", { ingredient: "1 chili", replacement: "1 tsk sambal oelek" });
  assert.deepEqual(used(store, "2 bird's eye"), ["2 bird's eye"]);
  chooseSameAs(store, list, "bird's eye", "chili");
  assert.deepEqual(used(store, "2 bird's eye"), ["2 tsk sambal oelek"]);
});

test("suggests ingredients while typing, and keeps the amount", async () => {
  const store = await newStore();
  const book = store.createRoot("book", { name: "Home" });
  const list = store.createRoot("list", { name: "Food" });
  const recipe = (ingredients: string) => createRecipe(store, book, { fields: { title: "Stew" }, ingredients: parseIngredientLines(ingredients), steps: [], tags: [] });
  recipe("1 kruka färsk koriander\n2 kokosmackor");
  recipe("1 dl koriander\n1 dl hackad koriander");
  addItem(store, list, { name: "Kokostvål" });
  addItem(store, list, { name: "Kokosgranola" });
  addItem(store, list, { name: "Toalettpapper" });
  assert.equal(suggestIngredients(store, "kor")[0], "koriander");
  assert.equal(suggestIngredients(store, "kor").filter((n) => /^(färsk |hackad )?koriander$/.test(n)).length, 1);
  assert.ok(suggestIngredients(store, "kokos", "", 20).includes("kokosmackor"));
  assert.ok(suggestIngredients(store, "kokos", "", 20).includes("Kokosgranola"));
  assert.deepEqual(suggestIngredients(store, "toalett"), []);
  // Also what's in no recipe, as that's what people replace with.
  assert.deepEqual(suggestIngredients(store, "1 tsk samb"), ["1 tsk sambal oelek"]);
  assert.equal(suggestIngredients(store, "2 chil")[0], "2 chili");
  assert.ok(!suggestIngredients(store, "koria", "1 koriander").includes("koriander"));
  for (const text of ["", "  ", "1 tsk", "xyzzy"]) assert.deepEqual(suggestIngredients(store, text), [], text);
  saveRule(store, "", { ingredient: "ost", replacement: "50 g jästflingor" });
  assert.equal(suggestIngredients(store, "jästfl")[0], "jästflingor");
});
