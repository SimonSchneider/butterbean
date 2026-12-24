import { useState } from "preact/hooks";
import { maxLength } from "../schema.gen.ts";
import { useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { Icon, Screen, Sheet } from "../ui/widgets.tsx";

export function Households() {
  const store = useStore();
  const [adding, setAdding] = useState(false);
  const households = store.all("household").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (
    <Screen
      title="Households"
      action={
        <button type="button" class="primary" onClick={() => setAdding(true)}>
          <Icon name="plus" /> New household
        </button>
      }
    >
      {households.length === 0 && (
        <p class="empty">Make a household for the people you cook and shop with. You can share a list with all of them at once.</p>
      )}
      <ul class="cards">
        {households.map((h) => {
          const members = store.scope(h.id)?.members ?? 1;
          return (
            <li key={h.id}>
              <Link href={`/sharing/${h.id}`} class="card">
                <strong>{h.name}</strong>
                <span>{members === 1 ? "Only you so far" : `${members} people`}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {adding && <NewHousehold onClose={() => setAdding(false)} />}
    </Screen>
  );
}

function NewHousehold(props: { onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState("");
  return (
    <Sheet title="New household" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          navigate(`/sharing/${store.createRoot("household", { name: name.trim() })}`);
        }}
      >
        <label class="field">
          <span>Name</span>
          <input value={name} maxLength={maxLength.household.name} onInput={(e) => setName(e.currentTarget.value)} autofocus required />
        </label>
        <div class="buttons">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary">
            Create household
          </button>
        </div>
      </form>
    </Sheet>
  );
}
