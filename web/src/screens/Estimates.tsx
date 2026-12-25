// What a recipe's ingredients add up to, in calories and in kronor.
import { useState } from "preact/hooks";
import { meaning } from "../lists.ts";
import { offersOn, myBranches, type Offers } from "../offers/offers.ts";
import { comparable, estimateCost, formatShare, priceName, roundCost, savePrice, savings, type Cost as Estimate, type CostLine } from "../recipes/cost.ts";
import { estimateEnergy, roundEnergy, statedEnergy } from "../recipes/energy.ts";
import { servingOf, parseIngredient, scaleIngredient } from "../recipes/ingredient.ts";
import type { Line } from "../recipes/lines.ts";
import type { Row } from "../sync/store.ts";
import { useOffers, useRegularPrices, useStore } from "../ui/context.tsx";
import { count, Credit, Sheet } from "../ui/widgets.tsx";

/** The share of each serving, and what's on the screen in all: "About 12 kr per serving, 48 kr in all". */
function sums(recipe: Row<"recipe">, factor: number, total: number, show: (n: number) => string): string {
  const all = `${show(total * factor)} in all`;
  const one = servingOf(recipe);
  return one ? `About ${show(total * one.share)} ${one.per}${factor === one.share ? "" : `, ${all}`}` : `About ${all}`;
}

/** The estimate goes before what the recipe states, as it's about what people really use. */
export function Calories(props: { recipe: Row<"recipe">; ingredients: Line[]; factor: number }) {
  const store = useStore();
  const energy = estimateEnergy(props.ingredients, (name) => meaning(store, name));
  if (energy.unsure) {
    const stated = statedEnergy(props.recipe.nutrition);
    return stated ? <p class="hint stated">According to the recipe: {stated}. Too few of the ingredients are known for an estimate of our own.</p> : null;
  }
  const { factor } = props;
  const show = (kcal: number) => `${roundEnergy(kcal).toLocaleString("en")} kcal`;
  return (
    <details class="estimate">
      <summary>{sums(props.recipe, factor, energy.kcal, show)}</summary>
      <ul>
        {energy.counted
          .filter((c) => c.kcal * factor >= 2.5)
          .sort((a, b) => b.kcal - a.kcal)
          .map((c, n) => (
            <li key={n}>
              <span>{scaleIngredient(c.text, factor)}</span>
              <span>{show(c.kcal * factor)}</span>
            </li>
          ))}
      </ul>
      {energy.skipped.length > 0 && <p class="hint">Not counted: {energy.skipped.map((s) => scaleIngredient(s, factor)).join("; ")}</p>}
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

/** What the ingredients cost. It renders again when prices or offers come in. */
export function useCost(ingredients: Pick<Line, "text" | "heading">[], book: string): Estimate {
  const store = useStore();
  const offers = useOffers();
  const shops = myBranches(store);
  const sources = { prices: store.all("price"), offersOn: (name: string) => offersOn(offers, name, shops), meaning: (name: string) => meaning(store, name) };
  // Only what nobody has entered a price for has to be looked up.
  const unpriced = estimateCost(ingredients, book, { prices: sources.prices, meaning: sources.meaning }).lines.filter((l) => l.kronor === undefined);
  const regular = useRegularPrices(unpriced.map((l) => priceName(l.meant)));
  return estimateCost(ingredients, book, { ...sources, regular: (name, variety) => regular.of(name, variety), pack: (name, size) => regular.pack(name, size) });
}

/** Whether what's shown needs the credit for Primat's prices or offers. */
export function needsCredit(cost: Estimate, offers: Offers): boolean {
  return cost.lines.some((l) => l.regular || (l.offer && offers.status(l.offer.shop)?.credit));
}

export function formatCost(kronor: number): string {
  return `${roundCost(kronor).toLocaleString("sv")} kr`;
}

/** Prices are what people entered, ordinary ones, or what the stores on their lists have on offer. */
export function Cost(props: { recipe: Row<"recipe">; ingredients: Line[]; factor: number; canEdit: boolean }) {
  const offers = useOffers();
  const [pricing, setPricing] = useState<CostLine>();
  const { recipe, factor, canEdit } = props;
  const cost = useCost(props.ingredients, recipe.scope);
  if (cost.lines.length === 0 || (cost.unsure && !canEdit)) return null;
  const missing = cost.lines.length - cost.known;
  const saving = savings(cost);
  return (
    <details class="estimate">
      <summary>{cost.unsure ? `Cost: ${cost.known} of ${cost.lines.length} prices known` : `${sums(recipe, factor, cost.kronor, formatCost)}${missing > 0 ? `, ${count(missing, "price")} missing` : ""}`}</summary>
      <ul>
        {cost.lines.map((l, n) => (
          <li key={n}>
            <span>
              {scaleIngredient(l.text, factor)}
              {l.offer && <small>On offer at {l.offer.shop.name}{l.saving ? `, ${formatSaving(l.saving * factor)} off` : ""}</small>}
              {l.regular && <small>{l.regular.name}</small>}
            </span>
            {canEdit ? (
              <button type="button" aria-label={`${l.kronor === undefined ? "Add price" : "Change price"} of ${l.name}`} onClick={() => setPricing(l)}>
                {l.kronor === undefined ? "Add price" : formatCost(l.kronor * factor)}
              </button>
            ) : (
              <span>{l.kronor === undefined ? "?" : formatCost(l.kronor * factor)}</span>
            )}
          </li>
        ))}
      </ul>
      {saving && saving.kronor > 0 && (
        <p class="hint">
          Offers take off {formatSaving(saving.kronor * factor)}
          {saving.share !== undefined && `, ${formatShare(saving.share)} of the cost`}.{saving.unknown > 0 && " It may be more, as some usual prices aren’t known."}
        </p>
      )}
      {cost.skipped.length > 0 && <p class="hint">Not counted: {cost.skipped.map((s) => scaleIngredient(s, factor)).join("; ")}</p>}
      <p class="hint">An estimate, for the amounts in the recipe and not for whole packages. A price you add counts in all your recipes.</p>
      {needsCredit(cost, offers) && <Credit />}
      {pricing && <Price line={pricing} book={recipe.scope} onClose={() => setPricing(undefined)} />}
    </details>
  );
}

/** Small savings shouldn't round to nothing. */
export function formatSaving(kronor: number): string {
  return kronor > 0 && kronor < 0.5 ? "under 0.5 kr" : formatCost(kronor);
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
