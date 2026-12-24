import { useState } from "preact/hooks";
import { scaleIngredient } from "../recipes/ingredient.ts";
import { applyRules, type Ruled } from "../recipes/rules.ts";
import { addToList, isPantry } from "../recipes/shopping.ts";
import type { Row, Store } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { count, Icon, Sheet } from "../ui/widgets.tsx";
import { RuleNote } from "./Rules.tsx";

const LAST_LIST = "butterbean.lastList";

/** Something to cook. The title is for when there are several. */
export interface DishToShop {
  id: string;
  title?: string;
  /** Says why nothing is ticked at first. */
  hint?: string | undefined;
  ingredients: Row<"ingredient">[];
  factor: number;
}

const usableLists = (store: Store) =>
  store
    .all("list")
    .filter((l) => store.can("editor", l.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** Whether there's a list to put things on. */
export const canShop = (store: Store) => usableLists(store).length > 0;

/** Chooses what to buy and for which list. */
export function Shopping(props: { dishes: DishToShop[]; onAdded?: (dishes: Set<string>) => void; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const lists = usableLists(store);
  // The same recipe can be there twice, so an ingredient's id isn't enough.
  const key = (dish: { id: string }, i: Row<"ingredient">) => `${dish.id} ${i.id}`;
  const dishes = props.dishes.map((d) => ({ ...d, ingredients: applyRules(store, d.ingredients) }));
  const unwanted = (i: Ruled<Row<"ingredient">>) => i.skip || isPantry(i.name);
  const [skipped, setSkipped] = useState(
    () => new Set(dishes.flatMap((d) => d.ingredients.filter((i) => d.hint || unwanted(i)).map((i) => key(d, i)))),
  );
  const [chosen, setChosen] = useState(() => localStorage.getItem(LAST_LIST));
  const list = lists.find((l) => l.id === chosen) ?? lists[0];
  const wanted = dishes
    .map((d) => ({ ...d, ingredients: d.ingredients.filter((i) => !skipped.has(key(d, i))) }))
    .filter((d) => d.ingredients.length > 0);
  const total = wanted.reduce((n, d) => n + d.ingredients.length, 0);
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(skipped);
    for (const k of keys) on ? next.delete(k) : next.add(k);
    setSkipped(next);
  };
  return (
    <Sheet title="Add to a shopping list" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!list || total === 0) return;
          for (const d of wanted) addToList(store, list.id, d.ingredients, d.factor);
          props.onAdded?.(new Set(wanted.map((d) => d.id)));
          localStorage.setItem(LAST_LIST, list.id);
          props.onClose();
          toast({ text: `Added ${count(total, "ingredient")} to ${list.name}`, action: { label: "Open", run: () => navigate(`/lists/${list.id}`) } });
        }}
      >
        {lists.length > 1 && (
          <label class="field">
            <span>List</span>
            <select value={list?.id} onChange={(e) => setChosen(e.currentTarget.value)}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {dishes.map((d) => {
          const some = d.ingredients.some((i) => !skipped.has(key(d, i)));
          return (
            <div key={d.id} class={d.title && "dish"}>
              {d.title && (
                <div class="with-action">
                  <h3>
                    {d.title}
                    {d.hint && <small>{d.hint}</small>}
                  </h3>
                  <button
                    type="button"
                    aria-label={`${some ? "Skip" : "Take"} all for ${d.title}`}
                    onClick={() =>
                      toggle(
                        d.ingredients.filter((i) => some || !unwanted(i)).map((i) => key(d, i)),
                        !some,
                      )
                    }
                  >
                    {some ? "Skip" : "Take"}
                  </button>
                </div>
              )}
              <ul class="items" aria-label={d.title ?? "What to buy"}>
                {d.ingredients.map((i) => (
                  <li key={i.id}>
                    <label>
                      <input type="checkbox" checked={!skipped.has(key(d, i))} onChange={(e) => toggle([key(d, i)], e.currentTarget.checked)} />
                      <span class="bean">
                        <Icon name="check" />
                      </span>
                      <span class="wanted">
                        {scaleIngredient(i.text, d.factor)}
                        <RuleNote line={i} factor={d.factor} />
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <div class="buttons sticky">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary" disabled={!list || total === 0}>
            Add {count(total, "ingredient")}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
