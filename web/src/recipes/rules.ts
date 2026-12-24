// Standing rules about ingredients: always skip one, or always use another
// instead. Recipes stay as they're written. Whatever shows or counts what's
// really used goes through applyRules.
import { hash, sameName } from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { times } from "./cost.ts";
import { containers, decilitres, findFood, grams, nothing, type Food } from "./energy.ts";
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

/**
 * Whether a rule about one name covers another. This is the only place that
 * decides it, so better matching of names belongs here.
 */
function covers(rule: string, name: string, food: Food | undefined): boolean {
  if (sameName(rule) === sameName(name)) return true;
  return food !== undefined && food !== nothing && findFood(rule) === food;
}

/** The ingredients as they're used, in the same order. */
export function applyRules<T extends Pick<Line, "text" | "heading">>(store: Store, ingredients: T[]): Ruled<T>[] {
  const all = rules(store).map((rule) => ({ rule, name: nameOf(rule) }));
  if (all.length === 0) return ingredients;
  const found = new Map<string, Rule | undefined>();
  const find = (name: string) => {
    const key = sameName(name);
    if (!found.has(key)) {
      const food = findFood(name);
      found.set(key, all.find((r) => covers(r.name, name, food))?.rule);
    }
    return found.get(key);
  };
  return ingredients.map((i) => {
    const { name } = parseIngredient(i.text);
    const rule = i.heading || !name ? undefined : find(name);
    if (!rule) return i;
    if (!rule.replacement) return { ...i, rule, skip: true };
    const text = replace(i.text, rule).slice(0, maxLength.ingredient.text);
    return { ...i, ...parseIngredient(text), text, rule, was: i.text };
  });
}

/** What to use instead of a line, in the amount that comes to the same. */
export function replace(line: string, rule: Pick<Rule, "ingredient" | "replacement">): string {
  const from = parseIngredient(rule.ingredient);
  const to = parseIngredient(rule.replacement);
  const { name, unit } = parseIngredient(line);
  if (to.quantity !== null) {
    // "chili" is as good as "1 chili".
    const n = times(line, from.quantity ?? 1, from.unit, findFood(name));
    return n === undefined ? to.name : scaleIngredient(rule.replacement, n);
  }
  // Without amounts in the rule, a decilitre stays a decilitre. A number of
  // pieces only stays if both come in pieces, or one chili would be "1 sambal oelek".
  const measured = grams[unit] !== undefined || decilitres[unit] !== undefined || containers.has(unit);
  const counted = (unit === "" || unit === "pcs") && Boolean(findFood(name)?.piece && findFood(to.name)?.piece);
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

/** Adds a rule, or changes the given one. An empty replacement means to skip the ingredient. */
export function saveRule(store: Store, household: string, fields: { ingredient: string; replacement: string }, before?: Rule): void {
  store.batch(() => {
    const own = () => store.all("tastes").sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id ?? store.createRoot("tastes", { name: "Only me" });
    // Two devices can each have made a place for personal rules. A rule stays where it is.
    const scope = household || (before && isPersonal(store, before) ? before.scope : own());
    const id = ruleId(scope, fields.ingredient);
    if (before && before.id !== id) store.remove(before);
    store.put("ingredientRule", id, scope, fields);
  });
}
