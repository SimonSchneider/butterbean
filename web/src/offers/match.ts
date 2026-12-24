// Finds offers for things people cook with or put on a list. It works on
// names alone, so it serves shopping lists, recipes and suggestions alike.
import { guessCategory, type BuiltIn } from "../guess.ts";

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
  och eller and or of i på av till med the a en ett ca st pack g kg l ml cl dl`.split(/\s+/),
);

// What else will do, where a recipe's word isn't the one on the shelf.
const synonyms: Record<string, string[]> = {
  köttfärs: ["nötfärs", "blandfärs"],
  färs: ["nötfärs", "blandfärs"],
  purjo: ["purjolök"],
  champinjon: ["svamp"],
  parmesan: ["parmigiano", "parmesanost"],
  spaghetti: ["spagetti"],
  yoghurt: ["yogurt"],
  avokado: ["avocado"],
};

// Nobody means these when they write an ingredient that's merely a flavour.
const flavoured = new Set<BuiltIn | undefined>(["snacks", "drinks", "cleaning", "care", "baby", "pets"]);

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

// Compounds that aren't a kind of their last word.
const different = new Set(["saltgurka", "ättiksgurka", "smörgurka", "bostongurka", "jordnötssmör", "kakaosmör", "kokosmjölk", "filmjölk", "chokladmjölk", "sötpotatis"].map(stem));

const alsoCalled = new Map(Object.entries(synonyms).map(([word, others]) => [stem(word), others.map(stem)]));

function words(text: string): string[] {
  const all = text.normalize("NFC").toLowerCase().match(/[\p{L}'’-]+/gu) ?? [];
  return all.filter((w) => !w.endsWith("-") && !vague.has(w)); // "potatis- & löksoppa" isn't potatoes
}

/** What comes with it isn't what it is: "Kycklinggryta med ris". */
export function withoutExtras(name: string): string {
  return name.split(/\s(?:med|till|with|for)\s/i)[0]!;
}

interface Indexed<T> {
  offer: T;
  stems: string[];
  category: BuiltIn | undefined;
}

/** Offers prepared for looking up many names. */
export class OfferIndex<T extends Named> {
  private readonly all: Indexed<T>[];
  private readonly found = new Map<string, T[]>();

  constructor(offers: T[]) {
    this.all = offers.map((offer) => {
      const name = withoutExtras(offer.name);
      return { offer, stems: words(name).map(stem), category: guessCategory(name) };
    });
  }

  /** The offers on what the name says, the closest first. */
  find(name: string): T[] {
    const key = name.trim().toLowerCase();
    let out = this.found.get(key);
    if (!out) this.found.set(key, (out = this.search(key)));
    return out;
  }

  private search(text: string): T[] {
    const name = withoutExtras(text);
    const wanted = words(name).map(stem);
    if (wanted.length === 0) return [];
    const category = guessCategory(name);
    const ways = [wanted, ...wanted.flatMap((w, i) => (alsoCalled.get(w) ?? []).map((other) => wanted.with(i, other)))];
    const ranked: { offer: T; rank: number }[] = [];
    for (const { offer, stems, category: other } of this.all) {
      if (other !== category && (flavoured.has(other) || flavoured.has(category) || (other && category))) continue;
      const ranks = ways.map((way) => closeness(way, stems)).filter((r) => r !== undefined);
      if (ranks.length > 0) ranked.push({ offer, rank: Math.min(...ranks) });
    }
    return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.offer);
  }
}

// A blend that names what it's made of: "Smör & Raps" is a spread.
const blended = new Set([stem("raps")]);

/** Undefined unless the offer covers every word. Lower is closer. */
function closeness(wanted: string[], offered: string[]): number | undefined {
  if (offered.some((o) => blended.has(o) && !wanted.includes(o))) return undefined;
  let rank = offered.length - wanted.length;
  for (const w of wanted) {
    if (offered.includes(w)) continue;
    // "Lök" is also "rödlök", but "rödlök" isn't just any "lök".
    if (w.length < 3 || !offered.some((o) => o.length > w.length + 1 && o.endsWith(w) && !different.has(o))) return undefined;
    rank += 10;
  }
  return rank;
}
