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

/**
 * Time, cost, calories and what offers save, as one number each. What isn't
 * known is left out: the estimates below the ingredients tell the details. The
 * ingredients are those that are used, after the rules.
 */
export function Facts(props: { recipe: Row<"recipe">; ingredients: Pick<Line, "text" | "heading">[]; cost: Cost; factor?: number }) {
  const store = useStore();
  const { recipe, cost, factor = 1 } = props;
  const minutes = (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);
  const energy = estimateEnergy(props.ingredients, (name) => meaning(store, name));
  // One serving is the same however many are cooked.
  const { share, per } = servingOf(recipe) ?? { share: factor, per: "in all" };
  const saving = savings(cost);
  const facts: [value: string, what: string][] = [];
  if (minutes > 0) facts.push([formatMinutes(minutes), "time"]);
  if (!cost.unsure) facts.push([formatCost(cost.kronor * share), per]);
  if (!energy.unsure) facts.push([roundEnergy(energy.kcal * share).toLocaleString("en"), cost.unsure ? `kcal ${per}` : "kcal"]);
  // Of the whole cost, as half off a pinch of something is next to nothing.
  if (saving && saving.kronor > 0) facts.push([`−${saving.share === undefined ? formatSaving(saving.kronor * factor) : formatShare(saving.share)}`, "offers"]);
  if (facts.length === 0) return null;
  return (
    <dl class="facts">
      {facts.map(([value, what]) => (
        <div key={what}>
          <dt>{what}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
