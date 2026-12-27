import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { type Added, addedFor, meaning, stillWanted, takeOff } from "../lists.ts";
import { myBranches, offersOn } from "../offers/offers.ts";
import { stockOf } from "../recipes/home.ts";
import { scaleIngredient, toItem } from "../recipes/ingredient.ts";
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
  /** Of the meal, or the recipe if that isn't planned. */
  id: string;
  title?: string;
  /** What isn't on a list any more was probably bought, so it isn't ticked at first. */
  shopped?: boolean;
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

interface ShoppingProps {
  dishes: DishToShop[];
  /** Says for which dishes there's something on a list now, or nothing any more. */
  onShopped?: (dishes: Set<string>, on: boolean) => void;
  onClose: () => void;
}

/** Chooses what to buy and for which list, and takes off what was added before. */
export function Shopping(props: ShoppingProps) {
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
  const onOffer = (name: string) => [...new Set(offersOn(offers, meaning(store, name), shops).map((o) => o.shop.name))];
  const [chosen, setChosen] = useState(() => localStorage.getItem(LAST_LIST));
  const list = lists.find((l) => l.id === chosen) ?? lists[0];
  const added = new Map<string, Added[]>();
  const earlier: Added[] = [];
  const changed = new Set<string>();
  const current = new Map(dishes.flatMap((d) => d.ingredients.map((i) => [key(d, i), toItem(i.text, d.factor)] as const)));
  for (const a of addedFor(store, dishes.map((d) => d.id))) {
    const k = `${a.part.source} ${a.part.ingredient}`;
    const now = current.get(k);
    if (!now || !stillWanted(store, a, now)) {
      if (a.item.scope === list?.id && !a.item.checked) earlier.push(a);
      changed.add(k);
      continue;
    }
    added.set(k, [...(added.get(k) ?? []), a]);
  }
  /** What of it is on the chosen list, and can be taken off. */
  const onList = (k: string) => (added.get(k) ?? []).filter(({ item }) => item.scope === list?.id && !item.checked);
  const isOn = (k: string) => onList(k).length > 0;
  /** Where else it is, or that it's crossed off. */
  const whereabouts = (k: string) => {
    const others = isOn(k) ? [] : (added.get(k) ?? []);
    const open = others.find(({ item }) => !item.checked);
    if (open) return `On ${store.get("list", open.item.scope)?.name ?? "another list"}`;
    return others.length > 0 && "Crossed off already";
  };
  const [choices, setChoices] = useState<ReadonlyMap<string, boolean>>(new Map());
  // Unticking what's on one list says nothing about another.
  const choiceKey = (k: string) => (isOn(k) ? `${list?.id} ${k}` : k);
  const isTicked = (d: DishToShop, i: Ruled<Row<"ingredient">>) => {
    const k = key(d, i);
    return choices.get(choiceKey(k)) ?? (isOn(k) || !(added.has(k) || (d.shopped && !changed.has(k)) || unwanted(i)));
  };
  const toggle = (keys: string[], on: boolean) => setChoices(new Map([...choices, ...keys.map((k) => [choiceKey(k), on] as const)]));
  // What was added stays with its dish, also if it's at home.
  const isStocked = (d: DishToShop, i: Ruled<Row<"ingredient">>) => !i.skip && has(i.name) && !isOn(key(d, i));
  const stocked = dishes.flatMap((dish) => dish.ingredients.filter((i) => isStocked(dish, i)).map((i) => ({ dish, i })));
  const pick = (which: (d: DishToShop, i: Ruled<Row<"ingredient">>) => boolean) =>
    dishes.map((d) => ({ ...d, ingredients: d.ingredients.filter((i) => which(d, i)) })).filter((d) => d.ingredients.length > 0);
  const wanted = pick((d, i) => isTicked(d, i) && !isOn(key(d, i)));
  const unneeded = pick((d, i) => !isTicked(d, i) && isOn(key(d, i)));
  const discarded = earlier.filter(({ part }) => choices.get(part.id) === false);
  const size = (some: typeof wanted) => some.reduce((n, d) => n + d.ingredients.length, 0);
  const [adding, removing] = [size(wanted), size(unneeded) + discarded.length];
  const save = () => {
    if (!list) return;
    const parts = unneeded.flatMap((d) => d.ingredients.flatMap((i) => onList(key(d, i)).map(({ part }) => part)));
    parts.push(...discarded.map(({ part }) => part));
    const undo = takeOff(store, parts);
    for (const d of wanted) addToList(store, list.id, d.ingredients, d.factor, d.id);
    const left = new Set(addedFor(store, dishes.map((d) => d.id)).map(({ part }) => part.source));
    const emptied = new Set(parts.flatMap(({ source }) => (source && !left.has(source) ? [source] : [])));
    if (wanted.length > 0) props.onShopped?.(new Set(wanted.map((d) => d.id)), true);
    if (emptied.size > 0) props.onShopped?.(emptied, false);
    localStorage.setItem(LAST_LIST, list.id);
    props.onClose();
    if (adding > 0) {
      const text = removing > 0 ? `Added ${adding} and removed ${removing} on ${list.name}` : `Added ${count(adding, "ingredient")} to ${list.name}`;
      toast({ text, action: { label: "Open", run: () => navigate(`/lists/${list.id}`) } });
    } else {
      const run = () => {
        undo();
        if (emptied.size > 0) props.onShopped?.(emptied, true);
      };
      toast({ text: `Removed ${count(removing, "ingredient")} from ${list.name}`, action: { label: "Undo", run } });
    }
  };
  return (
    <Sheet title="Add to a shopping list" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (adding + removing > 0) save();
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
        {dishes.some((d) => d.ingredients.some((i) => isOn(key(d, i)))) && <p class="hint">Untick what’s on the list already to take it off again.</p>}
        {dishes.map((d) => {
          const toBuy = d.ingredients.filter((i) => !isStocked(d, i));
          const some = toBuy.some((i) => isTicked(d, i));
          const on = toBuy.filter((i) => isOn(key(d, i))).length;
          const label = !some ? "Take" : on > 0 ? "Remove" : "Skip";
          return (
            <div key={d.id} class={d.title && "dish"}>
              {d.title && (
                <div class="with-action">
                  <h3>
                    {d.title}
                    {on > 0 ? <small>{on} on the list</small> : d.shopped && <small>Shopped for already</small>}
                  </h3>
                  <button
                    type="button"
                    aria-label={`${label} all for ${d.title}`}
                    onClick={() =>
                      toggle(
                        toBuy.filter((i) => some || !unwanted(i) || isOn(key(d, i))).map((i) => key(d, i)),
                        !some,
                      )
                    }
                  >
                    {label}
                  </button>
                </div>
              )}
              <ul class="items" aria-label={d.title ?? "What to buy"}>
                {toBuy.map((i) => (
                  <Choice key={i.id} checked={isTicked(d, i)} onChange={(on) => toggle([key(d, i)], on)}>
                    {scaleIngredient(i.text, d.factor)}
                    <RuleNote line={i} factor={d.factor} />
                    {whereabouts(key(d, i)) && <small>{whereabouts(key(d, i))}</small>}
                  </Choice>
                ))}
              </ul>
            </div>
          );
        })}
        {earlier.length > 0 && (
          <div class="dish">
            <h3>Added earlier</h3>
            <p class="hint">These ingredients changed. Untick earlier amounts to take them off, or keep both.</p>
            <ul class="items" aria-label="Added earlier">
              {earlier.map(({ part, item }) => {
                const title = dishes.find((d) => d.id === part.source)?.title;
                return (
                  <Choice key={part.id} checked={choices.get(part.id) ?? true} onChange={(on) => toggle([part.id], on)}>
                    {[part.quantity, part.name || item.name].filter(Boolean).join(" ")}
                    {(title || part.note) && <small>{[title, part.note].filter(Boolean).join(" · ")}</small>}
                  </Choice>
                );
              })}
            </ul>
          </div>
        )}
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
                  <Choice key={key(d, i)} checked={isTicked(d, i)} onChange={(on) => toggle([key(d, i)], on)}>
                    {scaleIngredient(i.text, d.factor)}
                    <RuleNote line={i} factor={d.factor} />
                    {(d.title || whereabouts(key(d, i)) || at.length > 0) && <small>{[d.title, whereabouts(key(d, i)), at.length > 0 && `On offer at ${at.join(", ")}`].filter(Boolean).join(" · ")}</small>}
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
          <button type="submit" class="primary" disabled={!list || adding + removing === 0}>
            {removing === 0 ? `Add ${count(adding, "ingredient")}` : adding === 0 ? `Remove ${count(removing, "ingredient")}` : `Add ${adding}, remove ${removing}`}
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
