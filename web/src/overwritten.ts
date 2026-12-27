// What someone wrote and someone else overwrote without having seen it. The
// server notes it when two edits can't be combined, and people choose.
import { partOf, type TypeName } from "./schema.gen.ts";
import { ingredientFields } from "./recipes/recipes.ts";
import type { Fields, Json } from "./sync/protocol.ts";
import type { Row, Store } from "./sync/store.ts";

/** After this long, people have settled for what's there. */
const SHOWN_FOR = 30 * 24 * 60 * 60 * 1000;

export interface Choice {
  row: Row<"overwritten">;
  /** What it's about, such as "Servings", or nothing for a line that speaks for itself. */
  label: string;
  /** What's there now, or undefined if the line was deleted. */
  now: string | undefined;
  other: string;
}

const labels: Record<string, string> = {
  "recipe.title": "Name",
  "recipe.servings": "Servings",
  "recipe.servingsUnit": "What it makes",
  "recipe.prepMinutes": "Minutes to prepare",
  "recipe.cookMinutes": "Minutes to cook",
  "recipe.notes": "Notes",
  "listItem.name": "Name",
  "listItem.quantity": "Quantity",
  "listItem.note": "Note",
  "meal.title": "What",
  "meal.servings": "Servings",
  "meal.note": "Note",
  "ingredient.preparation": "Preparation",
};

/** The field that says which one it is, among others of the same kind. */
const titles: Record<string, string> = { listItem: "name", meal: "title", ingredient: "text" };

const current = (store: Store, { kind, entity }: Row<"overwritten">) => (entity ? store.get(kind as TypeName, entity) : undefined);
const valueOf = (row: Row<TypeName>, field: string) => String((row as unknown as Fields)[field] ?? "");

/** What there is to choose in a scope, or about one thing in it, the latest first. */
export function choices(store: Store, scope: string, about?: string, at = Date.now()): Choice[] {
  return store
    .all("overwritten", scope)
    .filter((o) => (!about || o.about === about) && at - (o.at ?? 0) < SHOWN_FOR)
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.id < b.id ? -1 : 1))
    .flatMap((row): Choice[] => {
      const there = current(store, row);
      // An item or meal that's gone was dealt with. A line of a recipe may be missed.
      if (!there && !partOf[row.kind]) return [];
      const now = there && valueOf(there, row.field);
      if (now === row.value) return [];
      const label = labels[`${row.kind}.${row.field}`] ?? "";
      // Which one it is, for a field that doesn't say so itself.
      const title = titles[row.kind];
      const name = there && title && title !== row.field ? valueOf(there, title) : "";
      return [{ row, label: [name, label].filter(Boolean).join(" · "), now, other: row.value }];
    });
}

/** Leaves things as they are. */
export function dismiss(store: Store, { row }: Choice): void {
  store.remove(row);
}

/** Uses the other version instead. Returns what undoes it. */
export function useOther(store: Store, { row }: Choice): () => void {
  const { kind, entity, field, value, scope } = row;
  const there = current(store, row);
  const write = (text: string) => {
    if (kind === "ingredient" && field === "text") {
      const { preparation: _, heading: _h, ...fields } = ingredientFields({ text, heading: there !== undefined && valueOf(there, "heading") === "true" });
      return fields as Fields;
    }
    const number = ["servings", "prepMinutes", "cookMinutes"].includes(field);
    return { [field]: number ? (text === "" ? null : Number(text)) : text } as Record<string, Json>;
  };
  store.batch(() => {
    if (there) store.update(there, write(value));
    else store.put(kind as "step", entity!, scope, write(value));
    store.remove(row);
  });
  return () =>
    store.batch(() => {
      const changed = current(store, row);
      if (changed) {
        if (there) store.update(changed, write(valueOf(there, field)));
        else store.remove(changed);
      }
      store.restore(row);
    });
}
