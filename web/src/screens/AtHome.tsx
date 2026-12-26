// What people have at home: staples, and what's there now.
import { useState } from "preact/hooks";
import { addAtHome, skipAtHome, staples, suggestAtHome, thereNow } from "../recipes/home.ts";
import { rulePlaces } from "../recipes/rules.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { count, Icon, Sheet } from "../ui/widgets.tsx";

const MOST = 24;

/** Says what a recipe uses from home. */
export function FromHome(props: { text: string }) {
  return (
    <span class="from-home">
      <Icon name="home" /> <span>{props.text}</span>
    </span>
  );
}

/** Starts with what's there now, or with the staples. */
export function AtHome(props: { always?: boolean; onClose: () => void }) {
  const store = useStore();
  const [always, setAlways] = useState(props.always ?? false);
  const places = rulePlaces(store);
  const [place, setPlace] = useState(places[0]!.id);
  const [text, setText] = useState("");
  // Taken out of the suggestions for whoever starts.
  const [without, setWithout] = useState(new Set<string>());
  const all = always ? staples(store) : thereNow(store);
  const starting = always && all.length === 0 && !text.trim();
  const suggested = suggestAtHome(store, always, text).slice(0, starting ? MOST : 6);
  const chosen = suggested.filter((name) => !without.has(name));
  const add = (names: string[]) => {
    addAtHome(store, place, names, always);
    setText("");
  };
  const several = new Set(all.map((h) => h.scope)).size > 1;
  const whose = (h: Row<"atHome">) => (store.get("tastes", h.scope) ? "only me" : (store.get("household", h.scope)?.name ?? "household"));
  return (
    <Sheet title="What’s at home" onClose={props.onClose}>
      <div class="chips wrap" role="group" aria-label="What to show">
        <button type="button" class="chip" aria-pressed={!always} onClick={() => setAlways(false)}>
          Right now
        </button>
        <button type="button" class="chip" aria-pressed={always} onClick={() => setAlways(true)}>
          Always
        </button>
      </div>
      <p class="hint">
        {always
          ? "Staples such as flour and spices. They start unticked when you shop for a recipe. Water, salt and pepper are here already."
          : "Things you’d like to use up. Recipes that use them come first in the queue and in swipe mode. Take them off when they’re gone."}
      </p>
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
          placeholder={always ? "Add a staple" : "Add something"}
          aria-label={always ? "Add a staple" : "Add something"}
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
          {starting ? (
            <ul class="home-list">
              {suggested.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    aria-pressed={!without.has(name)}
                    onClick={() => {
                      const next = new Set(without);
                      if (!next.delete(name)) next.add(name);
                      setWithout(next);
                    }}
                  >
                    <span>{name}</span>
                    <Icon name={without.has(name) ? "plus" : "check"} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul class="home-list">
              {suggested.map((name) => (
                <li key={name}>
                  <button type="button" class="add-home" aria-label={`Add ${name}`} onClick={() => add([name])}>
                    <Icon name="plus" />
                    <span>{name}</span>
                  </button>
                  {!text.trim() && (
                    <button type="button" class="icon-button quiet" aria-label={`Don’t suggest ${name}`} onClick={() => skipAtHome(store, place, [name], always)}>
                      <Icon name="close" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {starting && (
            <button type="button" class="wide" disabled={chosen.length === 0} onClick={() => {
                add(chosen);
                skipAtHome(store, place, suggested.filter((name) => without.has(name)), always);
              }}>
              Add {count(chosen.length, "staple")}
            </button>
          )}
        </div>
      )}
      {all.length > 0 && (
        <>
          <h3>{always ? "Always at home" : "At home now"}</h3>
          <ul class="home-list" aria-label={always ? "Always at home" : "At home now"}>
            {all.map((h) => (
              <li key={h.id}>
                <span>
                  {h.name}
                  {several && <small>{whose(h)}</small>}
                </span>
                {store.can("editor", h.scope) && (
                  <button
                    type="button"
                    class="icon-button quiet"
                    aria-label={`Remove ${several ? `${h.name}, ${whose(h)}` : h.name}`}
                    onClick={() => store.remove(h)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </li>
            ))}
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
