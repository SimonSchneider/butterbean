// What people have at home, so that they needn't buy it for a recipe. It has no
// amounts: this isn't an inventory. Staples such as flour are always there.
import { guessCategory } from "../guess.ts";
import { hash, meaning, sameName } from "../lists.ts";
import { covers, nameKey } from "../names.ts";
import type { Row, Store } from "../sync/store.ts";
import { applyRules, ownPlace } from "./rules.ts";
import { isPantry } from "./shopping.ts";

const atHomeId = (scope: string, name: string) => `${scope}-h-${hash(sameName(name))}`;

/** What people always have, by name. Several people can each have added the same. */
export function staples(store: Store): Row<"atHome">[] {
  return store
    .all("atHome")
    .filter((h) => h.always && h.name)
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** What covers an ingredient of this name, if people have it. */
export function findAtHome(store: Store, name: string): Row<"atHome"> | undefined {
  const meant = meaning(store, name);
  return staples(store).find((h) => covers(meaning(store, h.name), meant));
}

/** Tells for many ingredients whether people have them, also water and the like. */
export function stockOf(store: Store): (name: string) => boolean {
  const all = staples(store).map((h) => meaning(store, h.name));
  const known = new Map<string, boolean>();
  return (name) => {
    let has = known.get(name);
    if (has === undefined) {
      const meant = meaning(store, name);
      known.set(name, (has = isPantry(name) || all.some((h) => covers(h, meant))));
    }
    return has;
  };
}

/** Adds staples for a household, or with "" for the user only. */
export function addAtHome(store: Store, household: string, names: string[], now = Date.now()): void {
  store.batch(() => {
    const scope = household || ownPlace(store);
    for (const name of names) store.put("atHome", atHomeId(scope, name), scope, { name: name.trim(), always: true, addedAt: now });
  });
}

/**
 * Names from the user's recipes that aren't at home yet, those that most
 * recipes use first. Without a text, only what most kitchens have: flour,
 * spices, oil and the like.
 */
export function suggestAtHome(store: Store, text = ""): string[] {
  const query = sameName(text);
  const has = stockOf(store);
  const found = new Map<string, { name: string; recipes: Set<string> }>();
  for (const { recipe, name, heading, skip } of applyRules(store, store.all("ingredient"))) {
    if (!recipe || heading || skip || !name) continue;
    if (query ? !sameName(name).includes(query) : !isBasic(meaning(store, name))) continue;
    if (has(name)) continue;
    const key = nameKey(meaning(store, name));
    const same = found.get(key);
    // The shortest is the plainest: "vetemjöl" and not "siktat vetemjöl".
    if (!same) found.set(key, { name, recipes: new Set([recipe]) });
    else {
      same.recipes.add(recipe);
      if (name.length < same.name.length) same.name = name;
    }
  }
  return [...found.values()].sort((a, b) => b.recipes.size - a.recipes.size || a.name.localeCompare(b.name)).map((f) => f.name);
}

const isBasic = (name: string) => guessCategory(name) === "baking" || /(?:olja|vinäger|ättika)$|(?:^|\s)(?:oil|vinegar)$/iu.test(name);
