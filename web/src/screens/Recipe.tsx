import { useState } from "preact/hooks";
import { formatDay, lastCooked, today } from "../plan.ts";
import { scaleIngredient } from "../recipes/ingredient.ts";
import { addToList, isPantry } from "../recipes/shopping.ts";
import type { Line } from "../recipes/lines.ts";
import { formatMinutes, rate, ratings, readRecipe, removeRecipe, webAddress } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";
import { PlanRecipe } from "./PlanRecipe.tsx";

export function Recipe(props: { id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const full = readRecipe(store, props.id);
  const [wanted, setWanted] = useState(plannedServings);
  const [planning, setPlanning] = useState(false);
  const [shopping, setShopping] = useState(false);
  if (!full) return <Missing what="recipe" back="/recipes" />;
  const { recipe, ingredients, steps, tags } = full;
  const canEdit = store.can("editor", recipe.scope);
  // Without a known number of servings, it scales by whole batches.
  const usual = recipe.servings ?? 1;
  const servings = wanted ?? usual;
  const cooked = lastCooked(store).get(recipe.id);
  const source = webAddress(recipe.sourceUrl);
  const times = [
    recipe.prepMinutes && `${formatMinutes(recipe.prepMinutes)} preparation`,
    recipe.cookMinutes && `${formatMinutes(recipe.cookMinutes)} cooking`,
  ].filter(Boolean);
  return (
    <Screen
      title={recipe.title}
      back={`/books/${recipe.scope}`}
      action={
        canEdit && (
          <Link href={`/recipes/${recipe.id}/edit`} class="icon-button" aria-label="Edit">
            <Icon name="edit" />
          </Link>
        )
      }
    >
      {recipe.photo && <Photo id={recipe.photo} class="photo" alt={recipe.title} />}
      {/* The header has room for one line only. */}
      {recipe.title.length > 24 && <p class="full-title">{recipe.title}</p>}
      {(source || recipe.sourceName) && (
        <p class="hint">
          From{" "}
          {source ? (
            <a href={source.href} target="_blank" rel="noreferrer">
              {recipe.sourceName || source.hostname.replace(/^www\./, "")}
            </a>
          ) : (
            recipe.sourceName
          )}
        </p>
      )}
      {times.length > 0 && <p class="hint">{times.join(" · ")}</p>}
      {tags.length > 0 && <p class="hint">{tags.map((t) => t.name).join(" · ")}</p>}
      {cooked && <p class="hint">{cooked === today() ? "On the menu today" : `Last cooked ${formatDay(cooked, "short")}`}</p>}
      <Rating recipe={recipe} canEdit={canEdit} />
      <button type="button" class="wide shop" onClick={() => setPlanning(true)}>
        <Icon name="plan" /> Plan
      </button>
      {planning && <PlanRecipe recipe={recipe} servings={wanted ?? null} onClose={() => setPlanning(false)} />}

      {ingredients.length > 0 && (
        <section aria-label="Ingredients">
          <h2>Ingredients</h2>
          <div class="stepper">
            <button type="button" class="icon-button" aria-label="Fewer" disabled={servings <= 1} onClick={() => setWanted(Math.max(1, Math.ceil(servings) - 1))}>
              <Icon name="minus" />
            </button>
            <span role="status">{recipe.servings ? `${format(servings)} ${recipe.servingsUnit || (servings === 1 ? "serving" : "servings")}` : `${servings} × ${recipe.servingsUnit || "the recipe"}`}</span>
            <button type="button" class="icon-button" aria-label="More" onClick={() => setWanted(Math.floor(servings) + 1)}>
              <Icon name="plus" />
            </button>
          </div>
          <ul class="ingredients">
            {ingredients.map((i) =>
              i.heading ? (
                <li key={i.id} class="heading">
                  {i.text}
                </li>
              ) : (
                <li key={i.id}>{scaleIngredient(i.text, servings / usual)}</li>
              ),
            )}
          </ul>
          {ingredients.some((i) => !i.heading) && store.all("list").some((l) => store.can("editor", l.id)) && (
            <button type="button" class="primary wide shop" onClick={() => setShopping(true)}>
              <Icon name="list" /> Add to a shopping list
            </button>
          )}
          {shopping && <Shopping ingredients={ingredients.filter((i) => !i.heading)} factor={servings / usual} onClose={() => setShopping(false)} />}
        </section>
      )}

      {steps.length > 0 && (
        <section aria-label="Steps">
          <h2>Steps</h2>
          {sections(steps).map((s, n) => (
            <div key={n}>
              {s.heading && <h3>{s.heading}</h3>}
              <ol class="steps">
                {s.lines.map((l) => (
                  <li key={l.id}>{l.text}</li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      )}

      {recipe.notes && (
        <section aria-label="Notes">
          <h2>Notes</h2>
          <p class="prose">{recipe.notes}</p>
        </section>
      )}
      {recipe.nutrition && (
        <section aria-label="Nutrition">
          <h2>Nutrition</h2>
          <p class="prose">{recipe.nutrition}</p>
        </section>
      )}

      {canEdit && (
        <div class="danger-zone">
          <button
            type="button"
            class="danger wide"
            onClick={() => {
              const undo = removeRecipe(store, recipe);
              navigate(`/books/${recipe.scope}`);
              toast({ text: `Deleted ${recipe.title}`, action: { label: "Undo", run: undo } });
            }}
          >
            Delete recipe
          </button>
        </div>
      )}
    </Screen>
  );
}

/** How many servings were planned, when coming from the calendar. */
function plannedServings(): number | undefined {
  const n = Number(new URLSearchParams(location.search).get("servings"));
  return n > 0 && Number.isFinite(n) ? n : undefined;
}

const LAST_LIST = "butterbean.lastList";

/** Chooses what to buy and for which list. */
function Shopping(props: { ingredients: Row<"ingredient">[]; factor: number; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const lists = store
    .all("list")
    .filter((l) => store.can("editor", l.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const [skipped, setSkipped] = useState(() => new Set(props.ingredients.filter((i) => isPantry(i.name)).map((i) => i.id)));
  const [chosen, setChosen] = useState(() => localStorage.getItem(LAST_LIST));
  const list = lists.find((l) => l.id === chosen) ?? lists[0];
  const wanted = props.ingredients.filter((i) => !skipped.has(i.id));
  return (
    <Sheet title="Add to a shopping list" onClose={props.onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!list || wanted.length === 0) return;
          addToList(store, list.id, wanted, props.factor);
          localStorage.setItem(LAST_LIST, list.id);
          props.onClose();
          toast({ text: `Added ${count(wanted.length, "ingredient")} to ${list.name}`, action: { label: "Open", run: () => navigate(`/lists/${list.id}`) } });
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
        <ul class="items" aria-label="What to buy">
          {props.ingredients.map((i) => (
            <li key={i.id}>
              <label>
                <input
                  type="checkbox"
                  checked={!skipped.has(i.id)}
                  onChange={() => {
                    const next = new Set(skipped);
                    if (!next.delete(i.id)) next.add(i.id);
                    setSkipped(next);
                  }}
                />
                <span class="bean">
                  <Icon name="check" />
                </span>
                <span class="wanted">{scaleIngredient(i.text, props.factor)}</span>
              </label>
            </li>
          ))}
        </ul>
        <div class="buttons sticky">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary" disabled={!list || wanted.length === 0}>
            Add {count(wanted.length, "ingredient")}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function format(n: number): string {
  return String(Number(n.toFixed(1)));
}

function sections<T extends Line>(lines: T[]): { heading?: string; lines: T[] }[] {
  const out: { heading?: string; lines: T[] }[] = [];
  for (const l of lines) {
    if (l.heading) out.push({ heading: l.text, lines: [] });
    else if (out.length === 0) out.push({ lines: [l] });
    else out.at(-1)!.lines.push(l);
  }
  return out;
}

function Rating(props: { recipe: Row<"recipe">; canEdit: boolean }) {
  const store = useStore();
  const { user } = useApp();
  const { recipe } = props;
  const mine = store.all("rating", recipe.scope).find((r) => r.recipe === recipe.id && r.user === user.id)?.stars ?? 0;
  const all = ratings(store, recipe.scope).get(recipe.id);
  const others = all && all.count > (mine ? 1 : 0);
  if (!props.canEdit && !all) return null;
  return (
    <div class="rating">
      {props.canEdit && (
        <div role="group" aria-label="Your rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              class={`icon-button star${n <= mine ? " on" : ""}`}
              aria-label={count(n, "star")}
              aria-pressed={n === mine}
              onClick={() => rate(store, recipe, user.id, n === mine ? null : n)}
            >
              <Icon name="star" />
            </button>
          ))}
        </div>
      )}
      {all && (others || !props.canEdit) && (
        <span class="hint">
          ★ {Number(all.average.toFixed(1))} from {all.count === 1 ? "1 person" : `${all.count} people`}
        </span>
      )}
    </div>
  );
}
