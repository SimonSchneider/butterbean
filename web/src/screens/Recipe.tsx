import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { describeCooked, lastCooked } from "../plan.ts";
import { sections, type Line } from "../recipes/lines.ts";
import { applyRules, type Ruled } from "../recipes/rules.ts";
import { formatServings, ratings, removeRecipe, webAddress } from "../recipes/recipes.ts";
import { wholeRecipe, type PartIngredient, type Subrecipe } from "../recipes/subrecipes.ts";
import { savedCooking } from "../session.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { goBack, Link } from "../ui/router.tsx";
import { Credit, Icon, Screen, Stars } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { Calories, Cost, needsCredit, useCost } from "./Estimates.tsx";
import { Facts, takenOff } from "./Facts.tsx";
import { Missing } from "./Missing.tsx";
import { OtherVersions } from "./OtherVersions.tsx";
import { PlanRecipe } from "./PlanRecipe.tsx";
import { Rating } from "./Rating.tsx";
import { EditRule, RuledIngredient } from "./Rules.tsx";
import { canShop, Shopping } from "./Shopping.tsx";
import { AddSubrecipe, ChangeSubrecipe, SubrecipeHeading } from "./Subrecipes.tsx";

export function Recipe(props: { id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const wide = useWide();
  const full = wholeRecipe(store, props.id);
  const [wanted, setWanted] = useState(plannedServings);
  const [planning, setPlanning] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [ruling, setRuling] = useState<Ruled<Row<"ingredient">>>();
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<string>();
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
  const changed = ingredients.find((i) => i.link?.id === changing)?.link;
  const edit = canEdit && (
    <Link href={`/recipes/${recipe.id}/edit`} class="icon-button" aria-label="Edit">
      <Icon name="edit" />
    </Link>
  );
  // On a phone they're round and at the bottom. With more room, they say what they do.
  const actions = (
    <div class="bar">
      {steps.length > 0 ? (
        <>
          <Link href={`/recipes/${recipe.id}/cook${wanted ? `?servings=${wanted}` : ""}`} class="button primary">
            <Icon name="pot" /> {savedCooking(recipe.id) ? "Continue cooking" : "Cook"}
          </Link>
          <button type="button" class="round" aria-label="Plan" onClick={() => setPlanning(true)}>
            <Icon name="plan" /> {wide && "Plan"}
          </button>
        </>
      ) : (
        <button type="button" class="primary" onClick={() => setPlanning(true)}>
          <Icon name="plan" /> Plan
        </button>
      )}
      {canList && (
        <button type="button" class="round" aria-label={wide ? undefined : "Add to a shopping list"} onClick={() => setShopping(true)}>
          <Icon name="list" /> {wide && "Add to a list"}
        </button>
      )}
    </div>
  );
  const about = (
    <div class="about">
      {(recipe.photo || wide) && <h1>{recipe.title}</h1>}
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
          {cooked && <span>{describeCooked(cooked)}</span>}
        </p>
      </AtAGlance>
    </div>
  );
  return (
    <Screen
      title={recipe.title}
      back={`/books/${recipe.scope}`}
      returns
      full
      bare={wide}
      action={edit}
      hero={
        recipe.photo ? (
          <Photo id={recipe.photo} class="hero" alt={recipe.title} />
        ) : (
          <div class="hero beans">
            <h1>{recipe.title}</h1>
          </div>
        )
      }
      footer={!wide && actions}
    >
      {wide ? (
        <div class="recipe-top">
          {recipe.photo ? <Photo id={recipe.photo} class="hero" alt={recipe.title} /> : <div class="hero beans" />}
          <div>
            <div class="with-action">
              <Link href={`/books/${recipe.scope}`} class="back-link" onFollow={(href) => goBack(href)}>
                <Icon name="back" /> Back
              </Link>
              {edit}
            </div>
            {about}
            {actions}
          </div>
        </div>
      ) : (
        about
      )}
      {planning && <PlanRecipe recipe={recipe} servings={wanted ?? null} onClose={() => setPlanning(false)} />}

      <OtherVersions scope={recipe.scope} about={recipe.id} />

      <div class="recipe-body">
        {(ingredients.length > 0 || canEdit) && (
          <section aria-label="Ingredients">
            <div class="with-action">
              <h2>Ingredients</h2>
              {ingredients.length > 0 && (
                <div class="stepper">
                  <button type="button" class="icon-button" aria-label="Fewer" disabled={servings <= 1} onClick={() => setWanted(Math.max(1, Math.ceil(servings) - 1))}>
                    <Icon name="minus" />
                  </button>
                  <span role="status">{formatServings(recipe, servings)}</span>
                  <button type="button" class="icon-button" aria-label="More" onClick={() => setWanted(Math.floor(servings) + 1)}>
                    <Icon name="plus" />
                  </button>
                </div>
              )}
            </div>
            <Ingredients recipe={recipe} lines={ruled} factor={servings / usual} onChoose={setRuling} onChange={(link) => setChanging(link.id)} />
            {canEdit && (
              <button type="button" class="add-subrecipe" onClick={() => setAdding(true)}>
                <Icon name="plus" /> Use another recipe in this one
              </button>
            )}
            <Calories recipe={recipe} ingredients={used} factor={servings / usual} />
            <Cost recipe={recipe} ingredients={used} factor={servings / usual} canEdit={canEdit} />
            <PriceCredit recipe={recipe} ingredients={used} />
            {shopping && <Shopping dishes={[{ id: recipe.id, ingredients: ingredients.filter((i) => !i.heading), factor: servings / usual }]} onClose={() => setShopping(false)} />}
            {adding && <AddSubrecipe recipe={recipe} onClose={() => setAdding(false)} />}
            {changed && <ChangeSubrecipe link={changed} factor={servings / usual} onClose={() => setChanging(undefined)} />}
            {ruling && <EditRule {...(ruling.rule ? { rule: ruling.rule } : {})} ingredient={ruling.was ?? ruling.text} onClose={() => setRuling(undefined)} />}
          </section>
        )}
        <div>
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
        </div>
      </div>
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

function Ingredients(props: { recipe: Row<"recipe">; lines: Ruled<PartIngredient>[]; factor: number; onChoose: (line: Ruled<Row<"ingredient">>) => void; onChange: (link: Subrecipe) => void }) {
  const cost = useCost(props.lines.filter((i) => !i.skip), props.recipe.scope);
  const offered = new Set(cost.lines.filter((l) => l.offered).map((l) => l.text));
  return (
    <ul class="ingredients">
      {props.lines.map((i) =>
        i.heading ? (
          <li key={i.id} class="heading">
            {i.link ? <SubrecipeHeading link={i.link} factor={props.factor} onChange={props.onChange} /> : i.text}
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

/** How many servings to show, when coming from the calendar or going on to cook. */
export function plannedServings(): number | undefined {
  const n = Number(new URLSearchParams(location.search).get("servings"));
  return n > 0 && Number.isFinite(n) ? n : undefined;
}
