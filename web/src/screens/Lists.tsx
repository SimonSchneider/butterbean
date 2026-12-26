import { useState } from "preact/hooks";
import type { Store } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen } from "../ui/widgets.tsx";
import { NewShared } from "./NewShared.tsx";

export function Lists() {
  const store = useStore();
  const [adding, setAdding] = useState(false);
  const lists = store.all("list").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (
    <Screen
      title="Lists"
      full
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
      {adding && (
        <NewShared
          type="list"
          title="New list"
          action="Create list"
          onClose={() => setAdding(false)}
          onCreated={(id) => navigate(`/lists/${id}`)}
        />
      )}
    </Screen>
  );
}

/** Who else can see a list or book, to put after other details. */
export function sharedWith(store: Store, scopeId: string): string {
  const scope = store.scope(scopeId);
  const names = scope?.households.map((id) => store.get("household", id)?.name).filter((n) => n) ?? [];
  if (names.length > 0) return ` · ${names.join(", ")}`;
  const others = (scope?.members ?? 1) - 1;
  return others > 0 ? ` · Shared with ${others === 1 ? "1 person" : `${others} people`}` : "";
}
