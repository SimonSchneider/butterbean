import { useState } from "preact/hooks";
import { maxLength } from "../schema.gen.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Icon, Screen } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";

export function List(props: { id: string }) {
  const store = useStore();
  const list = store.get("list", props.id);
  if (!list) return <Missing what="list" back="/" />;
  const canEdit = store.can("editor", list.id);
  const items = store.all("listItem", list.id).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
  const open = items.filter((i) => !i.checked);
  const done = items.filter((i) => i.checked);
  return (
    <Screen
      title={list.name}
      back="/"
      action={
        <Link href={`/sharing/${list.id}`} class="icon-button" aria-label="Sharing and settings">
          <Icon name="people" />
        </Link>
      }
      footer={canEdit && <AddItem list={list.id} />}
    >
      {items.length === 0 && <p class="empty">{canEdit ? "The list is empty. Add something below." : "The list is empty."}</p>}
      <Items items={open} canEdit={canEdit} label="To get" />
      {done.length > 0 && (
        <>
          <h2>In the basket</h2>
          <Items items={done} canEdit={canEdit} label="In the basket" />
        </>
      )}
    </Screen>
  );
}

function Items(props: { items: Row<"listItem">[]; canEdit: boolean; label: string }) {
  const store = useStore();
  const { toast } = useApp();
  return (
    <ul class="items" aria-label={props.label}>
      {props.items.map((item) => (
        <li key={item.id}>
          <label>
            <input
              type="checkbox"
              checked={item.checked}
              disabled={!props.canEdit}
              onChange={(e) => store.update(item, { checked: e.currentTarget.checked })}
            />
            <span class="bean">
              <Icon name="check" />
            </span>
            <span class="name">{item.name}</span>
          </label>
          {props.canEdit && (
            <button
              type="button"
              class="icon-button quiet"
              aria-label={`Remove ${item.name}`}
              onClick={() => {
                store.remove(item);
                toast({ text: `Removed ${item.name}`, action: { label: "Undo", run: () => store.restore(item) } });
              }}
            >
              <Icon name="close" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function AddItem(props: { list: string }) {
  const store = useStore();
  const [name, setName] = useState("");
  return (
    <form
      class="add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        store.create("listItem", props.list, { name: name.trim(), createdAt: Date.now() });
        setName("");
      }}
    >
      <input
        value={name}
        maxLength={maxLength.listItem.name}
        placeholder="Add an item"
        aria-label="Add an item"
        enterKeyHint="done"
        autocomplete="off"
        onInput={(e) => setName(e.currentTarget.value)}
      />
      <button type="submit" class="primary" aria-label="Add">
        <Icon name="plus" />
      </button>
    </form>
  );
}
