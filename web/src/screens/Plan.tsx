import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  addDays,
  addMeal,
  currentPlan,
  enqueue,
  formatDay,
  isDay,
  describeCooked,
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
  toDate,
  today,
  weekOf,
  type Slot,
} from "../plan.ts";
import { describeNeeds, homeFirst, needsByRecipe, thereNow } from "../recipes/home.ts";
import { formatMinutes, ratings } from "../recipes/recipes.ts";
import { maxLength } from "../schema.gen.ts";
import { savedWeek, saveWeek } from "../session.ts";
import { suggest } from "../suggest.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { BeanTile, Photo, Thumbnail } from "../ui/photo.tsx";
import { Link, navigate, useSearch } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet, Stars } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { AtHome, FromHome } from "./AtHome.tsx";
import { sharedWith } from "./Lists.tsx";
import { NewShared } from "./NewShared.tsx";
import { OtherVersions } from "./OtherVersions.tsx";
import { Days } from "./PlanRecipe.tsx";
import { canShop, Shopping } from "./Shopping.tsx";

/** What's being dragged, from a day or from the queue. */
type Dragged = Row<"meal"> | Row<"queued">;

/** Dragging meals between days and the queue, where both are on screen. */
interface Dragging {
  dragged: Dragged | undefined;
  onDrag: (entry: Dragged | undefined) => void;
}

/** What makes an element one that can be dragged. */
function draggable(entry: Dragged, { onDrag }: Dragging) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent & { currentTarget: HTMLElement }) => {
      // The whole of it, not only the link or photo under the pointer.
      const box = e.currentTarget.getBoundingClientRect();
      e.dataTransfer!.setDragImage(e.currentTarget, e.clientX - box.left, e.clientY - box.top);
      e.dataTransfer!.clearData();
      e.dataTransfer!.setData("text/plain", entry.title);
      e.dataTransfer!.effectAllowed = "move";
      onDrag(entry);
    },
    onDragEnd: () => onDrag(undefined),
  };
}

/** Lets what's dragged be dropped on an element, if it's wanted there. */
function useDrop(wanted: boolean, onDrop: () => void) {
  const [over, setOver] = useState(false);
  return {
    over: over && wanted,
    target: {
      onDragOver: (e: DragEvent) => {
        if (!wanted) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: (e: DragEvent & { currentTarget: HTMLElement }) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!wanted) return;
        e.preventDefault();
        onDrop();
      },
    },
  };
}

/** The meal plan: a calendar, and a queue of what to cook some time. With room for it, both at once. */
export function Plan(props: { view: "calendar" | "queue" }) {
  const store = useStore();
  const wide = useWide();
  const [dragged, setDragged] = useState<Dragged>();
  const now = today();
  const [days, showWeek] = useWeek(now);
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
  const dragging = wide && store.can("editor", plan.id) ? { dragged, onDrag: setDragged } : undefined;
  return (
    <Screen
      title={plan.name}
      full
      action={
        <>
          {wide && <ShopForWeek key={plan.id} plan={plan.id} days={days} now={now} />}
          {wide && canSwipe && (
            <Link href="/plan/swipe" class="button no-sidebar">
              <Icon name="recipe" /> Swipe
            </Link>
          )}
          <button type="button" class="icon-button" aria-label="Plans and sharing" onClick={() => setOpen("plans")}>
            <Icon name="people" />
          </button>
          {/* Last, so that it stays under the pointer while the button to shop comes and goes. */}
          {wide && <WeekChoice days={days} now={now} onShow={showWeek} />}
        </>
      }
    >
      {!wide && (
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
      )}
      <OtherVersions scope={plan.id} />
      {(wide || props.view === "calendar") && <Calendar key={plan.id} plan={plan.id} days={days} now={now} onShow={showWeek} dragging={dragging} />}
      {(wide || props.view === "queue") && <Queue key={`queue ${plan.id}`} plan={plan.id} dragging={dragging} />}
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
function askedDay(search: string): string | undefined {
  const day = new URLSearchParams(search).get("day") ?? "";
  return isDay(day) ? day : undefined;
}

/** The week to show, and how to show the one of another day. Without a day in the address, it's the last one opened. */
function useWeek(now: string): [days: string[], show: (day: string) => void] {
  const asked = askedDay(useSearch());
  const [last, setLast] = useState(() => savedWeek(now));
  const open = (day: string) => {
    saveWeek(day, now);
    setLast(savedWeek(now));
  };
  useEffect(() => {
    if (asked) open(asked);
  }, [asked]);
  const show = (day: string) => {
    open(day);
    navigate(weekOf(day).includes(now) ? "/plan" : `/plan?day=${day}`, { replace: true });
  };
  return [weekOf(asked ?? last ?? now), show];
}

interface Week {
  days: string[];
  now: string;
}

interface Turning {
  /** Shows the week of a day. */
  onShow: (day: string) => void;
}

function WeekChoice({ days, now, onShow }: Week & Turning) {
  const isNow = days.includes(now);
  const [first, last] = [days[0]!, days[6]!];
  const from = formatDay(first, "short");
  return (
    <div class="week">
      <button type="button" class="icon-button" aria-label="Previous week" onClick={() => onShow(addDays(first, -7))}>
        <Icon name="back" />
      </button>
      <span role="status">
        {/* The year once, if it's the same. */}
        {first.slice(0, 4) === last.slice(0, 4) ? from.replace(/ \d{4}$/, "") : from} – {formatDay(last, "short")}
      </span>
      <button type="button" class="this-week" disabled={isNow} onClick={() => onShow(now)}>
        This week
      </button>
      <button type="button" class="icon-button" aria-label="Next week" onClick={() => onShow(addDays(first, 7))}>
        <Icon name="next" />
      </button>
    </div>
  );
}

function ShopForWeek({ plan, days, now }: Week & { plan: string }) {
  const store = useStore();
  const [shopping, setShopping] = useState(false);
  const toShop = store.can("editor", plan) && canShop(store) ? mealsToShop(store, plan, days) : [];
  return (
    <>
      {toShop.length > 0 && (
        <button type="button" class="primary wide shop" onClick={() => setShopping(true)}>
          <Icon name="list" /> Shop for {days.includes(now) ? "this week" : "these meals"}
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
    </>
  );
}

function Calendar(props: Week & Turning & { plan: string; dragging: Dragging | undefined }) {
  const store = useStore();
  const wide = useWide();
  const { days, now, onShow, dragging } = props;
  const [adding, setAdding] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const meals = mealsByDay(store, props.plan);
  const canEdit = store.can("editor", props.plan);
  const drop = (day: string) => {
    const entry = dragging?.dragged;
    if (entry?.type === "queued") scheduleQueued(store, entry, day);
    else if (entry) store.update(entry, { date: day });
    dragging?.onDrag(undefined);
  };
  const shown = days.map((day) => (
    <Day
      key={day}
      day={day}
      now={now}
      meals={meals.get(day) ?? []}
      onAdd={canEdit ? () => setAdding(day) : undefined}
      onEdit={canEdit ? setEditing : undefined}
      dragging={dragging}
      onDrop={() => drop(day)}
    />
  ));
  const meal = editing ? store.get("meal", editing) : undefined;
  return (
    <>
      {!wide && <WeekChoice days={days} now={now} onShow={onShow} />}
      {wide ? <div class="days columns-of-days">{shown}</div> : <Weeks onTurn={(weeks) => onShow(addDays(days[0]!, 7 * weeks))}>{shown}</Weeks>}
      {!wide && <ShopForWeek plan={props.plan} days={days} now={now} />}
      {adding && <AddMeal plan={props.plan} day={adding} onClose={() => setAdding(undefined)} />}
      {meal && <EditMeal key={meal.id} meal={meal} onClose={() => setEditing(undefined)} />}
    </>
  );
}

/** How far to drag to another week, and how fast in pixels per millisecond is a flick. */
const FAR = 90;
const FLICK = 0.4;

/** A week that turns to the next one when dragged to the left, and to the previous one to the right. */
function Weeks(props: { onTurn: (weeks: 1 | -1) => void; children: ComponentChildren }) {
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; at: number; moved: boolean }>(undefined);
  const dragged = useRef(false);
  const turning = useRef(false);
  const [by, setBy] = useState(0);

  const turn = (weeks: 1 | -1) => {
    turning.current = true;
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 140;
    const aside = (side: number) => ({ transform: `translateX(${side * 110}%)` });
    const next = () => {
      props.onTurn(weeks);
      setBy(0);
      card.current?.animate([aside(weeks), { transform: "none" }], { duration, easing: "ease-out" });
      turning.current = false;
    };
    card.current!.animate(aside(-weeks), { duration, easing: "ease-in" }).finished.then(next, next);
  };

  return (
    // This stays where it is, so that a next swipe can start while a week still moves.
    <div
      class="weeks"
      onPointerDown={(e) => {
        dragged.current = false;
        if (e.button === 0 && e.isPrimary && !turning.current) drag.current = { x: e.clientX, at: e.timeStamp, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !e.isPrimary) return;
        if (!d.moved && Math.abs(e.clientX - d.x) < 10) return;
        if (!d.moved) {
          d.moved = dragged.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setBy(e.clientX - d.x);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = undefined;
        if (!d?.moved) return;
        const moved = e.clientX - d.x;
        const speed = Math.abs(moved) / Math.max(1, e.timeStamp - d.at);
        if (Math.abs(moved) > FAR || (Math.abs(moved) > 30 && speed > FLICK)) turn(moved < 0 ? 1 : -1);
        else setBy(0);
      }}
      onPointerCancel={() => {
        drag.current = undefined;
        setBy(0);
      }}
      onDragStart={(e) => e.preventDefault()} // of a link or a photo, with a mouse
      onClickCapture={(e) => {
        // Letting go isn't a tap on the meal under the finger.
        if (!dragged.current) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div ref={card} class={`days${by === 0 ? " settled" : ""}`} style={{ transform: by === 0 ? undefined : `translateX(${by}px)` }}>
        {props.children}
      </div>
    </div>
  );
}

const recipeLink = (meal: Row<"meal">) => `/recipes/${meal.recipe}${meal.servings ? `?servings=${meal.servings}` : ""}`;

function Day(props: { day: string; now: string; meals: Row<"meal">[]; onAdd: (() => void) | undefined; onEdit: ((meal: string) => void) | undefined; dragging: Dragging | undefined; onDrop: () => void }) {
  const { day, now, meals, onAdd, onEdit, dragging } = props;
  const wide = useWide();
  const dragged = dragging?.dragged;
  const { over, target } = useDrop(dragged !== undefined && !(dragged.type === "meal" && dragged.date === day), props.onDrop);
  const weekday = toDate(day).toLocaleDateString("en-GB", { weekday: "short" });
  const name = (
    <>
      {day === now && wide ? "Today" : weekday} {wide && <span>{toDate(day).getDate()}</span>}
    </>
  );
  const add = `Add to ${formatDay(day)}`;
  return (
    <section
      class={`day${day < now ? " past" : day === now ? " today" : ""}${over ? " over" : ""}`}
      aria-label={formatDay(day)}
      aria-current={day === now ? "date" : undefined}
      {...(dragging && target)}
    >
      {onAdd && meals.length > 0 ? (
        <button type="button" class="weekday" aria-label={add} onClick={onAdd}>
          {name}
          <Icon name="plus" />
        </button>
      ) : (
        <span class="weekday">{name}</span>
      )}
      {meals.length > 0 ? (
        <ul>
          {meals.map((m) => (
            <li key={m.id} {...(dragging && draggable(m, dragging))}>
              <MealRow meal={m} onEdit={onEdit && (() => onEdit(m.id))} />
            </li>
          ))}
        </ul>
      ) : onAdd ? (
        <button type="button" class="nothing" aria-label={add} onClick={onAdd}>
          <Icon name="plus" /> {over ? `Drop to cook on ${toDate(day).toLocaleDateString("en-GB", { weekday: "long" })}` : "Add a meal"}
        </button>
      ) : (
        <span class="nothing">Nothing planned</span>
      )}
    </section>
  );
}

/** Opens the recipe. What's no recipe, or one that this user can't see, opens the meal itself. */
function MealRow(props: { meal: Row<"meal">; onEdit: (() => void) | undefined }) {
  const store = useStore();
  const { meal, onEdit } = props;
  const slot = slotOf(meal);
  const title = titleOf(store, meal);
  const recipe = meal.recipe ? store.get("recipe", meal.recipe) : undefined;
  const minutes = (recipe?.prepMinutes ?? 0) + (recipe?.cookMinutes ?? 0);
  const details = [
    slot !== "dinner" && slots[slot],
    minutes > 0 && formatMinutes(minutes),
    meal.recipe && meal.servings && meal.servings !== recipe?.servings && count(meal.servings, "serving"),
    meal.shoppedAt && "on a list",
    meal.note,
  ]
    .filter(Boolean)
    .join(" · ");
  const text = (
    <span>
      <strong>{title}</strong>
      {details && <small>{details}</small>}
    </span>
  );
  if (recipe) {
    return (
      <>
        <Link href={recipeLink(meal)} class="meal">
          <Thumbnail recipe={recipe} />
          {text}
        </Link>
        {onEdit && (
          <button type="button" class="icon-button quiet" aria-label={`Change ${title}`} onClick={onEdit}>
            <Icon name="more" />
          </button>
        )}
      </>
    );
  }
  if (!onEdit) return <div class="meal">{text}</div>;
  return (
    <button type="button" class="meal" onClick={onEdit}>
      {text}
      <Icon name="more" />
    </button>
  );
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
                    <Thumbnail recipe={q.recipe ? store.get("recipe", q.recipe) : undefined} />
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

export function RecipeChoices(props: { query: string; except: Set<string | null>; onChoose: (recipe: Row<"recipe">) => void }) {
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
              <Thumbnail recipe={r} />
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
  return [minutes > 0 && formatMinutes(minutes), cooked && describeCooked(cooked)].filter(Boolean).join(" · ");
}

function Queue(props: { plan: string; dragging: Dragging | undefined }) {
  const store = useStore();
  const wide = useWide();
  const { dragging } = props;
  const dragged = dragging?.dragged;
  // What's no recipe can't be in the queue.
  const { over, target } = useDrop(dragged?.type === "meal" && Boolean(dragged.recipe), () => {
    if (dragged?.type === "meal") postpone(store, dragged);
    dragging?.onDrag(undefined);
  });
  const { toast } = useApp();
  const [planning, setPlanning] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [atHome, setAtHome] = useState(false);
  const needs = needsByRecipe(store);
  const there = thereNow(store);
  const waiting = homeFirst(queue(store, props.plan), needs);
  const canEdit = store.can("editor", props.plan);
  const more = canEdit && there.length > 0 ? homeFirst(suggest(store, props.plan, { fromHome: true }).recipes.map((s) => ({ recipe: s.recipe.id, title: s.recipe.title, row: s.recipe })), needs).slice(0, 3) : [];
  const cooked = lastCooked(store);
  const stars = ratings(store);
  const chosen = waiting.find((q) => q.id === planning);
  const addButton = canEdit && store.all("recipe").length > 0 && (
    <button type="button" class="wide" onClick={() => setAdding(true)}>
      <Icon name="plus" /> Add recipes
    </button>
  );
  return (
    <section class={over ? "queue over" : "queue"} aria-label="Queue" {...(dragging && target)}>
      {wide && (
        <div class="with-action">
          <h2>Queue</h2>
          <p class="hint">{waiting.length > 0 && `${count(waiting.length, "recipe")}${canEdit ? ". Drag one onto a day." : ""}`}</p>
          {store.all("recipe").length > 0 && (
            <button type="button" onClick={() => setAtHome(true)}>
              <Icon name="home" /> At home{there.length > 0 && `: ${count(there.length, "thing")}`}
            </button>
          )}
          {addButton}
        </div>
      )}
      {!wide && store.all("recipe").length > 0 && (
        <button type="button" class="row-link home-card" onClick={() => setAtHome(true)}>
          <Icon name="home" />
          <span>
            <strong>At home</strong>
            <small>{there.length > 0 ? there.map((h) => h.name).join(", ") : "Add what you’d like to use up"}</small>
          </span>
          <Icon name="next" />
        </button>
      )}
      {waiting.length === 0 && <p class="empty">Nothing in the queue. It’s for recipes you want to cook, but not on a certain day. Swipe through your recipes to fill it.</p>}
      <ul class="tiles" aria-label="Queue">
        {waiting.map((q) => {
          const title = titleOf(store, q);
          const recipe = q.recipe ? store.get("recipe", q.recipe) : undefined;
          const uses = recipe && describeNeeds(needs.get(recipe.id));
          const average = recipe && stars.get(recipe.id)?.average;
          const tile = (
            <>
              {wide ? <Thumbnail recipe={recipe} /> : recipe?.photo ? <Photo id={recipe.photo} class="tile" /> : <BeanTile title={title} />}
              <div class="tile-text">
                <strong>{title}</strong>
                {uses && <FromHome text={uses} />}
                {average !== undefined && <Stars value={average} />}
                <small>{recipe ? details(recipe, cooked.get(recipe.id)) : "In a book that isn’t shared with you, or deleted"}</small>
              </div>
            </>
          );
          return (
            <li key={q.id} class={dragged?.id === q.id ? "dragged" : undefined} {...(dragging && draggable(q, dragging))}>
              {recipe ? <Link href={`/recipes/${recipe.id}`}>{tile}</Link> : <div>{tile}</div>}
              {canEdit && (
                <>
                  <button type="button" class="round primary" aria-label={`Plan ${title}`} onClick={() => setPlanning(q.id)}>
                    <Icon name="plan" />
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
                </>
              )}
            </li>
          );
        })}
      </ul>
      {!wide && addButton}
      {more.length > 0 && (
        <section aria-label="More that use what’s at home">
          <h2>More that use what’s at home</h2>
          <ul class="rows">
            {more.map(({ row }) => (
              <li key={row.id}>
                <Link href={`/recipes/${row.id}`} class="row-link">
                  <Thumbnail recipe={row} />
                  <span>
                    {row.title}
                    <small>{describeNeeds(needs.get(row.id))}</small>
                  </span>
                </Link>
                <button type="button" class="icon-button" aria-label={`Add ${row.title} to the queue`} onClick={() => enqueue(store, props.plan, row)}>
                  <Icon name="plus" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {atHome && <AtHome onClose={() => setAtHome(false)} />}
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
    </section>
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
