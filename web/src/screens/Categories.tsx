import { useState } from "preact/hooks";
import * as lists from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Sortable } from "../ui/sortable.tsx";
import { AddBar, Screen, Sheet } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";

export function Categories(props: { list: string }) {
  const store = useStore();
  const [editing, setEditing] = useState<lists.Category>();
  const list = store.get("list", props.list);
  if (!list) return <Missing what="list" back="/" />;
  const canEdit = store.can("editor", list.id);
  return (
    <Screen
      title="Categories"
      back={`/lists/${list.id}`}
      footer={
        canEdit && (
          <AddBar label="Add a category" maxLength={maxLength.category.name} onAdd={(name) => void lists.addCategory(store, list.id, name)} />
        )
      }
    >
      <p class="hint">The order of {list.name}. A store can have an order of its own.</p>
      <Sortable
        label="Categories"
        items={lists.categories(store, list.id)}
        disabled={!canEdit}
        onMove={(from, to) => lists.moveCategory(store, list.id, from, to)}
      >
        {(category) =>
          canEdit ? (
            <button type="button" class="row-link" onClick={() => setEditing(category)}>
              {category.name}
            </button>
          ) : (
            <span>{category.name}</span>
          )
        }
      </Sortable>
      {editing && <EditCategory list={list.id} category={editing} onClose={() => setEditing(undefined)} />}
    </Screen>
  );
}

function EditCategory({ list, category, onClose }: { list: string; category: lists.Category; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const [name, setName] = useState(category.name);
  return (
    <Sheet title={category.name} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          if (name.trim() !== category.name) lists.updateCategory(store, list, category.id, { name: name.trim() });
          onClose();
        }}
      >
        <label class="field">
          <span>Name</span>
          <input value={name} maxLength={maxLength.category.name} required onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <div class="buttons">
          <button
            type="button"
            class="danger"
            onClick={() => {
              lists.updateCategory(store, list, category.id, { hidden: true });
              toast({
                text: `Removed ${category.name}. Its items are under Other.`,
                action: { label: "Undo", run: () => lists.updateCategory(store, list, category.id, { hidden: false }) },
              });
              onClose();
            }}
          >
            Remove
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class="primary">
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}
