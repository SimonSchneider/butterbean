import { useState } from "preact/hooks";
import { maxLength } from "../schema.gen.ts";
import type { Store } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet } from "../ui/widgets.tsx";

export function Lists() {
  const store = useStore();
  const [adding, setAdding] = useState(false);
  const lists = store.all("list").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (
    <Screen
      title="Lists"
      action={
        <button type="button" class="primary" onClick={() => setAdding(true)}>
          <Icon name="plus" /> New list
        </button>
      }
    >
      {lists.length === 0 && <p class="empty">No lists yet. Make one for your next trip to the shop.</p>}
      <ul class="cards">
        {lists.map((list) => {
          const left = store.all("listItem", list.id).filter((i) => !i.checked).length;
          return (
            <li key={list.id}>
              <Link href={`/lists/${list.id}`} class="card">
                <strong>{list.name}</strong>
                <span>
                  {left === 0 ? "Nothing left to get" : `${count(left, "item")} to get`}
                  {sharedWith(store, list.id)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {adding && <NewList onClose={() => setAdding(false)} />}
    </Screen>
  );
}

function sharedWith(store: Store, scopeId: string): string {
  const scope = store.scope(scopeId);
  const names = scope?.households.map((id) => store.get("household", id)?.name).filter((n) => n) ?? [];
  if (names.length > 0) return ` · ${names.join(", ")}`;
  const others = (scope?.members ?? 1) - 1;
  return others > 0 ? ` · Shared with ${others === 1 ? "1 person" : `${others} people`}` : "";
}

function NewList(props: { onClose: () => void }) {
  const store = useStore();
  const households = store.all("household").filter((h) => store.can("editor", h.id));
  const [name, setName] = useState("");
  const [household, setHousehold] = useState(households[0]?.id ?? "");
  return (
    <Sheet title="New list" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          navigate(`/lists/${store.createRoot("list", { name: name.trim() }, household || undefined)}`);
        }}
      >
        <label class="field">
          <span>Name</span>
          <input value={name} maxLength={maxLength.list.name} onInput={(e) => setName(e.currentTarget.value)} autofocus required />
        </label>
        {households.length > 0 && (
          <label class="field">
            <span>Who can use it</span>
            <select value={household} onChange={(e) => setHousehold(e.currentTarget.value)}>
              {households.map((h) => (
                <option key={h.id} value={h.id}>
                  Everyone in {h.name}
                </option>
              ))}
              <option value="">Only me</option>
            </select>
          </label>
        )}
        <div class="buttons">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary">
            Create list
          </button>
        </div>
      </form>
    </Sheet>
  );
}
