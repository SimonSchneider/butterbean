// Standing rules about ingredients: always skip one, or always use another
// instead. Recipes stay as they're written. Whatever shows or counts what's
// really used goes through applyRules.
import { hash, meaning, sameName } from "../lists.ts";
import { covers, readName } from "../names.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { times } from "./cost.ts";
import { containers, decilitres, findFood, grams } from "./energy.ts";
import { parseIngredient, renameIngredient, scaleIngredient } from "./ingredient.ts";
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
    return { ...i, ...parseIngredient(text), text, rule, was: i.text };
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

/** Where a rule can go: households the user can edit, and "" for only the user. */
export function rulePlaces(store: Store): { id: string; name: string }[] {
  const households = store
    .all("household")
    .filter((h) => store.can("editor", h.id))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return [...households.map((h) => ({ id: h.id, name: `Everyone in ${h.name}` })), { id: "", name: "Only me" }];
}

/** The scope for what's only about the user. Makes one if there's none. */
export function ownPlace(store: Store): string {
  return store.all("tastes").sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id ?? store.createRoot("tastes", { name: "Only me" });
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
