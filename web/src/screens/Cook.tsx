import { useEffect, useState } from "preact/hooks";
import { addMeal, currentPlan, enqueue, isQueued, plans, today, type Slot } from "../plan.ts";
import { formatClock, ingredientsOfSteps, needsWork, timesIn } from "../recipes/cook.ts";
import { scaleIngredient, splitAmount } from "../recipes/ingredient.ts";
import { sections } from "../recipes/lines.ts";
import { formatServings } from "../recipes/recipes.ts";
import { wholeRecipe } from "../recipes/subrecipes.ts";
import { applyRules } from "../recipes/rules.ts";
import { saveCooking, savedCooking, type Cooking, type CookTimer, type Stage } from "../session.ts";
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
 * Cooking goes in stages: getting all ingredients out, preparing those that
 * need it, and then the steps. A phone shows one at a time, and a wide screen
 * always has the steps, with one of the lists next to them.
 *
 * All steps are there at once, to tick off in any order: people do some in
 * parallel, and some long before the rest.
 */
export function Cook(props: { id: string }) {
  const store = useStore();
  const full = wholeRecipe(store, props.id);
  const [cooking, setCooking] = useState<Cooking>(() => {
    const saved = savedCooking(props.id) ?? { at: 0, done: [], gathered: [], timers: [] };
    return { ...saved, servings: plannedServings() ?? saved.servings };
  });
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
  const work = lines.filter(needsWork);
  const prepared = cooking.prepared ?? [];
  const needs = ingredientsOfSteps(steps, used);
  const all = steps.filter((s) => !s.heading);
  const number = new Map(all.map((s, i) => [s.id, i]));
  const done = all.filter((s) => cooking.done.includes(s.id)).length;
  const next = all.find((s) => !cooking.done.includes(s.id))?.id;
  const setTimers = (timers: CookTimer[]) => change({ timers });
  const stages: { stage: Stage; name: string; done: number; of: number; says: string }[] = [
    { stage: "gather" as const, name: "Gather", done: lines.filter((i) => cooking.gathered.includes(i.id)).length, of: lines.length, says: "taken out" },
    { stage: "prep" as const, name: "Prep", done: work.filter((i) => prepared.includes(i.id)).length, of: work.length, says: "prepared" },
    { stage: "cook" as const, name: "Cook", done, of: all.length, says: "steps done" },
  ].filter((s) => s.of > 0 && !(wide && s.stage === "cook"));
  const wanted = cooking.stage ?? (!wide && done > 0 ? "cook" : "gather");
  const current = stages.find((s) => s.stage === wanted) ?? stages.at(-1);
  const after = stages[stages.indexOf(current!) + 1];
  const go = (stage: Stage) => {
    change({ stage });
    if (!wide) scrollTo(0, 0);
  };
  const progress = wide || !current ? { done, of: all.length, says: "steps done" } : current;
  const choice = stages.length > 1 && (
    <div class="stages" role="group" aria-label="Stages">
      {stages.map((s) => (
        <button key={s.stage} type="button" aria-pressed={s === current} onClick={() => go(s.stage)}>
          {s.name}
          {s.done === s.of && <Icon name="check" />}
        </button>
      ))}
    </div>
  );
  const prepping = current?.stage === "prep";
  const list = current && current.stage !== "cook" && (
    <section class="to-do" aria-label={current.name}>
      <p class="hint">
        <span>{formatServings(recipe, servings)}</span>
        {wide && (
          <span role="status">
            {current.done} of {current.of} {current.says}
          </span>
        )}
      </p>
      <ul aria-label={prepping ? "To prepare" : "Ingredients"}>
        {sections(used).flatMap((section, n) => {
          const some = prepping ? section.lines.filter((i) => work.includes(i)) : section.lines;
          if (prepping && some.length === 0) return [];
          return [
            section.heading && (
              <li key={n} class="heading">
                {section.heading}
              </li>
            ),
            ...some.map((i) => {
              const { amount, rest } = scaled(i.text);
              return (
                <li key={i.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={(prepping ? prepared : cooking.gathered).includes(i.id)}
                      onChange={() => change(prepping ? { prepared: toggle(prepared, i.id) } : { gathered: toggle(cooking.gathered, i.id) })}
                    />
                    <Bean />
                    <span class="text">
                      {amount && <strong>{amount}</strong>} {rest}
                      {prepping && i.preparation && <small>{i.preparation}</small>}
                    </span>
                  </label>
                </li>
              );
            }),
          ];
        })}
      </ul>
    </section>
  );
  const showsSteps = wide || !list;
  const away = <TimersAway timers={cooking.timers} showsSteps={showsSteps} onChange={setTimers} />;
  const onward = after && (
    <button type="button" class={`wide finish${current?.done === current?.of ? " primary" : ""}`} onClick={() => go(after.stage)}>
      {after.stage === "prep" ? "Start preparing" : "Start cooking"} <Icon name="next" />
    </button>
  );
  return (
    <Screen
      title={recipe.title}
      back={`/recipes/${recipe.id}`}
      returns
      action={
        <span class="progress" role="status" aria-label={`${progress.done} of ${progress.of} ${progress.says}`}>
          {progress.done} of {progress.of}
        </span>
      }
      full
      footer={!wide && away}
    >
      <div class={wide ? "cook with-room" : "cook"}>
        {wide && list && (
          <div class="gathering">
            {choice}
            {list}
          </div>
        )}
        {!wide && choice}
        {!wide && list}
        {!wide && list && onward}
        {showsSteps && (
          <div>
            {sections(steps).map((section, n) => (
              <section key={n} aria-label={section.heading ?? "Steps"}>
                {section.heading && <h2>{section.heading}</h2>}
                <ul>
                  {section.lines.map((step) => {
                    const index = number.get(step.id)!;
                    const isDone = cooking.done.includes(step.id);
                    const times = timesIn(step.text).map((time, t) => {
                      const id = `${step.id}-${t}`;
                      return { ...time, id, timer: cooking.timers.find((r) => r.id === id) };
                    });
                    // A step that's done only keeps the timers that still run.
                    const uses = isDone ? [] : needs[index]!;
                    const shown = isDone ? times.filter((t) => t.timer) : times;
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
                        {(uses.length > 0 || shown.length > 0) && (
                          <div class="needs">
                            {uses.map((i) => {
                              const { amount, rest } = scaled(i.text);
                              return (
                                <span key={i.id}>
                                  {amount && <strong>{amount}</strong>} {rest}
                                </span>
                              );
                            })}
                            {shown.map(({ id, seconds, text, timer }) =>
                              timer ? (
                                <Timer key={id} timer={timer} timers={cooking.timers} onChange={setTimers} />
                              ) : (
                                <button
                                  key={id}
                                  type="button"
                                  aria-label={`Start a timer for ${text}`}
                                  onClick={() => {
                                    allowSound();
                                    setTimers([...cooking.timers, { id, step: index + 1, text: step.text, endsAt: Date.now() + seconds * 1000 }]);
                                  }}
                                >
                                  <Icon name="timer" /> {formatClock(seconds)}
                                </button>
                              ),
                            )}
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
            {wide && away}
          </div>
        )}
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

/** The time, again and again while there's something to count down. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, [on]);
  return now;
}

/** A running timer, on its step. Elsewhere it says which step it's of. */
function Timer(props: { timer: CookTimer; timers: CookTimer[]; onChange: (timers: CookTimer[]) => void; away?: boolean }) {
  const { timer, timers, onChange, away } = props;
  const now = useNow(true);
  const over = timer.endsAt <= now;
  const without = timers.filter((t) => t.id !== timer.id);
  return (
    <div class={`timer${over ? " over" : ""}`} role="group" aria-label={`Timer of step ${timer.step}`} data-timer={away ? undefined : timer.id}>
      {away ? (
        <span>
          Step {timer.step}
          <small>{timer.text}</small>
        </span>
      ) : (
        <Icon name="timer" />
      )}
      <strong role={over ? "alert" : undefined}>{over ? "Time’s up" : formatClock((timer.endsAt - now) / 1000)}</strong>
      {over && (
        <button type="button" onClick={() => onChange([...without, { ...timer, endsAt: Date.now() + 60_000 }])}>
          +1 min
        </button>
      )}
      <button type="button" class="icon-button" aria-label={`Stop the timer of step ${timer.step}`} onClick={() => onChange(without)}>
        <Icon name="close" />
      </button>
    </div>
  );
}

/**
 * Rings for all timers, and has those at the bottom of the screen whose step
 * is out of sight, as they mustn't be missed.
 */
function TimersAway(props: { timers: CookTimer[]; showsSteps: boolean; onChange: (timers: CookTimer[]) => void }) {
  const { timers, showsSteps, onChange } = props;
  const now = useNow(timers.length > 0);
  const rings = timers.some((t) => t.endsAt <= now && now - t.endsAt < RINGS);
  useEffect(() => {
    if (!rings) return;
    ring();
    const again = setInterval(ring, 2000);
    return () => clearInterval(again);
  }, [rings]);

  const [hidden, setHidden] = useState<string[]>([]);
  const away = timers.filter((t) => hidden.includes(t.id));
  const covers = away.length > 0;
  const ids = timers.map((t) => t.id).join(" ");
  useEffect(() => {
    const onSteps = new Map([...document.querySelectorAll<HTMLElement>("[data-timer]")].map((e) => [e.dataset["timer"]!, e]));
    setHidden((was) => timers.map((t) => t.id).filter((id) => !onSteps.has(id) || was.includes(id)));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const element = e.target as HTMLElement;
          const id = element.dataset["timer"]!;
          const out = e.intersectionRatio < 0.5;
          element.inert = out; // the one at the bottom takes over
          setHidden((was) => (was.includes(id) === out ? was : out ? [...was, id] : was.filter((i) => i !== id)));
        }
      },
      // The header covers the top, and a timer that's here already the bottom.
      { rootMargin: `-64px 0px ${covers ? -76 : 0}px`, threshold: 0.5 },
    );
    for (const element of onSteps.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [ids, showsSteps, covers]);
  if (!covers) return null;
  return (
    <ul class="timers" aria-label="Timers">
      {away
        .sort((a, b) => a.endsAt - b.endsAt)
        .map((t) => (
          <li key={t.id}>
            <Timer timer={t} timers={timers} onChange={onChange} away />
          </li>
        ))}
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
