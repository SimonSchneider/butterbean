// Estimates what a recipe costs, from the prices that people entered, ordinary
// prices, and the offers in the stores on their lists.
import { hash, sameName } from "../lists.ts";
import { covers, readName } from "../names.ts";
import type { Found } from "../offers/offers.ts";
import type { Product } from "../offers/regular.ts";
import type { Row, Store } from "../sync/store.ts";
import { containers, decilitres, findFood, firstChoice, grams, middle, nothing, packSize, weigh, weight, type Food } from "./energy.ts";
import { parseIngredient } from "./ingredient.ts";
import type { Line } from "./lines.ts";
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
  /** The ordinary price, if that's what the cost is based on. */
  regular?: Product;
  /** What someone entered. */
  price?: Row<"price">;
}

export interface Cost {
  kronor: number;
  known: number;
  lines: CostLine[];
  /** Lines that don't say how much, such as "oil for frying". */
  skipped: string[];
  /** Too many prices are missing for the sum to mean anything. */
  unsure: boolean;
}

/** How many times the quantity goes into the line. Undefined if they can't be compared. */
export function times(line: string, quantity: number, unit: string, food: Food | undefined): number | undefined {
  const parsed = parseIngredient(line);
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
  const wanted = weight(line, parsed, known);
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
  return findFood(name)?.name || sameName(name);
}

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
  const out: Cost = { kronor: 0, known: 0, lines: [], skipped: [], unsure: false };
  for (const { text, heading } of ingredients) {
    if (heading || !text.trim()) continue;
    const parsed = parseIngredient(text);
    const { name, quantity } = parsed;
    const meant = meaning?.(name) ?? name;
    const food = findFood(meant);
    const price = findPrice(prices, book, name, meant, food);
    if (!name || isPantry(meant) || (food === nothing && !price)) continue; // costs next to nothing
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
    let ordinary: Product | undefined;
    let usual: number | undefined;
    if (line.kronor === undefined && containers.has(parsed.unit)) {
      // Whoever needs three tins buys three tins, whatever they weigh.
      ordinary = pack?.(priceName(meant), packSize(text));
      usual = ordinary && middle(parsed)! * ordinary.pack!;
    }
    if (line.kronor === undefined && usual === undefined) {
      ordinary = regular?.(priceName(meant), readName(meant).variety);
      usual = ordinary && costs(ordinary);
    }
    if (usual !== undefined) {
      line.kronor = usual;
      line.regular = ordinary!;
    }
    for (const found of offersOn?.(firstChoice(meant)) ?? []) {
      const kronor = costs(found.offer);
      if (kronor === undefined || (line.kronor !== undefined && line.kronor <= kronor)) continue;
      line.kronor = kronor;
      line.offer = found;
      delete line.regular;
    }
    out.lines.push(line);
    if (line.kronor === undefined) continue;
    out.kronor += line.kronor;
    out.known++;
  }
  out.unsure = out.known === 0 || (out.lines.length - out.known) * 4 > out.lines.length;
  return out;
}

export function savePrice(store: Store, book: string, price: { name: string; kronor: number; quantity: number; unit: string }): void {
  store.put("price", `${book}-c-${hash(sameName(price.name))}`, book, price);
}

/** An estimate shouldn't look like a price tag. */
export function roundCost(kronor: number): number {
  return kronor < 10 ? Math.round(kronor * 2) / 2 : kronor < 100 ? Math.round(kronor) : Math.round(kronor / 5) * 5;
}
