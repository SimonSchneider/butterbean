// What people want to know about a recipe before they choose it, at a glance.
import { meaning } from "../lists.ts";
import { formatShare, savings, type Cost } from "../recipes/cost.ts";
import { estimateEnergy, roundEnergy } from "../recipes/energy.ts";
import { servingOf } from "../recipes/ingredient.ts";
import type { Line } from "../recipes/lines.ts";
import { formatMinutes } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { formatCost, formatSaving } from "./Estimates.tsx";

interface Subject {
  recipe: Row<"recipe">;
  /** Those that are used, after the rules. */
  ingredients: Pick<Line, "text" | "heading">[];
  cost: Cost;
  factor?: number;
}

/**
 * Time, cost and calories, as one number each. What isn't known is left out:
 * the estimates below the ingredients tell the details.
 */
export function Facts(props: Subject) {
  const store = useStore();
  const { recipe, cost, factor = 1 } = props;
  const minutes = (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);
  const energy = estimateEnergy(props.ingredients, (name) => meaning(store, name));
  // One serving is the same however many are cooked.
  const { share, per } = servingOf(recipe) ?? { share: factor, per: "in all" };
  const facts: string[] = [];
  if (minutes > 0) facts.push(formatMinutes(minutes));
  if (!cost.unsure) facts.push(`${formatCost(cost.kronor * share)} ${per}`);
  if (!energy.unsure) facts.push(`${roundEnergy(energy.kcal * share).toLocaleString("en")} kcal${cost.unsure ? ` ${per}` : ""}`);
  if (facts.length === 0) return null;
  return (
    <ul class="facts" aria-label="Facts">
      {facts.map((f) => (
        <li key={f}>{f}</li>
      ))}
    </ul>
  );
}

/** What offers take off the whole cost, as half off a pinch of something is next to nothing. */
export function takenOff(cost: Cost, factor = 1): string | undefined {
  const saving = savings(cost);
  if (!saving || saving.kronor <= 0) return undefined;
  return `−${saving.share === undefined ? formatSaving(saving.kronor * factor) : formatShare(saving.share)}`;
}
