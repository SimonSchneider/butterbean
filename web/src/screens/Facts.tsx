// What people want to know about a recipe before they choose it, at a glance.
import type { ComponentChildren } from "preact";
import { meaning } from "../lists.ts";
import { formatShare, savings, type Cost } from "../recipes/cost.ts";
import { estimateEnergy, roundEnergy } from "../recipes/energy.ts";
import { countsServings } from "../recipes/ingredient.ts";
import type { Line } from "../recipes/lines.ts";
import { formatMinutes } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { count } from "../ui/widgets.tsx";
import { formatCost, formatSaving } from "./Estimates.tsx";

/** Time, cost, calories and what offers save. The ingredients are those that are used, after the rules. */
export function Facts(props: { recipe: Row<"recipe">; ingredients: Pick<Line, "text" | "heading">[]; cost: Cost; factor?: number }) {
  const store = useStore();
  const { recipe, cost, factor = 1 } = props;
  const { prepMinutes: prep, cookMinutes: cook, servings, servingsUnit } = recipe;
  const energy = estimateEnergy(props.ingredients, (name) => meaning(store, name));
  // One serving is the same however many are cooked.
  const share = servings ? 1 / servings : factor;
  const per = !servings ? "in all" : !servingsUnit || countsServings(servingsUnit) ? "per serving" : "each";
  const missing = cost.lines.length - cost.known;
  if (!prep && !cook && energy.unsure && cost.lines.length === 0) return null;
  return (
    <dl class="facts">
      {(prep || cook) && (
        <Fact name="Time" value={formatMinutes((prep ?? 0) + (cook ?? 0))}>
          {prep && cook ? `${formatMinutes(prep)} prep` : prep ? "prep" : "cooking"}
        </Fact>
      )}
      {cost.lines.length > 0 &&
        (cost.unsure ? (
          <Fact name="Cost" value="?">
            {cost.known} of {count(cost.lines.length, "price")} known
          </Fact>
        ) : (
          <Fact name="Cost" value={formatCost(cost.kronor * share)}>
            {per}
            {missing > 0 && <span>{count(missing, "price")} missing</span>}
          </Fact>
        ))}
      {!energy.unsure && (
        <Fact name="Calories" value={roundEnergy(energy.kcal * share).toLocaleString("en")}>
          kcal {per}
        </Fact>
      )}
      <Saving cost={cost} factor={factor} />
    </dl>
  );
}

function Fact(props: { name: string; value: string; children: ComponentChildren }) {
  return (
    <div>
      <dt>{props.name}</dt>
      <dd>
        <strong>{props.value}</strong> <small>{props.children}</small>
      </dd>
    </div>
  );
}

/** What offers do to the whole cost, as half off a pinch of something is next to nothing. */
function Saving(props: { cost: Cost; factor: number }) {
  const saving = savings(props.cost);
  if (!saving) return null;
  const { kronor, share, unknown, unsure } = saving;
  if (unsure) {
    return (
      <Fact name="Offers" value="?">
        {unknown} on offer, saving unknown
      </Fact>
    );
  }
  const more = unknown > 0 ? ", maybe more" : "";
  if (kronor === 0) {
    return (
      <Fact name="Offers" value="0%">
        no cheaper than usual{more}
      </Fact>
    );
  }
  const off = formatSaving(kronor * props.factor);
  if (share === undefined) {
    return (
      <Fact name="Offers" value={`−${off}`}>
        share unknown{more}
      </Fact>
    );
  }
  return (
    <Fact name="Offers" value={`−${formatShare(share)}`}>
      {off} {props.cost.known < props.cost.lines.length ? "of known prices" : "in all"}
      {more}
    </Fact>
  );
}
