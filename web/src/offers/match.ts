// Finds offers for things people cook with or put on a list. It works on
// names alone, so it serves shopping lists, recipes and suggestions alike.
import { guessCategory, type BuiltIn } from "../guess.ts";
import { fits, fold, readWords, stem } from "../names.ts";

export interface Named {
  name: string;
}

// Words that don't change what a thing is.
const vague = new Set(
  `färsk färska färskt ekologisk ekologiska ekologiskt eko krav svensk svenska svenskt sverige stor stora stort liten litet små mogen mogna moget
  hel hela helt hackad hackade hackat riven rivet rivna skivad skivade skivat tärnad tärnade tärnat finhackad finhackade strimlad strimlade
  rumsvarm rumsvarmt kall kallt smält kokt kokta klass original naturell valfri valfritt osaltat osaltad saltat normalsaltat
  fresh organic large small ripe chopped grated sliced diced minced whole melted cold cooked unsalted salted
  fast fasta mjölig mjöliga
  nymald nymalen och eller and or of i på av till med the a en ett ca st pack g kg l ml cl dl`.split(/\s+/).map(stem),
);

// What else will do, where a recipe's word isn't the one on the shelf.
const synonyms: Record<string, string[]> = {
  köttfärs: ["nötfärs", "blandfärs"],
  färs: ["nötfärs", "blandfärs"],
  champinjon: ["svamp"],
  parmesan: ["parmigiano", "parmesanost"],
  pistagenötter: ["pistaschnötter", "pistaschkärnor", "pistagekärnor"],
  havremjölk: ["havredryck"],
  mandelmjölk: ["mandeldryck"],
  sojamjölk: ["sojadryck"],
  maizena: ["majsstärkelse"],
  äggula: ["ägg"],
  äggvita: ["ägg"],
  keso: ["cottage cheese"],
  portabello: ["portobello", "portabellosvamp", "portobellosvamp"],
  shiitake: ["shiitakesvamp", "shitake", "shitakesvamp"],
  stjälkselleri: ["bladselleri", "blekselleri"],
  kronärtskockhjärtan: ["kronärtskockshjärtan"],
  majs: ["majskorn"],
  pecorinoost: ["pecorino"],
  färskpotatis: ["delikatesspotatis"],
  solroskärnor: ["solrosfrön"],
  pumpakärnor: ["pumpafrön"],
  quorn: ["färs mince"],
  kokos: ["kokosflingor"],
  citronsaft: ["citronjuice"],
  limejuice: ["limesaft"],
};

// Nobody means these when they write an ingredient that's merely a flavour.
const flavoured = new Set<BuiltIn | undefined>(["snacks", "drinks", "cleaning", "care", "baby", "pets"]);

// Compounds that aren't a kind of their last word.
const different = new Set(["saltgurka", "ättiksgurka", "smörgurka", "bostongurka", "jordnötssmör", "kakaosmör", "kokosmjölk", "filmjölk", "chokladmjölk", "sötpotatis", "gris"].map(stem));

const alsoCalled = new Map(Object.entries(synonyms).map(([word, others]) => [stem(fold(word)), others.map((o) => fold(o).split(" ").map(stem))]));

interface Words {
  stems: string[];
  variety: string[];
}

function read(text: string): Words {
  const joined = text
    .replace(/(\p{L})-\s*(?=\p{L})(?!-\s+(?:och|eller|and|or)\s)/giu, "$1") // "Pecorino-ost", "Kronärtskocks- Hjärtan"
    .replace(/\p{L}+-(?!\p{L})/gu, " ") // "potatis- & löksoppa" isn't potatoes
    .replace(/(?<=chips\s)havssalt/i, "");
  const { words, variety } = readWords(joined);
  return { stems: words.filter((w) => /\p{L}/u.test(w) && !vague.has(w)), variety };
}

/** What comes with it isn't what it is: "Kycklinggryta med ris". */
export function withoutExtras(name: string): string {
  return name.split(/\s(?:med|till|with|for)\s/i)[0]!;
}

interface Indexed<T> extends Words {
  offer: T;
  category: BuiltIn | undefined;
}

/** Offers prepared for looking up many names. */
export class OfferIndex<T extends Named> {
  private readonly all: Indexed<T>[];
  private readonly found = new Map<string, { offer: T; rank: number }[]>();

  constructor(offers: T[]) {
    this.all = offers.map((offer) => {
      const name = withoutExtras(offer.name).split(/\sav\s(?!(?:fast|mjölig)\s)/i)[0]!; // "Julskinka av rapsgris" isn't "ris"
      return { offer, ...read(name), category: guessCategory(name.replace(/(?<=chips\s)havssalt/i, "")) };
    });
  }

  /** The offers on what the name says, the closest first. None on another variety of it. */
  find(name: string): T[] {
    return this.ranked(name).map((r) => r.offer);
  }

  /** Only those that are about as close as the closest: "Gurka Sverige" for gurka, and nothing with more to its name. */
  closest(name: string): T[] {
    const ranked = this.ranked(name);
    return ranked.filter((r) => r.rank <= ranked[0]!.rank + 1).map((r) => r.offer);
  }

  private ranked(name: string): { offer: T; rank: number }[] {
    const key = name.trim().toLowerCase();
    let out = this.found.get(key);
    if (!out) this.found.set(key, (out = this.search(key)));
    return out;
  }

  /** Whether another food in the offer's name says that it's a dish or a flavour: "Yoghurt jordgubb", "Nötkorv persilja & vitlök". */
  private tastesOf(wanted: string[], offered: string[], category: BuiltIn | undefined): boolean {
    return offered.some((o) => {
      if (o === "fryst") return false; // no flavour
      if (wanted.some((w) => o === w || o.endsWith(w) || w.endsWith(o) || w.startsWith(o) || alsoCalled.get(w)?.some((other) => other.includes(o)))) return false;
      const other = guessCategory(o);
      return other !== undefined && other !== category;
    });
  }

  private search(text: string): { offer: T; rank: number }[] {
    const name = withoutExtras(text);
    const { stems: wanted, variety } = read(name);
    if (wanted.length === 0) return [];
    const category = guessCategory(name);
    const ways = [wanted, ...wanted.flatMap((w, i) => (alsoCalled.get(w) ?? []).map((other) => wanted.toSpliced(i, 1, ...other)))];
    const ranked: { offer: T; rank: number }[] = [];
    for (const { offer, stems, variety: offered, category: other } of this.all) {
      if (!fits(variety, offered)) continue;
      if (category === "produce" && percentage.test(offer.name)) continue;
      if (category === "produce" && !wanted.some((w) => altered.has(w)) && stems.some((s) => preserved.has(s) && !wanted.includes(s))) continue;
      if (stems.some((s) => altered.has(s) && !wanted.includes(s) && !wanted.some((w) => usuallySo.some((u) => w.endsWith(u))))) continue;
      if (stems.some((s) => isDish(s, wanted))) continue;
      const sure = anyKind.has(wanted[0]!) && stems[0] === wanted[0];
      if (!sure && this.tastesOf(wanted, stems, category)) continue;
      if (!sure && other !== category && (flavoured.has(other) || flavoured.has(category) || (other && category))) continue;
      const ranks = ways.map((way) => closeness(way, stems, variety.length === 0)).filter((r) => r !== undefined);
      if (ranks.length > 0) ranked.push({ offer, rank: Math.min(...ranks) + (variety.every((v) => offered.includes(v)) ? 0 : 0.5) });
    }
    return ranked.sort((a, b) => a.rank - b.rank);
  }
}

// Words that make it something else than what it's named after: "Smör & Raps" is a spread, "Chips Onion" a snack.
const blended = new Set(["raps", "gorgonzola", "chips", "dipp", "vegansk", "veganskt", "vegan", "vegetarisk", "vegetariskt", "växtbaserad", "växtbaserat"].map(stem));

// Another product than the plain one, whatever it is: smoked salmon, truffle oil.
const altered = new Set(["inlagd", "inlagt", "picklad", "syrad", "rökt", "kallrökt", "varmrökt", "varmr", "kallr", "gravad", "smaksatt", "kryddad", "marinerad", "marinerat", "panerad"].map(stem));
// But these mostly come that way.
const usuallySo = ["skinka", "korv", "fläsk", "sill", "makrill", "kassler", "bacon", "chorizo", "salami"].map(stem);

// Made from it, though the name may put what it's made from last.
const dishes = new Set(["potatissallad", "crostini", "krispig", "gratäng", "paj", "röra", "dressing", "biffar", "nuggets", "mayo", "majonnäs", "knäckebröd", "müsli", "granola", "kex", "carne", "salsiccia", "gröt", "knäcke", "salsa"].map(stem));

/** Whether it's a dish or a compound of one, such as "fiskgratäng", that isn't what's wanted. */
function isDish(offered: string, wanted: string[]): boolean {
  for (let cut = 0; cut === 0 || cut <= offered.length - 4; cut++) {
    const dish = offered.slice(cut);
    if (dishes.has(dish)) return !wanted.some((w) => w.endsWith(dish));
  }
  return false;
}

// Whatever starts with these is one, whether it's frozen or tastes of basil.
const anyKind = new Set(["quorn", "tempeh", "pastasås", "pesto", "salsiccia"].map(stem));

// Fat, as in the cheese "Vitlök & Örter 28%". No vegetable says how much it has.
const percentage = /\d\s*%/;

// Not what a recipe means by a vegetable or a herb, unless it says so.
const preserved = new Set(["malen", "torkad", "soltorkad", "klassisk", "burk", stem("bitar"), stem("örter"), "konserverad", ...["flakes", "flingor", "pulver"].map(stem)]);

/** Undefined unless the offer covers every word. Lower is closer. */
function closeness(wanted: string[], offered: string[], compounds: boolean): number | undefined {
  if (offered.some((o) => blended.has(o) && !wanted.includes(o))) return undefined;
  let rank = offered.length - wanted.length;
  for (const w of wanted) {
    if (offered.includes(w)) continue;
    // Shops write "Sallad Isberg" and "Äppelcider Vinäger" for one word. A stem may lack the last letters, or there's an s between.
    if (offered.some((end) => w.endsWith(end) && offered.some((start) => start.length > 2 && w.startsWith(start) && w.length - start.length - end.length <= 2 && w.length >= start.length + end.length))) {
      rank--;
      continue;
    }
    // "Lök" is also "rödlök", but "rödlök" isn't just any "lök".
    // And neither is "gul lök".
    if (!compounds || w.length < 3 || !offered.some((o) => o.length > w.length + 1 && o.endsWith(w) && !different.has(o))) return undefined;
    rank += 10;
  }
  return rank;
}
