// Estimates the energy in a recipe from its ingredients. It runs on the
// device, so that it works offline and follows every edit.
import { stem } from "../names.ts";
import { withoutExtras } from "../offers/match.ts";
import { foods, negligible } from "./foods.ts";
import { parseIngredient, type Ingredient } from "./ingredient.ts";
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
}

/** Goes for whatever has no energy worth counting, such as salt and spices. */
export const nothing: Food = { name: "", kcal: 0, dl: null, piece: null };

/** Foods by the words of a name, in alphabetical order. */
const byName = new Map<string, Food>();
let longest = 1;

function words(text: string): string[] {
  return (text.normalize("NFC").toLowerCase().match(/[\p{L}'’-]+/gu) ?? []).map(stem);
}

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
  const all = words(withoutExtras(name)).slice(0, 8);
  let best: { food: Food; count: number; last: number } | undefined;
  const look = (from: number, picked: string[]) => {
    const food = picked.length > 0 ? byName.get([...picked].sort().join(" ")) : undefined;
    if (food) {
      // What a thing is comes last: "almond milk" is more like milk than almonds.
      const found = { food, count: picked.length, last: from };
      const better = !best || found.count - best.count || Number(food !== nothing) - Number(best.food !== nothing) || found.last - best.last;
      if (better === true || Number(better) > 0) best = found;
    }
    if (picked.length < longest) for (let i = from; i < all.length; i++) look(i + 1, [...picked, all[i]!]);
  };
  look(0, []);
  return best?.food;
}

export const grams: Record<string, number> = { g: 1, hg: 100, kg: 1000, oz: 28.35, lb: 453.6 };
export const decilitres: Record<string, number> = { ml: 0.01, cl: 0.1, dl: 1, l: 10, krm: 0.01, tsp: 0.05, tbsp: 0.15, cup: 2.4 };
const small: Record<string, number> = { pinch: 0.5, drop: 0.05, sprig: 2, handful: 30, bunch: 25, pot: 25 };
export const containers = new Set(["can", "jar", "bottle", "package", "bag"]);
const size = /((?<!\p{L})(?:à|a|each)\s*)?(?:ca\.?\s*)?(\d+(?:[.,]\d+)?)\s*(kg|hg|g|ml|cl|dl|l)(?!\p{L})/iu;

export function weigh(amount: number, unit: string, food: Food): number | undefined {
  if (grams[unit]) return amount * grams[unit];
  if (decilitres[unit]) return food.dl === null ? undefined : amount * decilitres[unit] * food.dl;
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
  const m = size.exec(line.replace(/^\s*[\d.,/½¼¾⅓⅔–-]+\s*(?:kg|hg|g|ml|cl|dl|l)\s/iu, ""));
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

/** Undefined for a line that can't be counted. */
export function energyOf(line: string, meaning = (name: string) => name): number | undefined {
  const parsed = parseIngredient(line);
  const food = findFood(meaning(parsed.name));
  if (food?.kcal === 0) return 0;
  const g = food && weight(line, parsed, food);
  return g === undefined ? undefined : (g * food!.kcal) / 100;
}

export function estimateEnergy(lines: Pick<Line, "text" | "heading">[], meaning?: (name: string) => string): Energy {
  const out: Energy = { kcal: 0, counted: [], skipped: [], unsure: false };
  let missing = 0;
  for (const { text, heading } of lines) {
    if (heading || !text.trim()) continue;
    const kcal = energyOf(text, meaning);
    if (kcal === undefined) {
      out.skipped.push(text);
      if (parseIngredient(text).quantity !== null) missing++; // not "oil for frying"
    } else {
      out.kcal += kcal;
      out.counted.push({ text, kcal });
    }
  }
  out.unsure = out.kcal === 0 || missing * 4 > out.counted.length + missing;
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
