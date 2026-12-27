// A recipe can use others as its parts, such as the same pastry in every pie.
// Recipes only store the link. Whatever shows, counts or buys what a recipe
// takes puts them together with wholeRecipe or ingredientsByUse.
import { defaults } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { allIngredients, parseIngredient, scaleIngredient } from "./ingredient.ts";
import { readRecipe, type FullRecipe } from "./recipes.ts";

export type Subrecipe = Row<"subrecipe">;

/** An ingredient of the recipe or of a subrecipe. The heading above a subrecipe has its link. */
export type PartIngredient = Row<"ingredient"> & { link?: Subrecipe };

export interface WholeRecipe extends FullRecipe {
  ingredients: PartIngredient[];
}

// Others can write anything in a shared book, also what would take forever.
const DEEPEST = 3;

export const batchesOf = (link: Subrecipe) => (link.batches && link.batches > 0 ? link.batches : 1);

/** The links to what a recipe uses, in order. */
export function subrecipesOf(store: Store, recipe: Row<"recipe">): Subrecipe[] {
  return store
    .all("subrecipe", recipe.scope)
    .filter((s) => s.recipe === recipe.id)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1));
}

/**
 * A recipe with the ingredients and steps of its subrecipes, which come first,
 * as parts are made ahead. Amounts are for the recipe as written. A subrecipe
 * that's gone, or that the user can't see, leaves just its heading.
 */
export function wholeRecipe(store: Store, id: string): WholeRecipe | undefined {
  return assemble(store, id, []);
}

function assemble(store: Store, id: string, above: string[]): WholeRecipe | undefined {
  const full = readRecipe(store, id);
  if (!full || above.length >= DEEPEST) return full;
  const links = subrecipesOf(store, full.recipe);
  if (links.length === 0) return full;
  const { recipe } = full;
  const line = (key: string, text: string) => ({ id: `${key}-heading`, scope: recipe.scope, recipe: id, text, heading: true });
  const ingredients: PartIngredient[] = [];
  const steps: Row<"step">[] = [];
  for (const link of links) {
    // Two people can each make one recipe use the other at the same time.
    const loops = link.uses === id || above.includes(link.uses ?? "");
    const part = link.uses && !loops ? assemble(store, link.uses, [...above, id]) : undefined;
    const title = part?.recipe.title || link.title;
    ingredients.push({ ...defaults.ingredient, type: "ingredient", ...line(link.id, title), link });
    for (const { link: _, ...i } of part?.ingredients ?? []) {
      const text = scaleIngredient(i.text, batchesOf(link));
      ingredients.push({ ...i, id: `${link.id}-${i.id}`, recipe: id, text, ...(text !== i.text && parseIngredient(text)) });
    }
    if (!part?.steps.length) continue;
    steps.push({ ...defaults.step, type: "step", ...line(link.id, title) });
    for (const s of part.steps) steps.push({ ...s, id: `${link.id}-${s.id}`, recipe: id });
  }
  // Or the recipe's own lines would seem to be part of the last subrecipe.
  if (full.ingredients[0] && !full.ingredients[0].heading) ingredients.push({ ...defaults.ingredient, type: "ingredient", ...line(id, recipe.title) });
  if (steps.length > 0 && full.steps[0] && !full.steps[0].heading) steps.push({ ...defaults.step, type: "step", ...line(id, recipe.title) });
  return { ...full, ingredients: [...ingredients, ...full.ingredients], steps: [...steps, ...full.steps] };
}

/** What each recipe uses, by its id. */
function links(store: Store): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { recipe, uses } of store.all("subrecipe")) if (recipe && uses) out.set(recipe, [...(out.get(recipe) ?? []), uses]);
  return out;
}

/** All that a recipe is made of, down to the parts of its parts. */
function within(all: Map<string, string[]>, id: string): Set<string> {
  const found = new Set<string>();
  let next = [id];
  for (let depth = 0; depth < DEEPEST && next.length > 0; depth++) {
    next = next.flatMap((r) => all.get(r) ?? []).filter((r) => r !== id && !found.has(r) && found.add(r));
  }
  return found;
}

/**
 * The ingredients of many recipes, where those of a subrecipe also count for
 * the recipes that use it. For finding recipes by what's in them: the amounts
 * are those of the subrecipe.
 */
export function ingredientsByUse(store: Store): Row<"ingredient">[] {
  const all = allIngredients(store);
  const used = links(store);
  if (used.size === 0) return all;
  const of = new Map<string, Row<"ingredient">[]>();
  for (const i of all) if (i.recipe) of.get(i.recipe)?.push(i) ?? of.set(i.recipe, [i]);
  const more = [...used.keys()].flatMap((recipe) => [...within(used, recipe)].flatMap((part) => (of.get(part) ?? []).map((i) => ({ ...i, recipe }))));
  return [...all, ...more];
}

/** The recipes that this one can't use: itself, what it uses already, and what's made with it. */
export function unusable(store: Store, recipe: Row<"recipe">): Set<string | null> {
  const users = new Map<string, string[]>();
  for (const [user, parts] of links(store)) for (const part of parts) users.set(part, [...(users.get(part) ?? []), user]);
  const made = new Set([recipe.id]);
  for (const id of made) for (const user of users.get(id) ?? []) made.add(user); // which also goes over those it adds
  return new Set([...made, ...subrecipesOf(store, recipe).map((s) => s.uses)]);
}

/** Makes a recipe use another, as its last part. */
export function linkSubrecipe(store: Store, recipe: Row<"recipe">, part: Row<"recipe">): string {
  const last = subrecipesOf(store, recipe).at(-1);
  return store.create("subrecipe", recipe.scope, { recipe: recipe.id, uses: part.id, title: part.title, position: last ? (last.position ?? 0) + 1 : 0 });
}

/** Keeps recipes using one that got a new id. */
export function followSubrecipe(store: Store, from: string, to: string): void {
  for (const s of store.all("subrecipe")) if (s.uses === from && store.can("editor", s.scope)) store.update(s, { uses: to });
}
