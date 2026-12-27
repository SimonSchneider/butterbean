// What people have at home, so that they needn't buy it for a recipe. It has no
// amounts: this isn't an inventory. Some things are always there, such as
// flour. Others are there now, and are a reason to cook what uses them.
import { guessCategory } from "../guess.ts";
import { hash, meaning, ownPlace, sameName } from "../lists.ts";
import { covers, nameKey } from "../names.ts";
import type { Row, Store } from "../sync/store.ts";
import { allIngredients } from "./ingredient.ts";
import { applyRules } from "./rules.ts";
import { isPantry } from "./shopping.ts";
import { ingredientsByUse } from "./subrecipes.ts";

const RECENT = 30 * 86_400_000;

const atHomeId = (scope: string, name: string) => `${scope}-h-${hash(sameName(name))}`;

/** The staples, by name. Several people can each have added the same. */
export function staples(store: Store): Row<"atHome">[] {
  return store
    .all("atHome")
    .filter((h) => h.always && h.name)
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** What's there now and isn't a staple, the latest first. */
export function thereNow(store: Store): Row<"atHome">[] {
  return store
    .all("atHome")
    .filter((h) => !h.always && h.name)
    .sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) || (a.id < b.id ? -1 : 1));
}

/** What covers an ingredient of this name, if people have it. */
export function findAtHome(store: Store, name: string): Row<"atHome"> | undefined {
  const meant = meaning(store, name);
  return [...staples(store), ...thereNow(store)].find((h) => covers(meaning(store, h.name), meant));
}

/** Tells for many ingredients whether people have them. Water and the like are staples without being listed. */
export function stockOf(store: Store): (name: string) => { always: boolean; name: string } | undefined {
  const all = [...staples(store), ...thereNow(store)].map(({ name, always }) => ({ name, always, meant: meaning(store, name) }));
  const known = new Map<string, { always: boolean; name: string } | undefined>();
  return (name) => {
    if (!known.has(name)) {
      const meant = meaning(store, name);
      known.set(name, isPantry(name) ? { always: true, name } : all.find((h) => covers(h.meant, meant)));
    }
    return known.get(name);
  };
}

/** What a recipe takes, given what's at home. */
export interface Needs {
  /** The names of what's there now and gets used, without staples. */
  uses: string[];
  /** How many ingredients there are to buy. */
  toBuy: number;
}

/** What each recipe with ingredients takes. */
export function needsByRecipe(store: Store): Map<string, Needs> {
  const out = new Map<string, Needs>();
  const bought = new Set<string>();
  const has = stockOf(store);
  for (const { recipe, name, heading, skip } of applyRules(store, ingredientsByUse(store))) {
    if (!recipe || heading || skip || !name) continue;
    let needs = out.get(recipe);
    if (!needs) out.set(recipe, (needs = { uses: [], toBuy: 0 }));
    const found = has(name);
    if (found) {
      if (!found.always && !needs.uses.includes(found.name)) needs.uses.push(found.name);
      continue;
    }
    // Butter for the dough and for the tin is bought once.
    const key = `${recipe} ${nameKey(name)}`;
    if (!bought.has(key)) needs.toBuy++;
    bought.add(key);
  }
  return out;
}

/** "Uses kokosmjölk and lime · 4 to buy", with the end kept together, or nothing if it uses nothing that's there now. */
export function describeNeeds(needs: Needs | undefined): string | undefined {
  if (!needs?.uses.length) return undefined;
  const more = needs.uses.length - 2;
  const names = [...needs.uses.slice(0, 2), ...(more > 0 ? [`${more} more`] : [])];
  return `Uses ${new Intl.ListFormat("en").format(names)} · ${needs.toBuy === 0 ? "nothing" : needs.toBuy}\u00a0to\u00a0buy`;
}

/** Puts what uses the most from home first, and of those what needs the least shopping. The rest stays in order. */
export function homeFirst<T extends { recipe: string | null }>(entries: T[], needs: Map<string, Needs>): T[] {
  const of = (e: T) => (e.recipe && needs.get(e.recipe)) || { uses: [], toBuy: 0 };
  return [...entries].sort((x, y) => {
    const [a, b] = [of(x), of(y)];
    return b.uses.length - a.uses.length || (a.uses.length > 0 ? a.toBuy - b.toBuy : 0);
  });
}

/** Says that a household has these, or with "" that the user has: always, or just now. */
export function addAtHome(store: Store, household: string, names: string[], always: boolean, now = Date.now()): void {
  store.batch(() => {
    const scope = household || ownPlace(store);
    for (const name of names) store.put("atHome", atHomeId(scope, name), scope, { name: name.trim(), always, addedAt: now });
  });
}

/** Stops suggesting these: as staples for good, or as what's there now for a while. */
export function skipAtHome(store: Store, household: string, names: string[], always: boolean, now = Date.now()): void {
  store.batch(() => {
    const scope = household || ownPlace(store);
    for (const name of names) store.put("homeSkip", `${scope}-${always ? "a" : "n"}-${hash(sameName(name))}`, scope, { name: name.trim(), always, at: now });
  });
}

/**
 * Names from the user's recipes that aren't at home yet. Without a text, that's
 * what most kitchens always have, such as flour, spices and oil, or else what
 * isn't that, less what people skipped. What was bought lately comes first,
 * then what most recipes use.
 */
export function suggestAtHome(store: Store, always: boolean, text = "", now = Date.now()): string[] {
  const query = sameName(text);
  const has = stockOf(store);
  const bought = new Map<string, number>();
  if (!always) {
    for (const { name, scope, boughtAt } of store.all("product")) {
      const key = nameKey(meaning(store, name, scope));
      if (boughtAt && boughtAt > now - RECENT) bought.set(key, Math.max(boughtAt, bought.get(key) ?? 0));
    }
  }
  const skipped = new Set<string>();
  for (const { name, always: staple, at } of query ? [] : store.all("homeSkip")) {
    if (!name || staple !== always) continue;
    const key = nameKey(meaning(store, name));
    // It may well be there again after a while, or once it's been bought.
    if (always || ((at ?? 0) > now - RECENT && (bought.get(key) ?? 0) <= (at ?? 0))) skipped.add(key);
  }
  const found = new Map<string, { name: string; recipes: Set<string>; at: number }>();
  for (const { recipe, name, heading, skip } of applyRules(store, allIngredients(store))) {
    if (!recipe || heading || skip || !name || has(name)) continue;
    const meant = meaning(store, name);
    if (query ? !sameName(name).includes(query) : isBasic(meant) !== always) continue;
    const key = nameKey(meant);
    if (skipped.has(key)) continue;
    const same = found.get(key);
    // The shortest is the plainest: "vetemjöl" and not "siktat vetemjöl".
    if (!same) found.set(key, { name, recipes: new Set([recipe]), at: bought.get(key) ?? 0 });
    else {
      same.recipes.add(recipe);
      if (name.length < same.name.length) same.name = name;
    }
  }
  return [...found.values()].sort((a, b) => b.at - a.at || b.recipes.size - a.recipes.size || a.name.localeCompare(b.name)).map((f) => f.name);
}

const isBasic = (name: string) => guessCategory(name) === "baking" || /(?:olja|vinäger|ättika)$|(?:^|\s)(?:oil|vinegar)$/iu.test(name);
