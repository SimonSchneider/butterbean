import { useEffect, useState } from "preact/hooks";
import { addMeal, currentPlan, enqueue, isQueued, plans, today, type Slot } from "../plan.ts";
import { formatClock, ingredientsOfSteps, timesIn } from "../recipes/cook.ts";
import { scaleIngredient, splitAmount } from "../recipes/ingredient.ts";
import { sections } from "../recipes/lines.ts";
import { formatServings } from "../recipes/recipes.ts";
import { wholeRecipe } from "../recipes/subrecipes.ts";
import { applyRules } from "../recipes/rules.ts";
import { saveCooking, savedCooking, type Cooking, type CookTimer } from "../session.ts";
import type { Row, Store } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { goBack } from "../ui/router.tsx";
import { Icon, Screen } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { Missing } from "./Missing.tsx";
import { RateStars } from "./Rating.tsx";
import { plannedServings } from "./Recipe.tsx";

/**
 * All steps of a recipe at once, to tick off in any order: people do some in
 * parallel, and some long before the rest.
 */
export function Cook(props: { id: string }) {
  const store = useStore();
  const full = wholeRecipe(store, props.id);
  const [cooking, setCooking] = useState<Cooking>(() => {
    const saved = savedCooking(props.id) ?? { at: 0, done: [], gathered: [], timers: [] };
    return { ...saved, servings: plannedServings() ?? saved.servings };
  });
  // Cooking starts with getting everything out. After that the list is people's own to open and close.
  const [startsOpen] = useState(cooking.done.length === 0);
  const [cooked, setCooked] = useState<Cooked>();
  const wide = useWide();
  useAwake(!cooked);
  if (!full) return <Missing what="recipe" back="/recipes" />;
  const { recipe, steps } = full;
  if (cooked) return <Enjoy recipe={recipe} cooked={cooked} />;

  const change = (changes: Partial<Cooking>) => {
    const next = { ...cooking, ...changes, at: Date.now() };
    saveCooking(recipe.id, next);
    setCooking(next);
  };
  const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]);

  const usual = recipe.servings ?? 1;
  const servings = cooking.servings ?? usual;
  const scaled = (text: string) => splitAmount(scaleIngredient(text, servings / usual));
  const used = applyRules(store, full.ingredients).filter((i) => !i.skip);
  const lines = used.filter((i) => !i.heading);
  const prepared = cooking.prepared ?? [];
  const nPrepared = lines.filter((i) => prepared.includes(i.id)).length;
  const nGathered = lines.filter((i) => prepared.includes(i.id) || cooking.gathered.includes(i.id)).length;
  /** The first tap says that it's on the counter, the second that it's prepared, and the third takes both back. */
  const tap = (id: string) => {
    if (prepared.includes(id)) change({ gathered: cooking.gathered.filter((i) => i !== id), prepared: prepared.filter((i) => i !== id) });
    else if (cooking.gathered.includes(id)) change({ prepared: [...prepared, id] });
    else change({ gathered: [...cooking.gathered, id] });
  };
  const needs = ingredientsOfSteps(steps, used);
  const all = steps.filter((s) => !s.heading);
  const number = new Map(all.map((s, i) => [s.id, i]));
  const done = all.filter((s) => cooking.done.includes(s.id)).length;
  const next = all.find((s) => !cooking.done.includes(s.id))?.id;
  const timers = <Timers timers={cooking.timers} onChange={(timers) => change({ timers })} />;
  const ingredients = (
    <>
      <p class="hint" role="status">
        {/* Each fits on one line, or the list would jump away from under the finger. */}
        {nGathered === 0
          ? "Tap when out, again when prepared"
          : nGathered < lines.length
            ? `${nGathered} of ${lines.length} taken out`
            : nPrepared < lines.length
              ? `Everything’s out, ${nPrepared} of ${lines.length} prepared`
              : "Everything’s prepared"}
      </p>
      <ul aria-label="Ingredients">
        {used.map((i) => {
          if (i.heading) {
            return (
              <li key={i.id} class="heading">
                {i.text}
              </li>
            );
          }
          const { amount, rest } = scaled(i.text);
          const isPrepared = prepared.includes(i.id);
          return (
            <li key={i.id}>
              <label>
                <input type="checkbox" checked={isPrepared} indeterminate={!isPrepared && cooking.gathered.includes(i.id)} onChange={() => tap(i.id)} />
                <Bean />
                <span class="text">
                  {amount && <strong>{amount}</strong>} {rest}
                  {i.preparation && <small>{i.preparation}</small>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </>
  );
  return (
    <Screen
      title={recipe.title}
      back={`/recipes/${recipe.id}`}
      returns
      action={
        <span class="progress" role="status" aria-label={`${done} of ${all.length} steps done`}>
          {done} of {all.length}
        </span>
      }
      full
      footer={!wide && timers}
    >
      <div class={wide ? "cook with-room" : "cook"}>
        {wide && (
          <div class="gathering">
            {lines.length > 0 && (
              <section>
                <div class="with-action">
                  <h2>Ingredients</h2>
                  <span class="hint">{formatServings(recipe, servings)}</span>
                </div>
                {ingredients}
              </section>
            )}
            {timers}
          </div>
        )}
        {!wide && lines.length > 0 && (
          <details open={startsOpen}>
            <summary>
              <strong>Ingredients</strong>
              <span class="hint">{formatServings(recipe, servings)}</span>
              <Icon name="up" />
            </summary>
            {ingredients}
          </details>
        )}
        <div>
          {sections(steps).map((section, n) => (
            <section key={n} aria-label={section.heading ?? "Steps"}>
              {section.heading && <h2>{section.heading}</h2>}
              <ul>
                {section.lines.map((step) => {
                  const index = number.get(step.id)!;
                  const isDone = cooking.done.includes(step.id);
                  const times = timesIn(step.text);
                  return (
                    <li key={step.id} class={`cook-step${isDone ? " done" : step.id === next ? " next" : ""}`}>
                      <label>
                        <input
                          type="checkbox"
                          checked={isDone}
                          onChange={() => {
                            // A timer that's over has nothing more to say about a step that's done.
                            const timers = cooking.timers.filter((t) => t.step !== index + 1 || t.endsAt > Date.now());
                            change({ done: toggle(cooking.done, step.id), timers });
                          }}
                        />
                        <Bean />
                        <span class="text">{step.text}</span>
                      </label>
                      {!isDone && (needs[index]!.length > 0 || times.length > 0) && (
                        <div class="needs">
                          {needs[index]!.map((i) => {
                            const { amount, rest } = scaled(i.text);
                            return (
                              <span key={i.id}>
                                {amount && <strong>{amount}</strong>} {rest}
                              </span>
                            );
                          })}
                          {times.map((time, t) => {
                            const id = `${step.id}-${t}`;
                            if (cooking.timers.some((r) => r.id === id)) return null; // it's at the bottom
                            return (
                              <button
                                key={id}
                                type="button"
                                aria-label={`Start a timer for ${time.text}`}
                                onClick={() => {
                                  allowSound();
                                  change({ timers: [...cooking.timers, { id, step: index + 1, text: step.text, endsAt: Date.now() + time.seconds * 1000 }] });
                                }}
                              >
                                <Icon name="timer" /> {formatClock(time.seconds)}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <button
            type="button"
            class={`wide finish${done === all.length ? " primary" : ""}`}
            onClick={() => {
              saveCooking(recipe.id, undefined);
              setCooked(saveMeal(store, recipe, cooking.servings));
              scrollTo(0, 0);
            }}
          >
            <Icon name="check" /> Finish
          </button>
        </div>
      </div>
    </Screen>
  );
}

const Bean = () => (
  <span class="bean">
    <Icon name="check" />
  </span>
);

interface Cooked {
  /** Whether the calendar has it today. */
  planned: boolean;
  /** Takes it out again, if this put it there. */
  undo?: () => void;
}

/** Puts what was cooked in the calendar, unless it's planned for today already. */
function saveMeal(store: Store, recipe: Row<"recipe">, servings: number | undefined): Cooked {
  const day = today();
  if (store.all("meal").some((m) => m.recipe === recipe.id && m.date === day)) return { planned: true };
  const usable = plans(store).filter((p) => store.can("editor", p.id));
  const plan = usable.find((p) => p.id === currentPlan(store)?.id) ?? usable[0];
  if (!plan) return { planned: false };
  const queued = isQueued(store, plan.id, recipe.id);
  const hour = new Date().getHours();
  const slot: Slot = hour < 10 ? "breakfast" : hour < 15 ? "lunch" : "dinner";
  const id = addMeal(store, plan.id, day, { recipe }, { slot, servings: servings ?? null });
  return {
    planned: true,
    undo: () =>
      store.batch(() => {
        const meal = store.get("meal", id);
        if (meal) store.remove(meal);
        if (queued) enqueue(store, plan.id, recipe);
      }),
  };
}

function Enjoy(props: { recipe: Row<"recipe">; cooked: Cooked }) {
  const store = useStore();
  const { recipe, cooked } = props;
  const [undone, setUndone] = useState(false);
  const back = `/recipes/${recipe.id}`;
  return (
    <Screen
      title={recipe.title}
      back={back}
      returns
      hero={recipe.photo ? <Photo id={recipe.photo} class="hero" alt={recipe.title} /> : <div class="hero beans" />}
      footer={
        <div class="bar">
          <button type="button" class="primary" onClick={() => goBack(back)}>
            Done
          </button>
        </div>
      }
    >
      <div class="enjoy">
        <h1>Enjoy!</h1>
        {store.can("editor", recipe.scope) && (
          <>
            <p>How was it?</p>
            <RateStars recipe={recipe} />
          </>
        )}
        {cooked.planned && !undone && <p class="hint">It’s in the calendar as cooked today.</p>}
        {cooked.undo && !undone && (
          <button
            type="button"
            onClick={() => {
              cooked.undo!();
              setUndone(true);
            }}
          >
            Take it out of the calendar
          </button>
        )}
      </div>
    </Screen>
  );
}

/** For how long a timer that's over makes a sound. */
const RINGS = 60_000;

function Timers(props: { timers: CookTimer[]; onChange: (timers: CookTimer[]) => void }) {
  const { timers, onChange } = props;
  const [now, setNow] = useState(Date.now);
  const any = timers.length > 0;
  useEffect(() => {
    if (!any) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [any]);
  const rings = timers.some((t) => t.endsAt <= now && now - t.endsAt < RINGS);
  useEffect(() => {
    if (!rings) return;
    ring();
    const again = setInterval(ring, 2000);
    return () => clearInterval(again);
  }, [rings]);
  if (!any) return null;
  return (
    <ul class="timers" aria-label="Timers">
      {[...timers]
        .sort((a, b) => a.endsAt - b.endsAt)
        .map((t) => {
          const over = t.endsAt <= now;
          const without = timers.filter((other) => other !== t);
          return (
            <li key={t.id} class={over ? "over" : undefined}>
              <span>
                Step {t.step}
                <small>{t.text}</small>
              </span>
              <strong role={over ? "alert" : undefined}>{over ? "Time’s up" : formatClock((t.endsAt - now) / 1000)}</strong>
              {over && (
                <button type="button" onClick={() => onChange([...without, { ...t, endsAt: Date.now() + 60_000 }])}>
                  +1 min
                </button>
              )}
              <button type="button" class="icon-button" aria-label={`Stop the timer of step ${t.step}`} onClick={() => onChange(without)}>
                <Icon name="close" />
              </button>
            </li>
          );
        })}
    </ul>
  );
}

let audio: AudioContext | undefined;

/** Browsers only let a page make sounds that a tap led to, so this goes with starting a timer. */
function allowSound(): void {
  audio ??= new AudioContext();
  void audio.resume();
}

function ring(): void {
  navigator.vibrate?.([200, 100, 200]);
  if (audio?.state !== "running") return;
  for (const [i, pitch] of [880, 1109, 880].entries()) {
    const at = audio.currentTime + i * 0.22;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.3, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
    tone.connect(volume).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.2);
  }
}

/** Keeps the screen on, where the browser can. It lets go whenever the app is in the background. */
function useAwake(on: boolean): void {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const hold = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (over) void lock.release();
      } catch {
        // Not now, such as with a low battery.
      }
    };
    void hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, [on]);
}
