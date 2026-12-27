// Suggests what to cook. Every recipe gets points for a few simple things, and
// each of them can be told to the user as a reason.
import { hash } from "./lists.ts";
import { addDays, dequeue, enqueue, formatDay, isQueued, lastCooked, queue, slotOf, swipeId, titleOf, toDate, toDay } from "./plan.ts";
import { kindsOf } from "./recipes/kinds.ts";
import { ratings, tagKey } from "./recipes/recipes.ts";
import { applyRules } from "./recipes/rules.ts";
import { needsByRecipe, stockOf, type Needs } from "./recipes/home.ts";
import { ingredientsByUse } from "./recipes/subrecipes.ts";
import type { Row, Store } from "./sync/store.ts";

const DAY = 86_400_000;

export interface Suggestion {
  recipe: Row<"recipe">;
  points: number;
  /** What speaks for the recipe or against it, the most important first. */
  reasons: string[];
  /** The average rating, if there is any. */
  stars?: number | undefined;
  /** What it uses from home, and how much there is to buy. */
  needs?: Needs | undefined;
}

export interface Suggestions {
  /** The best first. */
  recipes: Suggestion[];
  /** How many are left out because the user passed on them lately. */
  resting: number;
  /** How many are left out because of their book or a tag. */
  leftOut: number;
}

export interface Options {
  now?: Date;
  /** Only recipes of this book, or with this tag. */
  book?: string | undefined;
  tag?: string | undefined;
  /** Only recipes that use something that's at home now, staples aside. */
  fromHome?: boolean | undefined;
  /** Only recipes that nobody has rated. */
  unrated?: boolean | undefined;
  /** Whether an ingredient of this name is on offer somewhere the user shops. */
  isOnOffer?: ((ingredient: string) => boolean) | undefined;
}

/**
 * The recipes to suggest for a plan. Leaves out what's in its queue, what's
 * planned from today on, what the user passed on lately, and the books and
 * tags that people chose to leave out.
 */
export function suggest(store: Store, plan: string, options: Options = {}): Suggestions {
  const now = options.now ?? new Date();
  const today = toDay(now);
  const planned = new Set(store.all("meal", plan).filter((m) => m.date >= today).map((m) => m.recipe));
  const tags = tagsByRecipe(store);
  const answers = new Map(store.all("swipe", plan).filter((s) => s.user === store.userId && s.recipe).map((s) => [s.recipe!, s]));
  const stars = ratings(store);
  const cooked = lastCooked(store, today);
  const liking = likingByTag(answers, tags);
  const offers = options.isOnOffer ? offersByRecipe(store, options.isOnOffer) : new Map<string, string[]>();

  const needs = needsByRecipe(store);
  const ingredients = namesByRecipe(store);
  const kinds = (id: string, title: string) => kindsOf(title, tags.get(id), ingredients.get(id));
  const week = kindsInWeek(store, plan, today, kinds);

  const isLeftOut = leavesOut(store, plan, options);

  const recipes: Suggestion[] = [];
  let resting = 0;
  let leftOut = 0;
  for (const recipe of store.all("recipe", options.book)) {
    const { id } = recipe;
    const own = tags.get(id) ?? [];
    if (options.tag !== undefined && !own.some((t) => tagKey(t) === tagKey(options.tag!))) continue;
    if (options.fromHome && !needs.get(id)?.uses.length) continue;
    if (options.unrated && stars.has(id)) continue;
    if (planned.has(id) || isQueued(store, plan, id)) continue;
    if (isLeftOut(recipe, own)) {
      leftOut++;
      continue;
    }
    const answer = answers.get(id);
    if (answer && isResting(answer, now.getTime())) {
      resting++;
      continue;
    }
    const isNew = stars.size > 0 && !stars.has(id);
    const parts = [
      ofHome(needs.get(id)),
      ofOffers(offers.get(id) ?? []),
      ofRating(stars.get(id)?.average, isNew),
      ofCooking(cooked.get(id), today, cooked.size > 0, isNew),
      ofVariety(kinds(id, recipe.title), week),
      ofAnswers(answer),
      ofTags(own, liking),
      // Some luck, or the same recipes would come first every day.
      { points: (parseInt(hash(`${today} ${id}`), 36) % 1000) / 1000 },
    ];
    recipes.push({
      recipe,
      points: parts.reduce((sum, p) => sum + p.points, 0),
      reasons: parts.flatMap((p) => p.reason ?? []),
      stars: stars.get(id)?.average,
      needs: needs.get(id),
    });
  }
  recipes.sort((a, b) => b.points - a.points || (a.recipe.id < b.recipe.id ? -1 : 1));
  return { recipes, resting, leftOut };
}

/** A whole book by its id, or everything with a tag. */
export type Group = { book: string } | { tag: string };

export const leftOutId = (plan: string, group: Group) => `${plan}-x-${hash("book" in group ? `book ${group.book}` : `tag ${tagKey(group.tag)}`)}`;

export function isLeftOut(store: Store, plan: string, group: Group): boolean {
  return store.get("leftOut", leftOutId(plan, group)) !== undefined;
}

/** Leaves a book or a tag out of the plan's suggestions, for everyone in the plan, or takes it back in. */
export function leaveOut(store: Store, plan: string, group: Group, out: boolean): void {
  const id = leftOutId(plan, group);
  const row = store.get("leftOut", id);
  if (!out && row) store.remove(row);
  if (out && !row) store.put("leftOut", id, plan, "book" in group ? { book: group.book, tag: "" } : { book: null, tag: tagKey(group.tag) });
}

function leavesOut(store: Store, plan: string, { book, tag }: Options): (recipe: Row<"recipe">, tags: string[]) => boolean {
  // Whoever asks for what's usually left out wants to see it all.
  const asked = (book !== undefined && isLeftOut(store, plan, { book })) || (tag !== undefined && isLeftOut(store, plan, { tag }));
  const all = asked ? [] : store.all("leftOut", plan);
  const books = new Set(all.map((l) => l.book));
  const tags = new Set(all.filter((l) => l.tag).map((l) => l.tag));
  return (recipe, own) => books.has(recipe.scope) || own.some((t) => tags.has(tagKey(t)));
}

interface Part {
  points: number;
  reason?: string;
}

/** From 1.5 points for one thing to 3 for three. Using something up is worth more than a discount. */
function ofHome(needs: Needs | undefined): Part {
  const n = Math.min(needs?.uses.length ?? 0, 3);
  return { points: n === 0 ? 0 : 0.75 * (n + 1) };
}

/** Up to 2.25 points, for three ingredients. */
function ofOffers(names: string[]): Part {
  if (names.length === 0) return { points: 0 };
  const more = names.length - 2;
  return { points: 0.75 * Math.min(names.length, 3), reason: `On offer: ${names.slice(0, 2).join(", ")}${more > 0 ? ` and ${more} more` : ""}` };
}

/** From -2 points for one star to 2 for five. Something new to try is worth as much as five stars. */
function ofRating(average: number | undefined, isNew: boolean): Part {
  if (isNew) return { points: 2, reason: "Not rated yet" };
  return { points: average === undefined ? 0 : average - 3 };
}

/** From -3 points for cooked this week to 1 for not in three months. */
function ofCooking(last: string | undefined, today: string, hasHistory: boolean, isNew: boolean): Part {
  // That a new recipe isn't cooked yet needs no saying.
  if (!last) return !hasHistory ? { points: 0 } : isNew ? { points: 0.5 } : { points: 0.5, reason: "Not cooked yet" };
  const days = Math.round((toDate(today).getTime() - toDate(last).getTime()) / DAY);
  const points = days < 7 ? -3 : days < 14 ? -1.5 : days < 30 ? -0.5 : days < 90 ? 0.5 : 1;
  return { points, reason: `Last cooked ${formatDay(last, "short")}` };
}

/** From -3 points for a kind of dish that the week has three of already to 0 for something new. */
function ofVariety(kinds: string[], { counts, total }: Week): Part {
  const [kind, n] = kinds.map((k) => [k, counts.get(k) ?? 0] as const).reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0] as const);
  // A long queue lasts for weeks, so it's the share of a week that counts.
  const perWeek = (n * 7) / Math.max(7, total);
  const points = -Math.min(3, perWeek ** 2 / 2);
  return perWeek >= 2 ? { points, reason: `Already ${n} ${kind}` } : { points };
}

/** From -2 points for passing again and again to 0.5 for a yes last time. */
function ofAnswers(answer: Row<"swipe"> | undefined): Part {
  if (!answer) return { points: 0 };
  return { points: answer.passes ? -0.5 * Math.min(answer.passes, 4) : answer.yes ? 0.5 : 0 };
}

/** From -1 point to 1, for what the user answered about others with the same tags. */
function ofTags(tags: string[], liking: Map<string, number>): Part {
  const known = tags.filter((t) => liking.has(tagKey(t)));
  if (known.length === 0) return { points: 0 };
  const of = (t: string) => liking.get(tagKey(t))!;
  const points = known.reduce((sum, t) => sum + of(t), 0) / known.length;
  const best = known.reduce((a, b) => (of(b) > of(a) ? b : a));
  return points > 0 && of(best) >= 0.4 ? { points, reason: `You often pick ${best}` } : { points };
}

interface Week {
  /** How many dishes there are of each kind. */
  counts: Map<string, number>;
  total: number;
}

/** What people eat around now: the dishes of the last six days, those planned from today on, and the queue. */
function kindsInWeek(store: Store, plan: string, today: string, kinds: (id: string, title: string) => string[]): Week {
  const from = addDays(today, -6);
  const meals = store.all("meal", plan).filter((m) => m.date >= from && !["breakfast", "snack"].includes(slotOf(m)));
  // Leftovers of the same dish count once.
  const dishes = new Map([...meals, ...queue(store, plan)].map((d) => [d.recipe || titleOf(store, d), d]));
  const counts = new Map<string, number>();
  for (const d of dishes.values()) for (const k of kinds(d.recipe ?? "", titleOf(store, d))) counts.set(k, (counts.get(k) ?? 0) + 1);
  return { counts, total: dishes.size };
}

function namesByRecipe(store: Store): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { recipe, name, heading } of ingredientsByUse(store)) {
    if (!recipe || heading || !name) continue;
    const names = out.get(recipe);
    if (names) names.push(name);
    else out.set(recipe, [name]);
  }
  return out;
}

function tagsByRecipe(store: Store): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { recipe, name } of store.all("recipeTag")) if (recipe) out.set(recipe, [...(out.get(recipe) ?? []), name]);
  return out;
}

/** From -1 to 1 for each tag that the user has given enough answers about. */
function likingByTag(answers: Map<string, Row<"swipe">>, tags: Map<string, string[]>): Map<string, number> {
  const counts = new Map<string, { yes: number; no: number }>();
  for (const [recipe, { yes, no }] of answers) {
    for (const key of new Set((tags.get(recipe) ?? []).map(tagKey))) {
      const c = counts.get(key) ?? { yes: 0, no: 0 };
      counts.set(key, { yes: c.yes + (yes ?? 0), no: c.no + (no ?? 0) });
    }
  }
  // Counting one more of each keeps a few answers from meaning too much.
  return new Map([...counts].filter(([, { yes, no }]) => yes + no >= 3).map(([key, { yes, no }]) => [key, (yes - no) / (yes + no + 2)]));
}

function offersByRecipe(store: Store, isOnOffer: (name: string) => boolean): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const has = stockOf(store);
  for (const { recipe, name, heading, skip } of applyRules(store, ingredientsByUse(store))) {
    // An offer on flour is no reason to bake: people needn't buy it.
    if (!recipe || heading || skip || !name || has(name) || !isOnOffer(name)) continue;
    const names = out.get(recipe) ?? [];
    if (!names.includes(name)) out.set(recipe, [...names, name]);
  }
  return out;
}

/** A recipe comes back a week after a no, after two weeks the second time, and so on up to eight. */
function isResting({ passes, at }: Row<"swipe">, now: number): boolean {
  return !!passes && at !== null && now < at + 7 * DAY * Math.min(passes, 8);
}

/** Saves the user's answer. A yes puts the recipe in the queue. Returns a function that takes it back. */
export function answer(store: Store, plan: string, recipe: Row<"recipe">, yes: boolean, now = Date.now()): () => void {
  const id = swipeId(plan, store.userId, recipe.id);
  const before = store.get("swipe", id);
  const wasQueued = isQueued(store, plan, recipe.id);
  store.batch(() => {
    store.put("swipe", id, plan, {
      recipe: recipe.id,
      user: store.userId,
      yes: (before?.yes ?? 0) + (yes ? 1 : 0),
      no: (before?.no ?? 0) + (yes ? 0 : 1),
      passes: yes ? 0 : (before?.passes ?? 0) + 1,
      at: now,
    });
    if (yes) enqueue(store, plan, recipe);
  });
  return () =>
    store.batch(() => {
      const saved = store.get("swipe", id);
      if (before) store.update(before, { yes: before.yes, no: before.no, passes: before.passes, at: before.at });
      else if (saved) store.remove(saved);
      if (yes && !wasQueued) dequeue(store, plan, recipe.id);
    });
}

const passedOn = (store: Store, plan: string) => store.all("swipe", plan).filter((s) => s.user === store.userId && s.passes);

/** Whether there's anything that starting over would change. */
export const canStartOver = (store: Store, plan: string): boolean => passedOn(store, plan).length > 0;

/**
 * Forgets what the user passed on, so that all of it is suggested again. What
 * their answers say about tags stays. Returns a function that takes it back.
 */
export function startOver(store: Store, plan: string): () => void {
  const before = passedOn(store, plan);
  store.batch(() => before.forEach((s) => store.update(s, { passes: 0 })));
  return () =>
    store.batch(() => {
      for (const s of before) {
        const current = store.get("swipe", s.id);
        // The same person may have answered again on another device.
        if (current && current.passes === 0 && current.at === s.at && current.yes === s.yes && current.no === s.no) {
          store.update(current, { passes: s.passes });
        }
      }
    });
}
