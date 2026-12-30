import { useState } from "preact/hooks";
import { openPlan, today } from "../plan.ts";
import type { RootTypeName, TypeName } from "../schema.gen.ts";
import type { Row, Store } from "../sync/store.ts";
import { exportFile, importFile, isHere, isRoot, NotAnExport, previewReplacement, readExport, ReplacementChanged, transferable, type ExportFile, type Replacement } from "../transfer.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Backups } from "./Backups.tsx";
import { navigate } from "../ui/router.tsx";
import { count, Screen, Sheet } from "../ui/widgets.tsx";

/** Takes everything to another Butterbean, by way of a file. */
export function Move() {
  return (
    <Screen title="Export and import" back="/account">
      <Export />
      <Import />
      <Backups />
    </Screen>
  );
}

const kinds: Record<RootTypeName, string> = { household: "Household", list: "Shopping list", book: "Recipe book", plan: "Meal plan", tastes: "My ingredients at home, skipped, replaced and sorted" };

interface Thing {
  id: string;
  type: RootTypeName;
  name: string;
  /** Says more about it than its kind. */
  hint?: string | undefined;
}

/** Things to take along or leave, all of them taken at first. */
function Things(props: { label: string; things: Thing[]; left: string[]; onChange: (left: string[]) => void }) {
  return (
    <ul class="rows" aria-label={props.label}>
      {props.things.map(({ id, type, name, hint }) => (
        <li key={id}>
          <label class="switch">
            <span>
              {name || "Untitled"}
              <small>{[kinds[type], hint].filter(Boolean).join(" · ")}</small>
            </span>
            <input
              type="checkbox"
              checked={!props.left.includes(id)}
              onChange={(e) => props.onChange(e.currentTarget.checked ? props.left.filter((l) => l !== id) : [...props.left, id])}
            />
          </label>
        </li>
      ))}
    </ul>
  );
}

function Export() {
  const store = useStore();
  const { photos, status, toast } = useApp();
  const [left, setLeft] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const things = transferable(store).map(({ id, type, name }): Thing => ({ id, type, name, hint: usedBy(store, id) }));
  const wanted = things.filter((t) => !left.includes(t.id)).map((t) => t.id);
  const save = async () => {
    setBusy(true);
    try {
      const { file, missing } = await exportFile(store, photos, wanted);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = `butterbean-${today()}.butterbean`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      toast({ text: missing > 0 ? `Exported without ${count(missing, "photo")} that couldn’t be loaded` : "Exported" });
    } catch (err) {
      console.error(err);
      toast({ text: "The export didn’t work. Is there enough space on this device?" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h2>Export</h2>
      {things.length === 0 ? (
        <p class="hint">There’s nothing to export yet.</p>
      ) : (
        <>
          <p>Makes one file with everything in these, photos included. Nothing changes here.</p>
          <Things label="What to export" things={things} left={left} onChange={setLeft} />
          {(status === "offline" || status === "signedOut") && <p class="hint">Without a connection, the file has what’s on this device.</p>}
          <button type="button" class="primary wide" disabled={busy || wanted.length === 0 || status === "syncing"} onClick={() => void save()}>
            {busy ? "Exporting…" : "Export"}
          </button>
        </>
      )}
    </>
  );
}

function usedBy(store: Store, id: string): string | undefined {
  return store.scope(id)?.households.map((h) => store.get("household", h)?.name).filter(Boolean).join(", ");
}

function Import() {
  const [file, setFile] = useState<ExportFile>();
  const [error, setError] = useState<string>();
  const read = async (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(undefined);
    setError(undefined);
    try {
      setFile(await readExport(chosen));
    } catch (err) {
      if (!(err instanceof NotAnExport)) console.error(err);
      setError("That file isn’t a complete export from Butterbean.");
    }
  };
  return (
    <>
      <h2>Import</h2>
      <p>Adds what’s in an export to your account here, or replaces what it was exported from. You can choose what to take before anything happens.</p>
      <label class="field">
        <span>A file from Butterbean</span>
        <input type="file" class="file" onChange={(e) => void read(e.currentTarget.files?.[0])} />
      </label>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {file && <Choose file={file} />}
    </>
  );
}

type Review = Replacement & { updated?: boolean };

function Choose({ file }: { file: ExportFile }) {
  const store = useStore();
  const { photos, status, toast } = useApp();
  const [left, setLeft] = useState<string[]>([]);
  const [into, setInto] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [wantsReplace, setReplace] = useState(true);
  const [preview, setPreview] = useState<Review>();
  const roots = file.entities.filter(isRoot);
  // Only a file that comes from here can replace anything.
  const here = new Set(roots.filter((r) => isHere(store, r)).map((r) => r.id));
  const mine = store
    .all("household")
    .filter((h) => store.can("editor", h.id))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const replace = wantsReplace && here.size > 0;
  const things = roots.map(({ id, type, fields }): Thing => {
    const name = String(fields["name"] ?? "");
    const recipes = file.entities.filter((e) => e.scope === id && e.type === "recipe").length;
    const known = type !== "household" && type !== "tastes" && (store.all(type as "list")).some((r) => r.name === name);
    return { id, type: type as RootTypeName, name, hint: [recipes > 0 && count(recipes, "recipe"), replace ? (here.has(id) ? "Replaces yours" : "New here") : known && "You already have one with this name"].filter(Boolean).join(" · ") };
  });
  const wanted = things.filter((t) => !left.includes(t.id));
  const replaces = replace && wanted.some((t) => here.has(t.id));
  const households = wanted.filter((t) => t.type === "household" && !(replace && here.has(t.id)));
  // A household with the same name is most likely the same one.
  const target = (h: Thing) => into[h.id] ?? mine.find((m) => m.name === h.name)?.id ?? "";

  if (things.length === 0) return <p class="empty">There’s nothing in this file.</p>;
  const selected = wanted.map((t) => t.id);
  const add = async (reviewed?: Replacement) => {
    setPreview(undefined);
    setBusy(true);
    try {
      const existing = Object.fromEntries(households.map((h) => [h.id, target(h)] as const).filter(([, to]) => to));
      const ids = await importFile(store, photos, file, selected, { into: existing, replace: reviewed });
      const plan = wanted.find((t) => t.type === "plan");
      if (plan) openPlan(ids.get(plan.id)!);
      void photos.sync();
      navigate("/account", { replace: true });
      toast({ text: "Imported. Keep Butterbean open until nothing is waiting here." });
    } catch (err) {
      setBusy(false);
      if (err instanceof ReplacementChanged) {
        setPreview({ ...previewReplacement(store, file, selected), updated: true });
        return;
      }
      console.error(err);
      toast({ text: "The import didn’t work, so nothing changed. Is there enough space on this device?" });
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (replaces) setPreview(previewReplacement(store, file, selected));
        else void add();
      }}
    >
      {here.size > 0 && (
        <>
          <p>This file was exported from what you have here.</p>
          <div class="chips wrap" role="group" aria-label="What to do with what’s here">
            <button type="button" class="chip" aria-pressed={replace} onClick={() => setReplace(true)}>
              Replace it
            </button>
            <button type="button" class="chip" aria-pressed={!replace} onClick={() => setReplace(false)}>
              Add a copy
            </button>
          </div>
        </>
      )}
      <Things label="What to import" things={things} left={left} onChange={setLeft} />
      {mine.length > 0 &&
        households.map((h) => (
          <label key={h.id} class="field">
            <span>Who can use what {h.name} shares</span>
            <select value={target(h)} onChange={(e) => setInto({ ...into, [h.id]: e.currentTarget.value })}>
              {mine.map((m) => (
                <option key={m.id} value={m.id}>
                  Everyone in {m.name}
                </option>
              ))}
              <option value="">A new household, {h.name}</option>
            </select>
          </label>
        ))}
      {replaces && status !== "synced" && status !== "syncing" && <p class="hint">Replacing needs a connection, so that it’s clear what gets replaced.</p>}
      <button type="submit" class="primary wide" disabled={busy || wanted.length === 0 || (replaces && status !== "synced")}>
        {busy ? "Importing…" : replaces ? "Check and replace" : "Import"}
      </button>
      {preview && <ConfirmReplace preview={preview} onClose={() => setPreview(undefined)} onConfirm={() => void add(preview)} />}
    </form>
  );
}

/** Show names for the things people manage, and counts for their parts and settings. */
const nouns: Partial<Record<TypeName, string>> = {
  recipe: "recipe",
  listItem: "shopping list item",
  meal: "planned meal",
  queued: "queued recipe",
  shop: "store",
  ingredientRule: "ingredient rule",
  atHome: "ingredient at home",
  category: "category",
  price: "price",
  product: "product",
  ingredientCategory: "ingredient category choice",
  homeSkip: "suggestion preference",
};

const parts: Partial<Record<TypeName, string>> = {
  ingredient: "ingredient",
  step: "step",
  subrecipe: "subrecipe link",
  recipeTag: "recipe tag",
  rating: "rating",
  itemRecipe: "recipe link",
  itemPart: "shopping list contribution",
  aisle: "aisle setting",
  productShop: "store preference",
  leftOut: "swipe filter",
};

const nameOf = (row: Row<TypeName>): string => ("title" in row ? row.title : "ingredient" in row ? (row.ingredient ?? "") : "name" in row ? row.name : "") || "Untitled";

function ConfirmReplace({ preview, onClose, onConfirm }: { preview: Review; onClose: () => void; onConfirm: () => void }) {
  const { status } = useApp();
  const { removed, changedRecipes, changedOthers } = preview;
  const gone = (Object.entries(nouns) as [TypeName, string][])
    .map(([type, noun]) => ({ noun, names: removed.filter((r) => r.type === type).map(nameOf).sort((a, b) => a.localeCompare(b)) }))
    .filter((g) => g.names.length > 0);
  const other = new Map<string, number>();
  for (const { type } of removed) {
    if (nouns[type]) continue;
    const noun = parts[type] ?? "other record";
    other.set(noun, (other.get(noun) ?? 0) + 1);
  }
  const changes = [changedRecipes > 0 && count(changedRecipes, "recipe"), changedOthers > 0 && count(changedOthers, "other thing")].filter(Boolean).join(" and ");
  return (
    <Sheet title="Replace what’s here?" onClose={onClose}>
      {preview.updated && <p role="alert">Things changed since you checked. Review the updated list before replacing.</p>}
      <p>Everyone who shares this gets what’s in the file. Who it’s shared with stays the same, and so do ratings of recipes that stay.</p>
      {removed.length > 0 ? (
        <>
          <p>Replacing will delete {count(removed.length, "record")}.</p>
          {gone.length > 0 && (
            <ul class="rows" aria-label="What will be deleted">
              {gone.map(({ noun, names }) => (
                <li key={noun}>
                  <span>
                    {noun === "category" && names.length !== 1 ? `${names.length} categories` : count(names.length, noun)}
                    <small>
                      {names.slice(0, 10).join(", ")}
                      {names.length > 10 && ` and ${names.length - 10} more`}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {other.size > 0 && <p>{new Intl.ListFormat("en").format([...other].map(([noun, n]) => count(n, noun)))}.</p>}
        </>
      ) : (
        <p>No removals are needed, so nothing is deleted.</p>
      )}
      {changes && <p>{changes} will change to what the file says. Edits made there since the export are lost.</p>}
      {status !== "synced" && <p role="status">Wait until everything is up to date to replace.</p>}
      <p class="hint">This can’t be undone. To be able to go back, close this and export what’s here first.</p>
      <div class="buttons">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" class="danger" disabled={status !== "synced"} onClick={onConfirm}>
          Replace
        </button>
      </div>
    </Sheet>
  );
}
