import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { formatDay, lastCooked, today } from "../plan.ts";
import type { Line } from "../recipes/lines.ts";
import { applyRules, type Ruled } from "../recipes/rules.ts";
import { rate, ratings, readRecipe, removeRecipe, webAddress } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { goBack, Link } from "../ui/router.tsx";
import { count, Credit, Icon, Screen, Stars } from "../ui/widgets.tsx";
import { Calories, Cost, needsCredit, useCost } from "./Estimates.tsx";
import { Facts, takenOff } from "./Facts.tsx";
import { Missing } from "./Missing.tsx";
import { PlanRecipe } from "./PlanRecipe.tsx";
import { EditRule, RuledIngredient } from "./Rules.tsx";
import { canShop, Shopping } from "./Shopping.tsx";

export function Recipe(props: { id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const full = readRecipe(store, props.id);
  const [wanted, setWanted] = useState(plannedServings);
  const [planning, setPlanning] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [ruling, setRuling] = useState<Ruled<Row<"ingredient">>>();
  if (!full) return <Missing what="recipe" back="/recipes" />;
  const { recipe, ingredients, steps, tags } = full;
  const ruled = applyRules(store, ingredients);
  const used = ruled.filter((i) => !i.skip);
  const canEdit = store.can("editor", recipe.scope);
  // Without a known number of servings, it scales by whole batches.
  const usual = recipe.servings ?? 1;
  const servings = wanted ?? usual;
  const cooked = lastCooked(store).get(recipe.id);
  const source = webAddress(recipe.sourceUrl);
  const average = ratings(store, recipe.scope).get(recipe.id)?.average;
  const canList = ingredients.some((i) => !i.heading) && canShop(store);
  return (
    <Screen
      title={recipe.title}
      back={`/books/${recipe.scope}`}
      returns
      action={
        canEdit && (
          <Link href={`/recipes/${recipe.id}/edit`} class="icon-button" aria-label="Edit">
            <Icon name="edit" />
          </Link>
        )
      }
      hero={
        recipe.photo ? (
          <Photo id={recipe.photo} class="hero" alt={recipe.title} />
        ) : (
          <div class="hero beans">
            <h1>{recipe.title}</h1>
          </div>
        )
      }
      footer={
        <div class="bar">
          <button type="button" class="primary" onClick={() => setPlanning(true)}>
            <Icon name="plan" /> Plan
          </button>
          {canList && (
            <button type="button" class="round" aria-label="Add to a shopping list" onClick={() => setShopping(true)}>
              <Icon name="list" />
            </button>
          )}
        </div>
      }
    >
      <div class="about">
        {recipe.photo && <h1>{recipe.title}</h1>}
        <AtAGlance recipe={recipe} ingredients={used} factor={servings / usual}>
          <p class="hint details">
            {average !== undefined && <Stars value={average} />}
            {tags.map((t) => (
              <span key={t.id}>{t.name}</span>
            ))}
            {source ? (
              <a href={source.href} target="_blank" rel="noreferrer">
                {recipe.sourceName || source.hostname.replace(/^www\./, "")}
              </a>
            ) : (
              recipe.sourceName && <span>{recipe.sourceName}</span>
            )}
            {cooked && <span>{cooked === today() ? "On the menu today" : `Last cooked ${formatDay(cooked, "short")}`}</span>}
          </p>
        </AtAGlance>
      </div>
      {planning && <PlanRecipe recipe={recipe} servings={wanted ?? null} onClose={() => setPlanning(false)} />}

      {ingredients.length > 0 && (
        <section aria-label="Ingredients">
          <div class="with-action">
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
          </div>
          <Ingredients recipe={recipe} lines={ruled} factor={servings / usual} onChoose={setRuling} />
          <Calories recipe={recipe} ingredients={used} factor={servings / usual} />
          <Cost recipe={recipe} ingredients={used} factor={servings / usual} canEdit={canEdit} />
          <PriceCredit recipe={recipe} ingredients={used} />
          {shopping && <Shopping dishes={[{ id: recipe.id, ingredients: ingredients.filter((i) => !i.heading), factor: servings / usual }]} onClose={() => setShopping(false)} />}
          {ruling && <EditRule {...(ruling.rule ? { rule: ruling.rule } : {})} ingredient={ruling.was ?? ruling.text} onClose={() => setRuling(undefined)} />}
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
          <h2>Nutrition according to the recipe</h2>
          <p class="prose">{recipe.nutrition}</p>
        </section>
      )}

      <Rating recipe={recipe} canEdit={canEdit} />

      {canEdit && (
        <div class="danger-zone">
          <button
            type="button"
            class="danger wide"
            onClick={() => {
              const undo = removeRecipe(store, recipe);
              goBack(`/books/${recipe.scope}`);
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

type Used = { recipe: Row<"recipe">; ingredients: Line[] };

/** The facts, and what this week's offers do to the cost. */
function AtAGlance(props: Used & { factor: number; children: ComponentChildren }) {
  const cost = useCost(props.ingredients, props.recipe.scope);
  const off = takenOff(cost, props.factor);
  const names = [...new Set(cost.lines.filter((l) => l.saving).map((l) => l.name))];
  const more = names.length - 3;
  return (
    <>
      <Facts recipe={props.recipe} ingredients={props.ingredients} cost={cost} factor={props.factor} />
      {props.children}
      {off && (
        <p class="saving">
          <strong>{off}</strong> <span>with this week’s offers on {new Intl.ListFormat("en").format([...names.slice(0, 3), ...(more > 0 ? [`${more} more`] : [])])}</span>
        </p>
      )}
    </>
  );
}

function Ingredients(props: { recipe: Row<"recipe">; lines: Ruled<Row<"ingredient">>[]; factor: number; onChoose: (line: Ruled<Row<"ingredient">>) => void }) {
  const cost = useCost(props.lines.filter((i) => !i.skip), props.recipe.scope);
  const offered = new Set(cost.lines.filter((l) => l.offered).map((l) => l.text));
  return (
    <ul class="ingredients">
      {props.lines.map((i) =>
        i.heading ? (
          <li key={i.id} class="heading">
            {i.text}
          </li>
        ) : (
          <li key={i.id}>
            <button type="button" class="row-link" onClick={() => props.onChoose(i)}>
              <RuledIngredient line={i} factor={props.factor} onOffer={!i.skip && offered.has(i.text)} />
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

/** Outside the estimate that opens, as the facts at the top show prices too. */
function PriceCredit(props: Used) {
  const offers = useOffers();
  return needsCredit(useCost(props.ingredients, props.recipe.scope), offers) ? <Credit /> : null;
}

/** How many servings were planned, when coming from the calendar. */
function plannedServings(): number | undefined {
  const n = Number(new URLSearchParams(location.search).get("servings"));
  return n > 0 && Number.isFinite(n) ? n : undefined;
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
    <section class="rating" aria-label="Rating">
      {props.canEdit && (
        <>
          <h2>Your rating</h2>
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
        </>
      )}
      {all && (others || !props.canEdit) && (
        <p class="hint">
          <Stars value={all.average} /> from {all.count === 1 ? "1 person" : `${all.count} people`}
        </p>
      )}
    </section>
  );
}
