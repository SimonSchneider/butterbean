import assert from "node:assert/strict";
import { test } from "node:test";
import { covers, readName } from "../src/names.ts";
import { OfferIndex } from "../src/offers/match.ts";
import { typicalPrice } from "../src/offers/regular.ts";
import { estimateCost } from "../src/recipes/cost.ts";

const key = (name: string) => JSON.stringify(readName(name));

test("the same thing under other names", () => {
  for (const names of [
    "potatis, potatisar, stora potatisar, Kokt potatis, potato",
    "fast potatis, fasta potatisar, fast kokande potatis, potatis av fast sort, Potatis Fast",
    "mjölig potatis, mjöliga potatisar",
    "rödlök, röd lök, röda lökar, finhackad röd lök, red onion",
    "gul lök, gula lökar, 'stor' gul lök",
    "röd chili, färsk röd chili, röd chilipeppar",
    "koriander, färsk koriander, hackad koriander, cilantro",
    "malen koriander, ground coriander",
    "krossade tomater, hackade tomater, crushed tomatoes",
    "smör, rumsvarmt smör, butter, smör till stekning",
    "kycklingfilé, kycklingfiléer, kycklingbröst",
    "hel kyckling, whole chicken",
  ]) {
    const [first, ...others] = names.replaceAll("'", "").split(", ");
    for (const o of others) assert.equal(key(o), key(first!), `${o} is ${first}`);
  }
});

test("things that only sound the same", () => {
  for (const names of [
    "potatis, fast potatis, mjölig potatis, sötpotatis, färskpotatis, potatismjöl, King Edward potatis",
    "lök, gul lök, rödlök, vitlök, purjolök",
    "chili, röd chili, jalapeño, chilipulver, chiliflakes",
    "koriander, malen koriander, torkad koriander, korianderfrö",
    "nötfärs, vegansk nötfärs, blandfärs",
    "mjölk, mjölk 3%, mjölk 0,5%, laktosfri mjölk, mellanmjölk",
    "tomat, krossade tomater, hela tomater, körsbärstomater",
    "ost, riven ost",
    "kyckling, hel kyckling, kycklingfilé",
    "socker, sockor, lime, lim, kol, kola",
    "servetter, stora servetter",
    "färsk pasta, pasta",
  ]) {
    const all = names.split(", ");
    assert.equal(new Set(all.map(key)).size, all.length, all.map(key).join(" "));
  }
  for (const odd of ["", "!", "2"]) assert.equal(readName(odd).food, odd);
});

test("a general name covers its kinds", () => {
  for (const [general, name, yes] of [
    ["chili", "färsk röd chili", true], ["chili", "jalapeño", true], ["röd chili", "chili", false], ["röd chili", "grön chili", false],
    ["chili", "chilipulver", false], ["koriander", "hackad koriander", true], ["koriander", "malen koriander", false], ["nötfärs", "vegansk nötfärs", false],
  ] as const) assert.equal(covers(general, name), yes, `${general}, ${name}`);
});

test("offers are for the right kind", () => {
  const index = new OfferIndex(
    ["Potatis Mjölig", "Potatis Klass 1", "Potatis Fast Klass 1", "Rödlök", "Gul Lök", "Koriander Malen", "Koriander Kruka", "Chili Röd", "Vegansk Nötfärs", "Smör Normalsaltat", "Kanel Malen", "Mjölk Laktosfri"].map((name) => ({ name })),
  );
  const expected: Record<string, string[]> = {
    "fast kokande potatis": ["Potatis Fast Klass 1", "Potatis Klass 1"], "mjölig potatis": ["Potatis Mjölig", "Potatis Klass 1"],
    "röd lök": ["Rödlök"], "gul lök": ["Gul Lök"], koriander: ["Koriander Kruka"], "röd chilipeppar": ["Chili Röd"], "grön chili": [],
    nötfärs: [], "osaltat smör": [], smör: ["Smör Normalsaltat"], kanel: ["Kanel Malen"], "laktosfri mjölk": ["Mjölk Laktosfri"],
  };
  for (const [name, want] of Object.entries(expected)) assert.deepEqual(index.find(name).map((o) => o.name), want, name);
  assert.equal(index.find("potatis").length, 3);
});

test("the ordinary price is that of the variety, or else of the food", () => {
  const shelf = [["Potatis Mjölig", 10], ["Potatis Fast", 20], ["Potatis", 14]].map(([name, compare]) => ({ name, compare, comparePer: "kg" }) as never);
  const cost = (text: string, products = shelf) =>
    estimateCost([{ text, heading: false }], "book", { prices: [], regular: (name, variety) => typicalPrice(name, products, variety) }).kronor;
  assert.deepEqual([cost("1 kg fast potatis"), cost("1 kg potatis"), cost("1 kg mjölig potatis")], [20, 14, 10]);
  assert.equal(cost("1 kg fast potatis", [shelf[0]!]), 10);
});
