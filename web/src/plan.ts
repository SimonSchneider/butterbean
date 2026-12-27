// Everything the app does with meal plans, on top of the store.
import { hash } from "./lists.ts";
import { maxLength } from "./schema.gen.ts";
import { wholeRecipe } from "./recipes/subrecipes.ts";
import type { Row, Store } from "./sync/store.ts";

/** The meals of a day, in order. "" is for whatever has no fixed time. */
export const slots = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack", "": "Any time" } as const;
export type Slot = keyof typeof slots;

// Days are text such as "2026-12-24", which sorts by date and means the same
// day in every time zone. Times of day never come into it.

export function toDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export const today = () => toDay(new Date());

/** Noon, so that changing the clocks can't make it another day. */
export function toDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d, 12);
}

export function isDay(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && toDay(toDate(text)) === text;
}

export function addDays(day: string, n: number): string {
  const date = toDate(day);
  date.setDate(date.getDate() + n);
  return toDay(date);
}

/** The seven days of the week a day is in, from Monday. */
export function weekOf(day: string): string[] {
  const start = addDays(day, -((toDate(day).getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

type DayStyle = "long" | "short";

/** "Thursday 24 December" or "24 Dec", in English like the rest of the app. */
export function formatDay(day: string, style: DayStyle = "long"): string {
  const date = toDate(day);
  const year = day.slice(0, 4) !== today().slice(0, 4) && { year: "numeric" as const };
  const parts = style === "long" ? ({ weekday: "long", day: "numeric", month: "long" } as const) : ({ day: "numeric", month: "short" } as const);
  return date.toLocaleDateString("en-GB", { ...parts, ...year }).replace(",", "");
}

/** "Today", "Tomorrow", or the day's name and date. */
export function nameDay(day: string): string {
  return day === today() ? "Today" : day === addDays(today(), 1) ? "Tomorrow" : formatDay(day);
}

// Plans

const LAST_PLAN = "butterbean.lastPlan";

export function plans(store: Store): Row<"plan">[] {
  return store.all("plan").sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** The plan people had open last on this device, or else any. */
export function currentPlan(store: Store): Row<"plan"> | undefined {
  return store.get("plan", localStorage.getItem(LAST_PLAN) ?? "") ?? plans(store)[0];
}

export function openPlan(id: string): void {
  localStorage.setItem(LAST_PLAN, id);
}

// Meals

/** What there is to eat: a recipe, or anything else by its title. */
export type Dish = { recipe: Row<"recipe"> } | { title: string };

const dishFields = (dish: Dish) =>
  "recipe" in dish ? { recipe: dish.recipe.id, title: dish.recipe.title } : { title: dish.title.trim().slice(0, maxLength.meal.title) };

/** The recipe's title now, or the last known one if this user can't see the recipe. */
export function titleOf(store: Store, entry: Row<"meal"> | Row<"queued">): string {
  return (entry.recipe && store.get("recipe", entry.recipe)?.title) || entry.title || "Untitled";
}

export function slotOf(meal: Row<"meal">): Slot {
  return Object.hasOwn(slots, meal.slot) ? (meal.slot as Slot) : "";
}

/** The meals by day, each day's in the order they're eaten. */
export function mealsByDay(store: Store, plan: string): Map<string, Row<"meal">[]> {
  const out = new Map<string, Row<"meal">[]>();
  for (const m of store.all("meal", plan)) {
    const day = out.get(m.date);
    if (day) day.push(m);
    else out.set(m.date, [m]);
  }
  const order = Object.keys(slots);
  const rank = (m: Row<"meal">) => order.indexOf(slotOf(m));
  for (const day of out.values()) day.sort((a, b) => rank(a) - rank(b) || (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1));
  return out;
}

/** Plans a meal. A recipe that was in the plan's queue leaves it. */
export function addMeal(store: Store, plan: string, date: string, dish: Dish, more: { slot?: Slot; servings?: number | null } = {}): string {
  return store.batch(() => {
    if ("recipe" in dish) dequeue(store, plan, dish.recipe.id);
    return store.create("meal", plan, { date, slot: "dinner", createdAt: Date.now(), ...dishFields(dish), ...more });
  });
}

/** Plans something from the queue, also if this user can't see the recipe itself. */
export function scheduleQueued(store: Store, queued: Row<"queued">, date: string, slot: Slot = "dinner"): void {
  store.batch(() => {
    store.remove(queued);
    store.create("meal", queued.scope, { date, slot, createdAt: Date.now(), recipe: queued.recipe, title: titleOf(store, queued) });
  });
}

/** Takes a meal with a recipe off the calendar, to cook some other time. */
export function postpone(store: Store, meal: Row<"meal">): void {
  store.batch(() => {
    if (meal.recipe) putQueued(store, meal.scope, meal.recipe, titleOf(store, meal));
    store.remove(meal);
  });
}

/** A planned meal with what it takes to cook it. */
export interface MealToShop {
  meal: Row<"meal">;
  ingredients: Row<"ingredient">[];
  /** How much of the recipe to make. */
  factor: number;
}

/** The meals of these days that need shopping for, first to last. Days gone by don't. */
export function mealsToShop(store: Store, plan: string, days: string[], now = today()): MealToShop[] {
  const meals = mealsByDay(store, plan);
  return days
    .filter((day) => day >= now)
    .flatMap((day) => meals.get(day) ?? [])
    .flatMap((meal) => {
      const full = meal.recipe ? wholeRecipe(store, meal.recipe) : undefined;
      const ingredients = full?.ingredients.filter((i) => !i.heading) ?? [];
      // Without a known number of servings, a recipe counts as one.
      const usual = full?.recipe.servings || 1;
      return ingredients.length > 0 ? [{ meal, ingredients, factor: (meal.servings ?? usual) / usual }] : [];
    });
}

// The queue

export const queuedId = (plan: string, recipe: string) => `${plan}-q-${hash(recipe)}`;
/** Where a person's answers about a recipe are, see suggest.ts. */
export const swipeId = (plan: string, user: string, recipe: string) => `${plan}-w-${hash(`${user} ${recipe}`)}`;

function putQueued(store: Store, plan: string, recipe: string, title: string): void {
  const id = queuedId(plan, recipe);
  if (!store.get("queued", id)) store.put("queued", id, plan, { recipe, title, addedAt: Date.now() });
}

/** What's in the queue, the longest waiting first. */
export function queue(store: Store, plan: string): Row<"queued">[] {
  return store.all("queued", plan).sort((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0) || (a.id < b.id ? -1 : 1));
}

/** Takes a recipe out of the queue. */
export function dequeue(store: Store, plan: string, recipe: string): void {
  const queued = store.get("queued", queuedId(plan, recipe));
  if (queued) store.remove(queued);
}

/** Puts a recipe at the end of the queue, unless it's in there already. */
export function enqueue(store: Store, plan: string, recipe: Row<"recipe">): void {
  putQueued(store, plan, recipe.id, recipe.title);
}

export function isQueued(store: Store, plan: string, recipe: string): boolean {
  return store.get("queued", queuedId(plan, recipe)) !== undefined;
}

// Recipes

/**
 * When each recipe was last cooked, as a day. Any planned meal counts once its
 * day has come: people take off or move what they didn't cook.
 */
export function lastCooked(store: Store, now = today()): Map<string, string> {
  const out = new Map<string, string>();
  for (const { recipe, date } of store.all("meal")) {
    if (recipe && isDay(date) && date <= now && date > (out.get(recipe) ?? "")) out.set(recipe, date);
  }
  return out;
}

/** When a recipe was last cooked, given its day from lastCooked. */
export const describeCooked = (day: string): string => (day === today() ? "On the menu today" : `Last cooked ${formatDay(day, "short")}`);

/** The places of a recipe in queues that this user can change. */
export function queuedAs(store: Store, recipe: string): Row<"queued">[] {
  return store.all("queued").filter((q) => q.recipe === recipe && store.can("editor", q.scope));
}

/** Keeps plans pointing to a recipe that got a new id. Its old place in the queue is left. */
export function followRecipe(store: Store, from: string, to: string): void {
  store.batch(() => {
    for (const m of store.all("meal")) if (m.recipe === from && store.can("editor", m.scope)) store.update(m, { recipe: to });
    for (const { id: _i, type: _t, scope, ...swipe } of store.all("swipe")) {
      if (swipe.recipe === from && store.can("editor", scope)) store.put("swipe", swipeId(scope, swipe.user, to), scope, { ...swipe, recipe: to });
    }
    for (const { scope, title, addedAt } of queuedAs(store, from)) store.put("queued", queuedId(scope, to), scope, { recipe: to, title, addedAt });
  });
}
