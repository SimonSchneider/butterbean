import assert from "node:assert/strict";
import { test } from "node:test";
import { departmentCategory } from "../src/guess.ts";
import { OfferIndex } from "../src/offers/match.ts";
import { typicalPrice } from "../src/offers/regular.ts";
import { readName } from "../src/names.ts";
import { priceName } from "../src/recipes/cost.ts";
import { lookupName, parseIngredient } from "../src/recipes/ingredient.ts";
import { Offers, shortDeal, type BranchOffers } from "../src/offers/offers.ts";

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
      "Rågkex Cheddar Cheese", "Rökt ost", "Lagrad ost", "Inlagd sill", "Rökt skinka", "Vitlök & Örter 28%", "Färskost Vitlök & Örter"].map((name) => ({ name })),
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

test("shops write names in another order, in parts, and with other accents", () => {
  // For each ingredient a product as Primat names them, and maybe one that isn't it.
  const expected: [string, string, string?][] = [
    ["1 rödlök", "Lök Röd Klass 1", "Lök Gul"], ["0.5 st, röd/röda Lök", "Lök Röd Klass 1", "Lök Gul"], ["1 krossade tomater", "Tomater Krossade"], ["1 passerade tomater", "Tomater Krossade"],
    ["1/2 dl hackade pistagenötter", "Pistaschnötter Rostade Saltade"], ["1/2 dl pistagenötter", "Pistaschkärnor Naturella"], ["200 g bladspenat", "Blad Spenat"], ["2 dl crème fraîche", "Crème Fraiche 34%"],
    ["1 isbergssallad", "Sallad Isberg Klass 1"], ["2 schalottenlökar", "Lök Schalotten"], ["1 msk äppelcidervinäger", "Äppelcider Vinäger"], ["100 g gruyère", "Gruyére"], ["200 g haloumi", "Halloumi"],
    ["200 g halloumiost", "Halloumi"], ["2 dl havremjölk", "Havredryck"], ["1 msk maizena", "Majsstärkelse"], ["2 äggulor", "Ägg 12-pack"], ["200 g keso", "Cottage Cheese Naturell"],
    ["2 portabello", "Portobellosvamp"], ["2 stjälkselleri", "Bladselleri"], ["5 dl vaniljglass", "Glass Vanilj"], ["100 g shiitakesvamp", "Shiitake"], ["2 dl pärlcouscous eller matvete", "Pärlcouscous"],
    ["2 dl hackad färsk persilja", "Persilja Blad", "Vitlök Persilj Crostini"], ["0.5 st Gurka", "Gurka Import", "Gammeldags Krispig Gurka"],
    ["2 medelstor(t)/medelstora Purjolök, fler än receptet", "Purjolök St Klass 1", "Potatissallad Purjolök Gårdsmärkt"], ["2 msk färskpressad citronjuice", "Citronjuice", "Citron Lime Blandsaft Pet"],
    ["1 paket färska lasagneplattor (à 200 g)", "Lasagneplattor Färska", "Makaroner Pasta"], ["1 dl pumpafrön", "", "Müsli Pumpafrön"],
  ];
  const found = expected.map(([line, right, wrong]) => {
    const products = [wrong, right].filter(Boolean).map((name, i) => ({ name: name!, compare: 10 + i, comparePer: "kg" }));
    return [line, typicalPrice(priceName(lookupName(parseIngredient(line))), products)?.name ?? ""];
  });
  assert.deepEqual(found, expected.map(([line, right]) => [line, right]));
});

test("a wrong product is worse than none", () => {
  const price = (line: string, name: string) => typicalPrice(priceName(lookupName(parseIngredient(line))), [{ name, compare: 10, comparePer: "kg" }])?.name;
  for (const [line, name] of [
    ["2 förp pastasås basilika (à 390 g)", "Basilika"], ["2 förp Tomater, hela konserverade körsbärstomater", "Tomat Mix Klass 1"], ["1 stånd Fänkål", "Salsiccia Fänkål"],
    ["3 dl quinoa", "Knäckebröd Fullkornsråg Quinoa"], ["400 g rödkål", "Rödkål Klassisk"], ["½ st Chili", "Chili Original Burk"], ["250 g sparris", "Sparris i Bitar"],
    ["2 tsk Sriracha 1-2 tsk", "Sriracha Mayo"], ["1 tsk chipotle", "Chipotle Mayo"], ["1 dl solrosfrön", "Müsli Solrosfrön"], ["1 dl kokosflingor", "Granola Kokos"], ["3 dl quinoa", "Havre & Quinoa Gröt"], ["400 g laxfilé(er)", "Lax Varmr Portion"],
  ] as const) assert.equal(price(line, name), undefined, line);
  for (const [line, name] of [
    ["2 förp pastasås basilika (à 390 g)", "Pastasås Basilika"], ["2 förp Tomater, hela konserverade körsbärstomater", "Tomater Hela Skalade"], ["400 g rödkål", "Rödkål Klass 1"], ["3 dl quinoa", "Quinoa Röd"],
    ["2 portabello", "Portabello Svamp"], ["1 burk kronärtskockhjärtan", "Kronärtskocks- Hjärtan"], ["50 g pecorinoost", "Pecorino-ost"], ["50 g pecorino", "Pecorino Riven"], ["100 g shiitakesvamp", "Svamp Shi-take"],
    ["200 g tempeh", "Tempeh Naturell Fryst"], ["1 påse tortillachips", "Tortillachips Havssalt"], ["300 g quorn", "Quorn Bitar Frysta"], ["300 g quorn", "Quorn Filéer"],
    ["200 g fryst majs", "Majskorn Ekologisk Frysta"], ["1 kg färskpotatis", "Potatis Färsk"], ["1 dl solrosfrön", "Solroskärnor"], ["1 dl kokosflingor", "Kokos Riven"],
    ["200 g frysta gröna ärtor", "Ärtor Frysta"], ["2 dl pärlcouscous", "Pärlcouscous"], ["400 g laxfilé(er)", "Laxfilé"], ["1 st, röd/röda Chilipeppar", "Chilipeppar Röd"], ["3.2 dl torkade svarta bönor", "Svarta Bönor Torkade"],
    ["4 dl kronärtskockhjärtan", "Kronärtskockshjärtan"], ["1 tsk chipotle", "Chipotle Paste Hot"],
  ] as const) assert.equal(price(line, name), name, line);
});

test("chili is sold as pepper, and forms in a name don't matter", () => {
  const typical = (line: string, names: string[]) => {
    const { variety } = readName(lookupName(parseIngredient(line)));
    return typicalPrice(priceName(lookupName(parseIngredient(line))), names.map((name, i) => ({ name, compare: 10 + i, comparePer: "kg" })), variety)?.name;
  };
  const chili = ["Peppar Röd Klass 1", "Peppar Grön Klass 1", "Chillipeppar Mix", "Svartpeppar Hel", "Chilli Flakes"];
  for (const [line, names, right] of [
    ["1 st, röd/röda Chilipeppar", chili, "Peppar Röd Klass 1"], ["1 röd chili", chili, "Peppar Röd Klass 1"], ["1 grön chili", chili, "Peppar Grön Klass 1"], ["2 chilipeppar", chili, "Peppar Grön Klass 1"],
    ["1 röd chili", ["Chilli Peppar Röd Kl1"], "Chilli Peppar Röd Kl1"], ["1 röd paprika", chili, undefined], ["1 chili", ["Chilli Flakes"], undefined], ["1 dl kakao", ["Kakao Pulver"], "Kakao Pulver"],
    ["250 g tinad, fryst bladspenat", ["Flankstek Frystinad", "Bladspenat Fryst"], "Bladspenat Fryst"], ["1 dl vodka", ["Salsa Pineapple Vodka"], undefined],
    ["1 dl fryst dill (eller annan ört)", ["Fiskgratäng Dill Fryst", "Dill Finhackad Fryst"], "Dill Finhackad Fryst"], ["1 msk rosmarin, grovhackad", ["Rosmarin Fröknäcke 8-pack", "Rosmarin Klass 1"], "Rosmarin Klass 1"],
    ["2 Färska salsiccia korv", ["Varmkorv", "Salsiccia Fänkål"], "Salsiccia Fänkål"], ["1 dl pumpafrön", ["Müsli Pumpafrön", "Pumpakärnor"], "Pumpakärnor"], ["400 g quornfärs", ["Färs Mince Fryst"], "Färs Mince Fryst"],
    ["2 liten /små bakpotatis", ["Bakpotatis Klass 1"], "Bakpotatis Klass 1"], ["1 liten/litet naanbröd", ["Naanbröd Vitlök"], undefined], ["1 liten/litet naanbröd", ["Naanbröd"], "Naanbröd"],
    ["1 burk avrunnen/avrunnet kronärtskocka i vatten", ["Kronärtskocks- Hjärtan"], "Kronärtskocks- Hjärtan"], ["avrunnen/avrunnet kronärtskocka à 400 g", ["Kronärtskocks- Hjärtan"], "Kronärtskocks- Hjärtan"],
  ] as [string, string[], string | undefined][]) assert.equal(typical(line, names), right, line);
});

test("a deal is short on a price tag", () => {
  assert.equal(shortDeal("Köp 3 betala för 2"), "3 för 2");
  assert.equal(shortDeal("Ta 4, betala för 3"), "4 för 3");
  for (const deal of ["2 för 45 kr", "89,90 kr/kg", "30 % rabatt"]) assert.equal(shortDeal(deal), deal);
});
