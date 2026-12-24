// What a recipe's ingredients add up to, in calories and in kronor.
import { useState } from "preact/hooks";
import { offersOn, myBranches } from "../offers/offers.ts";
import { comparable, estimateCost, priceName, roundCost, savePrice, type CostLine } from "../recipes/cost.ts";
import { estimateEnergy, roundEnergy, statesEnergy } from "../recipes/energy.ts";
import { parseIngredient } from "../recipes/ingredient.ts";
import type { Line } from "../recipes/lines.ts";
import type { Row } from "../sync/store.ts";
import { useOffers, useRegularPrices, useStore } from "../ui/context.tsx";
import { count, Credit, Sheet } from "../ui/widgets.tsx";

function per({ servings, servingsUnit }: Row<"recipe">): string {
  return !servings ? "in all" : servingsUnit ? "each" : "per serving";
}

/** Recipes that state their calories don't need an estimate. */
export function Calories(props: { recipe: Row<"recipe">; ingredients: Line[] }) {
  const energy = estimateEnergy(props.ingredients);
  if (energy.unsure || statesEnergy(props.recipe.nutrition)) return null;
  const share = props.recipe.servings || 1;
  const show = (kcal: number) => `${roundEnergy(kcal / share).toLocaleString("en")} kcal`;
  return (
    <details class="estimate">
      <summary>
        About {show(energy.kcal)} {per(props.recipe)}
      </summary>
      <ul>
        {energy.counted
          .filter((c) => c.kcal / share >= 2.5)
          .sort((a, b) => b.kcal - a.kcal)
          .map((c, n) => (
            <li key={n}>
              <span>{c.text}</span>
              <span>{show(c.kcal)}</span>
            </li>
          ))}
      </ul>
      {energy.skipped.length > 0 && <p class="hint">Not counted: {energy.skipped.join("; ")}</p>}
      <p class="hint">
        An estimate. The weight of spoons and pieces is approximate. Energy values are from the{" "}
        <a href="https://www.livsmedelsverket.se/en/food-and-content/naringsamnen/livsmedelsdatabasen/" target="_blank" rel="noreferrer">
          Swedish Food Agency’s food database
        </a>{" "}
        (
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>
        ).
      </p>
    </details>
  );
}

/** Prices are what people entered, ordinary ones, or what the stores on their lists have on offer. */
export function Cost(props: { recipe: Row<"recipe">; ingredients: Line[]; canEdit: boolean }) {
  const store = useStore();
  const offers = useOffers();
  const [pricing, setPricing] = useState<CostLine>();
  const { recipe, canEdit } = props;
  const shops = myBranches(store);
  const sources = { prices: store.all("price"), offersOn: (name: string) => offersOn(offers, name, shops) };
  // Only what nobody has entered a price for has to be looked up.
  const unpriced = estimateCost(props.ingredients, recipe.scope, { prices: sources.prices }).lines.filter((l) => l.kronor === undefined);
  const regular = useRegularPrices(unpriced.map((l) => priceName(l.name)));
  const cost = estimateCost(props.ingredients, recipe.scope, { ...sources, regular: (name) => regular.of(name) });
  if (cost.lines.length === 0 || (cost.unsure && !canEdit)) return null;
  const share = recipe.servings || 1;
  const missing = cost.lines.length - cost.known;
  const show = (kr: number) => `${roundCost(kr / share).toLocaleString("sv")} kr`;
  return (
    <details class="estimate">
      <summary>{cost.unsure ? `Cost: ${cost.known} of ${cost.lines.length} prices known` : `About ${show(cost.kronor)} ${per(recipe)}${missing > 0 ? `, ${count(missing, "price")} missing` : ""}`}</summary>
      <ul>
        {cost.lines.map((l, n) => (
          <li key={n}>
            <span>
              {l.text}
              {l.offer && <small>On offer at {l.offer.shop.name}</small>}
              {l.regular && <small>{l.regular.name}</small>}
            </span>
            {canEdit ? (
              <button type="button" aria-label={`${l.kronor === undefined ? "Add price" : "Change price"} of ${l.name}`} onClick={() => setPricing(l)}>
                {l.kronor === undefined ? "Add price" : show(l.kronor)}
              </button>
            ) : (
              <span>{l.kronor === undefined ? "?" : show(l.kronor)}</span>
            )}
          </li>
        ))}
      </ul>
      {cost.skipped.length > 0 && <p class="hint">Not counted: {cost.skipped.join("; ")}</p>}
      <p class="hint">An estimate, for the amounts in the recipe and not for whole packages. A price you add counts in all your recipes.</p>
      {cost.lines.some((l) => l.regular || (l.offer && offers.status(l.offer.shop)?.credit)) && <Credit />}
      {pricing && <Price line={pricing} book={recipe.scope} onClose={() => setPricing(undefined)} />}
    </details>
  );
}

function Price(props: { line: CostLine; book: string; onClose: () => void }) {
  const store = useStore();
  const { line, book } = props;
  const before = line.price;
  const [kronor, setKronor] = useState(before?.kronor ? String(before.kronor).replace(".", ",") : "");
  const [amount, setAmount] = useState(before?.quantity ? `${String(before.quantity).replace(".", ",")} ${before.unit || "st"}` : "");
  const [error, setError] = useState("");
  const save = (e: Event) => {
    e.preventDefault();
    const cost = Number(kronor.trim().replace(",", "."));
    const { quantity, unit } = parseIngredient(amount);
    if (!(cost > 0 && Number.isFinite(cost))) return setError("Write the price in kronor, such as 24,90.");
    if (!quantity) return setError("Write how much you get for it, such as 500 g.");
    if (!comparable(line, quantity, unit)) return setError(`That can’t be compared with “${line.text}”. Try another unit, such as g or st.`);
    savePrice(store, book, { name: line.name, kronor: cost, quantity, unit });
    props.onClose();
  };
  return (
    <Sheet title={`Price of ${line.name}`} onClose={props.onClose}>
      <form onSubmit={save}>
        <label class="field">
          <span>Price, kr</span>
          <input inputMode="decimal" autoFocus value={kronor} onInput={(e) => setKronor(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>For how much</span>
          <input placeholder="500 g, 1 l or 6 st" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
        </label>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <div class="buttons">
          {before?.scope === book && (
            <button
              type="button"
              class="danger"
              onClick={() => {
                store.remove(before);
                props.onClose();
              }}
            >
              Remove
            </button>
          )}
          <button type="button" onClick={props.onClose}>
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
