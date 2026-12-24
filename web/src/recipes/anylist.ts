// Reads the file that scripts/anylist-export.sh saves: AnyList's own answer
// with everything in an account, in the protobuf format. The field numbers
// come from https://github.com/codetheweb/anylist.
import { addItem, addShop, chooseShops, sameName } from "../lists.ts";
import type { PhotoImport } from "../photos/storage.ts";
import type { Store } from "../sync/store.ts";
import { parseServings } from "./ingredient.ts";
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

export interface AnyListData {
  recipes: AnyListRecipe[];
  collections: number;
  lists: AnyListList[];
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
    for (const id of c.strings(4)) tags.set(id, [...(tags.get(id) ?? []), c.string(3)]);
  }
  return {
    recipes: recipeData.flatMap((d) => d.messages(3)).map((r) => toRecipe(r, tags.get(r.string(1)) ?? [])),
    collections: collections.length,
    lists: lists.flatMap(toLists),
  };
}

function toRecipe(r: Message, tags: string[]): AnyListRecipe {
  const minutes = (seconds: number) => (seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : null);
  const created = r.number(16) || r.number(2);
  return {
    fields: {
      title: r.string(3) || "Untitled",
      notes: r.string(5),
      sourceName: r.string(6),
      sourceUrl: r.string(7),
      photoUrl: r.strings(13)[0] ?? "",
      nutrition: r.string(17),
      cookMinutes: minutes(r.number(18)),
      prepMinutes: minutes(r.number(19)),
      ...parseServings(r.string(20)),
      importId: `anylist:${r.string(1)}`,
      ...(created > 0 && { createdAt: Math.round(created * 1000) }),
    },
    ingredients: r.messages(8).map(toIngredient).filter((l) => l.text),
    steps: r.strings(9).flatMap(toSteps),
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
  const [raw, name, quantity, note] = [i.string(1), i.string(2), i.string(3), i.string(4)];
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
  const shopName = new Map(response.messages(6).flatMap((l) => l.messages(9)).map((s) => [s.string(1), s.string(4)]));
  const shopsOf = new Map(response.messages(6).map((l) => [l.string(1), l.messages(9).sort((a, b) => a.number(5) - b.number(5))]));
  return response.messages(1).map((list) => ({
    name: list.string(3) || "Untitled",
    shops: (shopsOf.get(list.string(1)) ?? []).map((s) => s.string(4)).filter(Boolean),
    items: list
      .messages(4)
      .filter((i) => i.number(6) === 0 && i.string(4))
      .map((i) => {
        const q = i.messages(21)[0];
        return {
          name: i.string(4),
          quantity: q ? q.string(3) || [q.string(1), q.string(2)].filter(Boolean).join(" ") : i.string(18),
          note: i.string(5),
          shops: i.strings(16).flatMap((id) => shopName.get(id) || []),
        };
      }),
  }));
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

export function importList(store: Store, list: AnyListList, household?: string): void {
  const id = store.createRoot("list", { name: list.name.slice(0, 100) }, household);
  const shops = new Map(list.shops.map((name) => [name, addShop(store, id, name.slice(0, 100))]));
  for (const item of list.items) {
    addItem(store, id, item);
    if (item.shops.length > 0) chooseShops(store, id, item.name, item.shops.flatMap((s) => shops.get(s) ?? []));
  }
}
