import { useState } from "preact/hooks";
import {
  addDays,
  addMeal,
  currentPlan,
  enqueue,
  formatDay,
  isDay,
  lastCooked,
  mealsByDay,
  mealsToShop,
  nameDay,
  openPlan,
  plans,
  postpone,
  queue,
  scheduleQueued,
  slotOf,
  slots,
  titleOf,
  today,
  weekOf,
  type Slot,
} from "../plan.ts";
import { formatMinutes } from "../recipes/recipes.ts";
import { maxLength } from "../schema.gen.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet } from "../ui/widgets.tsx";
import { sharedWith } from "./Lists.tsx";
import { NewShared } from "./NewShared.tsx";
import { Days } from "./PlanRecipe.tsx";
import { canShop, Shopping } from "./Shopping.tsx";

/** The meal plan: a calendar, and a queue of what to cook some time. */
export function Plan(props: { view: "calendar" | "queue" }) {
  const store = useStore();
  const [open, setOpen] = useState<"plans" | "new">();
  const plan = currentPlan(store);
  const creating = open === "new" && (
    <NewShared
      key="new"
      type="plan"
      title="New meal plan"
      action="Create plan"
      name={plan ? "" : "Meals"}
      onClose={() => setOpen(undefined)}
      onCreated={(id) => {
        openPlan(id);
        setOpen(undefined);
      }}
    />
  );
  if (!plan) {
    return (
      <Screen title="Plan">
        <div class="empty">
          <p>Plan what to cook and when, on your own or with your household.</p>
          <button type="button" class="primary" onClick={() => setOpen("new")}>
            Start a meal plan
          </button>
        </div>
        {creating}
      </Screen>
    );
  }
  const waiting = queue(store, plan.id).length;
  const canSwipe = store.can("editor", plan.id) && store.all("recipe").length > 0;
  return (
    <Screen
      title={plan.name}
      action={
        <button type="button" class="icon-button" aria-label="Plans and sharing" onClick={() => setOpen("plans")}>
          <Icon name="people" />
        </button>
      }
    >
      <ul class="chips" aria-label="Views">
        <li>
          <Link href="/plan" class="chip" aria-current={props.view === "calendar" ? "page" : undefined}>
            Calendar
          </Link>
        </li>
        <li>
          <Link href="/plan/queue" class="chip" aria-current={props.view === "queue" ? "page" : undefined}>
            Queue{waiting > 0 && ` · ${waiting}`}
          </Link>
        </li>
        {canSwipe && (
          <li>
            <Link href="/plan/swipe" class="chip">
              <Icon name="recipe" /> Swipe
            </Link>
          </li>
        )}
      </ul>
      {props.view === "calendar" ? <Calendar key={plan.id} plan={plan.id} /> : <Queue key={plan.id} plan={plan.id} />}
      {open === "plans" && (
        <Sheet title="Meal plans" onClose={() => setOpen(undefined)}>
          <ul class="rows">
            {plans(store).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  class="row-link"
                  aria-current={p.id === plan.id ? "true" : undefined}
                  onClick={() => {
                    openPlan(p.id);
                    setOpen(undefined);
                  }}
                >
                  <span>
                    {p.name}
                    <small>{sharedWith(store, p.id).replace(/^ · /, "") || "Only you"}</small>
                  </span>
                  {p.id === plan.id && <Icon name="check" />}
                </button>
              </li>
            ))}
          </ul>
          <div class="choices">
            <button
              type="button"
              class="wide"
              onClick={() => {
                openPlan(plan.id);
                navigate(`/sharing/${plan.id}`);
              }}
            >
              Share or change {plan.name}
            </button>
            <button type="button" class="wide" onClick={() => setOpen("new")}>
              New meal plan
            </button>
          </div>
        </Sheet>
      )}
      {creating}
    </Screen>
  );
}

/** The day whose week to show. It's in the address, so going back from a recipe returns to it. */
function askedDay(): string | undefined {
  const day = new URLSearchParams(location.search).get("day") ?? "";
  return isDay(day) ? day : undefined;
}

function Calendar(props: { plan: string }) {
  const store = useStore();
  const [week, setWeek] = useState(askedDay);
  const [adding, setAdding] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [shopping, setShopping] = useState(false);
  const now = today();
  const days = weekOf(week ?? now);
  const isNow = days.includes(now);
  const show = (day: string | undefined) => {
    navigate(day ? `/plan?day=${day}` : "/plan", { replace: true });
    setWeek(day);
  };
  const meals = mealsByDay(store, props.plan);
  const canEdit = store.can("editor", props.plan);
  const toShop = canEdit && canShop(store) ? mealsToShop(store, props.plan, days) : [];
  const meal = editing ? store.get("meal", editing) : undefined;
  return (
    <>
      <div class="week">
        <button type="button" class="icon-button" aria-label="Previous week" onClick={() => show(addDays(days[0]!, -7))}>
          <Icon name="back" />
        </button>
        <button type="button" disabled={isNow} onClick={() => show(undefined)}>
          <span role="status">
            {formatDay(days[0]!, "short")} – {formatDay(days[6]!, "short")}
          </span>
          <small>{isNow ? "This week" : "Back to this week"}</small>
        </button>
        <button type="button" class="icon-button" aria-label="Next week" onClick={() => show(addDays(days[0]!, 7))}>
          <Icon name="next" />
        </button>
      </div>
      {days.map((day) => (
        <section key={day} class={`day${day < now ? " past" : day === now ? " today" : ""}`} aria-label={formatDay(day)}>
          <div class="with-action">
            <h2>
              {day === now && "Today, "}
              {formatDay(day)}
            </h2>
            {canEdit && (
              <button type="button" class="icon-button" aria-label={`Add to ${formatDay(day)}`} onClick={() => setAdding(day)}>
                <Icon name="plus" />
              </button>
            )}
          </div>
          {meals.has(day) && (
            <ul class="rows">
              {meals.get(day)!.map((m) => (
                <li key={m.id}>
                  <MealRow meal={m} onEdit={canEdit ? () => setEditing(m.id) : undefined} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      {toShop.length > 0 && (
        <button type="button" class="primary wide shop" onClick={() => setShopping(true)}>
          <Icon name="list" /> Shop for {isNow ? "this week" : "these meals"}
        </button>
      )}
      {shopping && (
        <Shopping
          dishes={toShop.map(({ meal: m, ingredients, factor }) => ({
            id: m.id,
            title: `${titleOf(store, m)}, ${nameDay(m.date)}`,
            hint: m.shoppedAt ? "On a list already" : undefined,
            ingredients,
            factor,
          }))}
          onAdded={(ids) => store.batch(() => toShop.forEach(({ meal: m }) => ids.has(m.id) && store.update(m, { shoppedAt: Date.now() })))}
          onClose={() => setShopping(false)}
        />
      )}
      {adding && <AddMeal plan={props.plan} day={adding} onClose={() => setAdding(undefined)} />}
      {meal && <EditMeal key={meal.id} meal={meal} onClose={() => setEditing(undefined)} />}
    </>
  );
}

const recipeLink = (meal: Row<"meal">) => `/recipes/${meal.recipe}${meal.servings ? `?servings=${meal.servings}` : ""}`;

function MealRow(props: { meal: Row<"meal">; onEdit: (() => void) | undefined }) {
  const store = useStore();
  const { meal } = props;
  const slot = slotOf(meal);
  const details = [slot !== "dinner" && slots[slot], meal.recipe && meal.servings && count(meal.servings, "serving"), meal.shoppedAt && "on a shopping list", meal.note].filter(Boolean).join(" · ");
  const text = (
    <span>
      {titleOf(store, meal)}
      {details && <small>{details}</small>}
    </span>
  );
  if (props.onEdit) {
    return (
      <button type="button" class="row-link meal" onClick={props.onEdit}>
        {text}
        <Icon name="more" />
      </button>
    );
  }
  if (meal.recipe && store.get("recipe", meal.recipe)) {
    return (
      <Link href={recipeLink(meal)} class="row-link meal">
        {text}
        <Icon name="next" />
      </Link>
    );
  }
  return <div class="row-link meal">{text}</div>;
}

function SlotField(props: { value: Slot; onChange: (slot: Slot) => void }) {
  return (
    <label class="field">
      <span>Meal</span>
      <select value={props.value} onChange={(e) => props.onChange(e.currentTarget.value as Slot)}>
        {Object.entries(slots).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

function EditMeal(props: { meal: Row<"meal">; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const { meal, onClose } = props;
  const title = titleOf(store, meal);
  const recipe = meal.recipe ? store.get("recipe", meal.recipe) : undefined;
  // Only what's changed here is written, so others' changes survive.
  const [changes, setChanges] = useState<Partial<Pick<Row<"meal">, "title" | "date" | "slot" | "servings" | "note">>>({});
  const value = { ...meal, ...changes };
  const change = (more: typeof changes) => setChanges({ ...changes, ...more });
  return (
    <Sheet title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isDay(value.date)) return;
          if (changes.title !== undefined && !changes.title.trim()) return;
          const fields = Object.entries(changes).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]);
          if (fields.length > 0) store.update(meal, Object.fromEntries(fields));
          onClose();
        }}
      >
        {recipe && (
          <Link href={recipeLink(meal)} class="button primary wide">
            <Icon name="recipe" /> Open the recipe
          </Link>
        )}
        {meal.recipe && !recipe && <p class="hint">The recipe was deleted, or is in a book that isn’t shared with you.</p>}
        {!meal.recipe && (
          <label class="field">
            <span>What</span>
            <input value={value.title} maxLength={maxLength.meal.title} onInput={(e) => change({ title: e.currentTarget.value })} required />
          </label>
        )}
        <label class="field">
          <span>Day</span>
          <input type="date" value={value.date} onInput={(e) => change({ date: e.currentTarget.value })} required />
        </label>
        <SlotField value={slotOf(value)} onChange={(slot) => change({ slot })} />
        {meal.recipe && (
          <label class="field">
            <span>Servings</span>
            <input
              type="number"
              inputMode="decimal"
              min="0.5"
              step="0.5"
              value={value.servings ?? ""}
              placeholder={recipe?.servings ? `${recipe.servings}, as in the recipe` : "As in the recipe"}
              onInput={(e) => change({ servings: e.currentTarget.valueAsNumber || null })}
            />
          </label>
        )}
        <label class="field">
          <span>Note</span>
          <input value={value.note} maxLength={maxLength.meal.note} onInput={(e) => change({ note: e.currentTarget.value })} />
        </label>
        <div class="buttons">
          <button
            type="button"
            class="danger"
            onClick={() => {
              store.remove(meal);
              onClose();
              toast({ text: `Removed ${title}`, action: { label: "Undo", run: () => store.restore(meal) } });
            }}
          >
            Remove
          </button>
          {meal.recipe && (
            <button
              type="button"
              onClick={() => {
                postpone(store, meal);
                onClose();
                toast({ text: `${title} is in the queue`, action: { label: "Open", run: () => navigate("/plan/queue") } });
              }}
            >
              To the queue
            </button>
          )}
          <button type="submit" class="primary">
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function AddMeal(props: { plan: string; day: string; onClose: () => void }) {
  const store = useStore();
  const [slot, setSlot] = useState<Slot>("dinner");
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const queued = queue(store, props.plan).filter((q) => titleOf(store, q).toLowerCase().includes(query));
  return (
    <Sheet title={nameDay(props.day)} onClose={props.onClose}>
      <SlotField value={slot} onChange={setSlot} />
      <input
        type="search"
        class="search"
        value={text}
        maxLength={maxLength.meal.title}
        placeholder="Find a recipe, or write anything"
        aria-label="What to eat"
        onInput={(e) => setText(e.currentTarget.value)}
      />
      <div class="picker">
        {query && (
          <button
            type="button"
            class="wide"
            onClick={() => {
              addMeal(store, props.plan, props.day, { title: text }, { slot });
              props.onClose();
            }}
          >
            Add “{text.trim()}”
          </button>
        )}
        {queued.length > 0 && (
          <>
            <h3>From the queue</h3>
            <ul class="rows" aria-label="From the queue">
              {queued.map((q) => (
                <li key={q.id}>
                  <button
                    type="button"
                    class="row-link"
                    onClick={() => {
                      scheduleQueued(store, q, props.day, slot);
                      props.onClose();
                    }}
                  >
                    <span>{titleOf(store, q)}</span>
                    <Icon name="plus" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <RecipeChoices
          query={query}
          except={new Set(queued.map((q) => q.recipe))}
          onChoose={(recipe) => {
            addMeal(store, props.plan, props.day, { recipe }, { slot });
            props.onClose();
          }}
        />
      </div>
    </Sheet>
  );
}

const MOST = 50;

function RecipeChoices(props: { query: string; except: Set<string | null>; onChoose: (recipe: Row<"recipe">) => void }) {
  const store = useStore();
  const found = store
    .all("recipe")
    .filter((r) => !props.except.has(r.id) && r.title.toLowerCase().includes(props.query))
    .sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1));
  const cooked = lastCooked(store);
  if (found.length === 0) return null;
  return (
    <>
      <h3>Recipes</h3>
      <ul class="rows" aria-label="Recipes">
        {found.slice(0, MOST).map((r) => (
          <li key={r.id}>
            <button type="button" class="row-link" onClick={() => props.onChoose(r)}>
              <span>
                {r.title}
                <small>{details(r, cooked.get(r.id))}</small>
              </span>
              <Icon name="plus" />
            </button>
          </li>
        ))}
      </ul>
      {found.length > MOST && <p class="hint">Search to see the other {found.length - MOST}.</p>}
    </>
  );
}

function details(recipe: Row<"recipe"> | undefined, cooked: string | undefined): string {
  const minutes = (recipe?.prepMinutes ?? 0) + (recipe?.cookMinutes ?? 0);
  return [minutes > 0 && formatMinutes(minutes), cooked && (cooked === today() ? "On the menu today" : `Last cooked ${formatDay(cooked, "short")}`)]
    .filter(Boolean)
    .join(" · ");
}

function Queue(props: { plan: string }) {
  const store = useStore();
  const { toast } = useApp();
  const [planning, setPlanning] = useState<string>();
  const [adding, setAdding] = useState(false);
  const waiting = queue(store, props.plan);
  const canEdit = store.can("editor", props.plan);
  const cooked = lastCooked(store);
  const chosen = waiting.find((q) => q.id === planning);
  return (
    <>
      {waiting.length === 0 && <p class="empty">Nothing in the queue. It’s for recipes you want to cook, but not on a certain day. Swipe through your recipes to fill it.</p>}
      <ul class="rows" aria-label="Queue">
        {waiting.map((q) => {
          const title = titleOf(store, q);
          const recipe = q.recipe ? store.get("recipe", q.recipe) : undefined;
          const text = (
            <span>
              {title}
              <small>{recipe ? details(recipe, cooked.get(recipe.id)) : "In a book that isn’t shared with you, or deleted"}</small>
            </span>
          );
          return (
            <li key={q.id}>
              {recipe ? (
                <Link href={`/recipes/${recipe.id}`} class="row-link">
                  {text}
                </Link>
              ) : (
                <div class="row-link">{text}</div>
              )}
              {canEdit && (
                <span class="actions">
                  <button type="button" aria-label={`Plan ${title}`} onClick={() => setPlanning(q.id)}>
                    Plan
                  </button>
                  <button
                    type="button"
                    class="icon-button quiet"
                    aria-label={`Remove ${title}`}
                    onClick={() => {
                      store.remove(q);
                      toast({ text: `Removed ${title}`, action: { label: "Undo", run: () => store.restore(q) } });
                    }}
                  >
                    <Icon name="close" />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {canEdit && store.all("recipe").length > 0 && (
        <button type="button" class="wide" onClick={() => setAdding(true)}>
          <Icon name="plus" /> Add recipes
        </button>
      )}
      {chosen && (
        <Sheet title={`Cook ${titleOf(store, chosen)}`} onClose={() => setPlanning(undefined)}>
          <Days
            plan={props.plan}
            onChoose={(day) => {
              const title = titleOf(store, chosen);
              scheduleQueued(store, chosen, day);
              setPlanning(undefined);
              toast({ text: `${title} is planned for ${formatDay(day)}`, action: { label: "Open", run: () => navigate(`/plan?day=${day}`) } });
            }}
          />
        </Sheet>
      )}
      {adding && <AddToQueue plan={props.plan} onClose={() => setAdding(false)} />}
    </>
  );
}

/** Stays open, to add several. What's added leaves the choices. */
function AddToQueue(props: { plan: string; onClose: () => void }) {
  const store = useStore();
  const [text, setText] = useState("");
  return (
    <Sheet title="Add to the queue" onClose={props.onClose}>
      <input type="search" class="search" value={text} placeholder="Find a recipe" aria-label="Find a recipe" onInput={(e) => setText(e.currentTarget.value)} />
      <div class="picker">
        <RecipeChoices
          query={text.trim().toLowerCase()}
          except={new Set(queue(store, props.plan).map((q) => q.recipe))}
          onChoose={(recipe) => enqueue(store, props.plan, recipe)}
        />
      </div>
      <div class="buttons">
        <button type="button" class="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
