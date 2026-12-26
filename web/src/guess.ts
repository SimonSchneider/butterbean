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
  produce: `frukt, grönsak, klementin, grönsaker, äpple, äpplen, päron, banan, apelsin, clementin, citron, lime, vindruvor, druvor, melon, ananas, mango,
    kiwi, avokado, persika, nektarin, plommon, bär, jordgubbar, jordgubb, smultron, körsbär, blåbär, hallon, tomat, gurka, sallad, sallat, ruccola, rucola, spenat, lök, purjo,
    vitlök, potatis, sötpotatis, morot, morötter, palsternacka, rödbeta, rotselleri, selleri, paprika, chili, chilipeppar, chilli, chillipeppar, chilli peppar, chili peppar, peppar röd, peppar grön, spansk peppar, broccoli, blomkål, kål, zucchini,
    aubergine, squash, pumpa, svamp, champinjon, champinjoner, kantarell, portabello, portobello, shiitake, ingefära, majskolv, sparris, färska örter, basilika, persilja, koriander,
    dill, gräslök, mynta, rosmarin, timjan, rädisa, fänkål, sockerärtor, haricots verts, avocado, granatäpple, groddar,
    fruit, vegetable, veg, apple, pear, banana, orange, clementine, lemon, grape, pineapple, peach, nectarine, plum, berry, strawberry, blueberry,
    raspberry, tomato, cucumber, salad, lettuce, spinach, onion, leek, garlic, potato, carrot, parsnip, beetroot, celery, pepper, bell pepper,
    cauliflower, cabbage, kale, courgette, eggplant, pumpkin, mushroom, ginger, asparagus, herbs, basil, parsley, coriander, cilantro, mint,
    rosemary, thyme, radish, fennel, sugar snaps, green beans, corn on the cob, shallot, scallion, sprouts,
    kaki, litchi, pomelo, rabarber, fikon, lingon, tranbär, björnbär, vinbär, krusbär, kålrot, persiljerot, jordärtskocka, pepparrot,
    vitlöksklyfta, broccolibuketter, blomkålshuvud, pak choi, bok choy, kronärtskocka, salvia, dragon, mejram, körvel, citronskal, citronzest,
    citronmeliss, citrongräs, kokosnöt, papaya, passionsfrukt, grapefrukt, satsumas, mandarin, jalapeño, jalapeno,
    habanero, granatäppelkärnor, mangold, bladselleri, okra, edamame, tomatmix, fig, rhubarb, cherry, cherries, cranberry, blackberry,
    pomegranate, celeriac, chives, bok choi, rocket, arugula, romaine, sage, tarragon, chervil, artichoke, swede, lemongrass, coconut,
    passion fruit, grapefruit, satsuma, lemon zest, butternut squash, chard`,
  bakery: `bröd, limpa, fralla, baguette, bulle, kaka, tårta, tortilla, pitabröd, korvbröd, hamburgerbröd, croissant, bagel, ciabatta, levain, wienerbröd, lingongrova,
    bread, loaf, roll, bun, cake, pita, wrap, muffin, doughnut, donut, pastry, sourdough, naan,
    kavring, skorpa, skorpor, toast, brödskivor, tunnbröd, fiberrost, originalrost, bullar, semla, semlor, lussekatt, lussekatter, pepparkaksdeg,
    pinsa, focaccia, brioche, briochebullar, crumpet, scones, scone, pie`,
  dairy: `mjölk, filmjölk, fil, yoghurt, yogurt, kvarg, grädde, gräddfil, crème fraiche, creme fraiche, smör, margarin, ost, mozzarella, parmesan, pecorino, feta,
    havredryck, mandeldryck, sojadryck, halloumi, fetaost, färskost, cream cheese, keso, kesella, ägg, jäst, brie, burrata, mascarpone, ricotta, tofu, havregurt, bregott, smörgåsost, skyr,
    milk, cream, sour cream, butter, margarine, cheese, cheddar, egg, yeast, quark, kefir, cottage cheese, hummus,
    ghee, milda, imat, matlagningsbas, fraiche, lättfraiche, crème fraice, philadelphia, gouda, svecia, grevé, herrgård, edamer, gruyère,
    gruyere, emmentaler, emmental, parmigiano, grana padano, haloumi, gorgonzola, chèvre, chevre, camembert, comté, manchego, paneer, taleggio,
    cambozola, appenzeller, raclette, äggula, äggulor, äggvita, äggvitor, smördeg, smördegsplattor, filodeg, pajdeg, pizzadeg, färsk pasta,
    färsk tagliatelle, färsk fettuccine, färsk lasagne, färsk tortellini, färsk ravioli, färsk gnocchi, tzatziki, guacamole, växtdryck,
    risifrutti, pudding, oatly, puff pastry, filo pastry, shortcrust pastry, oat drink, almond drink, soy drink, tempeh`,
  meat: `kött, köttfärs, färs, kyckling, kycklingfilé, kycklinglår, filé, biff, entrecote, entrecôte, oxfilé, fläsk, fläskfilé, bacon, korv, falukorv, salsiccia, skinka,
    köttbullar, salami, leverpastej, pålägg, kalkon, lamm, fisk, lax, torsk, räkor, sill, makrill, tonfiskfilé, kaviar, chorizo, prosciutto, revben, karré,
    kotlett, högrev, kassler, fiskpinnar, musslor, sej, vegofärs,
    meat, mince, beef, steak, pork, chicken, turkey, lamb, sausage, ham, fish, salmon, cod, tuna steak, shrimp, prawn, herring, mackerel, meatballs, ribs, chop, mussels,
    grytbitar, chuck, sirloin, striploin, rib eye, ribeye, flankstek, lammstek, skinkstek, stek, oxbringa, brisket, renskav, fläskbog, pancetta, guanciale, hot dog,
    kabanoss, cabanossi, kycklingbröst, kycklingbröstfile, kycklingklubbor, kycklingvingar, kycklingkebab, kebab, ankbröst, anka, duck, laxsida,
    torskrygg, kolja, rödspätta, strömming, räka, kräftstjärtar, kräftor, krabba, hummer, ansjovis, sardeller, stenbitsrom, löjrom, caviarmix,
    skagenröra, gubbröra, hamburgare, minihamburgare, burgare, wallenbergare, fläsklägg, isterband, pannbiff, paté, carpaccio, mortadella,
    bresaola, quornbitar, sojabitar, älgkött, hjort, bläckfisk, pilgrimsmussla, pilgrimsmusslor, röding, gös, abborre, tonfiskbiff, crab,
    lobster, anchovy, burger, burgers, duck breast, haddock, plaice, trout, squid, octopus, scallops, pepperoni`,
  frozen: `glass, isglass, frysta, fryst, djupfryst, pommes, pommes frites, fryspizza, billys, ice cream, frozen, fries, ice cubes, popsicle, sorbet,
    pizza, potatisgratäng, janssons frestelse, iskuber, isbitar, is, glasspinnar, färdigrätter, vårrullar, chicken nuggets, nuggets, hash browns,
    spring rolls`,
  pantry: `pasta, spagetti, spaghetti, makaroner, penne, lasagneplattor, nudlar, ris, bulgur, couscous, quinoa, linser, bönor, kikärtor, ärtor, majs, krossade tomater, tomater krossade, passerade tomater, tomater passerade, hela tomater, tomater hela, hela skalade tomater, konserverade tomater, solroskärnor, solrosfrön, riven kokos, kokos riven, kronärtskockshjärtan, kronärtskockhjärtan,
    tomatpuré, tomatsås, konserv, tonfisk, oliver, olja, olivolja, rapsolja, vinäger, soja, sojasås, ketchup, senap, majonnäs, sås, pesto, buljong,
    fond, kokosmjölk, kokosgrädde, flingor, müsli, musli, granola, havregryn, gröt, sylt, marmelad, honung, jordnötssmör, nutella, knäckebröd, soppa,
    tacosås, tacokrydda, tacoskal, tortillachips, pickles, kapris, taco, inlagd gurka, saltgurka, ättiksgurka, smörgåsgurka,
    macaroni, noodle, rice, lentil, beans, bean, chickpea, chickpeas, peas, corn, sweetcorn, chopped tomatoes, crushed tomatoes, tinned tomatoes, canned tomatoes,
    tomato paste, passata, tuna, olive, oil, vinegar, soy sauce, mustard, mayonnaise, mayo, sauce, stock, broth, coconut milk, coconut cream, cereal, muesli, oats, oatmeal, porridge,
    jam, marmalade, honey, peanut butter, crispbread, soup, capers, tahini,
    matvete, matkorn, polenta, polentagryn, gnocchi, tortellini, ravioli, tagliatelle, fusilli, linguine, rigatoni, farfalle, orzo, fettuccine,
    lasagne, lasagneplatta, lasagne sheets, cannelloni, gryn, mannagryn, semolina, kokosfett, aioli, sardiner, makrill i tomatsås, cornichons,
    inlagd jalapeño, picklad jalapeño, rostad lök, smörgurka, bostongurka, pressgurka, syltlök, majskorn, soltorkade tomater,
    finkrossade tomater, hackade tomater, äppelmos, lingonsylt, rårörda lingon, gelé, vinbärsgelé, nyponsoppa, dijon, balsamico,
    crema di balsamico, kikkoman, teriyaki, chipotle, chipotlepasta, harissa, gochujang, sriracha, tabasco, sambal oelek, sambal, miso, ajvar,
    ajvar relish, relish, salsa, tomatsalsa, mangochutney, mango chutney, chutney, sweet chili, tomatpure, tomato puree, soppor, potatismos,
    mospulver, nori, noriark, rispapper, pannkaksmix, buljongtärning, buljongtärningar, stockpot, stock cube, bouillon, köttbuljong, havrekuddar,
    cornflakes, corn flakes, sardines, sun-dried tomatoes, artichoke hearts, hoisin, curry paste, granola bar, applesauce, apple sauce, gherkin,
    rice paper, seaweed, marmite, instant noodles`,
  baking: `mjöl, vetemjöl, socker, strösocker, florsocker, salt, peppar, svartpeppar, vitpeppar, krydda, kanel, kardemumma, bakpulver, vaniljsocker, kakao, bakchoklad, sirap, potatismjöl,
    maizena, spiskummin, kummin, curry, gurkmeja, oregano, paprikapulver, chilipulver, vitlökspulver, lagerblad, ströbröd, kokosflingor, mandelmjöl, bikarbonat, nejlika,
    flour, sugar, icing sugar, black pepper, white pepper, spice, cinnamon, cardamom, baking powder, baking soda, vanilla, cocoa, syrup, cornstarch, cumin, turmeric, paprika powder,
    bay leaves, breadcrumbs, nutmeg, cloves,
    durumvete, rågsikt, majsstärkelse, panko, brun farin, farin, muscovado, kakaopulver, mandelmassa, marzipan, marsipan, mandelspån, sesamfrön,
    sesamfrö, linfrön, linfrö, chiafrön, pumpakärnor, pumpafrön, vallmofrön, psylliumfrön, fiberhusk, kokos, gelatin, gelatinblad, pektin,
    strössel, glasyr, karamellfärg, vaniljstång, vaniljpulver, vaniljextrakt, saffran, anis, stjärnanis, fänkålsfrön, korianderfrö,
    korianderfrön, senapsfrön, kryddpeppar, cayennepeppar, chiliflakes, chiliflingor, garam masala, ras el hanout, sumak, za'atar, muskot,
    muskotnöt, kryddnejlika, kryddmix, tacokryddmix, grillkrydda, citronpeppar, rosépeppar, fetakrydda, lökpulver, torrjäst, jäst torr, stevia,
    sötningsmedel, sötströ, italiensk salladskrydda, örtsalt, potato starch, corn starch, semolina flour, desiccated coconut, sesame seeds,
    sunflower seeds, pumpkin seeds, flax seeds, flaxseed, chia seeds, poppy seeds, fennel seeds, coriander seeds, mustard seeds, saffron,
    allspice, cayenne, chili flakes, chilli flakes, chili powder, chilli powder, garlic powder, onion powder, smoked paprika, seasoning,
    vanilla extract, gelatine, sprinkles, food colouring, sweetener, dry yeast, treacle, molasses, star anise`,
  snacks: `chips, godis, choklad, chokladkaka, nötter, jordnötter, cashewnötter, mandel, kex, popcorn, crostini, pistaschkärnor, pistagekärnor, dipp, dippmix, lösgodis, tuggummi, russin, ostbågar, valnötter, dadlar, kakor, digestive,
    crisps, candy, sweets, chocolate, nuts, nut, peanut, cashew, almond, almonds, walnut, biscuit, cookie, cracker, gum, raisin, liquorice, dates,
    snacks, praliner, pralin, chokladask, chokladknappar, noblesse, marabou, kexchoklad, tortilla chips, nachos, nachochips, nacho, bågar,
    jordnötsbågar, lökringar, salta pinnar, saltsticks, pinjefrön, pistagenötter, hasselnötter, valnöt, pecan, pekannöt, pistachio, hazelnut,
    macadamia, paranötter, blandade nötter, mandlar, torkade aprikoser, aprikoser torkade, katrinplommon, torkade fikon, torkade äppelringar,
    bananchips, proteinbar, dip, macarons, cantuccini, polkagrisar, polkagris, klubba, klubbor, skumtomtar, maränger, marshmallows, lakrits,
    pepparkakor, pepparkaka, ballerina, dumle, daim, geisha, energibar, riskakor, pretzel, dried apricots, dried figs, prunes, brownie,
    trail mix, rice cakes, protein bar, marshmallow, lollipop`,
  drinks: `läsk, juice, saft, vatten, mineralvatten, kolsyrat vatten, öl, vin, kaffe, te, cola, coca-cola, coca cola, pepsi, fanta, loka, ramlösa, cider, glögg, energidryck, dryck, måltidsdryck,
    julmust, must, apelsinjuice, bryggkaffe, kaffebönor, snabbkaffe, tepåsar, oboy, o'boy, smoothie, alkoholfritt,
    soda, squash drink, water, sparkling water, beer, wine, coffee, coffee beans, tea, lemonade, drink, tonic,
    vitvin, rödvin, rosévin, rosé, portvin, sherry, champagne, prosecco, cava, whisky, vodka, gin, konjak, likör, lättöl, folköl, starköl,
    lemonad, sportdryck, trocadero, sprite, zingo, champis, sockerdricka, svagdricka, kaffekapslar, espresso, kamomillte, matcha, red bull,
    celsius, nocco, isté, iste, drickchoklad, ale, red wine, white wine, hot chocolate, energy drink, iced tea, kombucha, ginger beer,
    ginger ale, cordial, coke`,
  cleaning: `toalettpapper, toapapper, hushållspapper, servett, diskmedel, maskindiskmedel, disktablett, disktabletter, tvättmedel, sköljmedel, rengöring, såpa, sopsäck, sopsäckar, soppåse, soppåsar,
    påse, påsar, plastfolie, folie, aluminiumfolie, bakplåtspapper, disktrasa, svinto, disksvamp, glödlampa, lampa, batteri, batterier, ljus, värmeljus, tändstickor, fryspåsar, klorin, spray, papper, kaffefilter,
    toilet paper, loo roll, toilet roll, kitchen roll, kitchen paper, paper towel, napkin, detergent, dish soap, washing-up liquid, dishwasher tablet, laundry, fabric softener,
    bleach, bin bag, bin liner, trash bag, foil, cling film, baking paper, parchment, sponge, light bulb, battery, candle, matches, cleaner, coffee filter,
    diskborste, diskborstar, disktrasor, wettex, skurborste, toarengöring, wc-rengöring, wc rengöring, fönsterputs, allrengöring, allrent,
    grönsåpa, ajax, avkalkning, avkalkningsmedel, kaustiksoda, propplösare, fläckborttagning, vanish, dammsugarpåse, dammsugarpåsar, servetter,
    pappershanddukar, papperstallrikar, papptallrikar, plastpåsar, ziplock, matfolie, smörpapper, muffinsformar, sugrör, tändare, gummihandskar,
    diskhandskar, städhandskar, trasor, moppar, mopp, kvast, doftljus, tandpetare, grillkol, briketter, tändvätska, maskindisktabletter,
    dishwasher tablets, dishcloth, scrubber, rinse aid, bin bags, freezer bags, sandwich bags, paper plates, plastic wrap, clingfilm, tin foil,
    aluminium foil, tissue, tissues, rubber gloves, lighter, washing powder, limescale remover, charcoal, glass cleaner`,
  care: `schampo, balsam, tvål, duschtvål, duschkräm, duschgel, tandkräm, tandborste, tandtråd, deodorant, deo, rakhyvel, rakblad, hudkräm, handkräm, solkräm, kräm, plåster, alvedon, ipren, bindor, tamponger,
    bomull, topz, vitamin, vitaminer, munskölj, värktabletter, nässpray, läppbalsam, hårspray, lotion,
    shampoo, conditioner, soap, shower gel, toothpaste, toothbrush, floss, razor, razor blade, sunscreen, plaster, band-aid, painkiller, paracetamol, ibuprofen, tampon, pads, cotton, mouthwash, lip balm,
    näsdukar, bomullspads, tops, bomullstops, ansiktskräm, dagkräm, nattkräm, bodylotion, handtvål, handsprit, raklödder, rakskum, hårvax,
    hårgelé, hårfärg, hårsnodd, mascara, smink, sminkborttagning, nagellack, nagelsax, cerat, trosskydd, binda, dambindor, kondom, kondomer,
    resorb, halstablett, halstabletter, hostmedicin, kosttillskott, omega-3, omega 3, d-vitamin, magnesium, linsvätska, kontaktlinser, myggmedel,
    parfym, hand soap, body wash, moisturiser, moisturizer, hand cream, face cream, shaving foam, shaving gel, cotton buds, q-tips, dental floss,
    condoms, vitamins, cough syrup, contact lens solution, hand sanitizer, hair gel, makeup remover, nail polish, sanitary towels, panty liners,
    insect repellent, aspirin`,
  baby: `blöja, blöjor, våtservett, våtservetter, barnmat, välling, bröstmjölksersättning, napp, klämmis, nappy, diaper, wipes, baby food, formula, dummy, pacifier,
    modersmjölksersättning, barngröt, majskrokar, nappflaska, nappflaskor, pampers, libero, blöjbyxor, nappies, diapers, baby wipes, teether,
    baby bottle`,
  pets: `kattmat, hundmat, kattsand, hundgodis, kattgodis, fågelfrön, fågelmat, tuggben, cat food, dog food, cat litter, dog treats, pet food, bird seed,
    torrfoder, våtfoder, hundfoder, kattfoder, whiskas, pedigree, hundben, bajspåsar, hundpåsar, kaninmat, hamstermat, fiskmat, talgbollar,
    cat treats, dog chew, fish food, poop bags`,
};

const known = new Map<string, BuiltIn>();
for (const [category, list] of Object.entries(words)) for (const w of list.split(",")) known.set(w.trim().replace(/\s+/g, " "), category as BuiltIn);

/** These endings are too common in unrelated words. */
const wholeWordsOnly = new Set(["fil", "te", "öl", "vin", "ham", "tea", "rice", "nut", "gum", "chop", "deo", "roll", "must", "wrap", "corn", "cod", "lime",
  "napp", "is", "miso", "ale", "gin", "toast", "stek", "anka", "bågar", "gryn", "pie", "farin", "binda", "tops", "fig", "sage", "duck", "rocket", "coke", "swede", "bullar", "iste"]);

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

// What follows these is a flavour or a kind: yoghurt jordgubb, chips onion.
const flavoured = new Set("yoghurt yogurt drickyoghurt kvarg skyr fruktdryck dryck läsk loka ramlösa juice saft te öl tonic snacks chips dipp dip proteinbar kaffe schampo tvål diskmedel tvättmedel".split(" "));

// What becomes of fruit and vegetables that don't come fresh.
const preserved = /^(?:inlagd|inlagda|picklad|picklade|syrad|syrade|konserverad|konserverade|soltorkad|soltorkade|pickled|canned|tinned)$/;
const dried = /^(?:torkad|torkat|torkade|mald|malen|malet|malda|dried|ground)$/;
const spices =
  /(?:basilika|persilja|koriander|dill|gräslök|mynta|rosmarin|timjan|salvia|dragon|mejram|körvel|ingefära|chili|vitlök|lök|basil|parsley|coriander|cilantro|mint|rosemary|thyme|sage|tarragon|chives|ginger|garlic|onion|chilli)$/;
const vegetables = /(?:tomat|tomater|tomatoes|svamp|kantareller|champinjoner|shiitake|mushrooms?)$/;

const cache = new Map<string, BuiltIn | undefined>();

export function guessCategory(name: string): BuiltIn | undefined {
  if (!cache.has(name)) {
    if (cache.size > 10_000) cache.clear();
    cache.set(name, guess(name));
  }
  return cache.get(name);
}

function guess(name: string): BuiltIn | undefined {
  const text = name.normalize("NFC").toLowerCase();
  // Tuna in water is tuna, but juice of a lemon is a lemon.
  const [thing] = text.replace(/^(?:saft|juice|skal|zest) (?:av|från|of|from) /, "").split(/\s(?:i|av|med|utan|till|för|in|of|with|without|for)\s/);
  const parts = text.match(/[\p{L}'’-]+/gu) ?? [];
  if (parts.some((w) => /^(frozen|fryst|frysta|djupfryst|djupfrysta)$/.test(w))) return "frozen";
  const main = thing!.match(/[\p{L}'’-]+/gu) ?? [];
  const found = (main.length < parts.length && guessWords(main)) || guessWords(parts);
  if (found !== "produce") return found;
  if (parts.some((w) => preserved.test(w))) return "pantry";
  if (parts.some((w) => dried.test(w))) {
    if (parts.some((w) => spices.test(w))) return "baking";
    return parts.some((w) => vegetables.test(w)) ? "pantry" : "snacks";
  }
  return found;
}

function guessWords(parts: string[]): BuiltIn | undefined {
  if (parts.length > 1 && !known.has(parts.join(" ")) && flavoured.has(parts[0]!)) return guessWords([parts[0]!]);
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
