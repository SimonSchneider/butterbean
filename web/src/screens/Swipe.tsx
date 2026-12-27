import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { meaning } from "../lists.ts";
import { myBranches, offersOn } from "../offers/offers.ts";
import { currentPlan, queue } from "../plan.ts";
import { describeNeeds, stockOf, thereNow } from "../recipes/home.ts";
import { applyRules } from "../recipes/rules.ts";
import { allTags, formatServings, ratings, setTag, tagKey } from "../recipes/recipes.ts";
import { wholeRecipe } from "../recipes/subrecipes.ts";
import { isPantry } from "../recipes/shopping.ts";
import { answer, canStartOver, isLeftOut, leaveOut, startOver, suggest, type Suggestion } from "../suggest.ts";
import type { Row, Store } from "../sync/store.ts";
import { useOffers, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Credit, Icon, Screen, Sheet, Stars } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { FromHome } from "./AtHome.tsx";
import { needsCredit, useCost } from "./Estimates.tsx";
import { Facts, takenOff } from "./Facts.tsx";
import { Missing } from "./Missing.tsx";
import { RuledIngredient } from "./Rules.tsx";
import { TagSearch } from "./Tags.tsx";

const PATH = "/plan/swipe";

/** Suggests recipes one at a time. A yes puts the recipe in the plan's queue. */
export function Swipe() {
  const store = useStore();
  const [from, setFrom] = useState("");
  const deck = useRef<{ startOver: () => void }>(null);
  const plan = currentPlan(store);
  if (!plan || !store.can("editor", plan.id)) return <Missing what="meal plan" back="/plan" />;
  const waiting = queue(store, plan.id).length;
  return (
    <Screen
      title="Swipe"
      full
      back="/plan/queue"
      action={
        <div class="swipe-actions">
          <button type="button" class="icon-button" aria-label="Start over" title="Start over" disabled={!canStartOver(store, plan.id)} onClick={() => deck.current?.startOver()}>
            <Icon name="restart" />
          </button>
          <Link href="/plan/queue" class="chip">
            Queue{waiting > 0 && ` · ${waiting}`}
          </Link>
        </div>
      }
      heading={hasGroups(store, plan.id) && <Source plan={plan} value={from} onChange={setFrom} />}
    >
      <div class="swipe">
        <Deck key={`${plan.id} ${from}`} plan={plan.id} from={from} handle={deck} />
      </div>
    </Screen>
  );
}

/** Whether there's anything to choose from, or to leave out. */
function hasGroups(store: Store, plan: string): boolean {
  return store.all("book").length > 1 || allTags(store).size > 0 || store.all("leftOut", plan).length > 0 || thereNow(store).length > 0 || hasUnrated(store);
}

/** Whether some recipes are rated and others aren't. */
function hasUnrated(store: Store): boolean {
  const rated = ratings(store);
  return rated.size > 0 && store.all("recipe").some((r) => !rated.has(r.id));
}

/** Chooses a book or a tag, as "book:…" or "tag:…", "home" for what uses things at home, "unrated", or "" for everything. */
function Source(props: { plan: Row<"plan">; value: string; onChange: (from: string) => void }) {
  const store = useStore();
  const [choosing, setChoosing] = useState(false);
  const plan = props.plan.id;
  const books = store.all("book").sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const tags = [...allTags(store)].sort(([a], [b]) => a.localeCompare(b));
  const without = [
    ...books.filter((b) => isLeftOut(store, plan, { book: b.id })).map((b) => b.name),
    ...tags.filter(([tag]) => isLeftOut(store, plan, { tag })).map(([, name]) => name),
  ];
  return (
    <div class="source">
      <select aria-label="Recipes from" value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
        <option value="">{without.length > 0 ? `All except ${without.join(", ")}` : "All recipes"}</option>
        {(thereNow(store).length > 0 || props.value === "home") && <option value="home">Uses what’s at home</option>}
        {(hasUnrated(store) || props.value === "unrated") && <option value="unrated">Not rated yet</option>}
        {books.length > 1 && (
          <optgroup label="Books">
            {books.map((b) => (
              <option key={b.id} value={`book:${b.id}`}>
                {b.name}
              </option>
            ))}
          </optgroup>
        )}
        {tags.length > 0 && (
          <optgroup label="Tags">
            {tags.map(([key, name]) => (
              <option key={key} value={`tag:${key}`}>
                {name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <button type="button" class="icon-button" aria-label="What to leave out" onClick={() => setChoosing(true)}>
        <Icon name="settings" />
      </button>
      {choosing && <LeaveOut plan={props.plan} onClose={() => setChoosing(false)} />}
    </div>
  );
}

/** Chooses the books and tags that are never suggested. */
function LeaveOut(props: { plan: Row<"plan">; onClose: () => void }) {
  const store = useStore();
  const plan = props.plan.id;
  // What's left out stays here also when nothing has the tag any more.
  const tags = new Map([...store.all("leftOut", plan).filter((l) => l.tag).map((l) => [l.tag, l.tag] as const), ...allTags(store)]);
  const books = store.all("book").sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const chip = (key: string, name: string, group: { book: string } | { tag: string }) => {
    const out = isLeftOut(store, plan, group);
    return (
      <button key={key} type="button" class="chip" aria-pressed={out} onClick={() => leaveOut(store, plan, group, !out)}>
        {out && <Icon name="close" />} {name}
      </button>
    );
  };
  return (
    <Sheet title="Leave out of swipe mode" onClose={props.onClose}>
      <p class="hint">
        Tap what you don’t want suggested. You still find it in Recipes, and can plan it yourself.
        {store.scope(plan)!.members > 1 || store.scope(plan)!.households.length > 0 ? ` This goes for everyone in ${props.plan.name}.` : ""}
      </p>
      <div class="picker groups">
        {tags.size > 0 && (
          <>
            <h3>Tags</h3>
            <div class="chips wrap" role="group" aria-label="Tags">
              {[...tags].sort(([a], [b]) => a.localeCompare(b)).map(([tag, name]) => chip(tag, name, { tag }))}
            </div>
          </>
        )}
        <h3>Books</h3>
        <div class="chips wrap" role="group" aria-label="Books">
          {books.map((b) => chip(b.id, b.name, { book: b.id }))}
        </div>
      </div>
      <div class="buttons">
        <button type="button" class="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

/** Puts tags on a recipe, or takes them off. */
function Tags(props: { plan: string; recipe: string; onClose: () => void }) {
  const store = useStore();
  const [text, setText] = useState("");
  const full = wholeRecipe(store, props.recipe);
  if (!full) return null;
  const { recipe } = full;
  const own = new Set(full.tags.map((t) => tagKey(t.name)));
  const out = [...allTags(store)].filter(([key]) => own.has(key) && isLeftOut(store, props.plan, { tag: key })).map(([, name]) => name);
  return (
    <Sheet title={`Tags for ${recipe.title}`} onClose={props.onClose}>
      <TagSearch all label="Search or add a tag" text={text} onText={setText} on={own} onSet={(tag, on) => setTag(store, recipe, tag, on)} />
      {out.length > 0 && (
        <p class="hint" role="status">
          {out.join(" and ")} {out.length === 1 ? "is" : "are"} left out of swipe mode, so this recipe won’t be suggested.
        </p>
      )}
      <div class="buttons">
        <button type="button" class="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

function Deck(props: { plan: string; from: string; handle: { current: { startOver: () => void } | null } }) {
  const store = useStore();
  const offers = useOffers();
  const wide = useWide();
  const shops = myBranches(store);
  const [undos, setUndos] = useState<{ cards: (string | null)[]; undo: () => void }[]>([]);
  const [looking, setLooking] = useState<string>();
  const [tagging, setTagging] = useState<string>();
  // The cards on screen stay there, whatever happens to the points of others.
  const onScreen = useRef([new URLSearchParams(location.search).get("recipe")]);
  const top = useRef<{ leave: (yes: boolean) => void }>(null);

  const { recipes, resting, leftOut } = suggest(store, props.plan, {
    book: props.from.startsWith("book:") ? props.from.slice(5) : undefined,
    tag: props.from.startsWith("tag:") ? props.from.slice(4) : undefined,
    fromHome: props.from === "home",
    unrated: props.from === "unrated",
    isOnOffer: shops.length > 0 ? (name) => offersOn(offers, meaning(store, name), shops).length > 0 : undefined,
  });
  const kept = onScreen.current.flatMap((id) => recipes.find((s) => s.recipe.id === id) ?? []);
  const cards = [...kept, ...recipes.filter((s) => !kept.includes(s))].slice(0, 2);
  onScreen.current = cards.map((s) => s.recipe.id);

  const undo = () => {
    const last = undos.at(-1);
    if (!last) return;
    onScreen.current = [...new Set([...last.cards, ...onScreen.current])];
    setUndos(undos.slice(0, -1));
    last.undo();
  };

  const again = () => {
    const cards = onScreen.current;
    onScreen.current = []; // the best come first again
    const takeBack = startOver(store, props.plan);
    setUndos((u) => [...u, { cards, undo: takeBack }]);
  };
  useLayoutEffect(() => {
    props.handle.current = { startOver: again };
  });

  // Before the card shows, so that no key press comes too early.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || e.target instanceof HTMLSelectElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") top.current?.leave(false);
      if (e.key === "ArrowRight") top.current?.leave(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const open = (recipe: string) => {
    // Going back from the recipe returns to its card.
    navigate(`${PATH}?recipe=${recipe}`, { replace: true });
    navigate(`/recipes/${recipe}`);
  };

  return (
    <>
      <div class="deck">
        {cards.length === 0 && (
          <div class="empty">
            <p>{resting > 0 || undos.length > 0 ? "That’s all for now. What you pass on comes back after a week or more, or when you start over." : "There’s nothing to suggest here. Recipes that are planned or in the queue are left out."}</p>
            {leftOut > 0 && <p>{count(leftOut, "recipe")} left out because of a tag or book.</p>}
            <div class="choices">
              <Link href="/plan/queue" class="button primary">
                Go to the queue
              </Link>
              {resting > 0 && (
                <button type="button" onClick={again}>
                  Start over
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
            onOpen={() => !wide && setLooking(s.recipe.id)}
            onTag={() => setTagging(s.recipe.id)}
            onAnswer={(yes) => {
              const takeBack = answer(store, props.plan, s.recipe, yes);
              setUndos((u) => [...u, { cards: [s.recipe.id], undo: takeBack }]);
            }}
          />
        ))}
      </div>
      <div class="answers">
        <button type="button" disabled={cards.length === 0} onClick={() => top.current?.leave(false)}>
          <span>
            <Icon name="close" />
          </span>
          <div>Not now {wide && <kbd aria-hidden="true">←</kbd>}</div>
        </button>
        <button type="button" class="undo" disabled={undos.length === 0} onClick={undo}>
          <span>
            <Icon name="undo" />
          </span>
          Undo
        </button>
        <button type="button" class="yes" disabled={cards.length === 0} onClick={() => top.current?.leave(true)}>
          <span>
            <Icon name="check" />
          </span>
          <div>Yes {wide && <kbd aria-hidden="true">→</kbd>}</div>
        </button>
      </div>
      {wide && cards[0] && <Contents key={cards[0].recipe.id} recipe={cards[0].recipe.id} onOpen={open} />}
      {looking && !wide && <Look recipe={looking} onOpen={open} onClose={() => setLooking(undefined)} />}
      {tagging && (
        <Tags
          plan={props.plan}
          recipe={tagging}
          onClose={() => {
            // A tag may have taken the card away and back again.
            onScreen.current = [...new Set([tagging, ...onScreen.current])];
            setTagging(undefined);
          }}
        />
      )}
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
  onTag: () => void;
  onAnswer: (yes: boolean) => void;
}) {
  const store = useStore();
  const { recipe, reasons, stars } = props.suggestion;
  const home = describeNeeds(props.suggestion.needs);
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
  useLayoutEffect(() => {
    if (props.handle) props.handle.current = { leave };
  });

  // The same element every time, so that dragging doesn't work it all out again.
  const summary = useMemo(() => <Summary recipe={recipe} home={home} reasons={reasons} stars={stars} />, [recipe, home, stars, reasons.join("\n")]);

  const release = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = undefined;
    if (!d?.moved) return;
    const moved = e.clientX - d.x;
    const speed = moved / Math.max(1, e.timeStamp - d.at);
    if (Math.abs(moved) > FAR || (Math.abs(moved) > 30 && Math.abs(speed) > FLICK)) leave(moved > 0);
    else setBy(0);
  };

  const hasIngredients = (wholeRecipe(store, recipe.id)?.ingredients.length ?? 0) > 0;
  const canTag = store.can("editor", recipe.scope);
  return (
    <article
      ref={card}
      class={`suggestion${recipe.photo ? "" : " beans"}${props.behind ? " behind" : ""}${by === 0 ? " settled" : ""}`}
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
      onClick={(e) => !dragged.current && !leaving.current && !(e.target as Element).closest("a") && props.onOpen()}
    >
      {recipe.photo && <Photo id={recipe.photo} class="suggestion-photo" />}
      {Math.abs(by) > 30 && <span class={by > 0 ? "verdict yes" : "verdict"}>{by > 0 ? "Yes" : "Not now"}</span>}
      {summary}
      <div class="card-actions">
        <button type="button">
          {hasIngredients ? "Ingredients" : "Details"} <Icon name="up" />
        </button>
        {canTag && (
          <button
            type="button"
            class="round"
            aria-label="Tags"
            onClick={(e) => {
              e.stopPropagation();
              if (!dragged.current && !leaving.current) props.onTag();
            }}
          >
            <Icon name="tag" />
          </button>
        )}
      </div>
    </article>
  );
}

/** Just what helps to decide. The ingredients are a tap away. */
function Summary(props: { recipe: Row<"recipe">; home: string | undefined; reasons: string[]; stars: number | undefined }) {
  const store = useStore();
  const offers = useOffers();
  const { recipe, reasons, stars } = props;
  const used = applyRules(store, wholeRecipe(store, recipe.id)?.ingredients ?? []).filter((i) => !i.skip);
  const cost = useCost(used, recipe.scope);
  const off = takenOff(cost);
  return (
    <div class="suggestion-text">
      {off && <p class="off">{off} with offers</p>}
      <h2 class={recipe.title.length > 32 ? "long" : undefined}>{recipe.title}</h2>
      <Facts recipe={recipe} ingredients={used} cost={cost} />
      {props.home && <FromHome text={props.home} />}
      {(stars !== undefined || reasons.length > 0) && (
        <p class="reason">
          {stars !== undefined && <Stars value={stars} />} {reasons.join(" · ")}
        </p>
      )}
      {needsCredit(cost, offers) && <Credit />}
    </div>
  );
}

/** Next to the card, with what's at home and what's on offer. */
function Contents(props: { recipe: string; onOpen: (recipe: string) => void }) {
  const store = useStore();
  const offers = useOffers();
  const shops = myBranches(store);
  const full = wholeRecipe(store, props.recipe);
  if (!full) return null;
  const has = stockOf(store);
  const status = (name: string) => {
    const found = has(name);
    if (found) return found.always ? <small>staple</small> : <FromHome text="at home" />;
    return offersOn(offers, meaning(store, name), shops).length > 0 ? <span class="on-offer">on offer</span> : <small>to buy</small>;
  };
  return (
    <section class="contents" aria-label="Ingredients">
      <div class="with-action">
        <h2>Ingredients</h2>
        {full.recipe.servings && <span class="hint">{formatServings(full.recipe, full.recipe.servings)}</span>}
      </div>
      {full.ingredients.length === 0 && <p class="hint">No ingredients written down.</p>}
      <ul class="ingredients">
        {applyRules(store, full.ingredients).map((i) => (
          <li key={i.id} class={i.heading ? "heading" : undefined}>
            {i.heading ? (
              i.text
            ) : (
              <>
                <RuledIngredient line={i} factor={1} />
                {!i.skip && status(i.name)}
              </>
            )}
          </li>
        ))}
      </ul>
      <button type="button" class="row-link" onClick={() => props.onOpen(props.recipe)}>
        Open the recipe <Icon name="next" />
      </button>
    </section>
  );
}

function Look(props: { recipe: string; onOpen: (recipe: string) => void; onClose: () => void }) {
  const store = useStore();
  const offers = useOffers();
  const shops = myBranches(store);
  const full = wholeRecipe(store, props.recipe);
  if (!full) return null;
  const { recipe, ingredients } = full;
  const books = store.all("book");
  return (
    <Sheet title={recipe.title} onClose={props.onClose}>
      <div class="picker">
        {books.length > 1 && <p class="hint">In {store.get("book", recipe.scope)?.name}</p>}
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
        <button type="button" onClick={() => props.onOpen(recipe.id)}>
          Open the recipe
        </button>
        <button type="button" class="primary" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Sheet>
  );
}
