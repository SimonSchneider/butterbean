import { useState } from "preact/hooks";
import { addDays, addMeal, currentPlan, enqueue, formatDay, isDay, isQueued, mealsByDay, nameDay, openPlan, plans, titleOf, today } from "../plan.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { Icon, Sheet } from "../ui/widgets.tsx";
import { NewShared } from "./NewShared.tsx";

/** Puts a recipe on the calendar or in the queue. */
export function PlanRecipe(props: { recipe: Row<"recipe">; servings: number | null; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const [chosen, setChosen] = useState<string>();
  const { recipe, servings, onClose } = props;
  const usable = plans(store).filter((p) => store.can("editor", p.id));
  const plan = usable.find((p) => p.id === (chosen ?? currentPlan(store)?.id)) ?? usable[0];
  if (!plan) return <NewShared type="plan" title="Start a meal plan" action="Create plan" name="Meals" onClose={onClose} onCreated={setChosen} />;

  const done = (text: string, path: string) => {
    openPlan(plan.id);
    onClose();
    toast({ text, action: { label: "Open", run: () => navigate(path) } });
  };
  const queued = isQueued(store, plan.id, recipe.id);
  return (
    <Sheet title="When to cook it" onClose={onClose}>
      {usable.length > 1 && (
        <label class="field">
          <span>Plan</span>
          <select value={plan.id} onChange={(e) => setChosen(e.currentTarget.value)}>
            {usable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        class="primary wide"
        disabled={queued}
        onClick={() => {
          enqueue(store, plan.id, recipe);
          done(`${recipe.title} is in the queue`, "/plan/queue");
        }}
      >
        {queued ? "Already in the queue" : "Some time: add to the queue"}
      </button>
      <Days
        plan={plan.id}
        onChoose={(day) => {
          addMeal(store, plan.id, day, { recipe }, { servings });
          done(`${recipe.title} is planned for ${formatDay(day)}`, `/plan?day=${day}`);
        }}
      />
    </Sheet>
  );
}

/** The coming days with what's planned already, and a way to choose any other. */
export function Days(props: { plan: string; onChoose: (day: string) => void }) {
  const store = useStore();
  const [other, setOther] = useState("");
  const planned = mealsByDay(store, props.plan);
  return (
    <>
      <ul class="rows" aria-label="Days">
        {Array.from({ length: 7 }, (_, i) => addDays(today(), i)).map((day) => (
          <li key={day}>
            <button type="button" class="row-link" onClick={() => props.onChoose(day)}>
              <span>
                {nameDay(day)}
                <small>{planned.get(day)?.map((m) => titleOf(store, m)).join(", ") || "Nothing yet"}</small>
              </span>
              <Icon name="plus" />
            </button>
          </li>
        ))}
      </ul>
      <form
        class="other-day"
        onSubmit={(e) => {
          e.preventDefault();
          if (isDay(other)) props.onChoose(other);
        }}
      >
        <label class="field">
          <span>Another day</span>
          <input type="date" value={other} onInput={(e) => setOther(e.currentTarget.value)} required />
        </label>
        <button type="submit">Choose</button>
      </form>
    </>
  );
}
