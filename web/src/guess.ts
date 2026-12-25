// Guesses the category of a shopping list item from its name, offline.

/** The categories every list starts with, in the order of a typical shop. */
export const builtIn = {
  produce: "Fruit & veg",
  bakery: "Bakery",
  dairy: "Dairy",
  meat: "Meat & fish",
  frozen: "Frozen",
  pantry: "Pantry",
  baking: "Baking & spices",
  snacks: "Snacks & sweets",
  drinks: "Drinks",
  cleaning: "Cleaning & paper",
  care: "Health & beauty",
  baby: "Baby",
  pets: "Pets",
} as const;

export type BuiltIn = keyof typeof builtIn;

// Singular, except where the plural isn't regular. Comma separated, Swedish
// first. A word also covers compounds that end in it, so "mjölk" is enough for
// "havremjölk", and exceptions like "kokosmjölk" are listed where they belong.
const words: Record<BuiltIn, string> = {
  produce: `frukt, grönsak, grönsaker, äpple, äpplen, päron, banan, apelsin, clementin, citron, lime, vindruvor, druvor, melon, ananas, mango,
    kiwi, avokado, persika, nektarin, plommon, bär, jordgubbar, jordgubb, smultron, körsbär, blåbär, hallon, tomat, gurka, sallad, sallat, ruccola, rucola, spenat, lök, purjo,
    vitlök, potatis, sötpotatis, morot, morötter, palsternacka, rödbeta, rotselleri, selleri, paprika, chili, chilipeppar, chilli, chillipeppar, chilli peppar, chili peppar, peppar röd, peppar grön, spansk peppar, broccoli, blomkål, kål, zucchini,
    aubergine, squash, pumpa, svamp, champinjon, champinjoner, kantarell, portabello, portobello, shiitake, ingefära, majskolv, sparris, färska örter, basilika, persilja, koriander,
    dill, gräslök, mynta, rosmarin, timjan, rädisa, fänkål, sockerärtor, haricots verts, avocado, granatäpple, groddar,
    fruit, vegetable, veg, apple, pear, banana, orange, clementine, lemon, grape, pineapple, peach, nectarine, plum, berry, strawberry, blueberry,
    raspberry, tomato, cucumber, salad, lettuce, spinach, onion, leek, garlic, potato, carrot, parsnip, beetroot, celery, pepper, bell pepper,
    cauliflower, cabbage, kale, courgette, eggplant, pumpkin, mushroom, ginger, asparagus, herbs, basil, parsley, coriander, cilantro, mint,
    rosemary, thyme, radish, fennel, sugar snaps, green beans, corn on the cob, shallot, scallion, sprouts`,
  bakery: `bröd, limpa, fralla, baguette, bulle, kaka, tårta, tortilla, pitabröd, korvbröd, hamburgerbröd, croissant, bagel, ciabatta, levain, wienerbröd,
    bread, loaf, roll, bun, cake, pita, wrap, muffin, doughnut, donut, pastry, sourdough, naan`,
  dairy: `mjölk, filmjölk, fil, yoghurt, yogurt, kvarg, grädde, gräddfil, crème fraiche, creme fraiche, smör, margarin, ost, mozzarella, parmesan, pecorino, feta,
    havredryck, mandeldryck, sojadryck, halloumi, fetaost, färskost, cream cheese, keso, kesella, ägg, jäst, brie, burrata, mascarpone, ricotta, tofu, havregurt, bregott, smörgåsost, skyr,
    milk, cream, sour cream, butter, margarine, cheese, cheddar, egg, yeast, quark, kefir, cottage cheese, hummus`,
  meat: `kött, köttfärs, färs, kyckling, kycklingfilé, kycklinglår, filé, biff, entrecote, entrecôte, oxfilé, fläsk, fläskfilé, bacon, korv, falukorv, salsiccia, skinka,
    köttbullar, salami, leverpastej, pålägg, kalkon, lamm, fisk, lax, torsk, räkor, sill, makrill, tonfiskfilé, kaviar, chorizo, prosciutto, revben, karré,
    kotlett, högrev, kassler, fiskpinnar, musslor, sej, vegofärs,
    meat, mince, beef, steak, pork, chicken, turkey, lamb, sausage, ham, fish, salmon, cod, tuna steak, shrimp, prawn, herring, mackerel, meatballs, ribs, chop, mussels`,
  frozen: `glass, isglass, frysta, fryst, djupfryst, pommes, pommes frites, fryspizza, billys, ice cream, frozen, fries, ice cubes, popsicle, sorbet`,
  pantry: `pasta, spagetti, spaghetti, makaroner, penne, lasagneplattor, nudlar, ris, bulgur, couscous, quinoa, linser, bönor, kikärtor, ärtor, majs, krossade tomater, tomater krossade, passerade tomater, tomater passerade, hela tomater, tomater hela, hela skalade tomater, konserverade tomater, solroskärnor, solrosfrön, riven kokos, kokos riven, kronärtskockshjärtan, kronärtskockhjärtan,
    tomatpuré, tomatsås, konserv, tonfisk, oliver, olja, olivolja, rapsolja, vinäger, soja, sojasås, ketchup, senap, majonnäs, sås, pesto, buljong,
    fond, kokosmjölk, kokosgrädde, flingor, müsli, musli, granola, havregryn, gröt, sylt, marmelad, honung, jordnötssmör, nutella, knäckebröd, soppa,
    tacosås, tacokrydda, tacoskal, tortillachips, pickles, kapris, taco, inlagd gurka, saltgurka, ättiksgurka, smörgåsgurka,
    macaroni, noodle, rice, lentil, beans, bean, chickpea, chickpeas, peas, corn, sweetcorn, chopped tomatoes, crushed tomatoes, tinned tomatoes, canned tomatoes,
    tomato paste, passata, tuna, olive, oil, vinegar, soy sauce, mustard, mayonnaise, mayo, sauce, stock, broth, coconut milk, coconut cream, cereal, muesli, oats, oatmeal, porridge,
    jam, marmalade, honey, peanut butter, crispbread, soup, capers, tahini`,
  baking: `mjöl, vetemjöl, socker, strösocker, florsocker, salt, peppar, svartpeppar, vitpeppar, krydda, kanel, kardemumma, bakpulver, vaniljsocker, kakao, bakchoklad, sirap, potatismjöl,
    maizena, spiskummin, kummin, curry, gurkmeja, oregano, paprikapulver, chilipulver, vitlökspulver, lagerblad, ströbröd, kokosflingor, mandelmjöl, bikarbonat, nejlika,
    flour, sugar, icing sugar, black pepper, white pepper, spice, cinnamon, cardamom, baking powder, baking soda, vanilla, cocoa, syrup, cornstarch, cumin, turmeric, paprika powder,
    bay leaves, breadcrumbs, nutmeg, cloves`,
  snacks: `chips, godis, choklad, chokladkaka, nötter, jordnötter, cashewnötter, mandel, kex, popcorn, crostini, pistaschkärnor, pistagekärnor, dipp, dippmix, lösgodis, tuggummi, russin, ostbågar, valnötter, dadlar, kakor, digestive,
    crisps, candy, sweets, chocolate, nuts, nut, peanut, cashew, almond, almonds, walnut, biscuit, cookie, cracker, gum, raisin, liquorice, dates`,
  drinks: `läsk, juice, saft, vatten, mineralvatten, kolsyrat vatten, öl, vin, kaffe, te, cola, coca-cola, coca cola, pepsi, fanta, loka, ramlösa, cider, glögg, energidryck, dryck, måltidsdryck,
    julmust, must, apelsinjuice, bryggkaffe, kaffebönor, snabbkaffe, tepåsar, oboy, o'boy, smoothie, alkoholfritt,
    soda, squash drink, water, sparkling water, beer, wine, coffee, coffee beans, tea, lemonade, drink, tonic`,
  cleaning: `toalettpapper, toapapper, hushållspapper, servett, diskmedel, maskindiskmedel, disktablett, disktabletter, tvättmedel, sköljmedel, rengöring, såpa, sopsäck, sopsäckar, soppåse, soppåsar,
    påse, påsar, plastfolie, folie, aluminiumfolie, bakplåtspapper, disktrasa, svinto, disksvamp, glödlampa, lampa, batteri, batterier, ljus, värmeljus, tändstickor, fryspåsar, klorin, spray, papper, kaffefilter,
    toilet paper, loo roll, toilet roll, kitchen roll, kitchen paper, paper towel, napkin, detergent, dish soap, washing-up liquid, dishwasher tablet, laundry, fabric softener,
    bleach, bin bag, bin liner, trash bag, foil, cling film, baking paper, parchment, sponge, light bulb, battery, candle, matches, cleaner, coffee filter`,
  care: `schampo, balsam, tvål, duschtvål, duschkräm, tandkräm, tandborste, tandtråd, deodorant, deo, rakhyvel, rakblad, hudkräm, handkräm, solkräm, kräm, plåster, alvedon, ipren, bindor, tamponger,
    bomull, topz, vitamin, vitaminer, munskölj, värktabletter, nässpray, läppbalsam, hårspray, lotion,
    shampoo, conditioner, soap, shower gel, toothpaste, toothbrush, floss, razor, razor blade, sunscreen, plaster, band-aid, painkiller, paracetamol, ibuprofen, tampon, pads, cotton, mouthwash, lip balm`,
  baby: `blöja, blöjor, våtservett, våtservetter, barnmat, välling, bröstmjölksersättning, napp, klämmis, nappy, diaper, wipes, baby food, formula, dummy, pacifier`,
  pets: `kattmat, hundmat, kattsand, hundgodis, kattgodis, fågelfrön, fågelmat, tuggben, cat food, dog food, cat litter, dog treats, pet food, bird seed`,
};

const known = new Map<string, BuiltIn>();
for (const [category, list] of Object.entries(words)) for (const w of list.split(",")) known.set(w.trim().replace(/\s+/g, " "), category as BuiltIn);

/** These endings are too common in unrelated words. */
const wholeWordsOnly = new Set(["fil", "te", "öl", "vin", "ham", "tea", "rice", "nut", "gum", "chop", "deo", "roll", "must", "wrap", "corn", "cod", "lime"]);

/** The singular forms a word might have. */
function forms(word: string): string[] {
  const out = [word];
  const endings: [RegExp, string][] = [
    [/ies$/, "y"], [/es$/, ""], [/s$/, ""], // berries, tomatoes, carrots
    [/or$/, "a"], [/ar$/, "e"], [/ar$/, ""], [/er$/, ""], // gurkor, bullar, svampar, tomater
  ];
  for (const [ending, singular] of endings) if (word.length > 3 && ending.test(word)) out.push(word.replace(ending, singular));
  return out;
}

export function guessCategory(name: string): BuiltIn | undefined {
  const parts = name.normalize("NFC").toLowerCase().match(/[\p{L}'’-]+/gu) ?? [];
  if (parts.some((w) => /^(frozen|fryst|frysta|djupfryst|djupfrysta)$/.test(w))) return "frozen";
  // What a thing is comes last in both languages: chocolate milk, mjölkchoklad.
  // Words that say nothing, as in "mjölk ekologisk", are skipped.
  for (let end = parts.length; end > 0; end--) {
    for (let start = Math.max(0, end - 3); start < end; start++) {
      for (const form of forms(parts.slice(start, end).join(" "))) {
        const category = known.get(form);
        if (category) return category;
      }
    }
    const last = parts[end - 1]!;
    for (let cut = 1; cut <= last.length - 3; cut++) {
      for (const form of forms(last.slice(cut))) {
        const category = form.length >= 3 && !wholeWordsOnly.has(form) && known.get(form);
        if (category) return category;
      }
    }
  }
  return undefined;
}

// Words in the names that Swedish chains give their departments, in order:
// "Mejeri, ost & ägg", "Kött, chark & fågel", "Frukt & grönt".
const departments: [RegExp, BuiltIn][] = [
  [/fryst|glass/, "frozen"],
  [/frukt|grönt|grönsak/, "produce"],
  [/mejeri|\bost/, "dairy"],
  [/kött|chark|fågel|fisk|skaldjur/, "meat"],
  [/bröd/, "bakery"],
  [/godis|snacks/, "snacks"],
  [/dryck/, "drinks"],
  [/barn/, "baby"],
  [/djur/, "pets"],
  [/städ|tvätt|disk|papper/, "cleaning"],
  [/hygien|skönhet|hälsa|apotek/, "care"],
  [/skafferi/, "pantry"],
];

/** The category that a chain's department stands for, if it's clear. */
export function departmentCategory(name: string): BuiltIn | undefined {
  const lower = name.normalize("NFC").toLowerCase();
  return departments.find(([words]) => words.test(lower))?.[1];
}
