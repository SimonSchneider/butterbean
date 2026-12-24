// Reads the file that scripts/anylist-export.sh saves: AnyList's own answer
// with everything in an account, in the protobuf format. The field numbers
// come from https://github.com/codetheweb/anylist.
import { addItem, addShop, chooseShops, hash, sameName } from "../lists.ts";
import type { PhotoImport } from "../photos/storage.ts";
import { isDay, plans, type Slot } from "../plan.ts";
import { maxLength } from "../schema.gen.ts";
import type { Store } from "../sync/store.ts";
import { parseServings } from "./ingredient.ts";
import { plainText } from "./html.ts";
import type { Line } from "./lines.ts";
import { createRecipe, rate, webAddress, type RecipeContent } from "./recipes.ts";

export interface AnyListRecipe extends RecipeContent {
  stars: number;
  /** Where its photo may be, the best first. */
  photos: string[];
}

export interface AnyListItem {
  name: string;
  quantity: string;
  note: string;
  shops: string[];
}

export interface AnyListList {
  name: string;
  shops: string[];
  /** Only what's left to buy. AnyList keeps everything that was ever crossed off. */
  items: AnyListItem[];
}

export interface AnyListMeal {
  id: string;
  date: string;
  slot: Slot;
  title: string;
  note: string;
  /** The importId of its recipe, or "". */
  recipe: string;
  /** How much of the recipe to make. */
  factor: number;
}

export interface AnyListData {
  recipes: AnyListRecipe[];
  collections: number;
  lists: AnyListList[];
  meals: AnyListMeal[];
}

/** A protobuf message. It doesn't say what its fields mean, only their numbers. */
class Message {
  private readonly fields = new Map<number, (number | Uint8Array)[]>();

  constructor(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const varint = () => {
      let n = 0;
      for (let shift = 1; ; shift *= 128) {
        const byte = view.getUint8(at++); // throws at the end
        n += (byte & 127) * shift;
        if (byte < 128) return n;
      }
    };
    while (at < bytes.length) {
      const key = varint();
      const field = Math.floor(key / 8);
      let value: number | Uint8Array;
      switch (key % 8) {
        case 0:
          value = varint();
          break;
        case 1:
          value = view.getFloat64(at, true);
          at += 8;
          break;
        case 2: {
          const length = varint();
          if (at + length > bytes.length) throw new RangeError("cut off");
          value = bytes.subarray(at, at + length);
          at += length;
          break;
        }
        case 5:
          value = view.getFloat32(at, true);
          at += 4;
          break;
        default:
          throw new RangeError("not protobuf");
      }
      const values = this.fields.get(field);
      if (values) values.push(value);
      else this.fields.set(field, [value]);
    }
  }

  number(field: number): number {
    const value = this.fields.get(field)?.at(-1);
    return typeof value === "number" ? value : 0;
  }

  strings(field: number): string[] {
    return this.bytes(field).map((b) => new TextDecoder().decode(b).trim());
  }

  string(field: number): string {
    return this.strings(field).at(-1) ?? "";
  }

  /** Strings that people read. Recipes that AnyList got from websites can have HTML in them. */
  texts(field: number): string[] {
    return this.strings(field).map((s) => plainText(s).trim());
  }

  text(field: number): string {
    return this.texts(field).at(-1) ?? "";
  }

  messages(field: number): Message[] {
    return this.bytes(field).map((b) => new Message(b));
  }

  private bytes(field: number): Uint8Array[] {
    return (this.fields.get(field) ?? []).filter((v) => typeof v !== "number");
  }
}

/** Throws if this isn't an AnyList export. */
export function readAnyList(file: Uint8Array): AnyListData {
  const account = new Message(file);
  const lists = account.messages(1);
  const recipeData = account.messages(3);
  if (lists.length + recipeData.length === 0) throw new Error("no AnyList data");

  const tags = new Map<string, string[]>();
  const collections = recipeData.flatMap((d) => d.messages(5));
  for (const c of collections) {
    for (const id of c.strings(4)) tags.set(id, [...(tags.get(id) ?? []), c.text(3)]);
  }
  const recipes = recipeData.flatMap((d) => d.messages(3)).map((r) => toRecipe(r, tags.get(r.string(1)) ?? []));
  return {
    recipes,
    collections: collections.length,
    lists: lists.flatMap(toLists),
    meals: account.messages(4).flatMap((c) => toMeals(c, recipes)),
  };
}

function toRecipe(r: Message, tags: string[]): AnyListRecipe {
  const minutes = (seconds: number) => (seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null);
  const created = r.number(16) || r.number(2);
  return {
    fields: {
      title: r.text(3) || "Untitled",
      notes: r.text(5),
      sourceName: r.text(6),
      sourceUrl: r.string(7),
      photoUrl: r.strings(13)[0] ?? "",
      nutrition: r.text(17),
      cookMinutes: minutes(r.number(18)),
      prepMinutes: minutes(r.number(19)),
      ...parseServings(r.text(20)),
      importId: `anylist:${r.string(1)}`,
      ...(created > 0 && { createdAt: Math.round(created * 1000) }),
    },
    ingredients: r.messages(8).map(toIngredient).filter((l) => l.text),
    steps: r.texts(9).flatMap(toSteps),
    tags,
    // AnyList's own copy, and where it was imported from.
    photos: [
      ...r.strings(11).filter((id) => /^[\w-]+$/.test(id)).map((id) => `https://photos.anylist.com/${id}.jpg`),
      ...r.strings(13).filter((url) => webAddress(url)),
    ],
    stars: Math.min(5, Math.max(0, Math.round(r.number(15)))),
  };
}

function toIngredient(i: Message): Line {
  const [raw, name, quantity, note] = [i.text(1), i.text(2), i.text(3), i.text(4)];
  const text = raw || [quantity, name].filter(Boolean).join(" ") + (note && `, ${note}`);
  // Headings are marked, or start with # in older recipes.
  const heading = i.number(7) !== 0 || text.startsWith("#");
  return { text: (heading ? text.replace(/^#+\s*/, "").replace(/:$/, "") : text).replace(/\s+/g, " "), heading };
}

function toSteps(step: string): Line[] {
  const heading = /^#+\s*(.*)$/.exec(step);
  if (heading) return heading[1] ? [{ text: heading[1], heading: true }] : [];
  // One of our steps is one line.
  return step
    .split(/\s*\n\s*/)
    .filter(Boolean)
    .map((text) => ({ text, heading: false }));
}

function toLists(response: Message): AnyListList[] {
  const shopName = new Map(response.messages(6).flatMap((l) => l.messages(9)).map((s) => [s.string(1), s.text(4)]));
  const shopsOf = new Map(response.messages(6).map((l) => [l.string(1), l.messages(9).sort((a, b) => a.number(5) - b.number(5))]));
  return response.messages(1).map((list) => ({
    name: list.text(3) || "Untitled",
    shops: (shopsOf.get(list.string(1)) ?? []).map((s) => s.text(4)).filter(Boolean),
    items: list
      .messages(4)
      .filter((i) => i.number(6) === 0 && i.text(4))
      .map((i) => {
        const q = i.messages(21)[0];
        return {
          name: i.text(4),
          quantity: q ? q.text(3) || [q.text(1), q.text(2)].filter(Boolean).join(" ") : i.text(18),
          note: i.text(5),
          shops: i.strings(16).flatMap((id) => shopName.get(id) || []),
        };
      }),
  }));
}

const slotNames: Record<string, Slot> = {
  ...{ breakfast: "breakfast", brunch: "breakfast", lunch: "lunch", dinner: "dinner", supper: "dinner", snack: "snack", snacks: "snack", dessert: "snack" },
  ...{ frukost: "breakfast", middag: "dinner", kvällsmat: "dinner", mellanmål: "snack", fika: "snack", efterrätt: "snack" },
};

function toMeals(calendar: Message, recipes: AnyListRecipe[]): AnyListMeal[] {
  const labels = new Map(calendar.messages(6).map((l) => [l.string(1), l.text(5)]));
  const titles = new Map(recipes.map((r) => [r.fields.importId!, r.fields.title!]));
  return calendar
    .messages(4)
    .map((e) => ({ e, date: e.string(4).slice(0, 10), order: e.number(9) }))
    .sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1))
    .flatMap(({ e, date }) => {
      const known = `anylist:${e.string(7)}`;
      const name = titles.get(known) ?? e.text(5);
      // Leftovers aren't cooked again, so they don't refer to the recipe.
      const leftovers = e.number(17) !== 0;
      const label = labels.get(e.string(8)) ?? "";
      const slot = slotNames[sameName(label)];
      const note = [slot ? "" : label, e.text(6), ...e.messages(15).map((i) => i.text(2))].filter(Boolean).join(", ");
      const title = name && leftovers ? `${name} (leftovers)` : name || note;
      if (!title || !isDay(date)) return [];
      return [
        {
          id: e.string(1),
          date,
          slot: slot ?? "",
          title: title.slice(0, maxLength.meal.title),
          note: name ? note.slice(0, maxLength.meal.note) : "",
          recipe: titles.has(known) && !leftovers ? known : "",
          factor: e.number(10) || 1,
        },
      ];
    });
}

/** The recipes that weren't imported before, into any book the user can see. */
export function newRecipes(store: Store, recipes: AnyListRecipe[]): AnyListRecipe[] {
  const known = new Set(store.all("recipe").map((r) => r.importId));
  return recipes.filter((r) => !known.has(r.fields.importId!));
}

/** The lists that have something to buy and don't share a name with one here. */
export function newLists(store: Store, lists: AnyListList[]): AnyListList[] {
  const known = new Set(store.all("list").map((l) => sameName(l.name)));
  return lists.filter((l) => l.items.length > 0 && !known.has(sameName(l.name)));
}

/** Returns the photos that are still to be fetched. */
export function importRecipes(store: Store, book: string, user: string, recipes: AnyListRecipe[]): PhotoImport[] {
  return store.batch(() =>
    recipes.map((r) => {
      const recipe = createRecipe(store, book, r);
      if (r.stars > 0) rate(store, { id: recipe, scope: book }, user, r.stars);
      return { recipe, urls: r.photos };
    }),
  );
}

const mealId = (plan: string, meal: AnyListMeal) => `${plan}-m-${hash(meal.id)}`;

/** The meals that weren't imported before, into any plan the user can see. */
export function newMeals(store: Store, meals: AnyListMeal[]): AnyListMeal[] {
  const known = plans(store);
  return meals.filter((m) => !known.some((p) => store.get("meal", mealId(p.id, m))));
}

/** Import the recipes first, for the meals to refer to them. */
export function importMeals(store: Store, plan: string, meals: AnyListMeal[]): void {
  const recipes = new Map(store.all("recipe").map((r) => [r.importId, r]));
  const now = Date.now();
  store.batch(() => {
    meals.forEach((m, i) => {
      const recipe = m.recipe ? recipes.get(m.recipe) : undefined;
      store.put("meal", mealId(plan, m), plan, {
        date: m.date,
        slot: m.slot,
        title: recipe?.title ?? m.title,
        note: m.note,
        createdAt: now + i, // keeps their order within a day
        ...(recipe && { recipe: recipe.id }),
        ...(recipe && m.factor !== 1 && { servings: Math.round(m.factor * (recipe.servings || 1) * 100) / 100 }),
      });
    });
  });
}

export function importList(store: Store, list: AnyListList, household?: string): void {
  const id = store.createRoot("list", { name: list.name.slice(0, 100) }, household);
  const shops = new Map(list.shops.map((name) => [name, addShop(store, id, name.slice(0, 100))]));
  for (const item of list.items) {
    addItem(store, id, item);
    if (item.shops.length > 0) chooseShops(store, id, item.name, item.shops.flatMap((s) => shops.get(s) ?? []));
  }
}
