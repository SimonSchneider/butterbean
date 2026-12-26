// Estimates the energy in a recipe from its ingredients. It runs on the
// device, so that it works offline and follows every edit.
import { fold, stem } from "../names.ts";
import { withoutExtras } from "../offers/match.ts";
import { foods, negligible } from "./foods.ts";
import { lookupName, parseIngredient, type Ingredient } from "./ingredient.ts";
import type { Line } from "./lines.ts";

export interface Food {
  /** What it's called first in foods.ts. */
  name: string;
  /** Per 100 g. */
  kcal: number;
  /** Grams per dl, and apiece. */
  dl: number | null;
  piece: number | null;
}

export interface Energy {
  /** In the whole recipe. */
  kcal: number;
  counted: { text: string; kcal: number }[];
  /** Lines that aren't part of the sum, since the food or its amount isn't known. */
  skipped: string[];
  /** Too much is missing for the sum to mean anything. */
  unsure: boolean;
  /** How many lines are left out although they say how much. */
  missing: number;
}

/** Goes for whatever has no energy worth counting, such as salt and spices. */
export const nothing: Food = { name: "", kcal: 0, dl: null, piece: null };

/** Foods by the words of a name, in alphabetical order. */
const byName = new Map<string, Food>();
let longest = 1;

function words(text: string): string[] {
  return (fold(text).match(/[\p{L}'’-]+/gu) ?? []).map((w) => stem(forms[w] ?? w));
}

const forms: Record<string, string> = { light: "lätt", lätta: "lätt", torkat: "torkad", dried: "torkad", rostat: "rostad", inlagt: "inlagd" };

function add(names: string, food: Food): void {
  for (const name of names.split(",")) {
    const all = words(name);
    const key = all.sort().join(" ");
    if (key && !byName.has(key)) byName.set(key, food);
    longest = Math.max(longest, all.length);
  }
}

function load(): void {
  const number = (s: string) => (s === "-" ? null : Number(s));
  for (const line of foods.trim().split("\n")) {
    const [, kcal, dl, piece, ...names] = line.split(" ");
    add(names.join(" "), { name: names.join(" ").split(",")[0]!, kcal: Number(kcal), dl: number(dl!), piece: number(piece!) });
  }
  add(negligible, nothing);
}

/** Every name that the app knows a food by, in Swedish and English. */
export function foodNames(): string[] {
  const names = foods.trim().split("\n").map((line) => line.split(" ").slice(4).join(" "));
  return [...names, negligible].flatMap((n) => n.split(",")).map((n) => n.trim()).filter(Boolean);
}

/** The first of the alternatives, if that's a food: "butter or margarine" is butter, but "red or yellow onion" isn't red. */
export function firstChoice(name: string): string {
  const [first, ...others] = name.split(/\s(?:eller|or)\s/i);
  return others.length > 0 && (search(first!) ?? nothing) !== nothing ? first! : name;
}

/** Finds the food that the most words of the name agree on. */
export function findFood(name: string): Food | undefined {
  return search(firstChoice(name));
}

function search(name: string): Food | undefined {
  if (byName.size === 0) load();
  const head = withoutExtras(name);
  const all = words(head).slice(0, 8);
  // "Tonfisk i olja" isn't oil.
  const main = words(head.split(/\s(?:i|in)\s/i)[0]!).length || all.length;
  let best: { food: Food; count: number; last: number; words: string[] } | undefined;
  const look = (from: number, picked: string[], first: number) => {
    const food = picked.length > 0 && first < main ? byName.get([...picked].sort().join(" ")) : undefined;
    if (food) {
      // What a thing is comes last: "almond milk" is more like milk than almonds.
      const found = { food, count: picked.length, last: from, words: picked };
      const better = !best || found.count - best.count || Number(food !== nothing) - Number(best.food !== nothing) || Number(herbs.has(best.food.name)) - Number(herbs.has(food.name)) || found.last - best.last;
      if (better === true || Number(better) > 0) best = found;
    }
    if (picked.length < longest) for (let i = from; i < all.length; i++) look(i + 1, [...picked, all[i]!], Math.min(first, i));
  };
  look(0, [], all.length);
  if (!best || !all.includes("torkad") || best.words.includes("torkad") || best.food.kcal >= 250) return best?.food;
  // Drying takes out most of the weight. For herbs that leaves next to nothing,
  // and for the rest the value of the fresh food would be far too low.
  return herbs.has(best.food.name) ? nothing : undefined;
}

/** Sold both in pots and dried in jars. */
export const herbs = new Set(["persilja", "dill", "basilika", "koriander", "mynta", "timjan", "rosmarin", "oregano", "salvia", "dragon", "mejram", "körvel", "gräslök"]);

export const grams: Record<string, number> = { g: 1, hg: 100, kg: 1000, oz: 28.35, lb: 453.6 };
export const decilitres: Record<string, number> = { ml: 0.01, cl: 0.1, dl: 1, l: 10, krm: 0.01, tsp: 0.05, tbsp: 0.15, cup: 2.4 };
/** Grams in a bunch, for what isn't a herb. */
const bunches: Record<string, number> = { sparris: 250, rädisa: 150, salladslök: 100, morot: 500 };
/** Grams on a plate, uncooked. */
const portions: Record<string, number> = { ris: 75, basmatiris: 75, jasminris: 75, pasta: 90, fullkornspasta: 90, äggnudlar: 65, risnudlar: 65, bulgur: 75, couscous: 75, matvete: 75, quinoa: 75, potatis: 225 };
export const small: Record<string, number> = { pinch: 0.5, drop: 0.05, sprig: 2, handful: 30, bunch: 25, pot: 25 };
export const containers = new Set(["can", "jar", "bottle", "package", "bag"]);
const size = /((?<!\p{L})(?:à|a|each)\s*)?(?:ca\.?\s*)?(\d+(?:[.,]\d+)?)\s*(kg|hg|g|ml|cl|dl|l)(?!\p{L})/iu;

export function weigh(amount: number, unit: string, food: Food): number | undefined {
  if (grams[unit]) return amount * grams[unit];
  if (decilitres[unit]) return food.dl === null ? undefined : amount * decilitres[unit] * food.dl;
  if (unit === "bunch" && bunches[food.name]) return amount * bunches[food.name]!;
  if (unit === "portion") return portions[food.name] && amount * portions[food.name]!;
  if (small[unit]) return amount * small[unit];
  if (unit === "slice") return amount * Math.min(food.piece ?? 15, 30);
  if (["", "pcs", "piece", "clove", "stalk"].includes(unit)) return food.piece === null ? undefined : amount * food.piece;
  if (unit === "can") return amount * 400;
  return undefined;
}

/** The middle of a range such as 2-3. */
export function middle({ quantity, quantityMax }: Pick<Ingredient, "quantity" | "quantityMax">): number | null {
  return quantity === null || quantityMax === null ? quantity : (quantity + quantityMax) / 2;
}

/** The size that the line states, such as "(à 400 g)". */
function statedSize(line: string): { each: boolean; amount: number; unit: string } | undefined {
  const m = size.exec(line.replace(/^\s*[\d.,/½¼¾⅓⅔–\s-]+(?:kg|hg|g|ml|cl|dl|l)\s/iu, ""));
  return m ? { each: Boolean(m[1]), amount: Number(m[2]!.replace(",", ".")), unit: m[3]!.toLowerCase() } : undefined;
}

/** The stated size of a package in g or ml, which are close enough to compare. */
export function packSize(line: string): number | undefined {
  const s = statedSize(line);
  return s && s.amount * (grams[s.unit] ?? decilitres[s.unit]! * 100);
}

/** How many grams the line stands for, if that can be told. */
export function weight(line: string, parsed: Ingredient, food: Food): number | undefined {
  const { unit } = parsed;
  const amount = middle(parsed);
  if (amount === null) return undefined;
  if (!grams[unit]) {
    // "2 burkar (à 400 g)" is 800 g, but "4 potatisar (400 g)" is 400 g.
    const stated = statedSize(line);
    if (stated) {
      const one = weigh(stated.amount, stated.unit, food);
      if (one !== undefined) return stated.each || containers.has(unit) ? amount * one : one;
    }
  }
  return weigh(amount, unit, food);
}

// What's left in a tin without the liquid, in grams. Half a kilo on the label
// is about 300 g of beans.
const tins: Record<string, number> = {
  kikärtor: 230, kidneybönor: 230, "svarta bönor": 230, "vita bönor": 230, "kokta linser": 230, majs: 285, tonfisk: 130, "tonfisk i olja": 130,
  champinjoner: 170, oliver: 160, "gröna oliver": 160, sardiner: 90, ansjovis: 100, tomatpuré: 140, "inlagd jalapeño": 120,
};
const eaten = 0.6;

function tinned(line: string, parsed: Ingredient, food: Food): number | undefined {
  const usual = tins[food.name];
  const amount = middle(parsed);
  if (parsed.unit !== "can" || !usual || amount === null) return weight(line, parsed, food);
  const size = packSize(line);
  if (!size) return amount * usual;
  // A size that is just what's usually left is already without the liquid.
  return amount * (size > usual * 1.3 && !/avrunnen vikt|drained weight/i.test(line) ? size * eaten : size);
}

const tinnedWhole = new Set(["krossade tomater", "hela tomater", "kokosmjölk", "lätt kokosmjölk"]);

/** "220 kikärtor" is grams: nobody counts them, nor 100 potatoes. */
export function inGrams(parsed: Ingredient, food: Food | undefined): Ingredient {
  const n = middle(parsed);
  const many = food && n !== null && parsed.unit === "" && (food.piece === null ? n >= 50 : n >= 100 && n * food.piece > 5000);
  return many ? { ...parsed, unit: "g" } : parsed;
}

/** Nobody puts more of one thing in a recipe, so it must have been misread. */
const mostEnergy = 15_000;

/** "1 krossade tomater" is a tin of them. */
export function withTin(parsed: Ingredient, food: Food | undefined): Ingredient {
  const tin = food?.piece === null && (tinnedWhole.has(food.name) || tins[food.name]);
  return tin && (parsed.unit === "" || parsed.unit === "pcs") ? { ...parsed, unit: "can" } : parsed;
}

/** Undefined for a line that can't be counted. */
export function energyOf(line: string, meaning = (name: string) => name): number | undefined {
  const read = parseIngredient(line);
  let food = findFood(lookupName(read, meaning));
  const parsed = withTin(inGrams(read, food), food);
  if (food?.kcal === 0) return 0;
  if (parsed.unit === "can" && food?.name === "röda linser") food = findFood("kokta linser")!; // nobody sells dry ones in tins
  const g = food && tinned(line, parsed, food);
  const kcal = g === undefined ? undefined : (g * food!.kcal) / 100;
  return kcal === undefined || kcal > mostEnergy ? undefined : kcal;
}

export function estimateEnergy(lines: Pick<Line, "text" | "heading">[], meaning?: (name: string) => string): Energy {
  const out: Energy = { kcal: 0, counted: [], skipped: [], unsure: false, missing: 0 };
  for (const { text, heading } of lines) {
    if (heading || !text.trim()) continue;
    const kcal = energyOf(text, meaning);
    if (kcal === undefined) {
      out.skipped.push(text);
      if (parseIngredient(text).quantity !== null) out.missing++; // not "oil for frying"
    } else {
      out.kcal += kcal;
      out.counted.push({ text, kcal });
    }
  }
  out.unsure = out.kcal === 0 || out.missing * 4 > out.counted.length + out.missing;
  return out;
}

/** An estimate shouldn't look like a measurement. */
export function roundEnergy(kcal: number): number {
  const step = kcal < 100 ? 5 : kcal < 1000 ? 10 : 50;
  return Math.round(kcal / step) * step;
}

/** What the recipe's source says about its energy, in its own words, or "" if nothing. */
export function statedEnergy(nutrition: string): string {
  if (!statesEnergy(nutrition)) return "";
  const lines = nutrition.split("\n").map((l) => l.trim());
  if (!lines.some(statesEnergy)) return lines.filter(Boolean).join(" ");
  return lines.filter((l) => statesEnergy(l) || /^per\b/i.test(l)).join(", "); // "Per: 100 g" matters
}

function statesEnergy(nutrition: string): boolean {
  return /\d\s*(?:kcal|calories|kalorier|cal\b)|(?:calories|kalorier|kcal)\D{0,12}\d/i.test(nutrition);
}
