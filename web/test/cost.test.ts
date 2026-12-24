import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Offer } from "../src/offers/offers.ts";
import { RegularPrices, typicalPack, typicalPrice, type KnownPrices } from "../src/offers/regular.ts";
import { comparable, comparison, estimateCost, formatShare, namesToPrice, priceName, roundCost, savings } from "../src/recipes/cost.ts";
import { energyOf } from "../src/recipes/energy.ts";
import { createRecipe } from "../src/recipes/recipes.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store, type Row } from "../src/sync/store.ts";

const price = (name: string, kronor: number, quantity: number, unit: string, scope = "book") => ({ id: name + scope, scope, name, kronor, quantity, unit }) as Row<"price">;
const lines = (...texts: string[]) => texts.map((text) => ({ text, heading: false }));

test("prices are converted to what the recipe uses", () => {
  const cases: [string, Row<"price">, number | undefined][] = [
    ["100 g smör", price("smör", 60, 500, "g"), 12],
    ["1 kg potatis", price("potatis", 10, 500, "g"), 20],
    ["2 dl mjölk", price("mjölk", 15, 1, "l"), 3],
    ["3 ägg", price("ägg", 45, 15, "pcs"), 9],
    ["2 msk smör", price("smör", 60, 500, "g"), 3.42], // by weight
    ["1 burk krossade tomater", price("krossade tomater", 12, 1, "can"), 12],
    ["1 burk krossade tomater (400 g)", price("krossade tomater", 30, 1, "kg"), 12],
    ["200 g osaltat smör", price("smör", 60, 500, "g"), 24], // the same kind of food
    ["2 dl gojibär", price("gojibär", 50, 200, "g"), undefined],
    ["2 klyftor vitlök", price("vitlök", 10, 1, "pcs"), 2],
    ["2 vitlöksklyftor", price("vitlök", 20, 2, ""), 2],
    ["2-4 ägg", price("ägg", 3, 1, ""), 9],
  ];
  for (const [text, p, kronor] of cases) {
    const got = estimateCost(lines(text), "book", { prices: [p] }).lines[0]!.kronor;
    assert.equal(got === undefined ? got : Number(got.toFixed(2)), kronor, text);
  }
  assert.equal(comparable({ text: "2 dl gojibär", meant: "gojibär" }, 200, "g"), false);
});

test("the cost says which prices are missing", () => {
  const smet = [...lines("3 dl vetemjöl", "3 ägg", "1/2 tsk salt", "2 krm kanel", "smör till stekning"), { text: "Till servering", heading: true }];
  const some = estimateCost(smet, "book", { prices: [price("ägg", 3, 1, "")] });
  assert.deepEqual([some.known, some.lines.length, some.unsure, some.skipped], [1, 2, true, ["smör till stekning"]]);
  const all = estimateCost(smet, "book", { prices: [price("ägg", 3, 1, ""), price("vetemjöl", 20, 2, "kg")] });
  assert.deepEqual([roundCost(all.kronor), all.unsure], [11, false]);
});

test("an offer counts when it's cheaper, and the book's own price comes first", () => {
  const offer = (compare: number) => () => [{ offer: { id: "1", name: "Smör", deal: "", compare, comparePer: "kg" } as Offer, shop: { name: "Coop" } as Row<"shop"> }];
  const prices = [price("smör", 200, 1, "kg", "other"), price("smör", 100, 1, "kg")];
  const cost = (compare: number) => estimateCost(lines("100 g smör"), "book", { prices, offersOn: offer(compare) }).lines[0]!;
  assert.deepEqual([cost(90).kronor, cost(90).offer?.shop.name], [9, "Coop"]);
  assert.deepEqual([cost(110).kronor, cost(110).offer], [10, undefined]);
});

test("ordinary prices fill in for what nobody entered", () => {
  const regular = (name: string) => (name === "smör" ? { name: "Smör 500g", compare: 120, comparePer: "kg" } : undefined);
  const one = (prices: Row<"price">[]) => estimateCost(lines("100 g osaltat smör"), "book", { prices, regular }).lines[0]!;
  assert.deepEqual([one([]).kronor, one([]).regular?.name], [12, "Smör 500g"]);
  assert.deepEqual([one([price("smör", 200, 1, "kg")]).kronor, one([price("smör", 200, 1, "kg")]).regular], [20, undefined]);
  assert.deepEqual([priceName("Butter"), priceName("2 st Gojibär ")], ["smör", "2 st gojibär"]);
});

test("a typical price is the middle one of the right products", () => {
  const products = [["Smör", 100], ["Smör ekologiskt", 180], ["Svenskt smör", 120], ["Jordnötssmör", 60], ["Smörkaka", 5]].map(([name, compare]) => ({ name, compare, comparePer: "kg" }) as never);
  assert.equal(typicalPrice("smör", products)?.compare, 120);
  assert.equal(typicalPrice("lax", products), undefined);
});

test("ingredients the way recipes word them find an ordinary price", () => {
  const product = (name: string, compare: number, comparePer = "kg") => ({ name, compare, comparePer });
  const shelf = [
    product("Potatis Fast Klass 1", 15), product("Sötpotatis", 30), product("Smör Normalsaltat 82%", 130), product("Margarin", 50),
    product("Ansjovis Original", 300), product("Mellanmjölk 1,5%", 14, "l"), product("Filmjölk 3%", 20, "l"), product("Ströbröd", 40),
  ];
  const regular = (name: string) => typicalPrice(name, shelf);
  const expected: Record<string, number> = {
    "1 1/2 kg fast potatis": 22.5, "2 msk smör eller margarin (att steka i)": 3.71, "3 burkar ansjovisfiléer (à 100 g + 1 dl spad, för 8 port)": 90,
    "2 dl mjölk": 2.8, "2 msk ströbröd": 0.72,
  };
  for (const [text, kronor] of Object.entries(expected)) {
    assert.equal(estimateCost(lines(text), "book", { prices: [], regular }).lines[0]!.kronor?.toFixed(2), kronor.toFixed(2), text);
  }
  assert.equal(priceName("smör eller margarin"), "smör");
  assert.equal(priceName("röd eller gul lök"), "rödlök"); // not whatever else is red
});

test("tins are priced by the tin", () => {
  // As Primat had them, with made-up sizes for those that only said what they cost per kilo.
  const tin = (name: string, compare: number, packSize: number) => ({ name, compare, comparePer: "kg", packSize, pack: (compare * packSize) / 1000 });
  const shelf = [
    tin("Ansjovis 100g", 228.57, 100), tin("Ansjovis 125g", 272.12, 125), tin("Ansjovis 55g", 411.83, 55), tin("Ansjovisfiléer", 407.69, 65),
    tin("Ansjovis Original", 411.39, 79), tin("Ansjovis Original", 430.38, 79), tin("Ansjovis Original", 630, 36), tin("Ansjovis Original", 691.67, 36),
    tin("Ansjovis Original Benfri", 708.21, 39),
  ];
  const cost = (text: string) =>
    estimateCost(lines(text), "book", { prices: [], regular: (n) => typicalPrice(n, shelf), pack: (n, size) => typicalPack(n, shelf, size) }).lines[0]!.kronor?.toFixed(2);
  assert.equal(cost("3 burkar ansjovisfiléer (à 100 g + 1 dl spad, för 8 port)"), "97.50");
  assert.equal(cost("1 burk ansjovis"), "24.90");
  assert.equal(cost("1 burk ansjovis (1 kg)"), "411.83"); // no such tin, so by weight
  assert.equal(cost("100 g ansjovis"), "41.18");
});

test("ordinary prices are asked for once, and kept", async () => {
  const asked: string[][] = [];
  let saved: Record<string, KnownPrices> = {};
  const now = Date.now();
  const source = {
    prices: async (names: string[]) => {
      asked.push(names);
      return { smör: { products: [{ name: "Smör", compare: 100, comparePer: "kg" }], fetchedAt: now } };
    },
  };
  const cache = { loadPrices: async () => saved, savePrices: async (p: Record<string, KnownPrices>) => void (saved = p) };
  const prices = await RegularPrices.open(source, cache);
  assert.equal(await prices.refresh(["smör", "lax", "smör"], undefined, now), 1);
  assert.equal(await prices.refresh(["smör", "lax"], undefined, now), 1);
  assert.deepEqual(asked, [["smör", "lax"], ["lax"]], "what the server didn't know yet is asked for again");
  assert.equal(prices.of("smör")?.compare, 100);
  assert.equal((await RegularPrices.open(source, cache)).of("smör")?.compare, 100);
});

test("what offers save is a share of the whole recipe", () => {
  const offered = (fields: Partial<Offer>) => (name: string) =>
    name === "smör" ? [{ offer: { id: "1", name: "Smör", deal: "", compare: 50, comparePer: "kg", ...fields } as Offer, shop: { name: "Coop" } as Row<"shop"> }] : [];
  const save = (texts: string[], prices: Row<"price">[], fields: Partial<Offer> = {}) => savings(estimateCost(lines(...texts), "book", { prices, offersOn: offered(fields) }));
  const smör = price("smör", 100, 1, "kg");
  const lax = price("lax", 198, 1, "kg");

  // Half off 1% of the cost is half a percent.
  const small = save(["20 g smör", "1 kg lax"], [smör, lax])!;
  assert.deepEqual([small.kronor, formatShare(small.share!), small.unknown], [1, "0.5%", 0]);
  assert.equal(save(["1 kg lax"], [lax]), undefined);
  // A dearer offer saves nothing.
  assert.deepEqual(save(["20 g smör"], [smör], { compare: 120 }), { kronor: 0, unknown: 0, unsure: false, share: 0 });
  // Without a usual price, the store's own regular one will do. Without either, nobody knows.
  assert.equal(save(["1 kg smör"], [], { price: 25, regular: 40 })?.kronor, 30);
  assert.equal(save(["1 kg smör"], [], { price: 50, count: 2, regular: 40 })?.kronor, 30);
  assert.equal(save(["1 kg smör"], [])?.unsure, true);
  // The lower of the two counts, whichever that is.
  assert.equal(save(["1 kg smör"], [smör], { price: 25, regular: 30 })?.kronor, 10);
  assert.equal(save(["1 kg smör"], [smör], { price: 25, regular: 100 })?.kronor, 50);
  // With most prices missing there's no telling the share.
  const unsure = save(["1 kg smör", "1 kg lax", "2 dl gojibär"], [smör])!;
  assert.deepEqual([unsure.kronor, unsure.share], [50, undefined]);
});

test("shares are written the way people read them", () => {
  assert.deepEqual([0, 0.0004, 0.005, 0.034, 0.0997, 0.126].map(formatShare), ["0%", "<0.1%", "0.5%", "3.4%", "10%", "13%"]);
});

test("a store's price for one, or for a whole litre, can be compared too", () => {
  const offer = (fields: Partial<Offer>) => ({ id: "1", name: "x", deal: "", count: 1, unit: "st", ...fields }) as Offer;
  const cases: [Partial<Offer>, number | undefined, string | undefined][] = [
    [{ price: 16.9, size: "1 l" }, 16.9, "l"], [{ price: 2.9 }, 2.9, "st"], [{ price: 30, count: 2, size: "500 g" }, 30, "kg"], [{ price: 25, unit: "kg" }, 25, "kg"],
    [{ price: 45, size: "200-275 g" }, undefined, undefined], [{ price: 45, size: "460 g, 400 ml" }, undefined, undefined], [{ price: 20, compare: 80, comparePer: "kg" }, 80, "kg"],
  ];
  for (const [fields, compare, per] of cases) {
    const got = comparison(offer(fields));
    assert.deepEqual([got.compare, got.comparePer], [compare, per], JSON.stringify(fields));
  }
});

test("frozen, pickled and dried food has a price of its own", () => {
  const expected = { "frysta hallon": "frysta hallon", "inlagd jalapeño": "inlagd jalapeño", "torkade tranbär": "torkade tranbär", "torkade linser": "röda linser", "lätt kokosmjölk": "lätt kokosmjölk", oregano: "oregano" };
  for (const [name, want] of Object.entries(expected)) assert.equal(priceName(name), want);
});

test("a sausage with parsley doesn't give parsley its price", () => {
  const shelf = [["Nötkorv Persilja & Vitlök", 120, "kg"], ["Persilja Kruka", 25, "st"]].map(([name, compare, comparePer]) => ({ name, compare, comparePer }) as never);
  const cost = estimateCost(lines("2 dl hackad färsk persilja"), "book", { prices: [], regular: (n) => typicalPrice(n, shelf) }).lines[0]!;
  assert.deepEqual([cost.kronor, cost.regular?.name], [30, "Persilja Kruka"]);
});

test("the prices that most recipes need are looked up first", async () => {
  const store = await Store.open("anna", await Storage.open("cost-anna"));
  const book = store.createRoot("book", { name: "Weekdays" });
  const add = (...texts: string[]) => createRecipe(store, book, { fields: { title: "x" }, ingredients: lines(...texts), steps: [], tags: [] });
  add("1 lök", "1 lök till", "2 dl grädde", "salt", "1 tsk salt", "500 g lax");
  add("2 dl grädde", "1 rödlök", "smör till stekning");
  add("3 dl grädde", "1 lax", "1 rödlök");
  store.put("price", "p", book, { name: "lax", kronor: 100, quantity: 1, unit: "kg" });
  assert.deepEqual(namesToPrice(store).slice(0, 2), ["vispgrädde", "rödlök"]);
  assert.ok(!namesToPrice(store).some((n) => ["lax", "salt", "smör", ""].includes(n)));
});

test("tinned food without a unit is a tin", () => {
  const shelf = [{ name: "Tomater Krossade", compare: 30, comparePer: "kg", pack: 12, packSize: 400 }];
  const cost = (text: string) => estimateCost(lines(text), "book", { prices: [], regular: (n) => typicalPrice(n, shelf), pack: (n, size) => typicalPack(n, shelf, size) }).lines[0]!.kronor;
  assert.deepEqual([cost("1 krossade tomater"), cost("2 st passerade tomater"), cost("200 g krossade tomater")], [12, 24, 6]);
});

test("lemon juice is found among lemons, without another lookup", async () => {
  const known = { citronsaft: { products: [{ name: "Iste Citron", compare: 10, comparePer: "l" }], fetchedAt: 1 }, citron: { products: [{ name: "Citron", compare: 40, comparePer: "kg" }, { name: "Citronjuice", compare: 72.5, comparePer: "l" }], fetchedAt: 1 } };
  const prices = await RegularPrices.open({ prices: async () => ({}) }, { loadPrices: async () => known, savePrices: async () => {} });
  assert.equal(prices.of("citronsaft")?.name, "Citronjuice");
});

test("an ordinary price that can't be right counts as unknown", () => {
  const cost = (text: string, name: string, compare: number) => estimateCost(lines(text), "book", { prices: [], regular: () => ({ name, compare, comparePer: "kg" }) }).lines[0]?.kronor;
  assert.equal(cost("780 g pesto", "Basilika", 800), undefined);
  assert.equal(cost("20 g basilika", "Basilika", 800), 16);
  assert.equal(cost("600 g oxfilé", "Oxfilé", 600), 360);
  assert.equal(cost("3 dl Vatten* (steg 2)", "Kolsyrat Vatten", 8), undefined);
});

test("portions and bunches have a weight", () => {
  const cost = (text: string) => estimateCost(lines(text), "book", { prices: [], regular: () => ({ name: "x", compare: 40, comparePer: "kg" }) }).lines[0]!.kronor;
  assert.deepEqual([cost("4 port ris"), cost("0.5 knippe(n) Sparris"), cost("6-8 plommontomater"), cost("9 -10 dl rågflingor")], [12, 5, 16.8, 15.2]);
  for (const text of ["4 port äggnudlar", "0,25 silverlök", "2 dl grahamsmjöl"]) assert.ok(cost(text)! > 0, text);
});

test("a large number without a unit is grams", () => {
  const regular = () => ({ name: "x", compare: 40, comparePer: "kg" });
  const cost = (text: string) => estimateCost(lines(text), "book", { prices: [], regular }).lines[0]!.kronor;
  assert.equal(cost("ca 220 avrunna kikärtor på tetra"), 8.8);
  assert.equal(Math.round(energyOf("ca 220 avrunna kikärtor på tetra")!), 282);
  assert.equal(cost("50 köttbullar"), 30); // people do count those
  assert.equal(cost("50 kg potatis"), undefined);
  assert.equal(energyOf("50 kg potatis"), undefined);
});

test("a pot of herbs isn't priced as a jar", () => {
  const shelf = [{ name: "Oregano Burk", compare: 4400, comparePer: "kg" }, { name: "Oregano Burk", compare: 4300, comparePer: "kg" }, { name: "Oregano Klass 1", compare: 1000, comparePer: "kg" }];
  const product = (text: string, products = shelf) => estimateCost(lines(text), "book", { prices: [], regular: (n, v) => typicalPrice(n, products, v) }).lines[0]!.regular?.name;
  assert.deepEqual([product("1 kruka(or) Oregano"), product("2 msk färsk oregano"), product("1 tsk oregano")], ["Oregano Klass 1", "Oregano Klass 1", "Oregano Burk"]);
  assert.equal(product("1 kruka oregano", shelf.slice(0, 2)), undefined);
});

test("frozen food is also found among the rest", async () => {
  const known = { ärtor: { products: [{ name: "Ärtor Gröna Frysta", compare: 30, comparePer: "kg" }, { name: "Ärtor Gula", compare: 20, comparePer: "kg" }], fetchedAt: 1 }, "frysta ärtor": { products: [], fetchedAt: 1 } };
  const prices = await RegularPrices.open({ prices: async () => ({}) }, { loadPrices: async () => known, savePrices: async () => {} });
  for (const text of ["200 g frysta gröna ärtor", "200 g ärtor, frysta"]) assert.equal(estimateCost(lines(text), "book", { prices: [], regular: (n, v) => prices.of(n, v) }).lines[0]!.kronor, 6, text);
});
