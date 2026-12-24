import assert from "node:assert/strict";
import { test } from "node:test";
import type { Offer } from "../src/offers/offers.ts";
import { comparable, estimateCost, roundCost } from "../src/recipes/cost.ts";
import type { Row } from "../src/sync/store.ts";

const price = (name: string, kronor: number, quantity: number, unit: string, scope = "book") => ({ id: name + scope, scope, name, kronor, quantity, unit }) as Row<"price">;
const lines = (...texts: string[]) => texts.map((text) => ({ text, heading: false }));
const none = () => [];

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
    const got = estimateCost(lines(text), [p], "book", none).lines[0]!.kronor;
    assert.equal(got === undefined ? got : Number(got.toFixed(2)), kronor, text);
  }
  assert.equal(comparable({ text: "2 dl gojibär", name: "gojibär" }, 200, "g"), false);
});

test("the cost says which prices are missing", () => {
  const smet = [...lines("3 dl vetemjöl", "3 ägg", "1/2 tsk salt", "2 krm kanel", "smör till stekning"), { text: "Till servering", heading: true }];
  const some = estimateCost(smet, [price("ägg", 3, 1, "")], "book", none);
  assert.deepEqual([some.known, some.lines.length, some.unsure, some.skipped], [1, 2, true, ["smör till stekning"]]);
  const all = estimateCost(smet, [price("ägg", 3, 1, ""), price("vetemjöl", 20, 2, "kg")], "book", none);
  assert.deepEqual([roundCost(all.kronor), all.unsure], [11, false]);
});

test("an offer counts when it's cheaper, and the book's own price comes first", () => {
  const offer = (compare: number) => () => [{ offer: { id: "1", name: "Smör", deal: "", compare, comparePer: "kg" } as Offer, shop: { name: "Coop" } as Row<"shop"> }];
  const prices = [price("smör", 200, 1, "kg", "other"), price("smör", 100, 1, "kg")];
  const cost = (compare: number) => estimateCost(lines("100 g smör"), prices, "book", offer(compare)).lines[0]!;
  assert.deepEqual([cost(90).kronor, cost(90).offer?.shop.name], [9, "Coop"]);
  assert.deepEqual([cost(110).kronor, cost(110).offer], [10, undefined]);
});
