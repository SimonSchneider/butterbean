// What shopping lists can do. Screens and features that touch a list go
// through here; docs/architecture.md explains the model.
import { builtIn, guessCategory, type BuiltIn } from "./guess.ts";
import { nameKey, readName } from "./names.ts";
import type { Offer } from "./offers/offers.ts";
import { addQuantities, subtractQuantities } from "./quantities.ts";
import { parseIngredient } from "./recipes/ingredient.ts";
import { maxLength, type Types } from "./schema.gen.ts";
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
export const productShopId = (list: string, name: string, shop: string) => `${list}-s-${hash(`${shop} ${sameName(name)}`)}`;
export const itemRecipeId = (list: string, item: string, recipe: string) => `${list}-i-${hash(`${item} ${recipe}`)}`;
export const aisleId = (list: string, shop: string, category: string) => `${list}-a-${hash(`${shop} ${category}`)}`;

/** Names by the id that their product has, given lists and names on them. */
export function hashedNames(names: [list: string, name: string][]): Map<string, string> {
  return new Map(names.map(([list, name]) => [productId(list, name), name]));
}

/** One spelling for a name. Ids follow from it, so it isn't for telling whether two names mean the same: names.ts is. */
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

/** The scope for what's only about the user, and not on one list. Makes one if there's none. */
export function ownPlace(store: Store): string {
  return store.all("tastes").sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id ?? store.createRoot("tastes", { name: "Only me" });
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

interface Known {
  version: number;
  /** What people said that names are the same as, by nameKey. */
  sameAs: Map<string, string>;
  /** How things were called so far, by nameKey. */
  names?: Map<string, string[]>;
  /** The category chosen for each, by nameKey. */
  categories?: Map<string, Choice>;
}

interface Choice {
  /** Undefined means that people chose to have it guessed. */
  category: string | undefined;
  at: number;
}

const known = new WeakMap<Store, Map<string | undefined, Known>>();

function knownNames(store: Store, list?: string): Known {
  let lists = known.get(store);
  if (!lists) known.set(store, (lists = new Map()));
  let out = lists.get(list);
  if (out?.version !== store.version) {
    const chosen = store.all("product", list).filter((p) => p.sameAs);
    chosen.sort((a, b) => (a.id < b.id ? 1 : -1)); // for the same answer on every device
    lists.set(list, (out = { version: store.version, sameAs: new Map(chosen.map((p) => [nameKey(p.name), p.sameAs])) }));
  }
  return out;
}

/**
 * The name to go by for matching, which is another one if people said that this
 * is the same as something else. Without a list, what they said on any list counts.
 */
export function meaning(store: Store, name: string, list?: string): string {
  const { sameAs } = knownNames(store, list);
  const seen = new Set<string>();
  for (let key = nameKey(name); !seen.has(key); key = nameKey(name)) {
    seen.add(key);
    name = sameAs.get(key) ?? name;
  }
  return name;
}

/** This name and others in use on the list for the very same thing. */
function namesOf(store: Store, list: string, name: string): string[] {
  const all = knownNames(store, list);
  if (!all.names) {
    all.names = new Map();
    for (const row of [...store.all("product", list), ...store.all("listItem", list)].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const key = nameKey(meaning(store, row.name, list));
      all.names.set(key, [...(all.names.get(key) ?? []), row.name]);
    }
  }
  const others = all.names.get(nameKey(meaning(store, name, list))) ?? [];
  return [...new Map([name, ...others].map((n) => [sameName(n), n])).values()];
}

/** What someone chose for this name itself. */
export function chosenSameAs(store: Store, list: string, name: string): string {
  return knownNames(store, list).sameAs.get(nameKey(name)) ?? "";
}

/** Says that a name means the same as another one, or with "" that it doesn't. */
export function chooseSameAs(store: Store, list: string, name: string, other: string): void {
  const wanted = nameKey(other) === nameKey(name) ? "" : other.trim();
  if (chosenSameAs(store, list, name) === wanted) return;
  store.batch(() => {
    for (const p of store.all("product", list)) if (p.sameAs && nameKey(p.name) === nameKey(name)) store.update(p, { sameAs: "" });
    store.put("product", productId(list, name), list, { name: name.trim(), sameAs: wanted });
  });
}

// The category of an ingredient goes for the whole household, on every list. A
// choice is kept in the household, or in the user's own place for a list that
// no household uses, and on the list itself for others who use it. The latest
// choice counts.

/** Where things go that have no category. People can choose it too. */
export const otherCategory = (list: string) => `${list}-c-other`;

/** Says which category it is in a way that other lists understand. */
function describeCategory(store: Store, list: string, id: string | undefined): { category: string; categoryName: string } {
  const key = [...Object.keys(builtIn), "other"].find((k) => `${list}-c-${k}` === id);
  return { category: key ?? "", categoryName: key || !id ? "" : (store.get("category", id)?.name ?? "") };
}

function chosenCategories(store: Store, list: string): Map<string, Choice> {
  const known = knownNames(store, list);
  if (known.categories) return known.categories;
  const all = everyCategory(store, list);
  const latest = new Map<string, Choice>();
  const add = (into: typeof latest, name: string, category: string | undefined, at: number | null) => {
    const key = nameKey(meaning(store, name, list));
    if ((at ?? 0) > (into.get(key)?.at ?? -1)) into.set(key, { category, at: at ?? 0 });
  };
  const addDescribed = (into: typeof latest, name: string, { category, categoryName }: { category: string; categoryName: string }, at: number | null) => {
    const id = category ? `${list}-c-${category}` : all.find((c) => categoryName && sameName(c.name) === sameName(categoryName))?.id;
    if (id || !categoryName) add(into, name, id, at); // not every list has the ones that people added
  };
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1); // for the same answer on every device
  const chosen = store.all("product").filter((p) => p.category || p.categoryAt).sort(byId);
  for (const p of chosen) if (p.scope === list) add(latest, p.name, p.category ?? undefined, p.categoryAt);
  const households = store.scope(list)?.households ?? [];
  // Earlier assistants could store the whole line, such as "300 g flour".
  const everywhere = store.all("ingredientCategory").sort(byId);
  const addChoice = (into: typeof latest, c: Row<"ingredientCategory">) => {
    addDescribed(into, c.name, c, c.at);
    const { name } = parseIngredient(c.name);
    if (name && name !== c.name) addDescribed(into, name, c, c.at);
  };
  const counts = (scope: string) => households.length === 0 || households.includes(scope);
  for (const c of everywhere) if (counts(c.scope)) addChoice(latest, c);

  // What's only known from elsewhere is better than a guess.
  const elsewhere: typeof latest = new Map();
  for (const c of everywhere) if (!counts(c.scope)) addChoice(elsewhere, c);
  for (const p of chosen) if (p.scope !== list && p.category) addDescribed(elsewhere, p.name, describeCategory(store, p.scope, p.category), p.categoryAt);
  known.categories = new Map([...elsewhere, ...latest]);
  return known.categories;
}

/** The category someone chose for everything that this is a name of. What goes for potatoes also goes for firm ones. */
export function chosenCategory(store: Store, list: string, name: string): string | undefined {
  const chosen = chosenCategories(store, list);
  const meant = meaning(store, name, list);
  const key = nameKey(meant);
  return (chosen.get(key) ?? chosen.get(readName(meant).food))?.category;
}

/** The guessed category. It may be hidden, like the chosen one. */
export function guessedCategory(list: string, name: string): string | undefined {
  const key = guessCategory(name);
  return key && categoryId(list, key);
}

/** The category to show something under, unless it's hidden. */
export function categoryOf(store: Store, list: string, name: string): string | undefined {
  return chosenCategory(store, list, name) ?? guessedCategory(list, meaning(store, name, list));
}

/** Chooses the category for everything of this name, on all of the household's lists, or with undefined to have it guessed. */
export function chooseCategory(store: Store, list: string, name: string, category: string | undefined): void {
  if (chosenCategory(store, list, name) === category) return;
  const key = nameKey(meaning(store, name, list));
  const at = Math.max(Date.now(), (chosenCategories(store, list).get(key)?.at ?? 0) + 1); // also if another device's clock is ahead
  const id = (scope: string) => `${scope}-g-${hash(sameName(name))}`;
  const editable = store.all("household").map((h) => h.id).filter((h) => store.can("editor", h));
  const using = editable.filter((h) => store.scope(list)?.households.includes(h));
  // Nobody else hears of what's on a private list, unless they know the thing already.
  const knowing = editable.filter((h) => store.all("ingredientCategory", h).some((c) => nameKey(meaning(store, c.name, list)) === key));
  store.batch(() => {
    store.put("product", productId(list, name), list, { name: name.trim(), category: category ?? null, categoryAt: at });
    const scopes = [...new Set([...using, ...knowing])];
    for (const scope of using.length > 0 ? scopes : [...scopes, ownPlace(store)]) {
      store.put("ingredientCategory", id(scope), scope, { name: name.trim(), ...describeCategory(store, list, category), at });
    }
  });
}

/** The shops chosen for a name. An item may be for any store all the same: ask itemShops. */
export function shopsOf(store: Store, list: string, name: string, among = shops(store, list)): Shop[] {
  const names = namesOf(store, list, name);
  return among.filter((s) => names.some((n) => store.get("productShop", productShopId(list, n, s.id))));
}

/** Which of the shops an item is for. None means that it doesn't matter where to buy it. */
export function itemShops(store: Store, item: Row<"listItem">, among?: Shop[]): Shop[] {
  return item.anywhere ? [] : shopsOf(store, item.scope, item.name, among);
}

/** Chooses the shops for a name, and so for its items, except those that are for any store. */
export function chooseShops(store: Store, list: string, name: string, chosen: string[]): void {
  const names = namesOf(store, list, name);
  const key = nameKey(meaning(store, name, list));
  const plain = chosen.length > 0 && shopsOf(store, list, name).length === 0 ? items(store, list) : [];
  store.batch(() => {
    // Items from older versions of the app don't say yet that they're for any store.
    for (const i of plain) if (!i.anywhere && nameKey(meaning(store, i.name, list)) === key) store.update(i, { anywhere: true });
    for (const shop of shops(store, list)) {
      const links = names.flatMap((n) => store.get("productShop", productShopId(list, n, shop.id)) ?? []);
      if (!chosen.includes(shop.id)) links.forEach((l) => store.remove(l));
      else if (links.length === 0) store.put("productShop", productShopId(list, name, shop.id), list, { product: productId(list, name), shop: shop.id });
    }
    // Its name has to be known for other names to find this.
    if (chosen.length > 0 && !store.get("product", productId(list, name))) store.put("product", productId(list, name), list, { name: name.trim() });
  });
}

/** Whether people decided anything about this name. */
export function isKnown(store: Store, list: string, name: string): boolean {
  return chosenCategories(store, list).has(nameKey(meaning(store, name, list))) || shopsOf(store, list, name).length > 0;
}

// Offers that people want, as opposed to those on something they need anyway

/** An offer to buy something on, as it was when someone chose it. */
export interface ChosenOffer {
  deal: string;
  name: string;
  /** Its last day, or "" if the store doesn't say. */
  to: string;
  member: boolean;
  /** The id of the list's shop that has it. */
  shop: string;
}

export function toChosen(offer: Offer, shop: string): ChosenOffer {
  return { deal: offer.deal.slice(0, maxLength.listItem.offerDeal), name: offer.name.slice(0, maxLength.listItem.offerName), to: offer.to ?? "", member: offer.member ?? false, shop };
}

function offerFields(offer: ChosenOffer | undefined) {
  return { offerDeal: offer?.deal ?? "", offerName: offer?.name ?? "", offerTo: offer?.to ?? "", offerMember: offer?.member ?? false, offerShop: offer?.shop ?? null };
}

/** The offer that someone chose for an item. It no longer counts once the item isn't for that store. */
export function chosenOffer(store: Store, item: Row<"listItem">, at = itemShops(store, item)): ChosenOffer | undefined {
  if (!item.offerDeal || !item.offerShop || !at.some((s) => s.id === item.offerShop)) return undefined;
  return { deal: item.offerDeal, name: item.offerName, to: item.offerTo, member: item.offerMember, shop: item.offerShop };
}

/**
 * Buys an item on an offer, and so only at that store, or with undefined at
 * any store. It joins the line for the same thing there, if there is one.
 * Returns what undoes it.
 */
export function chooseOffer(store: Store, item: Row<"listItem">, offer: ChosenOffer | undefined): () => void {
  const list = item.scope;
  const before = shopsOf(store, list, item.name).map((s) => s.id);
  store.batch(() => {
    if (offer) chooseShops(store, list, item.name, [offer.shop]);
    store.update(item, { anywhere: !offer, ...offerFields(offer) });
  });
  const now = store.get("listItem", item.id);
  const combined = now && combine(store, now);
  return () => {
    combined?.undo();
    store.batch(() => {
      if (offer) chooseShops(store, list, item.name, before);
      const { anywhere, offerDeal, offerName, offerTo, offerMember, offerShop } = item;
      const row = store.get("listItem", item.id);
      if (row) store.update(row, { anywhere, offerDeal, offerName, offerTo, offerMember, offerShop });
    });
  };
}

// Items

export function items(store: Store, list: string): Row<"listItem">[] {
  return store.all("listItem", list).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1));
}

/** The item that something of this name can be combined with. */
function findSame(store: Store, list: string, name: string, among: Row<"listItem">[]): Row<"listItem"> | undefined {
  const read = (n: string) => readName(meaning(store, n, list));
  const wanted = read(name);
  const key = nameKey(meaning(store, name, list));
  return (
    among.find((i) => sameName(i.name) === sameName(name)) ??
    among.find((i) => nameKey(meaning(store, i.name, list)) === key) ??
    // Whoever wants just potatoes takes the firm ones that someone else needs.
    among.find((i) => {
      const other = read(i.name);
      return other.food === wanted.food && (other.variety.length === 0 || wanted.variety.length === 0);
    })
  );
}

/** Which name says more, so that the list has the kind that someone needs. */
function closerName(store: Store, list: string, a: string, b: string): string {
  const variety = (n: string) => readName(meaning(store, n, list)).variety.length;
  return variety(b) > variety(a) ? b : a;
}

// Which recipes an item is for

/** A recipe that an item is for. */
export interface ForRecipe {
  /** Its title now, or the last known one if this user can't see the recipe. */
  title: string;
  /** Undefined if this user can't see it. */
  recipe: Row<"recipe"> | undefined;
}

/** The recipes that the list's items are for, by the item's id. */
export function recipesByItem(store: Store, list: string): Map<string, ForRecipe[]> {
  const out = new Map<string, ForRecipe[]>();
  for (const link of store.all("itemRecipe", list)) {
    const recipe = link.recipe ? store.get("recipe", link.recipe) : undefined;
    const title = recipe?.title || link.title;
    if (link.item && title) out.set(link.item, [...(out.get(link.item) ?? []), { title, recipe }]);
  }
  for (const found of out.values()) found.sort((a, b) => a.title.localeCompare(b.title));
  return out;
}

const linksOf = (store: Store, item: Row<"listItem">) => store.all("itemRecipe", item.scope).filter((l) => l.item === item.id);
const partsOf = (store: Store, item: Row<"listItem">) => store.all("itemPart", item.scope).filter((p) => p.item === item.id);

function linkRecipe(store: Store, list: string, item: string, recipe: string, title: string): void {
  const id = itemRecipeId(list, item, recipe);
  if (store.get("itemRecipe", id)?.title !== title) store.put("itemRecipe", id, list, { item, recipe, title });
}

/**
 * wholeRecipe joins the links on the way to an ingredient and its own id
 * with hyphens. An id can contain hyphens too. Replace complete known ids,
 * leaving the rest of the path alone when only one book or recipe moves.
 */
export function remapIngredient(path: string, ids: ReadonlyMap<string, string>): string {
  const direct = ids.get(path);
  if (direct) return direct;
  const parts = path.split("-");
  const mapped: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let id = parts[i]!;
    let replacement = ids.get(id);
    // Synced ids have at most 64 characters. Prefer the longest match.
    for (let end = i + 1; end < parts.length && id.length < 64; end++) {
      id += "-" + parts[end];
      if (ids.has(id)) {
        replacement = ids.get(id);
        i = end;
      }
    }
    mapped.push(replacement ?? parts[i]!);
  }
  return mapped.join("-");
}

/** Keeps lists pointing to a recipe that got a new id, as did its ingredients. */
export function followRecipeOnLists(store: Store, from: string, to: string, ingredients: Map<string, string>): void {
  store.batch(() => {
    for (const part of store.all("itemPart")) {
      const ingredient = part.ingredient && remapIngredient(part.ingredient, ingredients);
      if (part.recipe !== from && part.source !== from && ingredient === part.ingredient) continue;
      if (!store.can("editor", part.scope)) continue;
      store.update(part, {
        ...(part.source === from && { source: to }),
        ...(part.recipe === from && { recipe: to }),
        ...(ingredient !== part.ingredient && { ingredient }),
      });
    }
    for (const link of store.all("itemRecipe")) {
      if (link.recipe !== from || !link.item || !store.can("editor", link.scope)) continue;
      store.remove(link);
      linkRecipe(store, link.scope, link.item, to, link.title);
    }
  });
}

interface NewItem {
  name: string;
  quantity?: string;
  note?: string;
  /** The only stores to buy it at. That's another line than the same thing for any store. */
  shops?: string[];
  /** The offer to buy it on, in one of those stores. */
  offer?: ChosenOffer | undefined;
}

/** What an item is added for. */
export interface Purpose {
  /** The meal, or the recipe if that isn't planned. */
  source: string;
  ingredient: string;
  /** The one that the ingredient is in, if this user can see it. */
  recipe: { id: string; title: string } | undefined;
}

function contribution(item: NewItem) {
  return {
    name: item.name.trim().slice(0, maxLength.itemPart.name),
    quantity: (item.quantity ?? "").trim().slice(0, maxLength.itemPart.quantity),
    note: (item.note ?? "").trim().slice(0, maxLength.itemPart.note),
  };
}

/**
 * Puts something on a list, possibly for a recipe. If it's there already the
 * quantities are combined, and if it's crossed off it comes back. Its category
 * follows from the name, so there's no need to choose one. Its stores don't:
 * without any it's for all of them, whatever was chosen before. What was added for
 * a recipe can be taken off again with takeOff.
 */
export function addItem(store: Store, list: string, item: NewItem, purpose?: Purpose): ReturnType<typeof placeItem> {
  const { shops = [] } = item;
  const placed = store.batch(() => {
    if (shops.length > 0) chooseShops(store, list, item.name, shops);
    return placeItem(store, list, item, purpose !== undefined, shops.length > 0);
  });
  // It may have joined a line with another name.
  if (shops.length > 0) chooseShops(store, list, placed.name, shops);
  if (purpose) {
    const { source, ingredient, recipe } = purpose;
    if (recipe) linkRecipe(store, list, placed.id, recipe.id, recipe.title);
    const { name, quantity, note } = contribution(item);
    store.create("itemPart", list, { item: placed.id, source, ingredient, recipe: recipe?.id ?? null, name, ...(quantity && { quantity }), ...(note && { note }) });
  }
  return placed;
}

/** Writes only what's different, and how the quantity came about, so that what others add meanwhile still counts. */
function setAmount(store: Store, item: Row<"listItem">, fields: Partial<Types["listItem"]>, how: { add?: { quantity: string }; take?: { quantity: string } }): void {
  const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => item[key as keyof Types["listItem"]] !== value));
  if (Object.keys(changed).length > 0) store.update(item, changed, "quantity" in changed ? how : {});
}

const isForShops = (store: Store, item: Row<"listItem">) => itemShops(store, item).length > 0;

function placeItem(store: Store, list: string, item: NewItem, forRecipes: boolean, forShops: boolean): { id: string; name: string; result: "added" | "combined" | "unchanged" } {
  const name = item.name.trim().slice(0, maxLength.listItem.name);
  const quantity = (item.quantity ?? "").trim().slice(0, maxLength.listItem.quantity);
  const note = (item.note ?? "").trim().slice(0, maxLength.listItem.note);
  const all = store.all("listItem", list);
  const open = findSame(store, list, name, all.filter((i) => !i.checked && isForShops(store, i) === forShops));
  if (open) {
    // Now that someone wants it anyway, it stays when the recipes don't need it.
    if (open.forRecipes && !forRecipes) store.update(open, { forRecipes });
    if (item.offer) store.update(open, offerFields(item.offer));
    const combined = {
      name: closerName(store, list, open.name, name),
      quantity: addQuantities(open.quantity, quantity),
      note: !note || open.note.includes(note) ? open.note : [open.note, note].filter(Boolean).join(", ").slice(0, maxLength.listItem.note),
    };
    if (combined.name === open.name && combined.quantity === open.quantity && combined.note === open.note) return { id: open.id, name: open.name, result: "unchanged" };
    if (combined.name !== open.name && !isKnown(store, list, combined.name)) {
      // What was chosen about the old name still goes.
      const [category, at] = [chosenCategory(store, list, open.name), itemShops(store, open).map((s) => s.id)];
      if (category) chooseCategory(store, list, combined.name, category);
      if (at.length > 0) chooseShops(store, list, combined.name, at);
    }
    setAmount(store, open, combined, { add: { quantity } });
    return { id: open.id, name: combined.name, result: "combined" };
  }
  // Things added in the same millisecond, as from a recipe, keep their order.
  const last = Math.max(0, ...all.map((i) => i.createdAt ?? 0));
  const now = Date.now();
  const createdAt = last >= now && last < now + 1000 ? last + 1 : now;
  const fields = { name, quantity, note, checked: false, createdAt, forRecipes, anywhere: !forShops, ...offerFields(item.offer) };
  const done = all.find((i) => i.checked && nameKey(meaning(store, i.name, list)) === nameKey(meaning(store, name, list)));
  if (done) {
    store.batch(() => {
      store.update(done, fields);
      // What it was bought for is done.
      for (const row of [...linksOf(store, done), ...partsOf(store, done)]) store.remove(row);
    });
    return { id: done.id, name, result: "added" };
  }
  return { name, id: store.create("listItem", list, { name, createdAt: fields.createdAt, ...(quantity && { quantity }), ...(note && { note }), ...(forRecipes && { forRecipes }), ...(!forShops && { anywhere: true }), ...(item.offer && offerFields(item.offer)) }), result: "added" };
}

/** What of an ingredient is on a list, or was until it was crossed off. */
export interface Added {
  part: Row<"itemPart">;
  item: Row<"listItem">;
}

/** An ingredient can keep its id when its text, rule or serving count changes. */
export function stillWanted(store: Store, { part, item }: Added, wanted: NewItem): boolean {
  const { name, quantity, note } = contribution(wanted);
  if (part.quantity !== quantity || part.note !== note) return false;
  // Older parts have no name of their own. The item may have combined a
  // generic ingredient with a more specific variety from another recipe.
  if (!part.name) return !!findSame(store, item.scope, name, [item]);
  return nameKey(meaning(store, part.name, item.scope)) === nameKey(meaning(store, name, item.scope));
}

/** What was added for a meal or recipe and is still on this user's lists. */
export function addedFor(store: Store, sources: string[]): Added[] {
  const wanted = new Set(sources);
  return store.all("itemPart").flatMap((part) => {
    const item = part.source && wanted.has(part.source) && part.item ? store.get("listItem", part.item) : undefined;
    return item ? [{ part, item }] : [];
  });
}

/**
 * Takes off what was added for recipes, and leaves what others need or someone
 * added by hand. What's crossed off stays, as it's been bought. Returns what
 * undoes it.
 */
export function takeOff(store: Store, parts: Row<"itemPart">[]): () => void {
  const byItem = new Map<string, Row<"itemPart">[]>();
  for (const part of parts) if (part.item) byItem.set(part.item, [...(byItem.get(part.item) ?? []), part]);
  const changed: { item: Row<"listItem">; taken: string; quantity: string; note: string; sizes: string[] }[] = [];
  const removed: Row<"listItem" | "itemPart" | "itemRecipe">[] = [];
  store.batch(() => {
    for (const [id, going] of byItem) {
      const item = store.get("listItem", id);
      if (!item || item.checked) continue;
      const staying = partsOf(store, item).filter((p) => !going.some((g) => g.id === p.id));
      const needed = staying.reduce((sum, p) => addQuantities(sum, p.quantity), "");
      const quantity = going.reduce((left, p) => subtractQuantities(left, p.quantity, needed), item.quantity);
      const sizes = (rows: { note: string }[]) => rows.flatMap((r) => r.note.split(", "));
      const gone = new Set(sizes(going).filter((s) => !sizes(staying).includes(s)));
      const note = sizes([item]).filter((s) => !gone.has(s)).join(", ");
      removed.push(...going, ...linksOf(store, item).filter((l) => going.some((p) => p.recipe === l.recipe) && !staying.some((p) => p.recipe === l.recipe)));
      if (item.forRecipes && staying.length === 0 && !quantity) removed.push(item);
      else if (quantity !== item.quantity || note !== item.note) {
        // Another recipe may have kept some of what this one contributed.
        const taken = subtractQuantities(item.quantity, quantity);
        changed.push({ item, taken, quantity, note, sizes: sizes([item]).filter((s) => gone.has(s)) });
        setAmount(store, item, { quantity, note }, { take: { quantity: taken } });
      }
    }
    for (const row of removed) store.remove(row);
  });
  return () =>
    store.batch(() => {
      for (const { item, taken, quantity, note, sizes } of changed) {
        const now = store.get("listItem", item.id);
        if (!now) continue;
        const missing = sizes.filter((s) => !now.note.split(", ").includes(s));
        const restored = {
          quantity: now.quantity === quantity ? item.quantity : addQuantities(now.quantity, taken),
          note: now.note === note ? item.note : [now.note, ...missing].filter(Boolean).join(", ").slice(0, maxLength.listItem.note),
        };
        setAmount(store, now, restored, { add: { quantity: taken } });
      }
      for (const row of removed) store.restore(row);
    });
}

/** Combines an item with another one that turns out to be the same. Returns what undoes it. */
export function combine(store: Store, item: Row<"listItem">): { name: string; undo: () => void } | undefined {
  const forShops = isForShops(store, item);
  const same = items(store, item.scope).filter((i) => !i.checked && i.id !== item.id && isForShops(store, i) === forShops);
  const other = !item.checked && findSame(store, item.scope, item.name, same);
  if (!other) return undefined;
  const offer = chosenOffer(store, item);
  const links = linksOf(store, item);
  const parts = partsOf(store, item);
  const before = new Set(linksOf(store, other).map((l) => l.recipe));
  store.batch(() => [item, ...links].forEach((row) => store.remove(row)));
  const { name } = placeItem(store, item.scope, { ...item, offer }, item.forRecipes, forShops);
  store.batch(() => {
    for (const part of parts) store.update(part, { item: other.id });
    for (const { recipe, title } of links) if (recipe) linkRecipe(store, item.scope, other.id, recipe, title);
  });
  const { quantity, note, forRecipes, offerDeal, offerName, offerTo, offerMember, offerShop } = other;
  const undo = () =>
    store.batch(() => {
      store.update(other, { name: other.name, quantity, note, forRecipes, ...(offer && { offerDeal, offerName, offerTo, offerMember, offerShop }) });
      for (const part of parts) store.update(part, { item: item.id });
      for (const link of linksOf(store, other)) if (!before.has(link.recipe)) store.remove(link);
      for (const row of [item, ...links]) store.restore(row);
    });
  return { name, undo };
}

/** Takes items off the list, and remembers the ones that were bought. Returns what undoes it. */
export function removeItems(store: Store, rows: Row<"listItem">[]): () => void {
  const ids = new Set(rows.map((r) => r.id));
  const links = [...new Set(rows.map((r) => r.scope))]
    .flatMap((list) => [...store.all("itemRecipe", list), ...store.all("itemPart", list)])
    .filter((l) => l.item && ids.has(l.item));
  store.batch(() => {
    for (const item of rows) {
      if (item.checked) store.put("product", productId(item.scope, item.name), item.scope, { name: item.name, boughtAt: Date.now() });
      store.remove(item);
    }
    for (const link of links) store.remove(link);
  });
  return () => store.batch(() => [...rows, ...links].forEach((row) => store.restore(row)));
}

export interface Suggestion {
  name: string;
  /** The only stores to buy it at, or none for any store. */
  shops: Shop[];
}

/**
 * What to add for a text, other than the text itself: names bought before that
 * contain it, the best match first. Names with stores chosen for them come
 * twice, for any store and for only those. What's on the list is left out.
 */
export function suggestions(store: Store, list: string, text: string, max = 5): Suggestion[] {
  const query = sameName(text);
  if (!query) return [];
  const names = new Map<string, { name: string; at: number }>();
  for (const p of store.all("product", list)) names.set(sameName(p.name), { name: p.name, at: p.boughtAt ?? 0 });
  for (const i of store.all("listItem", list)) if (i.checked) names.set(sameName(i.name), { name: i.name, at: i.createdAt ?? 0 });
  const rank = (key: string) => (key.startsWith(query) ? 0 : key.includes(` ${query}`) ? 1 : 2);
  const found = [...names]
    .filter(([key]) => key.includes(query) && key !== query)
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || y.at - x.at || (a < b ? -1 : 1))
    .map(([, { name }]) => name);

  const keyOf = (name: string) => nameKey(meaning(store, name, list));
  const open = items(store, list).filter((i) => !i.checked);
  const keys = (forShops: boolean) => new Set(open.filter((i) => isForShops(store, i) === forShops).map((i) => keyOf(i.name)));
  const [plain, forShops] = [keys(false), keys(true)];
  const among = shops(store, list);
  const out: Suggestion[] = [];
  for (const name of [names.get(query)?.name ?? text.trim(), ...found]) {
    if (out.length >= max) break;
    const key = keyOf(name);
    if (sameName(name) !== query && !plain.has(key)) out.push({ name, shops: [] });
    const at = shopsOf(store, list, name, among);
    if (at.length > 0 && !forShops.has(key)) {
      forShops.add(key);
      out.push({ name, shops: at });
    }
  }
  return out.slice(0, max);
}

export { addQuantities, subtractQuantities };

const units = "x|st|pcs|g|hg|kg|mg|ml|cl|dl|l|msk|tsk|krm|tbsp|tsp|cups?|oz|lbs?|pack|paket|pkt|burk|burkar|can|cans|flaska|flaskor|påse|påsar";
const leading = new RegExp(`^(\\d+(?:[.,/]\\d+)?)\\s*(?:(${units})\\.?\\s+|\\s)(\\p{L}.*)$`, "iu");

/** Splits what someone typed: "500 g flour" is 500 g of flour. */
export function parseItem(text: string): { name: string; quantity: string } {
  const found = leading.exec(text.trim());
  if (!found) return { name: text.trim(), quantity: "" };
  const unit = found[2]?.toLowerCase() ?? "";
  return { name: found[3]!.trim(), quantity: unit && unit !== "x" ? `${found[1]} ${unit}` : found[1]! };
}
