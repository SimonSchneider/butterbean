// Takes households, lists, recipe books and meal plans to another Butterbean,
// in one file. Both ends work on the device: the import is made of ordinary
// edits, which sync like any other.
//
// What's imported is a copy with ids of its own, so it can't get mixed up with
// what's there, and a file can never change anything that exists.
import { aisleId, hashedNames, itemRecipeId, productShopId } from "./lists.ts";
import type { Photos } from "./photos/photos.ts";
import { queuedId, swipeId } from "./plan.ts";
import { defaults, type RootTypeName, type TypeName, type Types } from "./schema.gen.ts";
import { leftOutId } from "./suggest.ts";
import type { Fields } from "./sync/protocol.ts";
import type { Row, Store } from "./sync/store.ts";

/** An entity in a file. Fields with their default value are left out. */
export interface Saved {
  id: string;
  type: TypeName;
  scope: string;
  fields: Fields;
}

interface Contents {
  /** Whose ratings and answers become those of whoever imports the file. */
  user: string;
  entities: Saved[];
  /** By what's shared: the household that uses it. */
  households: Record<string, string>;
  /** In the order in which their data follows. */
  photos: { id: string; type: string; size: number }[];
}

export interface ExportFile extends Omit<Contents, "photos"> {
  photos: { id: string; data: Blob }[];
}

// A file is a line with the length of the JSON, then the JSON, and then the
// photos one after the other. So nobody has to have all photos in memory.
const MAGIC = "Butterbean export 1 ";
const ID = /^[A-Za-z0-9_-]{8,64}$/;

const rootTypes: readonly RootTypeName[] = ["household", "list", "book", "plan", "tastes"];
export const isRoot = (e: Pick<Saved, "id" | "scope">) => e.id === e.scope;

/** Everything the user can take along, households first. */
export function transferable(store: Store): Row<RootTypeName>[] {
  return rootTypes.flatMap((type) =>
    (store.all(type) as Row<RootTypeName>[])
      .filter((r) => type !== "tastes" || store.all("ingredientRule", r.id).length + store.all("atHome", r.id).length + store.all("homeSkip", r.id).length + store.all("ingredientCategory", r.id).length > 0)
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
  );
}

/** Makes a file of the given roots. Says how many photos couldn't be had, as when offline. */
export async function exportFile(store: Store, photos: Pick<Photos, "read">, roots: string[]): Promise<{ file: Blob; missing: number }> {
  const chosen = new Set(roots);
  const entities: Saved[] = [];
  for (const type of Object.keys(defaults) as TypeName[]) {
    for (const { id, type: _, scope, ...all } of store.all(type)) {
      if (!chosen.has(scope)) continue;
      const usual = defaults[type] as unknown as Fields;
      const fields = Object.fromEntries(Object.entries(all as unknown as Fields).filter(([name, value]) => name in usual && value !== usual[name]));
      // What others answered in swipe mode only matters to them.
      if (type === "swipe" && fields["user"] !== store.userId) continue;
      entities.push({ id, type, scope, fields });
    }
  }
  const households: Record<string, string> = {};
  for (const id of roots) {
    const household = store.scope(id)?.households.find((h) => chosen.has(h));
    if (household) households[id] = household;
  }
  const wanted = new Set(entities.flatMap((e) => (e.type === "recipe" && e.fields["photo"] ? [String(e.fields["photo"])] : [])));
  const found: { id: string; data: Blob }[] = [];
  for (const id of wanted) {
    const data = await photos.read(id);
    if (data) found.push({ id, data });
  }
  const contents: Contents = {
    user: store.userId,
    entities,
    households,
    photos: found.map(({ id, data }) => ({ id, type: data.type, size: data.size })),
  };
  const json = new Blob([JSON.stringify(contents)]);
  const file = new Blob([`${MAGIC}${json.size}\n`, json, ...found.map((p) => p.data)], { type: "application/octet-stream" });
  return { file, missing: wanted.size - found.length };
}

export class NotAnExport extends Error {}

/** Reads a file, which may come from anywhere, or from another version of the app. */
export async function readExport(file: Blob): Promise<ExportFile> {
  const [line] = (await file.slice(0, 64).text()).split("\n");
  const length = line?.startsWith(MAGIC) ? Number(line.slice(MAGIC.length)) : NaN;
  if (!line || !Number.isSafeInteger(length)) throw new NotAnExport("this isn't an export");
  let at = line.length + 1;
  try {
    const contents = JSON.parse(await file.slice(at, (at += length)).text()) as Contents;
    const entities = contents.entities.flatMap(({ id, type, scope, fields }): Saved[] => {
      if (!ID.test(id) || !ID.test(scope)) throw new NotAnExport("an id is wrong");
      // The server turns down edits with anything it doesn't know.
      if (!Object.hasOwn(defaults, type) || (rootTypes as string[]).includes(type) !== (id === scope)) return [];
      return [{ id, type, scope, fields: Object.fromEntries(Object.entries(fields).filter(([name]) => Object.hasOwn(defaults[type], name))) }];
    });
    const photos = contents.photos.map(({ id, type, size }) => {
      if (!ID.test(id) || !Number.isSafeInteger(size) || size < 0) throw new NotAnExport("a photo is wrong");
      return { id, data: file.slice(at, (at += size), type) };
    });
    if (at !== file.size) throw new NotAnExport("the file isn't complete");
    return { user: String(contents.user), entities, households: { ...contents.households }, photos };
  } catch (err) {
    throw err instanceof NotAnExport ? err : new NotAnExport("the file is damaged", { cause: err });
  }
}

/**
 * Adds a file's contents to what the user has.
 *
 * @param roots which of its roots to take
 * @param into existing households to use instead of the file's, by the latter's id
 * @returns the new ids, by the old ones
 */
export async function importFile(
  store: Store,
  photos: Pick<Photos, "restore">,
  file: ExportFile,
  roots: string[],
  into: Record<string, string> = {},
): Promise<Map<string, string>> {
  const chosen = new Set(roots);
  const entities = file.entities.filter((e) => chosen.has(e.scope));
  const used = new Set(entities.filter((e) => e.type === "recipe").map((e) => e.fields["photo"]));
  // The photos first: if there's no room for them, nothing else happens either.
  await photos.restore(file.photos.filter((p) => used.has(p.id)));
  return store.batch(() => {
    const ids = new Map<string, string>();
    const found = entities.filter(isRoot);
    // One place for personal rules is enough.
    let tastes = store.all("tastes").sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id;
    // Households come first, as the others are shared with them.
    for (const { id, type, fields } of [...found.filter((r) => r.type === "household"), ...found.filter((r) => r.type !== "household")]) {
      const known = type === "household" ? into[id] : type === "tastes" ? tastes : undefined;
      const household = ids.get(file.households[id] ?? "");
      const made = known || store.createRoot(type as RootTypeName, fields as Partial<Types["list"]>, household);
      ids.set(id, made);
      if (type === "tastes") tastes = made;
    }
    const rest = entities.filter((e) => !isRoot(e) && ids.has(e.scope));
    const user = (id: unknown) => (id === file.user ? store.userId : String(id));
    const rename = renamer(rest, ids, user);
    for (const e of rest) {
      const id = rename.id(e);
      const scope = ids.get(e.scope)!;
      // In a household that was there already, its own rules and staples stay.
      if (!id || store.get(e.type, id)) continue;
      store.put(e.type as "step", id, scope, rename.fields(e) as Partial<Types["step"]>);
    }
    return ids;
  });
}

/** Gives entities new ids, in the same way as whatever made them, and has references follow. */
function renamer(entities: Saved[], ids: Map<string, string>, user: (id: unknown) => string) {
  // Ids that follow from others' ids, by what the entity says. All others are
  // either random or start with the scope's id.
  const names = hashedNames(entities.filter((e) => e.type === "product" || e.type === "listItem").map((e) => [e.scope, String(e.fields["name"] ?? "")]));
  const derived: Partial<Record<TypeName, (scope: string, f: Fields, old: Fields) => string | undefined>> = {
    rating: (_, f) => `${f["recipe"]}-${f["user"]}`,
    queued: (plan, f) => queuedId(plan, String(f["recipe"])),
    swipe: (plan, f) => swipeId(plan, String(f["user"]), String(f["recipe"])),
    leftOut: (plan, f) => leftOutId(plan, f["book"] ? { book: String(f["book"]) } : { tag: String(f["tag"]) }),
    itemRecipe: (list, f) => itemRecipeId(list, String(f["item"]), String(f["recipe"])),
    aisle: (list, f) => aisleId(list, String(f["shop"]), String(f["category"])),
    productShop: (list, f, old) => {
      const name = names.get(String(old["product"]));
      return name === undefined ? undefined : productShopId(list, name, String(f["shop"]));
    },
  };
  for (const { id, type, scope } of entities) {
    if (!derived[type]) ids.set(id, id.startsWith(`${scope}-`) ? ids.get(scope)! + id.slice(scope.length) : crypto.randomUUID());
  }
  const reference = (scope: string, id: string) => ids.get(id) ?? (id.startsWith(`${scope}-`) ? ids.get(scope)! + id.slice(scope.length) : id);
  const fields = ({ type, scope, fields }: Saved): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, value]) => {
        if (name === "user") return [name, user(value)];
        // Only references are text without being "" by default. One to a
        // built-in category is to an entity that needn't exist.
        const isReference = typeof value === "string" && (defaults[type] as unknown as Fields)[name] === null;
        return [name, isReference ? reference(scope, value) : value];
      }),
    );
  return {
    fields,
    id: (e: Saved) => (derived[e.type] ? derived[e.type]!(ids.get(e.scope)!, fields(e), e.fields) : ids.get(e.id)),
  };
}
