// Reads what an ingredient or a list item is from its name, so that the same
// thing under different names is recognised. Lists, offers, prices and
// anything else that compares names should go by this.
import { guessCategory, type BuiltIn } from "./guess.ts";

export interface Reading {
  /** What it is, however it's worded: "potatis" for "stora fasta potatisar". Not for showing, nor for storing: it changes when this file does. */
  food: string;
  /** Which kind of it, if the name says so and it matters in the shop: "fast". Sorted. */
  variety: string[];
}

// Kinds that a shop sells side by side. Whoever writes just "potatis" takes any
// of them. Something that isn't a kind of the food, such as sötpotatis, or that
// people wouldn't take for it, such as vit choklad, doesn't belong here.
const varieties: Record<string, string> = {
  potatis: "fast, mjölig",
  lök: "gul",
  chili: "röd, grön, jalapeño, habanero",
  paprika: "röd, grön, gul, orange",
  smör: "osaltat, saltat",
  tomat: "kvist",
  sparris: "grön, vit",
  vindruvor: "röd, grön, blå",
  oliver: "svart, grön",
};

// Names for the very same thing, on a line each. Only what one would put in the
// basket without a second thought: a similar food is not the same.
const same = `
fast potatis, kokfast potatis, fast kokande potatis, fastkokande potatis, potatis av fast sort, waxy potatoes
mjölig potatis, potatis av mjölig sort, floury potatoes
potatis, potato
sötpotatis, sweet potato, söt potatis
färskpotatis, färsk potatis, potatis färsk, new potatoes
lök, onion
gul lök, yellow onion
rödlök, röd lök, lök röd, red onion
ärtor, gröna ärtor, green peas
salladslök, knipplök, spring onion, scallion
purjolök, purjo, leek
schalottenlök, schalotten lök, lök schalotten, shallot
vitlök, garlic
morot, carrot
tomat, tomato
kvist tomat, kvisttomat
körsbärstomat, cherry tomato, körsbärs tomat
krossade tomater, finkrossade tomater, hackade tomater, crushed tomatoes, chopped tomatoes
tomatpuré, tomatpure, tomato paste, tomato puree
gurka, slanggurka, cucumber
champinjon, mushroom
avokado, avocado
zucchini, courgette
aubergine, eggplant, äggplanta
citron, lemon
apelsin, orange fruit
äpple, apple
ingefära, ginger
röd chili, peppar röd
grön chili, peppar grön
chili, chilipeppar, chillipeppar, chilli peppar, chili peppar, spansk peppar, chilifrukt, chilli, chili pepper, chilli pepper
jalapeño chili, jalapeño, jalapeno, jalapeno chili
habanero chili, habanero
röd paprika, red bell pepper
grön paprika, green bell pepper
gul paprika, yellow bell pepper
paprika, bell pepper
koriander, cilantro, coriander
malen koriander, ground coriander, mald koriander
korianderfrö, coriander seeds
persilja, bladpersilja, parsley
basilika, basil
smör, butter
osaltat smör, unsalted butter
saltat smör, normalsaltat smör, smör normalsaltat, salted butter
jordnötssmör, peanut butter
mjölk, milk, standardmjölk, whole milk
kokosmjölk, coconut milk
grädde, cream
vispgrädde, whipping cream, heavy cream, double cream
matlagningsgrädde, matgrädde, cooking cream
gräddfil, sour cream
crème fraiche, creme fraiche, créme fraiche
yoghurt, yogurt, jogurt
turkisk yoghurt, grekisk yoghurt, greek yogurt
färskost, cream cheese
parmesan, parmesanost
mozzarella, mozzarellaost
fetaost, feta, feta cheese
halloumi, haloumi, halloumiost, grillost halloumi
ägg, egg
vetemjöl, flour, plain flour, all-purpose flour
socker, strösocker, sugar, caster sugar, granulated sugar
florsocker, icing sugar, powdered sugar
olivolja, olive oil
kycklingfilé, kycklingbröst, kycklingbröstfilé, chicken breast, kyckling filé
kyckling, chicken
kycklinglårfilé, chicken thigh fillet
nötfärs, ground beef, minced beef, beef mince
fläskfärs, ground pork
lax, salmon
laxfilé, lax filé, salmon fillet
räka, shrimp, prawns
ris, rice
spaghetti, spagetti
soja, sojasås, soy sauce
honung, honey
sambal oelek, sambal
svartpeppar, black pepper
spiskummin, cumin
`;

// How big it is or what to do with it in the kitchen.
const preparation = `tinad tinade tinat thawed avrunnet medelstor medelstort medelstora färsk färska färskt fresh stor stora stort liten litet små mogen mogna moget large small ripe hackad hackade hackat finhackad finhackade finhackat
  grovhackad grovhackade grovhackat riven rivet rivna finriven finrivet finrivna grovriven grovrivet grovrivna skivad skivade skivat tärnad tärnade tärnat
  strimlad strimlade strimlat skalad skalade skalat delad delade delat klyftad klyftade pressad pressade pressat rumsvarm rumsvarmt smält kall kallt kylskåpskall kylskåpskallt
  nymald nymalen nymalet kokt kokta hel hela helt sköljd sköljda sköljt avrunnen avrunna urkärnad urkärnade
  chopped grated sliced diced minced melted softened cold peeled crushed freshly finely roughly cooked whole`;

// Where it's something else in the shop after all.
const soldAs: Record<string, string> = {
  färsk: "pasta, jäst, tonfisk, ravioli, tortellini, nudlar",
  riven: "ost, mozzarella, kokos, pepparrot",
  skivad: "ost, bröd, skinka, bacon, champinjon",
  tärnad: "bacon, tomat, skinka",
  strimlad: "bacon, kycklingfilé, kött",
  hackad: "spenat, tomat",
  delad: "ärtor",
  skalad: "tomat, räka",
  kokt: "skinka, rödbeta, räka, linser, ägg",
  hel: "kyckling, tomat, kanel, kummin, spiskummin, svartpeppar, kryddnejlika, kardemumma, linfrö",
  stor: "räka, bönor",
  små: "tomat, räka",
  pressad: "citron, lime, apelsin",
};

// "Olja till stekning" is oil. "Sås till pasta" is something of its own.
const purpose = /\s(?:till|för|for|to|att)\s+(?:stekning|steka|fritering|servering|servera|garnering|garnera|formen?|plåten|pensling|pensla|bakning|frying|serve|serving|garnish|greasing|brushing)(?!\p{L}).*$/iu;

/** Size and such do matter for these: large napkins, small nappies. */
const takenLiterally = new Set<BuiltIn | undefined>(["cleaning", "care", "baby", "pets", "drinks"]);

/** Brings a word to one form for singular and plural. The result needn't be a word. */
export function stem(word: string): string {
  if (word.length < 4) return word;
  const irregular: Record<string, string> = { morötter: "morot", ägg: "ägg", potatisar: "potatis", nötter: "nöt" };
  if (irregular[word]) return irregular[word];
  return word
    .replace(/äpplen$/, "äpple")
    .replace(/(?:orna|arna|erna)$/, "")
    .replace(/(?<=\p{L}{3})(?:or|ar|er|es)$/u, "")
    .replace(/(?<=\p{L}{2}[^saiuyåäö])s$/u, "") // onions, but not basmatiris
    .replace(/(?<=\p{L}{3})[aeo]$/u, "")
    .replace(/(?<=\p{L}{2}(\p{L}))\1$/u, "");
}

// Words whose stem is also that of something else in a shop.
const whole = new Set(["lime", "socker", "kola", "linser"]);

// Adjectives by any of their forms: röd, rött, röda.
const adjectives: Record<string, string> = {};
for (const forms of ["fast fasta", "mjölig mjöligt mjöliga", "gul gult gula", "röd rött röda red", "grön grönt gröna green", "vit vitt vita", "svart svarta black", "blå blåa blått",
  "osaltat osaltad osaltade unsalted", "saltat saltad saltade normalsaltat normalsaltad salted", "malen malet malda ground", "torkad torkat torkade dried",
  "färsk färska färskt fresh", "hel hela helt whole", "hackad hackade hackat chopped", "riven rivet rivna grated", "skivad skivade skivat sliced",
  "tärnad tärnade tärnat diced", "stor stora stort large", "små small", "kokt kokta cooked", "skalad skalade skalat peeled"]) {
  const [first, ...others] = forms.split(" ");
  for (const o of others) adjectives[o] = first!;
}

/** Lower case, and without the accents that people and shops leave out or mix up. Å, ä and ö stay. */
export function fold(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[éèêë]/g, "e").replace(/[îíìï]/g, "i").replace(/[áàâ]/g, "a").replace(/[ûúù]/g, "u").replace(/ñ/g, "n");
}

const form = (word: string) => adjectives[word] ?? (whole.has(word) ? word : stem(word));

function tokens(text: string): string[] {
  // Numbers count, or milk of 3% would be that of 0.5%.
  const all = fold(text).match(/\p{L}[\p{L}'’-]*|\d+(?:[.,]\d+)?%?/gu) ?? [];
  // "Röd/röda lök" says it once for one and once for more.
  return all.map(form).filter((w, i, words) => w !== words[i - 1]);
}

const list = (text: string) => text.split(",").map((t) => tokens(t).join(" "));

const sameAs = new Map<string, string[]>();
for (const line of same.trim().split("\n")) {
  const [first, ...others] = list(line);
  for (const name of [first!, ...others]) sameAs.set(name, first!.split(" "));
}
const longest = Math.max(...[...sameAs.keys()].map((k) => k.split(" ").length));

const kinds = new Map(Object.entries(varieties).map(([food, all]) => [form(food), new Set(list(all))]));
const prepared = new Set(preparation.split(/\s+/).map(form));
const kept = new Map(Object.entries(soldAs).map(([word, foods]) => [form(word), new Set(list(foods))]));

/** Whether the words only say what to do with a thing, such as "finely chopped". */
export function isPreparation(text: string): boolean {
  const all = tokens(text);
  return all.length > 0 && all.every((w) => prepared.has(w));
}

/** Replaces other names for a thing by the first one, the longest first. */
function unify(all: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < all.length; ) {
    let n = Math.min(longest, all.length - i);
    let found: string[] | undefined;
    for (; n > 0 && !(found = sameAs.get(all.slice(i, i + n).join(" "))); n--);
    out.push(...(found ?? [all[i]!]));
    i += found ? n : 1;
  }
  return out;
}

/** Takes the variety out of the words. */
function split(all: string[]): { words: string[]; variety: string[] } {
  const variety = new Set<string>();
  for (const w of all) for (const v of kinds.get(w) ?? []) if (all.includes(v)) variety.add(v);
  return { words: all.filter((w) => !variety.has(w)), variety: [...variety].sort() };
}

/** Every word of a name in its basic form, and the variety apart from them. */
export function readWords(name: string): { words: string[]; variety: string[] } {
  return split(unify(tokens(name)));
}

const readings = new Map<string, Reading>();

/** What the name says. A word it doesn't know makes it a food of its own. */
export function readName(name: string): Reading {
  let out = readings.get(name);
  if (!out) {
    if (readings.size > 10_000) readings.clear();
    readings.set(name, (out = read(name)));
  }
  return out;
}

function read(name: string): Reading {
  const plain = name.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  const short = plain.replace(purpose, "");
  if (takenLiterally.has(guessCategory(short))) return { food: plain, variety: [] };
  // Unified before too, as "hackade tomater" and "färsk potatis" are things of their own.
  const all = unify(tokens(short));
  const { words, variety } = split(unify(all.filter((w) => !prepared.has(w) || all.some((food) => kept.get(w)?.has(food)))));
  return { food: words.sort().join(" ") || plain, variety };
}

/** The same for all names that mean the same thing and variety. */
export function nameKey(name: string): string {
  const { food, variety } = readName(name);
  return [food, ...variety].join("\n");
}

/** Whether the second name is a kind of what the first one says: "chili" covers "färsk röd chili", but not the other way around. */
export function covers(general: string, name: string): boolean {
  const a = readName(general);
  const b = readName(name);
  return a.food === b.food && a.variety.every((v) => b.variety.includes(v));
}

/** Whether one would do for the other. False for two varieties, such as fast and mjölig potatis. */
export function fits(wanted: string[], offered: string[]): boolean {
  return wanted.every((v) => offered.includes(v)) || offered.every((v) => wanted.includes(v));
}
