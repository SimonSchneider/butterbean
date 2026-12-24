import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { meaning } from "../lists.ts";
import { myBranches, offersOn } from "../offers/offers.ts";
import { currentPlan, queue } from "../plan.ts";
import { applyRules } from "../recipes/rules.ts";
import { readRecipe } from "../recipes/recipes.ts";
import { isPantry } from "../recipes/shopping.ts";
import { answer, suggest, type Suggestion } from "../suggest.ts";
import type { Row } from "../sync/store.ts";
import { useOffers, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Credit, Icon, Screen, Sheet } from "../ui/widgets.tsx";
import { formatSaving, needsCredit, useCost } from "./Estimates.tsx";
import { Facts } from "./Facts.tsx";
import { Missing } from "./Missing.tsx";
import { RuledIngredient } from "./Rules.tsx";

const PATH = "/plan/swipe";

/** Suggests recipes one at a time. A yes puts the recipe in the plan's queue. */
export function Swipe() {
  const store = useStore();
  const [from, setFrom] = useState("");
  const plan = currentPlan(store);
  if (!plan || !store.can("editor", plan.id)) return <Missing what="meal plan" back="/plan" />;
  const waiting = queue(store, plan.id).length;
  return (
    <Screen
      title="Swipe"
      back="/plan/queue"
      action={
        <Link href="/plan/queue" class="chip">
          Queue{waiting > 0 && ` · ${waiting}`}
        </Link>
      }
    >
      <div class="swipe">
        <Source value={from} onChange={setFrom} />
        <Deck key={`${plan.id} ${from}`} plan={plan.id} from={from} />
      </div>
    </Screen>
  );
}

/** Chooses a book or a tag, as "book:…" or "tag:…", or "" for everything. */
function Source(props: { value: string; onChange: (from: string) => void }) {
  const store = useStore();
  const books = store.all("book").sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const tags = new Map(store.all("recipeTag").map((t) => [t.name.toLowerCase(), t.name]));
  if (books.length < 2 && tags.size === 0) return null;
  return (
    <select aria-label="Recipes from" value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
      <option value="">All recipes</option>
      {books.length > 1 && (
        <optgroup label="Books">
          {books.map((b) => (
            <option key={b.id} value={`book:${b.id}`}>
              {b.name}
            </option>
          ))}
        </optgroup>
      )}
      {tags.size > 0 && (
        <optgroup label="Tags">
          {[...tags].sort(([a], [b]) => a.localeCompare(b)).map(([key, name]) => (
            <option key={key} value={`tag:${key}`}>
              {name}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}

function Deck(props: { plan: string; from: string }) {
  const store = useStore();
  const offers = useOffers();
  const shops = myBranches(store);
  const [againSince, setAgainSince] = useState<number>();
  const [undos, setUndos] = useState<{ recipe: string; undo: () => void }[]>([]);
  const [looking, setLooking] = useState<string>();
  // The cards on screen stay there, whatever happens to the points of others.
  const onScreen = useRef([new URLSearchParams(location.search).get("recipe")]);
  const top = useRef<{ leave: (yes: boolean) => void }>(null);

  const { recipes, resting } = suggest(store, props.plan, {
    book: props.from.startsWith("book:") ? props.from.slice(5) : undefined,
    tag: props.from.startsWith("tag:") ? props.from.slice(4) : undefined,
    againSince,
    isOnOffer: shops.length > 0 ? (name) => offersOn(offers, meaning(store, name), shops).length > 0 : undefined,
  });
  const kept = onScreen.current.flatMap((id) => recipes.find((s) => s.recipe.id === id) ?? []);
  const cards = [...kept, ...recipes.filter((s) => !kept.includes(s))].slice(0, 2);
  onScreen.current = cards.map((s) => s.recipe.id);

  const undo = () => {
    const last = undos.at(-1);
    if (!last) return;
    onScreen.current = [last.recipe, ...onScreen.current];
    setUndos(undos.slice(0, -1));
    last.undo();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || e.target instanceof HTMLSelectElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") top.current?.leave(false);
      if (e.key === "ArrowRight") top.current?.leave(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <div class="deck">
        {cards.length === 0 && (
          <div class="empty">
            <p>{resting > 0 || undos.length > 0 ? "That’s all for now. What you pass on comes back after a week or more." : "There’s nothing to suggest here. Recipes that are planned or in the queue are left out."}</p>
            <div class="choices">
              <Link href="/plan/queue" class="button primary">
                Go to the queue
              </Link>
              {resting > 0 && (
                <button type="button" onClick={() => setAgainSince(Date.now())}>
                  See the {count(resting, "recipe")} you passed on
                </button>
              )}
            </div>
          </div>
        )}
        {cards.map((s, i) => (
          <Card
            key={s.recipe.id}
            suggestion={s}
            behind={i > 0}
            handle={i === 0 ? top : undefined}
            onOpen={() => setLooking(s.recipe.id)}
            onAnswer={(yes) => {
              const takeBack = answer(store, props.plan, s.recipe, yes);
              setUndos((u) => [...u, { recipe: s.recipe.id, undo: takeBack }]);
            }}
          />
        ))}
      </div>
      <div class="answers">
        <button type="button" disabled={cards.length === 0} onClick={() => top.current?.leave(false)}>
          <Icon name="close" /> Not now
        </button>
        <button type="button" class="icon-button" aria-label="Undo" disabled={undos.length === 0} onClick={undo}>
          <Icon name="undo" />
        </button>
        <button type="button" class="primary" disabled={cards.length === 0} onClick={() => top.current?.leave(true)}>
          <Icon name="check" /> Yes
        </button>
      </div>
      {looking && <Look recipe={looking} onClose={() => setLooking(undefined)} />}
    </>
  );
}

/** How far to drag for an answer, and how fast in pixels per millisecond is a flick. */
const FAR = 110;
const FLICK = 0.5;

function Card(props: {
  suggestion: Suggestion;
  behind: boolean;
  handle: { current: { leave: (yes: boolean) => void } | null } | undefined;
  onOpen: () => void;
  onAnswer: (yes: boolean) => void;
}) {
  const { recipe, reasons } = props.suggestion;
  const card = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; at: number; moved: boolean }>(undefined);
  const dragged = useRef(false);
  const leaving = useRef(false);
  const [by, setBy] = useState(0);

  const leave = (yes: boolean) => {
    if (leaving.current) return;
    leaving.current = true;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const out = { transform: `translateX(${yes ? 120 : -120}%) rotate(${yes ? 15 : -15}deg)` };
    // It's answered either way, also if the animation is cut short.
    const done = () => props.onAnswer(yes);
    card.current!.animate(out, { duration: calm ? 0 : 200, easing: "ease-in", fill: "forwards" }).finished.then(done, done);
  };
  useEffect(() => {
    if (props.handle) props.handle.current = { leave };
  });

  // The same element every time, so that dragging doesn't work it all out again.
  const summary = useMemo(() => <Summary recipe={recipe} reasons={reasons} />, [recipe, reasons.join("\n")]);

  const release = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = undefined;
    if (!d?.moved) return;
    const moved = e.clientX - d.x;
    const speed = moved / Math.max(1, e.timeStamp - d.at);
    if (Math.abs(moved) > FAR || (Math.abs(moved) > 30 && Math.abs(speed) > FLICK)) leave(moved > 0);
    else setBy(0);
  };

  return (
    <article
      ref={card}
      class={`suggestion${props.behind ? " behind" : ""}${by === 0 ? " settled" : ""}`}
      aria-label={recipe.title}
      inert={props.behind}
      style={{ transform: by === 0 ? undefined : `translateX(${by}px) rotate(${by / 25}deg)` }}
      onPointerDown={(e) => {
        dragged.current = false;
        if (e.button === 0 && e.isPrimary && !leaving.current) drag.current = { x: e.clientX, at: e.timeStamp, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !e.isPrimary) return;
        if (!d.moved && Math.abs(e.clientX - d.x) < 8) return;
        if (!d.moved) {
          d.moved = dragged.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        setBy(e.clientX - d.x);
      }}
      onPointerUp={release}
      onPointerCancel={() => {
        drag.current = undefined;
        setBy(0);
      }}
      onClick={() => !dragged.current && !leaving.current && props.onOpen()}
    >
      {recipe.photo && <Photo id={recipe.photo} class="suggestion-photo" />}
      {Math.abs(by) > 30 && <span class={by > 0 ? "verdict yes" : "verdict"}>{by > 0 ? "Yes" : "Not now"}</span>}
      {summary}
      <div class="card-actions">
        <button type="button">Details</button>
      </div>
    </article>
  );
}

/** What helps to decide. What doesn't fit scrolls. */
function Summary(props: { recipe: Row<"recipe">; reasons: string[] }) {
  const store = useStore();
  const offers = useOffers();
  const { recipe, reasons } = props;
  const ingredients = applyRules(store, readRecipe(store, recipe.id)?.ingredients ?? []);
  const used = ingredients.filter((i) => !i.skip);
  const cost = useCost(used, recipe.scope);
  const deals = new Map(cost.lines.filter((l) => l.offered).map((l) => [l.text, l.saving]));
  const books = store.all("book");
  return (
    <div class="suggestion-text">
      <h2>{recipe.title}</h2>
      <Facts recipe={recipe} ingredients={used} cost={cost} />
      <div class="scrolls">
        {reasons.length > 0 && (
          <ul class="reasons" aria-label="Why this one">
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <ul class="ingredients" aria-label="Ingredients">
          {ingredients.map((i) => (
            <li key={i.id} class={i.heading ? "heading" : undefined}>
              {i.heading ? i.text : <RuledIngredient line={i} factor={1} />}
              {!i.heading && !i.skip && deals.has(i.text) && <small class="deal">{deals.get(i.text) ? `On offer, ${formatSaving(deals.get(i.text)!)} off` : "On offer"}</small>}
            </li>
          ))}
        </ul>
        {books.length > 1 && <p class="hint">In {store.get("book", recipe.scope)?.name}</p>}
        {needsCredit(cost, offers) && <Credit />}
      </div>
    </div>
  );
}

function Look(props: { recipe: string; onClose: () => void }) {
  const store = useStore();
  const offers = useOffers();
  const shops = myBranches(store);
  const full = readRecipe(store, props.recipe);
  if (!full) return null;
  const { recipe, ingredients } = full;
  return (
    <Sheet title={recipe.title} onClose={props.onClose}>
      <div class="picker">
        {ingredients.length === 0 && <p class="hint">No ingredients written down.</p>}
        <ul class="ingredients" aria-label="Ingredients">
          {applyRules(store, ingredients).map((i) => (
            <li key={i.id} class={i.heading ? "heading" : undefined}>
              {i.heading ? i.text : <RuledIngredient line={i} factor={1} />}
              {!i.heading &&
                !i.skip &&
                !isPantry(i.name) &&
                offersOn(offers, meaning(store, i.name), shops).map(({ offer, shop }) => (
                  <small key={shop.id}>{[shop.name, offer.name, offer.deal, offer.member && "members"].filter(Boolean).join(" · ")}</small>
                ))}
            </li>
          ))}
        </ul>
        {shops.some((s) => offers.status(s)?.credit) && <Credit />}
      </div>
      <div class="buttons">
        <button
          type="button"
          onClick={() => {
            // Going back from the recipe returns to its card.
            navigate(`${PATH}?recipe=${recipe.id}`, { replace: true });
            navigate(`/recipes/${recipe.id}`);
          }}
        >
          Open the recipe
        </button>
        <button type="button" class="primary" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Sheet>
  );
}
