// What shopping lists can do. Screens and features that touch a list go
// through here; docs/architecture.md explains the model.
import { builtIn, guessCategory, type BuiltIn } from "./guess.ts";
import { maxLength } from "./schema.gen.ts";
import type { Row, Store } from "./sync/store.ts";

export interface Category {
  id: string;
  name: string;
  position: number;
}

/** Chains the app knows by name, the most important first. */
export const chains = { hemkop: "Hemköp", coop: "Coop", lidl: "Lidl", ica: "ICA" } as const;

// Ids that follow from what the entity is about. See Store.put.

const categoryId = (list: string, key: BuiltIn) => `${list}-c-${key}`;
const productId = (list: string, name: string) => `${list}-p-${hash(sameName(name))}`;
const productShopId = (list: string, name: string, shop: string) => `${list}-s-${hash(`${shop} ${sameName(name)}`)}`;
const aisleId = (list: string, shop: string, category: string) => `${list}-a-${hash(`${shop} ${category}`)}`;

/** Items whose names give the same result are the same product. */
export function sameName(name: string): string {
  return name.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** 53 bits, which is plenty within one scope. Never change this: ids depend on it. (cyrb53, public domain) */
export function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Order

interface Placed {
  id: string;
  position: number;
}

const byPosition = (a: Placed, b: Placed) => a.position - b.position || (a.id < b.id ? -1 : 1);

/** The new positions that move one of the sorted rows. Usually that's one. */
export function move(rows: Placed[], from: number, to: number): Placed[] {
  const order = [...rows];
  const [row] = order.splice(from, 1);
  if (!row || from === to) return [];
  order.splice(to, 0, row);
  const before = order[to - 1]?.position ?? -Infinity;
  const after = order[to + 1]?.position ?? Infinity;
  const position = before === -Infinity ? after - 1 : after === Infinity ? before + 1 : (before + after) / 2;
  if (before < position && position < after) return [{ id: row.id, position }];
  return order.map(({ id }, i) => ({ id, position: i }));
}

const next = (rows: Placed[]) => Math.max(-1, ...rows.map((r) => r.position)) + 1;

// Categories

function everyCategory(store: Store, list: string): (Category & { hidden: boolean })[] {
  const out = new Map<string, Category & { hidden: boolean }>();
  for (const [i, key] of (Object.keys(builtIn) as BuiltIn[]).entries()) {
    const id = categoryId(list, key);
    out.set(id, { id, name: builtIn[key], position: i, hidden: false });
  }
  for (const { id, name, position, hidden } of store.all("category", list)) {
    const known = out.get(id);
    out.set(id, { id, name: name || known?.name || "", position: position ?? known?.position ?? out.size, hidden });
  }
  return [...out.values()];
}

/** The list's categories in order, or in the order of one shop. */
export function categories(store: Store, list: string, shop?: string): Category[] {
  return everyCategory(store, list)
    .filter((c) => !c.hidden)
    .map(({ id, name, position }) => ({
      id,
      name,
      position: (shop ? store.get("aisle", aisleId(list, shop, id))?.position : undefined) ?? position,
    }))
    .sort(byPosition);
}

/** Returns the new category's id, or that of the one with this name. */
export function addCategory(store: Store, list: string, name: string): string {
  const all = everyCategory(store, list);
  const known = all.find((c) => sameName(c.name) === sameName(name));
  if (!known) return store.create("category", list, { name: name.trim(), position: next(all) });
  if (known.hidden) store.put("category", known.id, list, { hidden: false });
  return known.id;
}

/** Changes a category, also a built-in one. Hiding is how to remove one: its items go to "Other". */
export function updateCategory(store: Store, list: string, id: string, fields: { name?: string; hidden?: boolean }): void {
  store.put("category", id, list, fields);
}

export function moveCategory(store: Store, list: string, from: number, to: number, shop?: string): void {
  for (const { id, position } of move(categories(store, list, shop), from, to)) {
    if (shop) store.put("aisle", aisleId(list, shop, id), list, { shop, category: id, position });
    else store.put("category", id, list, { position });
  }
}

// Shops

export type Shop = Row<"shop"> & Placed;

export function shops(store: Store, list: string): Shop[] {
  return store
    .all("shop", list)
    .map((s) => ({ ...s, position: s.position ?? 0 }))
    .sort(byPosition);
}

/** The chain a shop belongs to, going by its name: "ICA Maxi" is an "ica". */
export function chainOf(name: string): string {
  const parts = sameName(name).split(/[^\p{L}]+/u);
  return Object.entries(chains).find(([key, label]) => parts.includes(key) || parts.includes(label.toLowerCase()))?.[0] ?? "";
}

export function addShop(store: Store, list: string, name: string): string {
  return store.create("shop", list, { name: name.trim(), chain: chainOf(name), position: next(shops(store, list)) });
}

export function renameShop(store: Store, shop: Row<"shop">, name: string): void {
  const chain = chainOf(name);
  // Once it's known which real store this is, it can have any name, unless
  // that's another chain's.
  if (shop.branch && (!chain || chain === shop.chain)) store.update(shop, { name });
  else store.update(shop, { name, chain, ...(shop.branch && { branch: "" }) });
}

/** Says which of the chain's stores it is, which decides what offers it has. */
export function chooseBranch(store: Store, shop: Row<"shop">, branch: string): void {
  if (shop.branch !== branch) store.update(shop, { branch });
}

export function moveShop(store: Store, list: string, from: number, to: number): void {
  for (const { id, position } of move(shops(store, list), from, to)) store.update(store.get("shop", id)!, { position });
}

// Products

/** The category someone chose for everything of this name. */
export function chosenCategory(store: Store, list: string, name: string): string | undefined {
  return store.get("product", productId(list, name))?.category ?? undefined;
}

/** The guessed category. It may be hidden, like the chosen one. */
export function guessedCategory(list: string, name: string): string | undefined {
  const key = guessCategory(name);
  return key && categoryId(list, key);
}

export function chooseCategory(store: Store, list: string, name: string, category: string | undefined): void {
  if (chosenCategory(store, list, name) === category) return;
  store.put("product", productId(list, name), list, { name: name.trim(), category: category ?? null });
}

/** Which of the shops have it. None means that it doesn't matter where to buy it. */
export function shopsOf(store: Store, list: string, name: string, among = shops(store, list)): Shop[] {
  return among.filter((s) => store.get("productShop", productShopId(list, name, s.id)));
}

export function chooseShops(store: Store, list: string, name: string, chosen: string[]): void {
  for (const shop of shops(store, list)) {
    const id = productShopId(list, name, shop.id);
    const link = store.get("productShop", id);
    if (chosen.includes(shop.id)) {
      if (!link) store.put("productShop", id, list, { product: productId(list, name), shop: shop.id });
    } else if (link) store.remove(link);
  }
}

/** Whether people decided anything about this name. */
export function isKnown(store: Store, list: string, name: string): boolean {
  return chosenCategory(store, list, name) !== undefined || shopsOf(store, list, name).length > 0;
}

// Items

export function items(store: Store, list: string): Row<"listItem">[] {
  return store.all("listItem", list).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1));
}

/**
 * Puts something on a list. If it's there already the quantities are combined,
 * and if it's in the basket it comes back out. Its category follows from the
 * name, so there's no need to choose one.
 */
export function addItem(
  store: Store,
  list: string,
  item: { name: string; quantity?: string; note?: string },
): { id: string; result: "added" | "combined" | "unchanged" } {
  const name = item.name.trim().slice(0, maxLength.listItem.name);
  const quantity = (item.quantity ?? "").trim().slice(0, maxLength.listItem.quantity);
  const note = (item.note ?? "").trim().slice(0, maxLength.listItem.note);
  const all = store.all("listItem", list);
  const same = all.filter((i) => sameName(i.name) === sameName(name));
  const open = same.find((i) => !i.checked);
  if (open) {
    const combined = {
      quantity: addQuantities(open.quantity, quantity),
      note: !note || open.note.includes(note) ? open.note : [open.note, note].filter(Boolean).join(", ").slice(0, maxLength.listItem.note),
    };
    if (combined.quantity === open.quantity && combined.note === open.note) return { id: open.id, result: "unchanged" };
    store.update(open, combined);
    return { id: open.id, result: "combined" };
  }
  // Things added in the same millisecond, as from a recipe, keep their order.
  const last = Math.max(0, ...all.map((i) => i.createdAt ?? 0));
  const now = Date.now();
  const createdAt = last >= now && last < now + 1000 ? last + 1 : now;
  const fields = { name, quantity, note, checked: false, createdAt };
  if (same[0]) {
    store.update(same[0], fields);
    return { id: same[0].id, result: "added" };
  }
  return { id: store.create("listItem", list, { name, createdAt: fields.createdAt, ...(quantity && { quantity }), ...(note && { note }) }), result: "added" };
}

/** Takes items off the list, and remembers the ones that were bought. */
export function removeItems(store: Store, rows: Row<"listItem">[]): void {
  store.batch(() => {
    for (const item of rows) {
      if (item.checked) store.put("product", productId(item.scope, item.name), item.scope, { name: item.name, boughtAt: Date.now() });
      store.remove(item);
    }
  });
}

/** Names bought before that contain the text and aren't on the list, the best match first. */
export function suggestions(store: Store, list: string, text: string, max = 4): string[] {
  const query = sameName(text);
  if (!query) return [];
  const names = new Map<string, { name: string; at: number }>();
  for (const p of store.all("product", list)) names.set(sameName(p.name), { name: p.name, at: p.boughtAt ?? 0 });
  for (const i of store.all("listItem", list)) if (i.checked) names.set(sameName(i.name), { name: i.name, at: i.createdAt ?? 0 });
  for (const i of store.all("listItem", list)) if (!i.checked) names.delete(sameName(i.name));
  const rank = (key: string) => (key.startsWith(query) ? 0 : key.includes(` ${query}`) ? 1 : 2);
  return [...names]
    .filter(([key]) => key.includes(query))
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || y.at - x.at || (a < b ? -1 : 1))
    .slice(0, max)
    .map(([, { name }]) => name);
}

// Quantities

const units = "x|st|pcs|g|hg|kg|mg|ml|cl|dl|l|msk|tsk|krm|tbsp|tsp|cups?|oz|lbs?|pack|paket|pkt|burk|burkar|can|cans|flaska|flaskor|påse|påsar";
const leading = new RegExp(`^(\\d+(?:[.,/]\\d+)?)\\s*(?:(${units})\\.?\\s+|\\s)(\\p{L}.*)$`, "iu");

/** Splits what someone typed: "500 g flour" is 500 g of flour. */
export function parseItem(text: string): { name: string; quantity: string } {
  const found = leading.exec(text.trim());
  if (!found) return { name: text.trim(), quantity: "" };
  const unit = found[2]?.toLowerCase() ?? "";
  return { name: found[3]!.trim(), quantity: unit && unit !== "x" ? `${found[1]} ${unit}` : found[1]! };
}

/** Adds up what has the same unit and lists the rest: "2 + 500 g". */
export function addQuantities(a: string, b: string): string {
  const parts = a ? a.split(" + ") : [];
  for (const added of b ? b.split(" + ") : []) {
    const y = amount(added);
    const i = parts.findIndex((p) => y && amount(p)?.unit === y.unit);
    if (!y || i < 0) {
      parts.push(added);
      continue;
    }
    const sum = String(Math.round((amount(parts[i]!)!.n + y.n) * 1000) / 1000);
    parts[i] = `${(parts[i]! + added).includes(",") ? sum.replace(".", ",") : sum}${y.unit && ` ${y.unit}`}`;
  }
  const sum = parts.join(" + ");
  return sum.length > maxLength.listItem.quantity ? a : sum;
}

function amount(text: string): { n: number; unit: string } | undefined {
  const found = /^(\d+(?:[.,]\d+)?)\s*([^\d\s/.,-]*)$/.exec(text.trim());
  return found ? { n: Number(found[1]!.replace(",", ".")), unit: found[2]!.toLowerCase() } : undefined;
}
