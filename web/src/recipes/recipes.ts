// Everything the app does with recipes, on top of the store.
import { followRecipeOnLists } from "../lists.ts";
import { followRecipe, lastCooked, queuedAs } from "../plan.ts";
import { maxLength, type TypeName, type Types } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { allIngredients, parseIngredient } from "./ingredient.ts";
import { byPosition, diffLines, type Line } from "./lines.ts";
import { followSubrecipe } from "./subrecipes.ts";

/** A whole recipe, before it's saved. */
export interface RecipeContent {
  fields: Partial<Types["recipe"]>;
  ingredients: Line[];
  steps: Line[];
  tags: string[];
}

/** A whole recipe as it's saved. */
export interface FullRecipe {
  recipe: Row<"recipe">;
  ingredients: Row<"ingredient">[];
  steps: Row<"step">[];
  tags: Row<"recipeTag">[];
}

export function readRecipe(store: Store, id: string): FullRecipe | undefined {
  const recipe = store.get("recipe", id);
  if (!recipe) return undefined;
  const of = <T extends "step" | "recipeTag">(type: T) => store.all(type, recipe.scope).filter((e) => e.recipe === id);
  return {
    recipe,
    ingredients: allIngredients(store, recipe.scope).filter((i) => i.recipe === id).sort(byPosition),
    steps: of("step").sort(byPosition),
    tags: of("recipeTag").sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
  };
}

export function ingredientFields(line: Line): Partial<Types["ingredient"]> {
  const text = line.text.slice(0, maxLength.ingredient.text);
  const parsed = line.heading ? { quantity: null, quantityMax: null, unit: "", name: "", note: "" } : parseIngredient(text);
  const preparation = line.heading ? "" : (line.preparation ?? "").slice(0, maxLength.ingredient.preparation);
  return { text, heading: line.heading, ...parsed, preparation };
}

/** Only what's different, so that others' edits to the rest survive. */
function changedIngredient(row: Row<"ingredient">, line: Line): Partial<Types["ingredient"]> {
  const { text, preparation, ...rest } = ingredientFields(line);
  return {
    ...((text !== row.text || line.heading !== row.heading) && rest),
    ...(text !== row.text && { text }),
    ...(preparation !== row.preparation && { preparation }),
  };
}

function stepFields(line: Line): Partial<Types["step"]> {
  return { text: line.text.slice(0, maxLength.step.text), heading: line.heading };
}

/** Makes text fit the server's limits. An import shouldn't fail for a long note. */
function fit(fields: Partial<Types["recipe"]>): Partial<Types["recipe"]> {
  const limits: Partial<Record<string, number>> = maxLength.recipe;
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, limits[k]) : v]),
  ) as Partial<Types["recipe"]>;
}

export function cleanTags(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const n of names) {
    const name = n.trim().replace(/\s+/g, " ").slice(0, maxLength.recipeTag.name);
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

/** Tags that differ only in upper and lower case are the same. */
export const tagKey = (name: string) => name.toLowerCase();

/** Offline edits can create several spellings or duplicate rows for the same tag. */
export function tagUsage(store: Store, book?: string) {
  const tagsOf = new Map<string, Set<string>>();
  const uses = new Map<string, { name: string; count: number }>();
  for (const { recipe, name } of store.all("recipeTag", book)) {
    if (!recipe || !name || !store.get("recipe", recipe)) continue;
    const key = tagKey(name);
    const tags = tagsOf.get(recipe) ?? new Set<string>();
    if (tags.has(key)) continue;
    tags.add(key);
    tagsOf.set(recipe, tags);
    const known = uses.get(key);
    if (known) known.count++;
    else uses.set(key, { name, count: 1 });
  }
  const sorted = [...uses].sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b));
  return { tagsOf, uses: new Map(sorted) };
}

/** Every tag on any recipe, the most used first, by tagKey. */
export function allTags(store: Store): Map<string, string> {
  return new Map([...tagUsage(store).uses].map(([key, { name }]) => [key, name]));
}

/** The tag as it's spelled on other recipes. */
export const spellTag = (store: Store, tag: string): string => allTags(store).get(tagKey(tag)) ?? tag;

/** The tags that match what someone is typing, the best match first, or all of them before that. */
export function suggestTags(store: Store, text: string): string[] {
  const query = tagKey(cleanTags([text])[0] ?? "");
  const rank = (key: string) => (key === query ? 0 : key.startsWith(query) ? 1 : key.includes(` ${query}`) ? 2 : 3);
  // Sorting keeps the most used first among those that match equally well.
  const found = [...allTags(store)].filter(([key]) => key.includes(query));
  return (query ? found.sort(([a], [b]) => rank(a) - rank(b)) : found).map(([, name]) => name);
}

/** Puts one tag on a recipe, spelled as on others, or takes it off. */
export function setTag(store: Store, recipe: Row<"recipe">, tag: string, on: boolean): void {
  const [name] = cleanTags([tag]);
  if (!name) return;
  const own = store.all("recipeTag", recipe.scope).filter((t) => t.recipe === recipe.id && tagKey(t.name) === tagKey(name));
  store.batch(() => {
    if (!on) own.forEach((t) => store.remove(t));
    else if (own.length === 0) store.create("recipeTag", recipe.scope, { recipe: recipe.id, name: spellTag(store, name) });
  });
}

export function createRecipe(store: Store, book: string, content: RecipeContent): string {
  return store.batch(() => {
    const recipe = store.create("recipe", book, { createdAt: Date.now(), ...fit(content.fields) });
    content.ingredients.forEach((l, position) => store.create("ingredient", book, { recipe, position, ...ingredientFields(l) }));
    content.steps.forEach((l, position) => store.create("step", book, { recipe, position, ...stepFields(l) }));
    for (const name of cleanTags(content.tags)) store.create("recipeTag", book, { recipe, name });
    return recipe;
  });
}

/**
 * Saves an edited recipe. Before is what the user started from: only what they
 * changed since is written, so others' edits in the meantime survive.
 */
export function updateRecipe(store: Store, before: FullRecipe, content: RecipeContent): void {
  const { recipe } = before;
  store.batch(() => {
    const fields = Object.entries(fit(content.fields)).filter(([k, v]) => recipe[k as keyof Types["recipe"]] !== v);
    if (fields.length > 0) store.update(recipe, Object.fromEntries(fields));

    const ingredients = diffLines(before.ingredients, content.ingredients);
    for (const { position, ...line } of ingredients.created) {
      store.create("ingredient", recipe.scope, { recipe: recipe.id, position, ...ingredientFields(line) });
    }
    for (const u of ingredients.updated) {
      const row = before.ingredients.find((r) => r.id === u.id)!;
      store.update(row, { ...(u.position !== undefined && { position: u.position }), ...(u.line && changedIngredient(row, u.line)) });
    }
    for (const row of before.ingredients) if (ingredients.removed.includes(row.id)) store.remove(row);

    const steps = diffLines(before.steps, content.steps);
    for (const { position, ...line } of steps.created) {
      store.create("step", recipe.scope, { recipe: recipe.id, position, ...stepFields(line) });
    }
    for (const u of steps.updated) {
      const row = before.steps.find((r) => r.id === u.id)!;
      store.update(row, { ...(u.position !== undefined && { position: u.position }), ...(u.line && stepFields(u.line)) });
    }
    for (const row of before.steps) if (steps.removed.includes(row.id)) store.remove(row);

    const wanted = new Set(cleanTags(content.tags));
    for (const tag of before.tags) if (!wanted.delete(tag.name)) store.remove(tag);
    for (const name of wanted) store.create("recipeTag", recipe.scope, { recipe: recipe.id, name });
  });
}

function parts(store: Store, recipe: Row<"recipe">): Row<TypeName>[] {
  const types = ["ingredient", "step", "subrecipe", "recipeTag", "rating"] as const;
  return types.flatMap((type) => store.all(type, recipe.scope).filter((e) => e.recipe === recipe.id) as Row<TypeName>[]);
}

/** Deletes a recipe and returns a function that brings it back. */
export function removeRecipe(store: Store, recipe: Row<"recipe">): () => void {
  const rows: Row<TypeName>[] = [recipe, ...parts(store, recipe), ...queuedAs(store, recipe.id)];
  store.batch(() => rows.forEach((r) => store.remove(r)));
  return () => store.batch(() => rows.forEach((r) => store.restore(r)));
}

/** Moves a recipe to another book. Entities can't move, so it gets a new id. */
export function moveRecipe(store: Store, recipe: Row<"recipe">, book: string): string {
  return store.batch(() => {
    const { id: _i, type: _t, scope: _s, ...fields } = recipe;
    const moved = store.create("recipe", book, fields);
    const ids = new Map<string, string>();
    for (const { id, type, scope: _s, ...rest } of parts(store, recipe)) {
      const copy = { ...rest, recipe: moved } as Types["rating"];
      if (type === "rating") rate(store, { id: moved, scope: book }, copy.user, copy.stars);
      else ids.set(id, store.create(type as "step", book, copy as unknown as Types["step"]));
    }
    followRecipe(store, recipe.id, moved);
    followRecipeOnLists(store, recipe.id, moved, ids);
    followSubrecipe(store, recipe.id, moved);
    removeRecipe(store, recipe);
    return moved;
  });
}

/** Sets a person's rating of a recipe, or takes it back with null. */
export function rate(store: Store, recipe: { id: string; scope: string }, user: string, stars: number | null): void {
  // One each, however many devices they use. Recipe ids are as unique as scope ids.
  store.put("rating", `${recipe.id}-${user}`, recipe.scope, { recipe: recipe.id, user, stars });
}

export interface RatingSummary {
  average: number;
  count: number;
}

/** Everyone's ratings by recipe, for those that have any. */
export function ratings(store: Store, book?: string): Map<string, RatingSummary> {
  const out = new Map<string, RatingSummary>();
  for (const r of store.all("rating", book)) {
    if (!r.recipe || !r.stars) continue;
    const { average, count } = out.get(r.recipe) ?? { average: 0, count: 0 };
    out.set(r.recipe, { average: (average * count + r.stars) / (count + 1), count: count + 1 });
  }
  return out;
}

/** The ways to sort recipes, and what they're called. */
export const recipeOrders = {
  name: "Name",
  newest: "Newest",
  rating: "Highest rated",
  unrated: "Not rated yet",
  time: "Quickest",
  cooked: "Not cooked lately",
};

export type RecipeOrder = keyof typeof recipeOrders;

/** Preparing and cooking together, or 0 if the recipe doesn't say. */
export const totalMinutes = (recipe: Row<"recipe">): number => (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);

/**
 * Sorts recipes, by name where they're equal otherwise. Those without a rating
 * or time come last, unless asked for first, and those that were never cooked count as longest ago.
 */
export function sortRecipes(store: Store, recipes: Row<"recipe">[], order: RecipeOrder): Row<"recipe">[] {
  const byName = (a: Row<"recipe">, b: Row<"recipe">) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  const stars = order === "rating" || order === "unrated" ? ratings(store) : new Map<string, RatingSummary>();
  const cooked = order === "cooked" ? lastCooked(store) : new Map<string, string>();
  const unrated = { average: 0, count: 0 };
  const compare: Record<RecipeOrder, typeof byName> = {
    name: byName,
    newest: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    rating: (a, b) => {
      const [x, y] = [stars.get(a.id) ?? unrated, stars.get(b.id) ?? unrated];
      return y.average - x.average || y.count - x.count;
    },
    unrated: (a, b) => Number(stars.has(a.id)) - Number(stars.has(b.id)),
    time: (a, b) => (totalMinutes(a) || Number.MAX_VALUE) - (totalMinutes(b) || Number.MAX_VALUE),
    cooked: (a, b) => (cooked.get(a.id) ?? "").localeCompare(cooked.get(b.id) ?? ""),
  };
  return [...recipes].sort((a, b) => compare[order](a, b) || byName(a, b));
}

/** A link worth showing. Others can write anything in a shared book. */
export function webAddress(text: string): URL | undefined {
  const url = URL.parse(text);
  return url && /^https?:$/.test(url.protocol) ? url : undefined;
}

/** "4 servings", or for a recipe that doesn't say how many it makes, "2 × the recipe". */
export function formatServings(recipe: Row<"recipe">, n: number): string {
  if (!recipe.servings) return `${n} × ${recipe.servingsUnit || "the recipe"}`;
  return `${Number(n.toFixed(1))} ${recipe.servingsUnit || (n === 1 ? "serving" : "servings")}`;
}

export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const min = Math.round(minutes % 60);
  return [h > 0 && `${h} h`, min > 0 && `${min} min`].filter(Boolean).join(" ") || "0 min";
}
