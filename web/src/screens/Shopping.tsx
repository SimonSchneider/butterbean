import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { meaning } from "../lists.ts";
import { myBranches, offersOn } from "../offers/offers.ts";
import { stockOf } from "../recipes/home.ts";
import { scaleIngredient } from "../recipes/ingredient.ts";
import { applyRules, type Ruled } from "../recipes/rules.ts";
import { addToList } from "../recipes/shopping.ts";
import type { Row, Store } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { count, Credit, Icon, Sheet } from "../ui/widgets.tsx";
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
  const offers = useOffers();
  const shops = myBranches(store);
  const lists = usableLists(store);
  // The same recipe can be there twice, so an ingredient's id isn't enough.
  const key = (dish: { id: string }, i: Row<"ingredient">) => `${dish.id} ${i.id}`;
  const dishes = props.dishes.map((d) => ({ ...d, ingredients: applyRules(store, d.ingredients) }));
  const has = stockOf(store);
  const unwanted = (i: Ruled<Row<"ingredient">>) => i.skip || has(i.name);
  const stocked = dishes.flatMap((dish) => dish.ingredients.filter((i) => !i.skip && has(i.name)).map((i) => ({ dish, i })));
  const [skipped, setSkipped] = useState(
    () => new Set(dishes.flatMap((d) => d.ingredients.filter((i) => d.hint || unwanted(i)).map((i) => key(d, i)))),
  );
  const onOffer = (name: string) => [...new Set(offersOn(offers, meaning(store, name), shops).map((o) => o.shop.name))];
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
          const toBuy = d.ingredients.filter((i) => i.skip || !has(i.name));
          const some = toBuy.some((i) => !skipped.has(key(d, i)));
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
                        toBuy.filter((i) => some || !unwanted(i)).map((i) => key(d, i)),
                        !some,
                      )
                    }
                  >
                    {some ? "Skip" : "Take"}
                  </button>
                </div>
              )}
              <ul class="items" aria-label={d.title ?? "What to buy"}>
                {toBuy.map((i) => (
                  <Choice key={i.id} checked={!skipped.has(key(d, i))} onChange={(on) => toggle([key(d, i)], on)}>
                    {scaleIngredient(i.text, d.factor)}
                    <RuleNote line={i} factor={d.factor} />
                  </Choice>
                ))}
              </ul>
            </div>
          );
        })}
        {stocked.length > 0 && (
          <div class="dish">
            <h3>
              You have these
              <small>Tick what you need more of</small>
            </h3>
            <ul class="items" aria-label="You have these">
              {stocked.map(({ dish: d, i }) => {
                const at = onOffer(i.name);
                return (
                  <Choice key={key(d, i)} checked={!skipped.has(key(d, i))} onChange={(on) => toggle([key(d, i)], on)}>
                    {scaleIngredient(i.text, d.factor)}
                    <RuleNote line={i} factor={d.factor} />
                    {(d.title || at.length > 0) && <small>{[d.title, at.length > 0 && `On offer at ${at.join(", ")}`].filter(Boolean).join(" · ")}</small>}
                  </Choice>
                );
              })}
            </ul>
            {shops.some((s) => offers.status(s)?.credit) && stocked.some(({ i }) => onOffer(i.name).length > 0) && <Credit />}
          </div>
        )}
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

function Choice(props: { checked: boolean; onChange: (checked: boolean) => void; children: ComponentChildren }) {
  return (
    <li>
      <label>
        <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
        <span class="bean">
          <Icon name="check" />
        </span>
        <span class="wanted">{props.children}</span>
      </label>
    </li>
  );
}
