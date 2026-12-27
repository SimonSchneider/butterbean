// Takes households, lists, recipe books and meal plans to another Butterbean,
// in one file. Both ends work on the device: the import is made of ordinary
// edits, which sync like any other.
//
// What's imported is a copy with ids of its own, so it can't get mixed up with
// what's there. Only if the user asks for that does it replace what it was
// exported from, which then keeps its ids.
import { aisleId, hashedNames, itemRecipeId, productShopId, remapIngredient } from "./lists.ts";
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
      if (type === "overwritten") continue; // it's about ids that an import changes, and about what's decided soon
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

/** Whether a root of the file is here already, so that the file can replace what's in it. */
export const isHere = (store: Store, root: Pick<Saved, "id" | "type">) => store.get(root.type, root.id) !== undefined && store.can("editor", root.id);

export interface ImportOptions {
  /** Existing households to use instead of the file's, by the latter's id. */
  into?: Record<string, string>;
  /** Only the reviewed roots may be replaced. Without a preview the import is additive. */
  replace?: Replacement;
}

/**
 * Adds a file's contents to what the user has, or replaces what they have.
 *
 * @param roots which of its roots to take
 * @returns the new ids, by the old ones
 */
export async function importFile(
  store: Store,
  photos: Pick<Photos, "restore">,
  file: ExportFile,
  roots: string[],
  { into = {}, replace }: ImportOptions = {},
): Promise<Map<string, string>> {
  const chosen = new Set(roots);
  const entities = file.entities.filter((e) => chosen.has(e.scope));
  if (replace && (replace.file !== file || replace.roots.size !== chosen.size || roots.some((id) => !replace.roots.has(id)))) throw new ReplacementChanged();
  const used = new Set(entities.filter((e) => e.type === "recipe").map((e) => e.fields["photo"]));
  const replacing = replace?.before;
  if (replacing) checkReplacement(store, entities, replacing);
  const version = store.version;
  // The photos first: if there's no room for them, nothing else happens either.
  await photos.restore(file.photos.filter((p) => used.has(p.id)));
  // A live edit may have arrived while saving the photos.
  if (replacing && version !== store.version) checkReplacement(store, entities, replacing);
  return store.batch(() => {
    const ids = new Map<string, string>();
    const merging = new Set<string>();
    const found = entities.filter(isRoot);
    // One place for personal rules is enough.
    let tastes = store.all("tastes").sort((a, b) => (a.id < b.id ? -1 : 1))[0]?.id;
    // Households come first, as the others are shared with them.
    for (const root of [...found.filter((r) => r.type === "household"), ...found.filter((r) => r.type !== "household")]) {
      const { id, type, fields } = root;
      const here = replacing?.has(id) ? id : undefined;
      const known = here ?? (type === "household" ? into[id] : type === "tastes" ? tastes : undefined);
      if (!here && known) merging.add(id);
      const household = ids.get(file.households[id] ?? "");
      const made = known || store.createRoot(type as RootTypeName, fields as Partial<Types["list"]>, household);
      ids.set(id, made);
      if (type === "tastes") tastes = made;
    }
    const rename = renamer(entities, ids, file.user, store.userId);
    for (const e of entities) {
      const scope = ids.get(e.scope);
      if (isRoot(e) || !scope || replacing?.has(e.scope)) continue;
      const id = rename.id(e);
      // In a household that was there already, its own rules and staples stay.
      if (!id || store.get(e.type, id)) continue;
      // A missing rule in an existing household may be a deleted row.
      const fields = { ...(merging.has(e.scope) && defaults[e.type]), ...rename.fields(e) };
      store.put(e.type as "step", id, scope, fields as Partial<Types["step"]>);
    }
    if (!replacing) return ids;
    const { added, changed, removed } = differences(entities, replacing, rename);
    for (const { type, id, scope, fields } of added) store.put(type as "step", id, scope, fields as Partial<Types["step"]>);
    for (const { row, fields } of changed) store.update(row, fields as Partial<Types[TypeName]>);
    for (const row of removed) store.remove(row);
    return ids;
  });
}

interface Differences {
  added: Saved[];
  changed: { row: Row<TypeName>; fields: Fields }[];
  removed: Row<TypeName>[];
}

/** Every reviewed scope includes its root row, keyed by the scope id. */
function replacementRows(store: Store, entities: Saved[]) {
  const scopes = new Set(entities.filter((e) => isRoot(e) && isHere(store, e)).map((e) => e.id));
  const current = new Map<string, Row<TypeName>>();
  for (const type of Object.keys(defaults) as TypeName[]) for (const row of store.all(type)) if (scopes.has(row.scope) && type !== "overwritten") current.set(row.id, row);
  return current;
}

export class ReplacementChanged extends Error {}

function checkReplacement(store: Store, entities: Saved[], before: ReadonlyMap<string, Row<TypeName>>) {
  const current = replacementRows(store, entities);
  if (current.size !== before.size) throw new ReplacementChanged();
  for (const [id, row] of current) {
    const old = before.get(id);
    // Reloading after another tab saved something also recreates unchanged rows.
    if (row !== old && JSON.stringify(row) !== JSON.stringify(old)) throw new ReplacementChanged();
  }
}

function differences(entities: Saved[], current: ReadonlyMap<string, Row<TypeName>>, rename: ReturnType<typeof renamer>): Differences {
  const out: Differences = { added: [], changed: [], removed: [] };
  const kept = new Set<string>();
  for (const e of entities) {
    if (!current.has(e.scope)) continue;
    const id = isRoot(e) ? e.id : (rename.id(e) ?? e.id);
    if (kept.has(id)) continue;
    kept.add(id);
    const row = current.get(id);
    // What people thought of a recipe since the export still goes.
    if (row && isOpinion(row)) continue;
    const fields: Fields = { ...(defaults[e.type] as unknown as Fields), ...rename.fields(e) };
    if (!row) out.added.push({ id, type: e.type, scope: e.scope, fields });
    else if (row.type === e.type) {
      const now = row as unknown as Fields;
      const other = Object.entries(fields).filter(([name, value]) => now[name] !== value);
      if (other.length > 0) out.changed.push({ row, fields: Object.fromEntries(other) });
    }
  }
  for (const row of current.values()) {
    const goes = isOpinion(row) ? row.type === "rating" && !kept.has((row as Row<"rating">).recipe ?? "") : !kept.has(row.id);
    if (goes) out.removed.push(row);
  }
  return out;
}

const isOpinion = ({ type }: Row<TypeName>) => type === "rating" || type === "swipe";

/** What replacing does, for people to check beforehand. */
export interface Replacement {
  readonly file: ExportFile;
  readonly roots: ReadonlySet<string>;
  readonly before: ReadonlyMap<string, Row<TypeName>>;
  /** Rows that aren't in the file. */
  removed: Row<TypeName>[];
  /** How many recipes differ in any way. */
  changedRecipes: number;
  /** How many other things differ. */
  changedOthers: number;
}

export function previewReplacement(store: Store, file: ExportFile, roots: string[]): Replacement {
  const chosen = new Set(roots);
  const entities = file.entities.filter((e) => chosen.has(e.scope));
  const before = replacementRows(store, entities);
  const ids = new Map(entities.filter(isRoot).map((r) => [r.id, before.has(r.id) ? r.id : crypto.randomUUID()] as const));
  const { added, changed, removed } = differences(entities, before, renamer(entities, ids, file.user, store.userId));
  const gone = new Set(removed.map((r) => r.id));
  // A recipe also differs if only its ingredients do.
  const recipes = new Set<unknown>(changed.flatMap(({ row }) => (row.type === "recipe" ? [row.id] : [])));
  const isPart = (type: string) => type === "ingredient" || type === "step" || type === "subrecipe" || type === "recipeTag";
  for (const { type, fields } of added) if (isPart(type)) recipes.add(fields["recipe"]);
  for (const row of [...changed.map((c) => c.row), ...removed]) if (isPart(row.type)) recipes.add((row as Row<"step">).recipe);
  return {
    file,
    roots: chosen,
    before,
    removed,
    changedRecipes: [...recipes].filter((id) => store.get("recipe", String(id)) && !gone.has(String(id))).length,
    changedOthers: changed.filter(({ row }) => row.type !== "recipe" && !isPart(row.type)).length,
  };
}

/**
 * Gives entities new ids, in the same way as whatever made them, and has
 * references follow. In scopes that keep their id, everything else does too.
 */
function renamer(all: Saved[], ids: Map<string, string>, exporter: string, importer: string) {
  const entities = all.filter((e) => !isRoot(e) && ids.has(e.scope));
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
    if (derived[type]) continue;
    ids.set(id, ids.get(scope) === scope ? id : id.startsWith(`${scope}-`) ? ids.get(scope)! + id.slice(scope.length) : crypto.randomUUID());
  }
  const reference = (scope: string, id: string) => ids.get(id) ?? (id.startsWith(`${scope}-`) ? ids.get(scope)! + id.slice(scope.length) : id);
  const fields = ({ type, scope, fields }: Saved): Fields =>
    Object.fromEntries(
      Object.entries(fields).map(([name, value]) => {
        // Within one scope, users are who they were, whoever does the import.
        if (name === "user") return [name, value === exporter && ids.get(scope) !== scope ? importer : value];
        if (type === "itemPart" && name === "ingredient" && typeof value === "string") return [name, remapIngredient(value, ids)];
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
