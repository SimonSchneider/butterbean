// What people have at home and needn't buy.
import { useState } from "preact/hooks";
import { addAtHome, staples, suggestAtHome } from "../recipes/home.ts";
import { rulePlaces } from "../recipes/rules.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { count, Icon, Sheet } from "../ui/widgets.tsx";

const MOST = 24;

export function AtHome(props: { onClose: () => void }) {
  const store = useStore();
  const places = rulePlaces(store);
  const [place, setPlace] = useState(places[0]!.id);
  const [text, setText] = useState("");
  // Taken out of the suggestions for whoever starts.
  const [without, setWithout] = useState(new Set<string>());
  const all = staples(store);
  const starting = all.length === 0 && !text.trim();
  const suggested = suggestAtHome(store, text).slice(0, starting ? MOST : 6);
  const chosen = suggested.filter((name) => !without.has(name));
  const add = (names: string[]) => {
    addAtHome(store, place, names);
    setText("");
  };
  const several = new Set(all.map((h) => h.scope)).size > 1;
  const whose = (h: Row<"atHome">) => (store.get("tastes", h.scope) ? "only me" : (store.get("household", h.scope)?.name ?? "household"));
  return (
    <Sheet title="Always at home" onClose={props.onClose}>
      <p class="hint">Staples such as flour and spices. They start unticked when you shop for a recipe, and the cost still includes them. Water, salt and pepper are here already.</p>
      {places.length > 1 && (
        <label class="field">
          <span>Add for</span>
          <select value={place} onChange={(e) => setPlace(e.currentTarget.value)}>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        class="with-button"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) add([text]);
        }}
      >
        <input
          value={text}
          maxLength={maxLength.atHome.name}
          placeholder="Add a staple"
          aria-label="Add a staple"
          enterKeyHint="done"
          autocomplete="off"
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <button type="submit" class="primary" aria-label="Add">
          <Icon name="plus" />
        </button>
      </form>
      {suggested.length > 0 && (
        <div role="group" aria-label="From your recipes">
          <h3>{starting ? "Which of these do you always have?" : "From your recipes"}</h3>
          <div class="chips wrap">
            {suggested.map((name) =>
              starting ? (
                <button
                  key={name}
                  type="button"
                  class="chip"
                  aria-pressed={!without.has(name)}
                  onClick={() => {
                    const next = new Set(without);
                    if (!next.delete(name)) next.add(name);
                    setWithout(next);
                  }}
                >
                  {name}
                </button>
              ) : (
                <button key={name} type="button" class="chip" aria-label={`Add ${name}`} onClick={() => add([name])}>
                  <Icon name="plus" /> {name}
                </button>
              ),
            )}
          </div>
          {starting && (
            <button type="button" class="wide" disabled={chosen.length === 0} onClick={() => add(chosen)}>
              Add {count(chosen.length, "staple")}
            </button>
          )}
        </div>
      )}
      {all.length > 0 && (
        <>
          <h3>Always at home</h3>
          <ul class="chips wrap" aria-label="Always at home">
            {all.map((h) => {
              const label = several ? `${h.name}, ${whose(h)}` : h.name;
              return (
                <li key={h.id}>
                  {store.can("editor", h.scope) ? (
                    <button type="button" class="chip at-home" aria-label={`Remove ${label}`} onClick={() => store.remove(h)}>
                      {label} <Icon name="close" />
                    </button>
                  ) : (
                    <span class="chip at-home">{label}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <div class="buttons sticky">
        <button type="button" class="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
