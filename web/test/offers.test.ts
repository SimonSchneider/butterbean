import assert from "node:assert/strict";
import { test } from "node:test";
import { departmentCategory } from "../src/guess.ts";
import { OfferIndex } from "../src/offers/match.ts";
import { Offers, type BranchOffers } from "../src/offers/offers.ts";

// Written for these tests in the style of Swedish offers, not taken from a store.
const names = [
  "Rödlök", "Gul lök i nät", "Mellanmjölk 1,5%", "Kokosmjölk", "Mjölkchoklad", "Nötfärs 12%", "Körsbärstomater", "Krossade tomater", "Bryggkaffe",
  "Kycklinggryta med ris", "Potatis- & purjolökssoppa", "Vispgrädde", "Chips Sourcream & Onion", "Smör normalsaltat", "Färsk laxfilé",
  "Morötter", "Ägg 15-pack", "Kattmat med lax", "Basmatiris", "Avokado", "Tomatketchup", "Schampo kokos", "Jordnötssmör",
];

test("offers are found by what they are", () => {
  const index = new OfferIndex(names.map((name) => ({ name })));
  const expected: Record<string, string[]> = {
    lök: ["Gul lök i nät", "Rödlök"], "gul lök": ["Gul lök i nät"], lökar: ["Gul lök i nät", "Rödlök"], rödlökar: ["Rödlök"], salladslök: [],
    mjölk: ["Mellanmjölk 1,5%"], kokosmjölk: ["Kokosmjölk"], köttfärs: ["Nötfärs 12%"], tomat: ["Körsbärstomater"], tomater: ["Körsbärstomater"],
    "krossade tomater": ["Krossade tomater"], ris: ["Basmatiris"], potatis: [], grädde: ["Vispgrädde"], vispgrädde: ["Vispgrädde"],
    "färsk lax": [], laxfilé: ["Färsk laxfilé"], morot: ["Morötter"], ägg: ["Ägg 15-pack"], smör: ["Smör normalsaltat"], osaltat: [], "": [],
    "mogna avokador": ["Avokado"], kaffe: ["Bryggkaffe"], jordnötssmör: ["Jordnötssmör"],
  };
  for (const [name, want] of Object.entries(expected)) assert.deepEqual(index.find(name).map((o) => o.name), want, name);
  for (const name of names) assert.equal(index.find(name)[0]?.name, name, `${name} finds itself`);
});

test("plurals are found, and blends aren't what they contain", () => {
  const index = new OfferIndex([{ name: "Äpple Aroma Klass 1" }, { name: "Havssalt Smör & Raps 82%" }, { name: "Smör Normalsaltat 82%" }]);
  assert.deepEqual(index.find("Äpplen").map((o) => o.name), ["Äpple Aroma Klass 1"]);
  assert.deepEqual(index.find("Smör").map((o) => o.name), ["Smör Normalsaltat 82%"]);
});

test("a chain's departments are the app's categories", () => {
  const expected = { "Mejeri, ost & ägg": "dairy", "Kött, chark & fågel": "meat", "Bröd & kakor": "bakery", Skafferi: "pantry", "Frukt & grönt": "produce", Färdigmat: undefined };
  for (const [name, category] of Object.entries(expected)) assert.equal(departmentCategory(name), category, name);
});

test("pickles aren't cucumbers", () => {
  const index = new OfferIndex([{ name: "Saltgurka/Ättiksgurka" }, { name: "Slanggurka" }]);
  assert.deepEqual(index.find("Gurka").map((o) => o.name), ["Slanggurka"]);
  assert.deepEqual(index.find("Saltgurka").map((o) => o.name), ["Saltgurka/Ättiksgurka"]);
});

test("another product with the same word in its name isn't it", () => {
  const index = new OfferIndex(
    ["Smaksatt olivolja", "Rapsolja", "Inlagd chili", "Nötkorv Persilja & Vitlök", "Persilja Kruka", "Fruktdryck mango", "Yoghurt jordgubb & smultron", "Yoghurt Naturell", "Kallrökt lax", "Julskinka av rapsgris",
      "Rågkex Cheddar Cheese", "Rökt ost", "Lagrad ost", "Inlagd sill", "Rökt skinka"].map((name) => ({ name })),
  );
  const expected: Record<string, string[]> = {
    olivolja: [], rapsolja: ["Rapsolja"], "röd chili": [], "inlagd jalapeño": ["Inlagd chili"], persilja: ["Persilja Kruka"], vitlök: [], mango: [], yoghurt: ["Yoghurt Naturell"], lax: [], ris: [],
    cheddar: [], ost: ["Lagrad ost"], sill: ["Inlagd sill"], skinka: ["Rökt skinka", "Julskinka av rapsgris"],
  };
  for (const [name, want] of Object.entries(expected)) assert.deepEqual(index.find(name).map((o) => o.name), want, name);
});

test("offers are kept for offline use and end on their last day", async () => {
  let saved: Record<string, BranchOffers> = {};
  const cache = { loadOffers: async () => saved, saveOffers: async (all: typeof saved) => void (saved = all) };
  const shop = { chain: "hemkop", branch: "1" };
  const offers = [
    { id: "a", name: "Smör", deal: "45 kr", from: "2026-12-21", to: "2026-12-27" },
    { id: "b", name: "Ägg", deal: "25 kr", from: "2026-12-28" },
  ];
  let calls = 0;
  const online = await Offers.open({ branchOffers: async () => (calls++, { offers, fetchedAt: 1, failing: false }) }, cache);
  await online.refresh([shop, shop, { chain: "", branch: "" }]);
  await online.refresh([shop]);
  assert.equal(calls, 1);

  const offline = await Offers.open({ branchOffers: () => Promise.reject(new Error("offline")) }, cache);
  await offline.refresh([shop]);
  const on = (day: string) => offline.current(shop, new Date(`${day}T12:00`)).map((o) => o.name);
  assert.deepEqual([on("2026-12-20"), on("2026-12-27"), on("2026-12-28")], [[], ["Smör"], ["Ägg"]]);
  assert.equal(offline.index(shop, new Date("2026-12-27T12:00")).find("smör").length, 1);
  assert.equal(offline.index(shop, new Date("2026-12-28T12:00")).find("smör").length, 0);
});
