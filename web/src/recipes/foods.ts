// What common ingredients weigh and how much energy they hold, for estimates.
//
// The energy comes from the Swedish Food Agency's food database, version of
// June 2026, licensed under CC BY 4.0: https://dataportal.livsmedelsverket.se/livsmedel
// Look up a food's number there to check or update it. The weights are our own
// rough estimates of household measures. So is the choice of food for a name.
//
// Each line: the food's number, kcal per 100 g, grams per dl, grams apiece, and
// what it's called in recipes. A dash is a weight that isn't known.
export const foods = `
31 766 95 - smör, osaltat smör, butter
7269 875 95 - ghee, klarnat smör, skirat smör
13 722 95 - margarin, margarine
10 725 90 - flytande margarin, milda
2190 670 95 - bregott, smör rapsolja, smörgåsmargarin
4659 884 90 - olivolja, jungfruolja, olive oil
2189 884 90 - rapsolja, neutral olja, olja, matolja, frityrolja, vegetable oil, rapeseed oil, canola oil, oil
40 884 90 - solrosolja, sunflower oil
38 884 90 - sesamolja, sesame oil
6165 881 90 - kokosolja, kokosfett, coconut oil
53 323 95 - lätt majonnäs, lättmajonnäs
50 666 95 - majonnäs, mayonnaise, mayo
5758 762 95 - aioli
123 60 103 - mjölk, standardmjölk, milk, whole milk, helmjölk
150 47 103 - mellanmjölk
151 39 103 - lättmjölk
1715 374 100 - vispgrädde, grädde, vispad grädde, heavy cream, whipping cream, double cream, cream
1712 145 100 - havregrädde, havrebaserad matlagningsgrädde, imat
2037 53 100 - matlagningsbas
1717 162 100 - matlagningsgrädde, matgrädde, cooking cream, single cream
1714 137 100 - kaffegrädde
1713 128 100 - gräddfil, sour cream, soured cream
7139 138 100 - lätt crème fraiche, lätt creme fraiche, lätt fraiche, lättfraiche
1719 323 100 - crème fraiche, creme fraiche, créme fraiche, fraiche
114 57 103 - filmjölk, fil, buttermilk, kärnmjölk
124 56 103 - yoghurt, naturell yoghurt, yogurt, natural yoghurt, plain yogurt
6113 109 103 - turkisk yoghurt, grekisk yoghurt, greek yogurt, greek yoghurt, matlagningsyoghurt, matyoghurt
3243 64 100 - kvarg, kesella, quark
700 48 103 - havremjölk, havredryck, havredryck naturell, oat milk, växtbaserad mjölkdryck, växtbaserad dryck
5150 26 103 - mandelmjölk, mandeldryck
6902 33 103 - sojamjölk, sojadryck, soy milk
101 343 100 - mascarpone, mascarponeost
70 100 100 - keso, cottage cheese
107 276 100 - färskost, philadelphiaost, philadelphia, cream cheese
7022 146 100 - ricotta
116 358 130 - kondenserad mjölk, sötad kondenserad mjölk, condensed milk
96 358 40 - ost, hårdost, riven ost, prästost, herrgårdsost, gouda, gratängost, cheese, svecia, grevéost, grevé, edamer
96 358 40 - cheddar, cheddarost
96 358 40 - västerbottensost, västerbottenost
96 358 40 - gruyère, gruyere, emmentaler
103 428 40 - parmesan, parmesanost, parmigiano, grana padano
103 428 40 - pecorinoost, pecorino
2255 214 45 125 mozzarella, buffelmozzarella
2255 214 45 125 burrata
94 272 60 - fetaost, salladsost, feta, feta cheese
100 292 - 200 halloumi, haloumi, halloumiost, grillost
82 336 60 - ädelost, gorgonzola, blue cheese, grönmögelost
111 345 - 100 getost, chèvre, chevre, goat cheese
98 348 - - brie, brieost
81 280 - - camembert
7200 258 - 200 paneer
1225 136 100 55 ägg, egg
1226 325 100 18 äggula, äggulor, egg yolk
1227 48 100 35 äggvita, äggvitor, egg white
1941 352 60 - vetemjöl, mjöl, flour, plain flour, all-purpose flour, vetemjöl special
6542 352 60 - durumvetemjöl, durumvete, bread flour
3786 353 60 - dinkelmjöl, spelt flour
6576 356 60 - rågsikt
1935 336 60 - grahamsmjöl
6481 323 40 - rågflingor
6087 610 40 - mandelmjöl, almond flour, ground almonds
1930 361 60 - bovetemjöl
6468 352 45 - havremjöl
1945 362 50 - maizena, majsstärkelse, cornstarch, cornflour
1946 346 80 - potatismjöl, potato starch
188 402 60 - ströbröd, breadcrumbs, panko, pankoströbröd
702 375 35 - havregryn, rolled oats, oats
828 351 80 - mannagryn, semolina
6872 345 75 - polenta, polentagryn, majsmjöl
829 353 80 - bulgur
831 361 80 - couscous, pärlcouscous, fullkornscouscous, israelisk couscous
832 108 65 - kokt couscous
3136 128 65 - kokt bulgur
829 353 80 - matvete, havreris, matkorn
3518 140 70 - kokt quinoa
2515 113 65 - kokt ris, kokt basmatiris, kokt jasminris
846 128 60 - kokt pasta, kokt spaghetti, kokta makaroner
852 132 - - gnocchi
852 132 50 - färsk pasta, färsk tagliatelle, färsk fettuccine
872 186 - - tortellini, färsk tortellini, ravioli, färsk ravioli
7025 356 80 - quinoa
2475 359 85 - basmatiris
2477 354 85 - jasminris
2481 352 85 - ris, långkornigt ris, rice
2057 358 85 - arborioris, risottoris, avorioris, arborio rice, risotto rice
2478 365 85 - råris, fullkornsris, brown rice
2485 361 85 - grötris, sushiris, rundkornigt ris, sushi rice
845 358 40 - pasta, spaghetti, spagetti, makaroner, penne, tagliatelle, fusilli, linguine, rigatoni, macaroni, farfalle, orzo, fettuccine
845 358 40 18 lasagneplattor, lasagneplatta, lasagne sheets
852 132 - 35 färska lasagneplattor, färsk lasagne
848 345 40 - fullkornspasta
870 377 - 65 äggnudlar, nudlar, noodles, egg noodles, ramennudlar
2079 130 - 200 udonnudlar, kokta nudlar
4447 360 - 65 risnudlar, rice noodles
819 350 - 50 glasnudlar, glass noodles
1892 405 90 - socker, strösocker, sugar, caster sugar, granulated sugar, råsocker, pärlsocker
1892 405 60 - florsocker, icing sugar, powdered sugar
1892 405 12 - vaniljsocker, vanillinsocker, vanilla sugar
1893 388 85 - farinsocker, brun farin, muscovadosocker, muscovado, brown sugar
1894 323 140 - sirap, ljus sirap, mörk sirap, syrup, lönnsirap, maple syrup
1896 332 140 - honung, flytande honung, honey
7054 368 40 - kakao, kakaopulver, cocoa, cocoa powder
2053 536 60 - mörk choklad, choklad, blockchoklad, dark chocolate, chokladknappar, chocolate, chocolate chips
2055 535 60 - mjölkchoklad, milk chocolate
2051 547 60 - vit choklad, white chocolate
7180 435 - - mandelmassa, marzipan
1979 110 - 50 jäst, färsk jäst, kronjäst, fresh yeast
1980 360 65 - torrjäst, dry yeast, yeast
1981 174 80 - bakpulver, baking powder
1575 592 60 1 mandel, sötmandel, mandlar, mandelspån, almond, flaked almonds
1576 680 45 4 valnötter, walnut
1558 658 60 1 hasselnötter, hazelnut
1557 597 60 2 cashewnötter, cashew nuts, cashew
1561 605 60 1 jordnötter, peanut
1569 714 45 2 pekannötter, pecan
1570 555 60 1 pistagenötter, pistaschnötter, pistachio
3071 697 60 - pinjenötter, pinjefrön, pine nuts
1559 615 100 - jordnötssmör, peanut butter
3602 625 100 - tahini
1573 644 60 - sesamfrön, sesamfrö, sesame seeds
1574 618 60 - solroskärnor, solrosfrön, sunflower seeds
1571 573 60 - pumpakärnor, pumpafrön, pumpkin seeds
1567 522 65 - linfrön, linfrö, flax seeds
6157 448 70 - chiafrön, chia seeds
1565 352 - 400 kokosnöt
1564 690 35 - riven kokos, kokosflingor, kokos, desiccated coconut
1590 239 100 - kokosmjölk, coconut milk
1566 80 100 - lätt kokosmjölk, coconut milk light
1590 239 100 - kokosgrädde, coconut cream
951 182 - - nötfärs, köttfärs, ground beef, minced beef, beef mince
2499 213 - - blandfärs
980 242 - - fläskfärs, ground pork
925 245 - - lammfärs, lamb mince
1174 114 - - kycklingfärs, chicken mince
3323 106 - - älgfärs
5044 134 - - viltfärs, hjortfärs
961 145 - - grytbitar, nötkött, nötgrytbitar, stewing beef, beef
953 145 - - högrev, chuck
946 123 - 180 ryggbiff, biff, biffar, lövbiff, sirloin
960 142 - 200 entrecôte, entrecote
949 124 - - oxfilé, beef tenderloin
1013 134 - - flankstek
947 205 - - oxbringa, brisket
957 121 - - rostbiff
967 126 - - renskav
5447 155 - - fläskkött, pork
969 137 - - fläskkarré, karré, pork shoulder, fläskbog
990 123 - - fläskkotlett, fläskytterfilé, skinkstek, pork loin
990 123 - - fläskfilé, pork tenderloin
984 126 - - fläsklägg
1003 344 - 15 bacon, pancetta, guanciale, rimmat sidfläsk, stekfläsk, sidfläsk
1010 99 - 15 skinka, kokt skinka, rökt skinka, ham
1008 245 - 12 lufttorkad skinka, prosciutto, serranoskinka, parmaskinka
1006 106 - - kassler
1487 254 - 800 falukorv
1503 259 - 50 wienerkorv
1500 274 - 50 varmkorv, korv, hot dog
1516 268 - 12 prinskorv
1518 270 - 100 salsiccia, salsiccia korv, färskkorv, sausage
2238 160 - 100 chorizo
1514 372 - 90 kabanoss, cabanossi
1498 430 - 5 salami
1102 217 - 15 köttbullar, meatballs
924 108 - - lammstek, lammkött, lamb
5068 134 - - lammgrytbitar
1173 104 - 150 kycklingfilé, kycklingbröst, kycklingbröstfilé, kycklinginnerfilé, chicken breast, kyckling, chicken
1174 114 - 90 kycklinglårfilé, chicken thigh fillets, boneless chicken thighs
1167 196 - 150 kycklinglår, kycklingklubbor, chicken thigh, chicken legs
1168 186 - 80 kycklingvingar, chicken wings
1165 170 - 1200 hel kyckling, whole chicken
1162 106 - - kalkon, kalkonfilé, turkey
1151 119 - 250 ankbröst, duck breast
1474 292 - - leverpastej
1255 210 - 125 laxfilé, laxfiléer, salmon fillet
1255 210 - 125 lax, laxsida, salmon
1269 173 - - kallrökt lax, rökt lax, smoked salmon
1288 220 - - varmrökt lax
1285 166 - - gravad lax, gravlax
1246 78 - 125 torsk, torskfilé, torskrygg, cod, vit fisk, white fish, torskfiléer
1202 82 - 125 sej, sejfilé
1237 79 - 125 kolja
1258 56 - 125 rödspätta
1243 108 - 30 strömming
4608 235 - - inlagd sill, sill
1275 189 - - tonfisk i olja
1278 106 - - tonfisk, tonfisk i vatten, tuna
1271 284 - 20 sardiner, sardiner i olja, sardines
1395 77 - 8 räkor, räka, shrimp, prawns
6168 71 - - kräftstjärtar, kräftor
1390 108 - - musslor, blåmusslor, mussels
1397 125 - - krabba, crab
1265 215 - 5 ansjovis, ansjovisfiléer
1270 170 - 4 sardeller, sardellfiléer, anchovy
1381 84 90 - stenbitsrom
1382 126 90 - löjrom
6675 48 115 - fisksås, fish sauce
4457 79 - 250 bakpotatis, bakpotatisar
4457 79 - 90 potatis, potatisar, potato, kokt potatis
4512 59 - 40 färskpotatis, new potatoes, delikatesspotatis
4515 89 - 40 mandelpotatis
3765 71 - 250 sötpotatis, sweet potato
289 36 50 80 morot, morötter, carrot
290 71 - 120 palsternacka, parsnip
288 37 - 800 kålrot
292 32 - 600 rotselleri, celeriac
294 51 - 100 rödbeta, rödbetor, beetroot
296 61 - 80 rotpersilja, persiljerot
287 67 - 40 jordärtskocka
291 70 30 - pepparrot, horseradish
293 11 - 10 rädisa, rädisor, radish
344 39 60 110 lök, gul lök, gula lökar, onion, yellow onion
344 39 60 200 silverlök
4947 46 60 110 rödlök, röd lök, red onion
344 39 60 30 schalottenlök, bananschalottenlök, shallot
371 128 60 4 vitlök, vitlöksklyfta, garlic
354 30 40 200 purjolök, purjo, leek
378 28 20 - gräslök, chives
354 30 30 15 salladslök, knipplök, spring onion, scallion
2269 63 60 20 ingefära, ginger
364 18 - 80 tomat, tomater, tomato
364 18 - 60 plommontomater, plommontomat, plum tomato
4937 25 60 12 körsbärstomater, cocktailtomater, småtomater, cherry tomato
422 22 100 - krossade tomater, passerade tomater, finkrossade tomater, crushed tomatoes, chopped tomatoes, passata
407 25 100 - hela tomater, konserverade tomater, konserverade körsbärstomater, hela konserverade tomater, tinned tomatoes
408 18 103 - tomatjuice
410 84 110 - tomatpuré, tomatpure, tomato paste, tomato puree
365 190 55 8 soltorkade tomater, sun-dried tomatoes
339 13 60 350 gurka, slanggurka, cucumber
487 59 60 - inlagd gurka, pressgurka
420 83 60 110 inlagd rödlök, picklad rödlök, picklad lök, syltlök, inlagd lök
2058 607 25 - rostad lök, friterad lök
489 9 60 30 saltgurka, cornichons, smörgurka, ättiksgurka
488 78 100 - bostongurka
351 22 60 150 paprika, röd paprika, bell pepper, pepper red
381 24 60 150 gul paprika
350 18 60 150 grön paprika
380 49 50 15 chilipeppar, chili, röd chili, chilifrukt, chilli, jalapeño, jalapeno
380 49 60 15 inlagd jalapeño, inlagd chili, picklad jalapeño, picklad chili
362 14 - 250 zucchini, squash, courgette
372 19 - 300 aubergine, eggplant
353 26 - 1000 pumpa, butternutpumpa, butternutsquash, pumpkin
325 36 - 300 broccoli, broccolibuketter
322 25 - 600 blomkål, blomkålshuvud, cauliflower
327 44 - 15 brysselkål, brussels sprouts
370 32 35 1000 vitkål, cabbage
370 32 35 700 spetskål
355 31 35 1000 rödkål, red cabbage
337 40 20 - grönkål, svartkål, kale
358 21 - 600 salladskål, kinakål
7192 19 - 200 pak choi, bok choy
336 28 - 250 fänkål, fennel
321 19 40 40 stjälkselleri, blekselleri, selleri, celery
5861 22 - 20 sparris, grön sparris, asparagus
331 27 50 - haricots verts, gröna bönor, green beans
359 37 50 - sockerärtor, sugar snaps
5860 130 65 - edamamebönor, edamame, sojabönor
374 69 60 - ärtor, gröna ärtor, peas
400 80 65 - majs, majskorn, corn, sweetcorn
345 125 - 200 majskolv, majskolvar
333 27 30 15 champinjoner, svamp, mushroom, skogschampinjoner
5007 24 30 - kantareller
7034 18 30 15 shiitake, shiitakesvamp
333 27 30 80 portabello, portobello, portabellosvamp, portobellosvamp
4941 24 15 - bladspenat
4941 24 15 - spenat, färsk spenat, babyspenat, spinach
361 20 90 - fryst spenat, frozen spinach
2561 21 10 - ruccola, rucola, rocket, arugula
340 14 - 400 isbergssallad, sallad, lettuce
2559 16 - 300 romansallad, romaine
320 197 60 140 avokado, avocado
329 34 25 - böngroddar, bean sprouts
7027 207 - - tempeh
905 70 - - tofu
538 99 - - quorn, quornfärs, quornbitar
538 99 - - quornfilé
6264 161 - - sojabitar
2068 167 - - sojafärs, vegofärs, vegetarisk färs
352 78 15 25 persilja, bladpersilja, parsley, kruspersilja
377 58 15 25 dill
379 25 15 25 basilika, basil
7193 37 15 25 koriander, färsk koriander, cilantro, coriander
7194 46 15 25 mynta, mint
379 25 15 25 timjan, thyme, citrontimjan
379 25 15 25 rosmarin, rosemary
379 25 15 25 oregano
379 25 15 25 salvia, sage
379 25 15 25 dragon, tarragon
379 25 15 25 mejram
379 25 15 25 körvel
402 142 60 4 oliver, svarta oliver, kalamataoliver, olives
401 128 60 4 gröna oliver
3815 128 65 - kikärtor, kokta kikärtor, chickpeas
877 326 85 - torkade kidneybönor, torkade röda bönor, dried kidney beans
877 326 85 - torkade svarta bönor, dried black beans
879 319 85 - torkade vita bönor, dried white beans
886 322 85 - mungbönor
881 331 85 - torkade kikärtor, dried chickpeas
3816 110 65 - kidneybönor, röda bönor, kidney beans
3817 111 65 - svarta bönor, black beans
492 52 65 - kronärtskockhjärtan, kronärtskockshjärtan, kronärtskocka, kronärtskockor, artichoke hearts
3761 107 65 - vita bönor, stora vita bönor, cannellinibönor, bönor, white beans, beans
884 339 85 - röda linser, linser, gröna linser, belugalinser, svarta linser, lentils, red lentils
3823 89 65 - kokta linser, kokta gröna linser, kokta belugalinser, kokta svarta linser, kokta röda linser
901 95 100 - vita bönor i tomatsås, baked beans
891 317 85 - gula ärtor
875 317 85 - bruna bönor
559 50 100 90 citron, citroner, lemon
645 29 100 - citronsaft, citronjuice, pressad citron, lemon juice
602 64 60 5 citronskal, citronzest, lemon zest
572 47 100 60 lime, limefrukt, limefrukter
652 40 100 - limejuice, limesaft, pressad lime, lime juice
551 50 100 180 apelsin, orange
641 48 100 - apelsinjuice, orange juice
588 48 50 130 äpple, äpplen, apple
583 54 - 130 päron, pear
553 95 95 100 banan, bananer, banana
574 52 65 250 mango
550 47 65 - ananas, pineapple
580 42 - 120 persika, nektarin, peach
582 44 - 40 plommon, plum
565 53 - 75 kiwi
571 62 65 7 körsbär, cherries
526 41 55 12 jordgubbar, strawberry, strawberries
555 53 60 - blåbär, blueberry, blueberries
523 34 50 - hallon, raspberry, raspberries
573 56 55 - lingon
584 46 50 - tranbär, cranberries
4049 309 60 - torkade tranbär, dried cranberries
601 303 60 - torkade blåbär
604 269 60 20 torkade fikon, dried figs
561 80 - 50 fikon, färska fikon
6994 296 50 - torkad mango
612 266 50 - torkade äpplen, torkade äppelringar, torkad frukt
587 70 65 6 vindruvor, druvor, grapes
520 67 60 250 granatäpple, granatäppelkärnor, pomegranate
548 12 50 80 rabarber, rhubarb
610 285 60 - russin, raisins
603 321 70 8 dadlar, dates
599 190 60 8 torkade aprikoser, dried apricots
605 219 60 9 katrinplommon, prunes
1809 233 105 - äppelmos, applesauce
1798 148 120 - lingonsylt, rårörda lingon
1801 171 120 - jordgubbssylt, sylt, jam
1804 184 120 - hallonsylt
1793 233 120 - marmelad, apelsinmarmelad
1794 280 120 - vinbärsgelé, svartvinbärsgelé, rödvinbärsgelé
1969 91 110 - ketchup
1972 173 105 - senap, mustard
1973 93 105 - dijonsenap, fransk senap, grovkornig senap, dijon mustard, dijon
1966 30 100 - vinäger, vitvinsvinäger, rödvinsvinäger, risvinäger, vinegar, rice vinegar, white wine vinegar, red wine vinegar
1966 30 100 - balsamvinäger, balsamico, balsamicovinäger, balsamic vinegar
1967 30 100 - äppelcidervinäger, cider vinegar
909 57 115 - soja, sojasås, soy sauce, japansk soja, kinesisk soja, kikkoman, mörk soja, ljus soja
2012 110 115 - teriyakisås, teriyaki
2007 207 115 - sweet chilisås, sweet chili, sweet chili sauce
1968 81 110 - chilisås
1968 81 110 - chipotle, chipotlepasta, chipotle paste
1968 81 110 - currypasta, röd currypasta, grön currypasta, gul currypasta, harissa, gochujang, chilipasta
2012 110 115 - hoisinsås, ostronsås
7032 60 100 - sriracha
7032 60 100 - tabasco
908 208 110 - miso, misopasta
2004 581 100 - pesto, grön pesto, röd pesto
417 70 100 - ajvar, ajvar relish
462 25 100 - tomatsalsa, salsa
5916 32 100 - tacosås
3051 306 100 - hummus
6384 110 115 - mango chutney, mangochutney
2008 106 100 - pastasås, tomatsås
5759 139 100 - guacamole
200 270 - 250 baguette
202 284 - 30 vitt bröd, bröd, formbröd, bread, toast, rostbröd, brödskivor
198 256 - 250 ciabatta, surdegsbröd, lantbröd
193 274 - 70 pitabröd, pita
193 274 - 100 naanbröd, naan, naan bread
194 285 - 35 korvbröd
194 285 - 60 hamburgerbröd, briochebröd, burger buns
5974 306 - 45 tortilla, tortillabröd, vetetortilla, tortillas
1581 461 25 - tortillachips, nachochips, nachos
2557 481 - 12 tacoskal
1686 476 - 14 digestivekex, digestive
1641 395 - 85 smördeg, smördegsplattor, puff pastry
1642 289 - 30 filodeg, filo pastry
1953 0 100 - vatten, ljummet vatten, kokande vatten, kallt vatten, water, isvatten, iskuber, is, ice cubes, pastavatten, pasta water
1977 0 120 - salt, havssalt, flingsalt, sea salt, grovt salt
1957 2 100 - kaffe, coffee
1907 79 100 - rödvin, rött vin, red wine
1908 70 100 - vitt vin, vitvin, white wine
1906 42 100 - öl, mörk öl, ljus öl, beer
`;

/** Has next to no energy in the amounts that recipes use. */
export const negligible = `
peppar, svartpeppar, vitpeppar, grönpeppar, rosépeppar, pepper, black pepper, white pepper, cayennepeppar, chilipulver, chiliflakes, chiliflingor,
chilli flakes, chili flakes, chili powder, paprikapulver, smoked paprika, spiskummin, kummin, cumin, gurkmeja, turmeric, curry, currypulver, curry powder,
garam masala, kanel, kanelstång, cinnamon, kardemumma, cardamom, muskot, muskotnöt, nutmeg, kryddnejlika, nejlikor, cloves, kryddpeppar, allspice,
stjärnanis, saffran, saffron, ingefära malen, vitlökspulver, garlic powder, lökpulver, onion powder, lagerblad, bay leaf, bay leaves, korianderfrö,
fänkålsfrö, senapsfrö, tacokrydda, kryddor, örtsalt, herbamare, bikarbonat, baking soda, vaniljstång, vaniljpulver, vaniljextrakt, vanilla extract,
vanilla, buljong, buljongtärning, grönsaksbuljong, hönsbuljong, kycklingbuljong, köttbuljong, fiskbuljong, oxbuljong, svampbuljong, buljongpulver, köttbuljongtärning, grönsaksbuljongtärning,
hönsbuljongtärning, kycklingbuljongtärning, sambal oelek, stock,
stock cube, chicken stock, vegetable stock, beef stock, broth, kalvfond, fond, hönsfond, kycklingfond, grönsaksfond, kantarellfond, viltfond, oxfond,
kapris, capers, worcestershiresås, worcestersås, worcestershire sauce,
limeblad, kaffirlimeblad,
gelatinblad, gelatin, ättika, ättiksprit, citrongräs, lemongrass, karamellfärg, hushållsfärg
`;
