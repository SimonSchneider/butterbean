// Estimates what a recipe costs, from the prices that people entered, ordinary
// prices, and the offers in the stores on their lists.
import { guessCategory, type BuiltIn } from "../guess.ts";
import { hash, meaning, sameName } from "../lists.ts";
import { covers, readName } from "../names.ts";
import type { Found } from "../offers/offers.ts";
import { fresh, type Product } from "../offers/regular.ts";
import type { Row, Store } from "../sync/store.ts";
import { containers, decilitres, findFood, firstChoice, grams, herbs, inGrams, middle, nothing, packSize, small, weigh, weight, withTin, type Food } from "./energy.ts";
import { lookupName, parseIngredient } from "./ingredient.ts";
import type { Line } from "./lines.ts";
import { applyRules } from "./rules.ts";
import { isPantry } from "./shopping.ts";

export interface CostLine {
  text: string;
  name: string;
  /** The name to look it up by, if people said that it's the same as something else. */
  meant: string;
  /** For the whole line. Undefined when there's no price that fits. */
  kronor?: number;
  /** The offer, if that's what the cost is based on. */
  offer?: Found;
  /** Whether anything like it is on offer, even if that's no cheaper. */
  offered?: boolean;
  /** What offers take off the line. Undefined if it can't be told, for want of a usual price or a comparable amount. */
  saving?: number;
  /** The ordinary price, if that's what the cost is based on. */
  regular?: Product;
  /** What someone entered. */
  price?: Row<"price">;
}

export interface Cost {
  kronor: number;
  known: number;
  /** What offers take off, as far as that's known. The sum is after it. */
  saved: number;
  lines: CostLine[];
  /** Lines that don't say how much, such as "oil for frying". */
  skipped: string[];
  /** Too many prices are missing for the sum to mean anything. */
  unsure: boolean;
}

/** How many times the quantity goes into the line. Undefined if they can't be compared. */
export function times(line: string, quantity: number, unit: string, food: Food | undefined): number | undefined {
  const parsed = inGrams(parseIngredient(line), food);
  const amount = middle(parsed);
  if (amount === null || !(quantity > 0)) return undefined;
  const single = (u: string) => (u === "pcs" ? "" : u);
  // Recipes count cloves of garlic, but shops sell heads of about ten.
  if (single(unit) === "" && (parsed.unit === "clove" || /klyft|clove/i.test(parsed.name))) return amount / (quantity * 10);
  if (single(parsed.unit) === single(unit)) return amount / quantity;
  for (const scale of [grams, decilitres]) {
    if (scale[parsed.unit] && scale[unit]) return (amount * scale[parsed.unit]!) / (quantity * scale[unit]!);
  }
  const known = food ?? nothing;
  const wanted = weight(line, withTin(parsed, known), known);
  const sold = weigh(quantity, unit, known);
  return wanted === undefined || !sold ? undefined : wanted / sold;
}

export function comparable(line: Pick<CostLine, "text" | "meant">, quantity: number, unit: string): boolean {
  return times(line.text, quantity, unit, findFood(line.meant)) !== undefined;
}

/** The price of exactly this if there is one, or else of the same thing, or of a similar food. */
function findPrice(prices: Row<"price">[], book: string, name: string, meant: string, food: Food | undefined): Row<"price"> | undefined {
  const here = (list: Row<"price">[]) => list.find((p) => p.scope === book) ?? list[0];
  const known = prices.filter((p) => p.kronor && p.quantity);
  return here(known.filter((p) => sameName(p.name) === sameName(name))) ?? here(known.filter((p) => covers(p.name, meant) || covers(meant, p.name))) ?? (food && food !== nothing ? here(known.filter((p) => findFood(p.name) === food)) : undefined);
}

/** What to look up the ordinary price of an ingredient under: one name for all that is much the same. */
export function priceName(name: string): string {
  const food = findFood(name);
  // Frozen raspberries have few more calories than fresh ones, but another price.
  const treated = sameName(name).split(" ").find((word) => /^(?:torka|inlag|pickla|frys|frozen|(?:kall|varm)?rökt)/.test(word));
  const same = !treated || food?.name.includes(treated.slice(0, 4)) || (treated.startsWith("torka") && (food?.kcal ?? 0) >= 250);
  return (same && food?.name) || sameName(name);
}

// More than this per kilo is no price for a plate of food, but for the wrong
// product: "pastasås basilika" at the price of basil. Spices, saffron and herbs
// do cost that much, but nobody uses 100 g.
const dearest: Partial<Record<BuiltIn, number>> = { meat: 900, dairy: 600, snacks: 600 };
const most = 700;
const mostOfAll = 1500;

function plausible(kronor: number, grams: number | undefined, name: string): boolean {
  if (kronor > (grams && grams > 1000 ? mostOfAll : most)) return false;
  const category = guessCategory(name);
  return !grams || grams <= 100 || (kronor / grams) * 1000 <= (category ? (dearest[category] ?? 400) : 600);
}

/** Water, also when it's on the shelf in bottles, and what's used by the pinch. */
const free = (food: Food | undefined) => food === nothing || food?.name === "vatten";

export interface PriceSources {
  /** What people entered. */
  prices: Row<"price">[];
  regular?: (name: string, variety: string[]) => Product | undefined;
  /** A package of about the size in g or ml, or of any size. */
  pack?: (name: string, size?: number) => Product | undefined;
  offersOn?: (name: string) => Found[];
  /** What a name is the same as, if people said so. */
  meaning?: (name: string) => string;
}

export function estimateCost(ingredients: Pick<Line, "text" | "heading">[], book: string, { prices, regular, pack, offersOn, meaning }: PriceSources): Cost {
  const out: Cost = { kronor: 0, known: 0, saved: 0, lines: [], skipped: [], unsure: false };
  for (const { text, heading } of ingredients) {
    if (heading || !text.trim()) continue;
    const read = parseIngredient(text);
    const { name, quantity } = read;
    const meant = lookupName(read, meaning);
    const food = findFood(meant);
    const parsed = inGrams(read, food);
    const price = findPrice(prices, book, name, meant, food);
    if (!name || isPantry(meant) || (free(food) && !price)) continue; // costs next to nothing
    if (quantity === null) {
      out.skipped.push(text);
      continue;
    }
    const line: CostLine = { text, name, meant };
    if (price) {
      line.price = price;
      const n = times(text, price.quantity!, price.unit, food);
      if (n !== undefined) line.kronor = n * price.kronor!;
    }
    const costs = ({ compare, comparePer }: { compare?: number; comparePer?: string }) => {
      const n = compare ? times(text, 1, comparePer === "st" ? "" : (comparePer ?? ""), food) : undefined;
      return n === undefined ? undefined : n * compare!;
    };
    const freshHerb = food && herbs.has(food.name) && (small[parsed.unit] !== undefined || /(?<!\p{L})(?:färska?|fresh)(?!\p{L})/iu.test(text));
    let ordinary: Product | undefined;
    let usual: number | undefined;
    if (line.kronor === undefined && containers.has(withTin(parsed, food).unit)) {
      // Whoever needs three tins buys three tins, whatever they weigh.
      ordinary = pack?.(priceName(meant), packSize(text));
      usual = ordinary && middle(parsed)! * ordinary.pack!;
      if (usual !== undefined && !plausible(usual, middle(parsed)! * ordinary!.packSize!, meant)) usual = undefined;
    }
    if (line.kronor === undefined && usual === undefined) {
      ordinary = regular?.(priceName(meant), [...readName(meant).variety, ...(freshHerb ? [fresh] : [])]);
      usual = ordinary && costs(ordinary);
      if (usual !== undefined && !plausible(usual, weight(text, withTin(parsed, food), food ?? nothing), meant)) usual = undefined;
    }
    if (usual !== undefined) {
      line.kronor = usual;
      line.regular = ordinary!;
    }
    const before = line.kronor;
    for (const found of offersOn?.(firstChoice(meant)) ?? []) {
      line.offered = true;
      const kronor = costs(comparison(found.offer));
      if (kronor !== undefined) line.saving = 0;
      if (kronor === undefined || (line.kronor !== undefined && line.kronor <= kronor)) continue;
      line.kronor = kronor;
      line.offer = found;
      delete line.regular;
    }
    if (line.offer) {
      const usual = usualCost(line.kronor!, line.offer.offer, before);
      if (usual === undefined) delete line.saving;
      else out.saved += line.saving = usual - line.kronor!;
    }
    out.lines.push(line);
    if (line.kronor === undefined) continue;
    out.kronor += line.kronor;
    out.known++;
  }
  out.unsure = out.known === 0 || (out.lines.length - out.known) * 4 > out.lines.length;
  return out;
}

/** The comparison price. Stores leave it out when it's the price itself, for a litre, a kilo or one of a thing. */
export function comparison({ compare, comparePer, price, count, unit, size }: Found["offer"]): { compare?: number; comparePer?: string } {
  if (compare && comparePer) return { compare, comparePer };
  if (!price) return {};
  const each = price / (count || 1);
  if (unit === "kg" || (unit === "st" && !size)) return { compare: each, comparePer: unit };
  const m = /^(\d+(?:,\d+)?)\s*(kg|g|l|dl|cl|ml)$/.exec(size ?? "");
  if (unit !== "st" || !m) return {}; // "200-275 g" is several products
  const amount = Number(m[1]!.replace(",", "."));
  const part = grams[m[2]!] ? grams[m[2]!]! / 1000 : decilitres[m[2]!]! / 10;
  return amount > 0 ? { compare: each / (amount * part), comparePer: grams[m[2]!] ? "kg" : "l" } : {};
}

/**
 * What a line on offer costs otherwise. Of the store's own regular price and
 * the price people usually pay, the lower one counts, so as not to promise more
 * than the offer gives.
 */
function usualCost(kronor: number, { price, count, regular }: Found["offer"], before: number | undefined): number | undefined {
  const each = price && price / (count || 1);
  const own = each && regular && regular > each ? (kronor * regular) / each : undefined;
  return own === undefined || before === undefined ? (own ?? before) : Math.min(own, before);
}

export interface Savings {
  kronor: number;
  /** Of what the recipe costs without offers, from 0 to 1. Undefined if too many prices are missing to tell. */
  share?: number;
  /** How many ingredients are on offer without a way to tell what that saves. */
  unknown: number;
  /** Nothing is known about what any of the offers save. */
  unsure: boolean;
}

/** What offers do to the cost of the whole recipe. Undefined if nothing is on offer. */
export function savings({ kronor, saved, lines, unsure }: Cost): Savings | undefined {
  const offered = lines.filter((l) => l.offered);
  if (offered.length === 0) return undefined;
  const unknown = offered.filter((l) => l.saving === undefined).length;
  return { kronor: saved, unknown, unsure: unknown === offered.length, ...(!unsure && { share: saved / (kronor + saved) }) };
}

/** Half a percent matters here: it says that an offer hardly makes a difference. */
export function formatShare(share: number): string {
  const percent = share * 100;
  if (percent === 0) return "0%";
  if (percent < 0.1) return "<0.1%";
  return `${Number(percent.toFixed(percent < 9.95 ? 1 : 0))}%`;
}

/** What to look up for the costs of all recipes, starting with what most of them use. */
export function namesToPrice(store: Store): string[] {
  const meant = (name: string) => meaning(store, name);
  const priced = new Set(store.all("price").filter((p) => p.kronor && p.quantity).map((p) => sameName(p.name)));
  const recipes = new Map<string, Set<string>>();
  for (const { recipe, text, heading, skip } of applyRules(store, store.all("ingredient"))) {
    if (!recipe || heading || skip) continue;
    const parsed = parseIngredient(text);
    const name = lookupName(parsed, meant);
    if (!parsed.name || parsed.quantity === null || isPantry(name) || priced.has(sameName(parsed.name)) || free(findFood(name))) continue;
    const key = priceName(name);
    recipes.set(key, (recipes.get(key) ?? new Set()).add(recipe));
  }
  return [...recipes].sort(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1)).map(([name]) => name);
}

export function savePrice(store: Store, book: string, price: { name: string; kronor: number; quantity: number; unit: string }): void {
  store.put("price", `${book}-c-${hash(sameName(price.name))}`, book, price);
}

/** An estimate shouldn't look like a price tag. */
export function roundCost(kronor: number): number {
  return kronor < 10 ? Math.round(kronor * 2) / 2 : kronor < 100 ? Math.round(kronor) : Math.round(kronor / 5) * 5;
}
