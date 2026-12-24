import { useState } from "preact/hooks";
import { maxLength } from "../schema.gen.ts";
import { useStore } from "../ui/context.tsx";
import { Sheet } from "../ui/widgets.tsx";

/** Names a new list, book or plan, and offers to share it with a household. */
export function NewShared(props: {
  type: "list" | "book" | "plan";
  title: string;
  action: string;
  /** What to call it, unless people change it. */
  name?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const store = useStore();
  const households = store.all("household").filter((h) => store.can("editor", h.id));
  const [name, setName] = useState(props.name ?? "");
  const [household, setHousehold] = useState(households[0]?.id ?? "");
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          props.onCreated(store.createRoot(props.type, { name: name.trim() }, household || undefined));
        }}
      >
        <label class="field">
          <span>Name</span>
          <input value={name} maxLength={maxLength[props.type].name} onInput={(e) => setName(e.currentTarget.value)} autofocus required />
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
            {props.action}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
