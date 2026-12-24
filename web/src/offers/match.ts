// Finds offers for things people cook with or put on a list. It works on
// names alone, so it serves shopping lists, recipes and suggestions alike.
import { guessCategory, type BuiltIn } from "../guess.ts";
import { fits, readWords, stem } from "../names.ts";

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
};

// Nobody means these when they write an ingredient that's merely a flavour.
const flavoured = new Set<BuiltIn | undefined>(["snacks", "drinks", "cleaning", "care", "baby", "pets"]);

// Compounds that aren't a kind of their last word.
const different = new Set(["saltgurka", "ättiksgurka", "smörgurka", "bostongurka", "jordnötssmör", "kakaosmör", "kokosmjölk", "filmjölk", "chokladmjölk", "sötpotatis", "gris"].map(stem));

const alsoCalled = new Map(Object.entries(synonyms).map(([word, others]) => [stem(word), others.map(stem)]));

interface Words {
  stems: string[];
  variety: string[];
}

function read(text: string): Words {
  const { words, variety } = readWords(text.replace(/\p{L}+-(?!\p{L})/gu, " ")); // "potatis- & löksoppa" isn't potatoes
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
  private readonly found = new Map<string, T[]>();

  constructor(offers: T[]) {
    this.all = offers.map((offer) => {
      const name = withoutExtras(offer.name).split(/\sav\s(?!(?:fast|mjölig)\s)/i)[0]!; // "Julskinka av rapsgris" isn't "ris"
      return { offer, ...read(name), category: guessCategory(name) };
    });
  }

  /** The offers on what the name says, the closest first. None on another variety of it. */
  find(name: string): T[] {
    const key = name.trim().toLowerCase();
    let out = this.found.get(key);
    if (!out) this.found.set(key, (out = this.search(key)));
    return out;
  }

  /** Whether another food in the offer's name says that it's a dish or a flavour: "Yoghurt jordgubb", "Nötkorv persilja & vitlök". */
  private tastesOf(wanted: string[], offered: string[], category: BuiltIn | undefined): boolean {
    return offered.some((o) => {
      if (wanted.some((w) => o === w || o.endsWith(w) || w.endsWith(o) || (alsoCalled.get(w) ?? []).includes(o))) return false;
      const other = guessCategory(o);
      return other !== undefined && other !== category;
    });
  }

  private search(text: string): T[] {
    const name = withoutExtras(text);
    const { stems: wanted, variety } = read(name);
    if (wanted.length === 0) return [];
    const category = guessCategory(name);
    const ways = [wanted, ...wanted.flatMap((w, i) => (alsoCalled.get(w) ?? []).map((other) => wanted.with(i, other)))];
    const ranked: { offer: T; rank: number }[] = [];
    for (const { offer, stems, variety: offered, category: other } of this.all) {
      if (!fits(variety, offered)) continue;
      if (category === "produce" && stems.some((s) => preserved.has(s) && !wanted.includes(s))) continue;
      if (stems.some((s) => altered.has(s) && !wanted.includes(s) && !wanted.some((w) => usuallySo.some((u) => w.endsWith(u))))) continue;
      if (this.tastesOf(wanted, stems, category)) continue;
      if (other !== category && (flavoured.has(other) || flavoured.has(category) || (other && category))) continue;
      const ranks = ways.map((way) => closeness(way, stems, variety.length === 0)).filter((r) => r !== undefined);
      if (ranks.length > 0) ranked.push({ offer, rank: Math.min(...ranks) + (variety.every((v) => offered.includes(v)) ? 0 : 0.5) });
    }
    return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.offer);
  }
}

// Words that make it something else than what it's named after: "Smör & Raps" is a spread, "Chips Onion" a snack.
const blended = new Set(["raps", "gorgonzola", "chips", "dipp", "vegansk", "veganskt", "vegan", "vegetarisk", "vegetariskt", "växtbaserad", "växtbaserat"].map(stem));

// Another product than the plain one, whatever it is: smoked salmon, truffle oil.
const altered = new Set(["inlagd", "inlagt", "picklad", "syrad", "rökt", "kallrökt", "varmrökt", "gravad", "smaksatt", "kryddad", "marinerad", "marinerat", "panerad"].map(stem));
// But these mostly come that way.
const usuallySo = ["skinka", "korv", "fläsk", "sill", "makrill", "kassler", "bacon", "chorizo", "salami"].map(stem);

// Not what a recipe means by a vegetable or a herb, unless it says so.
const preserved = new Set(["malen", "torkad", "soltorkad"]);

/** Undefined unless the offer covers every word. Lower is closer. */
function closeness(wanted: string[], offered: string[], compounds: boolean): number | undefined {
  if (offered.some((o) => blended.has(o) && !wanted.includes(o))) return undefined;
  let rank = offered.length - wanted.length;
  for (const w of wanted) {
    if (offered.includes(w)) continue;
    // "Lök" is also "rödlök", but "rödlök" isn't just any "lök".
    // And neither is "gul lök".
    if (!compounds || w.length < 3 || !offered.some((o) => o.length > w.length + 1 && o.endsWith(w) && !different.has(o))) return undefined;
    rank += 10;
  }
  return rank;
}
