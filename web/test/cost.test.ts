import assert from "node:assert/strict";
import { test } from "node:test";
import type { Offer } from "../src/offers/offers.ts";
import { RegularPrices, typicalPack, typicalPrice, type KnownPrices } from "../src/offers/regular.ts";
import { comparable, estimateCost, formatShare, priceName, roundCost, savings } from "../src/recipes/cost.ts";
import type { Row } from "../src/sync/store.ts";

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
