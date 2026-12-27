// Standing rules about ingredients: always skip one, or always use another
// instead. Recipes stay as they're written. Whatever shows or counts what's
// really used goes through applyRules.
import { hash, meaning, ownPlace, sameName } from "../lists.ts";
import { guessCategory } from "../guess.ts";
import { covers, nameKey, readName } from "../names.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { times } from "./cost.ts";
import { containers, decilitres, findFood, foodNames, grams } from "./energy.ts";
import { allIngredients, parseIngredient, renameIngredient, scaleIngredient } from "./ingredient.ts";
import type { Line } from "./lines.ts";

export type Rule = Row<"ingredientRule">;

/** A line after the rules. If it was replaced, its text and the rest say what's used instead. */
export type Ruled<T> = T & {
  rule?: Rule;
  /** Left out, unless people want it this once. */
  skip?: boolean;
  /** What the recipe says, if that's something else. */
  was?: string;
};

/** Whether a rule applies to one person only, and not to a household. */
export function isPersonal(store: Store, rule: Rule): boolean {
  return store.get("tastes", rule.scope) !== undefined;
}

/** All rules that apply to the user. A person's own come first, as they go before a household's. */
export function rules(store: Store): Rule[] {
  return store
    .all("ingredientRule")
    .filter((r) => nameOf(r))
    .sort((a, b) => Number(isPersonal(store, b)) - Number(isPersonal(store, a)) || nameOf(a).localeCompare(nameOf(b)) || (a.id < b.id ? -1 : 1));
}

const nameOf = (rule: Rule) => parseIngredient(rule.ingredient).name;
const ruleId = (scope: string, ingredient: string) => `${scope}-i-${hash(sameName(parseIngredient(ingredient).name))}`;

/** The ingredients as they're used, in the same order. */
export function applyRules<T extends Pick<Line, "text" | "heading">>(store: Store, ingredients: T[]): Ruled<T>[] {
  // What's about "röd chili" goes before what's about any chili.
  const meant = (name: string) => meaning(store, name);
  const kinds = (name: string) => readName(name).variety.length;
  const all = rules(store)
    .map((rule) => ({ rule, name: meant(nameOf(rule)), own: isPersonal(store, rule) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || kinds(b.name) - kinds(a.name));
  if (all.length === 0) return ingredients;
  const found = new Map<string, Rule | undefined>();
  const find = (name: string) => {
    if (!found.has(name)) found.set(name, all.find((r) => covers(r.name, meant(name)))?.rule);
    return found.get(name);
  };
  return ingredients.map((i) => {
    const { name } = parseIngredient(i.text);
    const rule = i.heading || !name ? undefined : find(name);
    if (!rule) return i;
    if (!rule.replacement) return { ...i, rule, skip: true };
    const text = replace(i.text, rule, meant).slice(0, maxLength.ingredient.text);
    return { ...i, ...parseIngredient(text), text, rule, was: i.text, preparation: "" }; // which was for the other thing
  });
}

/** What to use instead of a line, in the amount that comes to the same. */
export function replace(line: string, rule: Pick<Rule, "ingredient" | "replacement">, meant = (name: string) => name): string {
  const from = parseIngredient(rule.ingredient);
  const to = parseIngredient(rule.replacement);
  const { name, unit } = parseIngredient(line);
  const food = findFood(meant(name));
  if (to.quantity !== null) {
    // "chili" is as good as "1 chili".
    const n = times(line, from.quantity ?? 1, from.unit, food);
    return n === undefined ? to.name : scaleIngredient(rule.replacement, n);
  }
  // Without amounts in the rule, a decilitre stays a decilitre. A number of
  // pieces only stays if both come in pieces, or one chili would be "1 sambal oelek".
  const measured = grams[unit] !== undefined || decilitres[unit] !== undefined || containers.has(unit);
  const counted = (unit === "" || unit === "pcs") && Boolean(food?.piece && findFood(meant(to.name))?.piece);
  return measured || counted ? renameIngredient(line, to.name) : to.name;
}

/**
 * Completes the name in what someone is typing, and keeps its amount: "1 tsk sam"
 * gives "1 tsk sambal oelek". It knows the ingredients of all recipes, what's on
 * lists, what other rules use instead, and common foods, as people often replace
 * with something that's in none of their recipes. The best match comes first.
 */
export function suggestIngredients(store: Store, text: string, except = "", max = 6): string[] {
  const query = sameName(parseIngredient(text).name);
  if (!query) return [];
  const found = new Map<string, { name: string; rank: number; uses: number }>();
  const key = (name: string) => nameKey(meaning(store, name));
  const add = (name: string, uses: number) => {
    const plain = sameName(name);
    if (!plain.includes(query)) return;
    const rank = plain === query ? 0 : plain.startsWith(query) ? 1 : plain.includes(` ${query}`) ? 2 : 3;
    const same = found.get(key(name));
    if (!same) found.set(key(name), { name, rank, uses });
    else {
      // The shortest is the plainest: "chili" and not "chilipeppar". What people write goes before what the app calls it.
      if (uses >= Math.min(same.uses, 1) && (rank < same.rank || (rank === same.rank && name.length < same.name.length))) Object.assign(same, { name, rank });
      same.uses += uses;
    }
  };
  for (const { name, heading } of allIngredients(store)) if (!heading) add(name, 1);
  for (const r of store.all("ingredientRule")) add(parseIngredient(r.replacement).name, 1);
  for (const { name } of [...store.all("product"), ...store.all("listItem")]) if (!inedible.has(guessCategory(name))) add(name, 1);
  for (const name of foodNames()) add(name, 0);
  if (except) found.delete(key(parseIngredient(except).name));
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || b.uses - a.uses || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, max)
    .map(({ name }) => renameIngredient(text.trim(), name));
}

const inedible = new Set<ReturnType<typeof guessCategory>>(["cleaning", "care", "baby", "pets"]);

/** Where a rule can go: households the user can edit, and "" for only the user. */
export function rulePlaces(store: Store): { id: string; name: string }[] {
  const households = store
    .all("household")
    .filter((h) => store.can("editor", h.id))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return [...households.map((h) => ({ id: h.id, name: `Everyone in ${h.name}` })), { id: "", name: "Only me" }];
}

/** Adds a rule, or changes the given one. An empty replacement means to skip the ingredient. */
export function saveRule(store: Store, household: string, fields: { ingredient: string; replacement: string }, before?: Rule): void {
  store.batch(() => {
    // Two devices can each have made a place for personal rules. A rule stays where it is.
    const scope = household || (before && isPersonal(store, before) ? before.scope : ownPlace(store));
    const id = ruleId(scope, fields.ingredient);
    if (before && before.id !== id) store.remove(before);
    store.put("ingredientRule", id, scope, fields);
  });
}
