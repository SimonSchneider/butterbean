// Reads ingredient lines, in Swedish and English.
import { isPreparation } from "../names.ts";
import { maxLength, type Types } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";

/** What a line of ingredients says. Units have one spelling, whatever the language. */
export type Ingredient = Pick<Types["ingredient"], "quantity" | "quantityMax" | "unit" | "name" | "note">;

const units: Record<string, string> = {
  g: "g gr gram grams",
  hg: "hg hekto",
  kg: "kg kilo kilogram",
  ml: "ml milliliter",
  cl: "cl centiliter",
  dl: "dl deciliter",
  l: "l liter litre litres liters",
  krm: "krm kryddmått",
  tsp: "tsk tesked teskedar tsp teaspoon teaspoons",
  tbsp: "msk matsked matskedar tbsp tablespoon tablespoons",
  cup: "cup cups kopp koppar",
  oz: "oz ounce ounces",
  lb: "lb lbs pound pounds",
  pcs: "st styck stycken pcs",
  piece: "bit bitar piece pieces",
  clove: "klyfta klyftor clove cloves",
  slice: "skiva skivor slice slices",
  can: "burk burkar can cans tin tins",
  jar: "jar jars",
  bottle: "flaska flaskor bottle bottles",
  package: "paket pkt förp förpackning förpackningar pack packs package packages",
  bag: "påse påsar bag bags",
  bunch: "knippe knippen knippa knippor bunt buntar bunch bunches",
  pot: "kruka krukor",
  sprig: "kvist kvistar sprig sprigs",
  stalk: "stjälk stjälkar stalk stalks",
  pinch: "nypa nypor pinch pinches",
  handful: "näve nävar handfull handful handfuls",
  portion: "port portion portioner portions",
  drop: "droppe droppar drop drops",
};
const unitOf = new Map(Object.entries(units).flatMap(([unit, words]) => words.split(" ").map((w) => [w, unit] as const)));

const fractions: Record<string, number> = { "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8, "⅕": 1 / 5 };
const vulgar = `[${Object.keys(fractions).join("")}]`;
// 1 1/2, 1/2, 1½, ½, 1 000, 1,5, 1.5, 2
const number = String.raw`(?:\d+\s+\d+[/⁄]\d+|\d+[/⁄]\d+|\d+\s*${vulgar}|${vulgar}|\d{1,3}(?:[ \u00a0]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)`;
const range = String.raw`(${number})(?:\s*(?:-|–|—|till|to)\s*(${number}))?`;
const about = String.raw`(?:(?:ca|cirka|c:a|ungefär|about|approx)\.?\s*)?`;

const leading = new RegExp(String.raw`^(\s*${about})${range}(?:\s*[x×]\s*(${number}))?(?![\d/]|[.,]\d|\s*%)`, "i");
const oneOf = /^(\s*)(en halv|ett halvt|en|ett|an|a|one)\s+(?=(\p{L}+))/iu;
const half = /^(\s*)(en halv|ett halvt|halv|halvt|half an?)\s+/i;
const trailing = new RegExp(String.raw`^(.*?\p{L}.*?)[\s,:]+(${about})${range}\s*(\p{L}+)\.?\s*$`, "iu");
const word = /^\s*(\p{L}+)\.?(?![\p{L}\d])/u;

function toNumber(s: string): number {
  const text = s.trim();
  const last = fractions[text.at(-1)!];
  if (last !== undefined) return (Number(text.slice(0, -1).trim()) || 0) + last;
  const fraction = /^(?:(\d+)\s+)?(\d+)[/⁄](\d+)$/.exec(text);
  if (fraction) return Number(fraction[1] ?? 0) + (Number(fraction[3]) ? Number(fraction[2]) / Number(fraction[3]) : 0);
  return Number(text.replace(/[ \u00a0]/g, "").replace(",", "."));
}

interface Amount {
  quantity: number;
  quantityMax: number | null;
  unit: string;
  /** The unit as written. */
  unitText: string;
  /** The line without its amount. */
  rest: string;
  /** Where the number is in the line, and what it says there. */
  start: number;
  end: number;
  low: number;
  high: number | null;
}

function findAmount(line: string): Amount | undefined {
  let m: RegExpExecArray | null;
  if ((m = leading.exec(line))) {
    const start = m[1]!.length;
    const low = toNumber(m[2]!);
    const high = m[3] ? toNumber(m[3]) : null;
    const times = m[4] ? toNumber(m[4]) : 1; // 2 x 400 g
    const numbers = /^.*?(?=\s*[x×]\s*[\d½⅓⅔¼¾])/i.exec(m[0]);
    const end = m[4] && numbers ? numbers[0].length : m[0].length;
    const after = line.slice(m[0].length);
    const w = word.exec(after);
    const unit = w && unitOf.get(w[1]!.toLowerCase());
    const rest = unit ? after.slice(w[0].length) : after;
    return { quantity: low * times, quantityMax: high === null ? null : high * times, unit: unit ?? "", unitText: unit ? w![1]! : "", rest, start, end, low, high };
  }
  if ((m = oneOf.exec(line))) {
    const unit = unitOf.get(m[3]!.toLowerCase());
    if (unit) {
      const n = /halv/i.test(m[2]!) ? 0.5 : 1;
      const rest = line.slice(m[0].length + m[3]!.length).replace(/^\./, "");
      return { quantity: n, quantityMax: null, unit, unitText: m[3]!, rest, start: m[1]!.length, end: m[1]!.length + m[2]!.length, low: n, high: null };
    }
  }
  if ((m = half.exec(line))) {
    return { quantity: 0.5, quantityMax: null, unit: "", unitText: "", rest: line.slice(m[0].length), start: m[1]!.length, end: m[1]!.length + m[2]!.length, low: 0.5, high: null };
  }
  if ((m = trailing.exec(line))) {
    const unit = unitOf.get(m[5]!.toLowerCase());
    if (unit) {
      const low = toNumber(m[3]!);
      const high = m[4] ? toNumber(m[4]) : null;
      const start = line.indexOf(m[3]!, m[1]!.length + m[2]!.length);
      const end = m[4] ? line.indexOf(m[4], start + m[3]!.length) + m[4].length : start + m[3]!.length;
      return { quantity: low, quantityMax: high, unit, unitText: m[5]!, rest: m[1]!, start, end, low, high };
    }
  }
  return undefined;
}

/** Splits "2 dl vispgrädde, lättvispad" into its parts. */
export function parseIngredient(line: string): Ingredient {
  const amount = findAmount(line);
  const notes: string[] = [];
  let name = (amount?.rest ?? line).replace(/\(([^()]*)\)/g, (_, inside: string) => {
    if (inside.trim()) notes.push(inside.trim());
    return " ";
  });
  name = name.replace(/^[\s,.:;-]+/, "");
  const comma = /,(?=\s)/.exec(name);
  if (comma && isPreparation(name.slice(0, comma.index))) {
    // "2 burkar, avrunna, svarta bönor" says how before it says what.
    notes.unshift(name.slice(0, comma.index).trim());
    name = name.slice(comma.index + 1);
  } else
  if (comma && name.slice(0, comma.index).trim()) {
    notes.unshift(name.slice(comma.index + 1).trim());
    name = name.slice(0, comma.index);
  }
  name = name
    .replace(/^\s*(?:of|av)\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;*-]+|[\s,.:;*-]+$/g, ""); // "Vatten*" has a footnote
  return {
    quantity: amount?.quantity ?? null,
    quantityMax: amount?.quantityMax ?? null,
    unit: amount?.unit ?? "",
    name: name.slice(0, maxLength.ingredient.name),
    note: notes.filter((n) => n).join(", ").slice(0, maxLength.ingredient.note),
  };
}

/** The ingredients of all recipes, or of those in one book. What an agent wrote is only read here, as the server can't. */
export function allIngredients(store: Store, book?: string): Row<"ingredient">[] {
  return store.all("ingredient", book).map((i) => (i.heading || i.name ? i : { ...i, ...parseIngredient(i.text) }));
}

// Written after a comma, these say what to buy and not what to do with it.
const kinds = /^(?:lätt|light|mager|torka[dt]e?|inlag[dt]a?|pickla[dt]e?|(?:kall|varm)?rökta?|frysta?|färska?|laktosfri(?:tt|a)?|röda?|rött|gula?|gult|gröna?|grönt|svarta?|vita?|vitt)$/i;

/** Without a choice of forms and what else recipe sites put in: "liten /små bakpotatis", "avrunnen/avrunnet kronärtskocka à 400 g". */
function plain(name: string): string {
  const forms = /^\s*(\p{L}+)\s*\/\s*(\p{L}+)\s+(?=\p{L})/u.exec(name);
  const rest = forms && isPreparation(forms[1]!) && isPreparation(forms[2]!) ? name.slice(forms[0].length) : name;
  return rest.replace(/\s+à\s+\d.*$/i, "").replace(/(?<=\p{L})\s+i vatten$/iu, "");
}

/**
 * The name to look an ingredient up by. "Kokosmjölk, lätt" is lätt kokosmjölk,
 * but if people said what the name is the same as, that's what it is.
 */
export function lookupName({ name, note }: Pick<Ingredient, "name" | "note">, meaning = (name: string) => name): string {
  const meant = meaning(name);
  if (meant !== name) return meant;
  const kind = note.split(", ").filter((part) => kinds.test(part) && !name.toLowerCase().includes(part.toLowerCase()));
  if (/(?<!\p{L})(?:konserverade?|på burk|tinned|canned)(?!\p{L})/iu.test(note) && !kind.length) kind.push("konserverade");
  return [...kind, plain(name)].join(" ");
}

/** Rewrites the amount in a line for more or fewer servings. */
export function scaleIngredient(line: string, factor: number): string {
  if (factor === 1) return line;
  const a = findAmount(line);
  if (!a) return line;
  const show = (n: number) => formatAmount(n * factor, /^(g|hg|kg|ml|cl|l)$/.test(a.unit), /\d\.\d/.test(line.slice(a.start, a.end)) ? "." : ",");
  const amount = a.high === null ? show(a.low) : `${show(a.low)}–${show(a.high)}`;
  const after = line.slice(a.end);
  // "2st" scaled to "1 ½st" is hard to read.
  return line.slice(0, a.start) + amount + (/^\p{L}/u.test(after) ? " " : "") + after;
}

/** Splits a line as it's written into the amount it starts with, if any, and the rest. */
export function splitAmount(line: string): { amount: string; rest: string } {
  const a = findAmount(line);
  const rest = a?.rest.trim();
  if (!a || !rest || !line.trimEnd().endsWith(rest)) return { amount: "", rest: line };
  return { amount: line.trimEnd().slice(0, -rest.length).trim(), rest };
}

/** Puts another name after the amount in a line, without what the line says about preparing it. */
export function renameIngredient(line: string, name: string): string {
  const a = findAmount(line);
  if (!a) return name;
  const amount = line.endsWith(a.rest) ? line.slice(0, line.length - a.rest.length) : [line.slice(a.start, a.end), a.unitText].filter(Boolean).join(" ");
  return `${amount.trim()} ${name}`;
}

/**
 * An ingredient the way it goes on a shopping list. The quantity is a plain
 * decimal number, which lists know how to add up, and enough for the whole
 * recipe. How to prepare the ingredient doesn't matter in the shop.
 */
export function toItem(line: string, factor: number): { name: string; quantity: string; note: string } {
  const { quantity, quantityMax, name, note } = parseIngredient(line);
  const most = quantityMax ?? quantity;
  // Rounding away the noise of dividing servings, such as 0.30000000000000004.
  const n = most === null ? "" : String(Number((most * factor).toFixed(most * factor < 10 ? 2 : 0)) || 0.01).replace(".", ",");
  const size = note.split(", ").filter((part) => /\d/.test(part)); // "400 g", but not "chopped"
  return {
    name: name || line.trim(),
    quantity: [n, findAmount(line)?.unitText].filter(Boolean).join(" "),
    note: n ? size.join(", ") : "",
  };
}

function formatAmount(n: number, metric: boolean, decimalMark: string): string {
  if (!metric && n < 20) {
    const whole = Math.floor(n + 0.02);
    const part = n - whole;
    if (Math.abs(part) <= 0.02) return String(whole || Math.round(n * 100) / 100).replace(".", decimalMark);
    for (const [symbol, value] of Object.entries(fractions)) {
      if (Math.abs(part - value) < 0.02) return whole > 0 ? `${whole} ${symbol}` : symbol;
    }
  }
  const digits = n >= 20 ? 0 : n >= 1 ? 1 : 2;
  return String(Number(n.toFixed(digits))).replace(".", decimalMark);
}

/** Whether what's counted is servings, such as "portioner som förrätt" or "bufféportioner", and not what's made, such as "bullar". */
export function countsServings(unit: string): boolean {
  return /^(?:\p{L}+\s+)?(?:\p{L}*portion(?:er|s)?|port|pers(?:on(?:er|s)?)?|people|servings?)(?!\p{L})/iu.test(unit);
}

/**
 * What one of what a recipe makes is called, and its share of the whole:
 * a serving, a bun, or a decilitre of sauce.
 */
export function servingOf({ servings, servingsUnit }: Pick<Types["recipe"], "servings" | "servingsUnit">): { share: number; per: string } | undefined {
  if (!servings) return undefined;
  if (!servingsUnit || countsServings(servingsUnit)) return { share: 1 / servings, per: "per serving" };
  const unit = unitOf.get(/^\p{L}+/u.exec(servingsUnit)?.[0].toLowerCase() ?? "") ?? "";
  if (servings <= 1) return undefined; // one batch is all of it
  if (unit === "g" || unit === "ml") return { share: 100 / servings, per: `per 100 ${unit}` };
  if (["hg", "kg", "cl", "dl", "l"].includes(unit)) return { share: 1 / servings, per: `per ${unit}` };
  return { share: 1 / servings, per: "each" };
}

/** Reads "4 portioner", "4-6 servings" or "ca 20 bullar". */
export function parseServings(text: string): Pick<Types["recipe"], "servings" | "servingsUnit"> {
  const m = new RegExp(String.raw`^\s*(?:(?:för|serves|makes|ger)\s+)?${about}${range}\s*(.*)$`, "i").exec(text);
  const servings = m ? toNumber(m[1]!) : 0;
  const rest = (servings > 0 ? m![3]! : text).trim();
  const plain = servings > 0 && /^(portion(er|s)?|port\.?|pers(on(er|s)?)?\.?|people|servings?|)$/i.test(rest);
  return { servings: servings > 0 ? servings : null, servingsUnit: plain ? "" : rest.slice(0, maxLength.recipe.servingsUnit) };
}
