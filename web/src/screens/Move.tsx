import { useState } from "preact/hooks";
import { openPlan, today } from "../plan.ts";
import type { RootTypeName } from "../schema.gen.ts";
import type { Store } from "../sync/store.ts";
import { exportFile, importFile, isRoot, NotAnExport, readExport, transferable, type ExportFile } from "../transfer.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { count, Screen } from "../ui/widgets.tsx";

/** Takes everything to another Butterbean, by way of a file. */
export function Move() {
  return (
    <Screen title="Export and import" back="/account">
      <Export />
      <Import />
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
      <p>Adds what’s in an export to your account here. You can choose what to take before anything happens.</p>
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

function Choose({ file }: { file: ExportFile }) {
  const store = useStore();
  const { photos, toast } = useApp();
  const [left, setLeft] = useState<string[]>([]);
  const [into, setInto] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const mine = store
    .all("household")
    .filter((h) => store.can("editor", h.id))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const things = file.entities.filter(isRoot).map(({ id, type, fields }): Thing => {
    const name = String(fields["name"] ?? "");
    const recipes = file.entities.filter((e) => e.scope === id && e.type === "recipe").length;
    const known = type !== "household" && type !== "tastes" && (store.all(type as "list")).some((r) => r.name === name);
    return { id, type: type as RootTypeName, name, hint: [recipes > 0 && count(recipes, "recipe"), known && "You already have one with this name"].filter(Boolean).join(" · ") };
  });
  const wanted = things.filter((t) => !left.includes(t.id));
  const households = wanted.filter((t) => t.type === "household");
  // A household with the same name is most likely the same one.
  const target = (h: Thing) => into[h.id] ?? mine.find((m) => m.name === h.name)?.id ?? "";

  if (things.length === 0) return <p class="empty">There’s nothing in this file.</p>;
  const add = async () => {
    setBusy(true);
    try {
      const existing = Object.fromEntries(households.map((h) => [h.id, target(h)] as const).filter(([, to]) => to));
      const ids = await importFile(store, photos, file, wanted.map((t) => t.id), existing);
      const plan = wanted.find((t) => t.type === "plan");
      if (plan) openPlan(ids.get(plan.id)!);
      void photos.sync();
      navigate("/account", { replace: true });
      toast({ text: "Imported. Keep Butterbean open until nothing is waiting here." });
    } catch (err) {
      console.error(err);
      setBusy(false);
      toast({ text: "The import didn’t work, so nothing was added. Is there enough space on this device?" });
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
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
      <button type="submit" class="primary wide" disabled={busy || wanted.length === 0}>
        {busy ? "Importing…" : "Import"}
      </button>
    </form>
  );
}
