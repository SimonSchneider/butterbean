// Ingredients that people always skip or replace.
import { useEffect, useRef, useState } from "preact/hooks";
import { addAtHome, findAtHome } from "../recipes/home.ts";
import { parseIngredient, scaleIngredient, splitAmount } from "../recipes/ingredient.ts";
import { isPersonal, rulePlaces, rules, saveRule, suggestIngredients, type Rule, type Ruled } from "../recipes/rules.ts";
import { maxLength } from "../schema.gen.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Icon, Screen, Sheet } from "../ui/widgets.tsx";

/** Says what a rule did to a line. */
export function RuleNote(props: { line: Ruled<{ text: string }>; factor: number }) {
  const { skip, was } = props.line;
  if (skip) return <small>Always skipped</small>;
  return was === undefined ? null : <small>Instead of {scaleIngredient(was, props.factor)}</small>;
}

/** A line of a recipe as it's used. What's skipped is still there, crossed out. */
export function RuledIngredient(props: { line: Ruled<{ text: string }>; factor: number; onOffer?: boolean }) {
  const { amount, rest } = splitAmount(scaleIngredient(props.line.text, props.factor));
  const shown = (text: string) => (props.line.skip ? <del>{text}</del> : text);
  return (
    <span class="ingredient">
      {amount && <span class="amount">{shown(amount)}</span>}{" "}
      <span>
        {shown(rest)}
        {props.onOffer && <span class="offer-dot" role="img" aria-label="On offer" />}
        <RuleNote {...props} />
      </span>
    </span>
  );
}

export function Rules() {
  const store = useStore();
  const [editing, setEditing] = useState<{ rule?: Rule }>();
  const all = rules(store);
  return (
    <Screen
      title="Ingredients"
      back="/account"
      action={
        <button type="button" class="primary" onClick={() => setEditing({})}>
          <Icon name="plus" /> Add
        </button>
      }
    >
      {all.length === 0 ? (
        <p class="empty">Is there something you never cook with, or always swap for something else? Add it here, or tap it in a recipe.</p>
      ) : (
        <p class="hint">Recipes keep their text. Shopping, cost and calories go by what you use.</p>
      )}
      <ul class="rows" aria-label="Skipped and replaced ingredients">
        {all.map((r) => {
          const text = (
            <span>
              {r.replacement ? `${r.ingredient} → ${r.replacement}` : `Skip ${r.ingredient}`}
              <small>{isPersonal(store, r) ? "Only me" : `Everyone in ${store.get("household", r.scope)?.name ?? "the household"}`}</small>
            </span>
          );
          return (
            <li key={r.id}>
              {store.can("editor", r.scope) ? (
                <button type="button" class="row-link" onClick={() => setEditing({ rule: r })}>
                  {text}
                  <Icon name="edit" />
                </button>
              ) : (
                text
              )}
            </li>
          );
        })}
      </ul>
      {editing && <EditRule {...editing} onClose={() => setEditing(undefined)} />}
    </Screen>
  );
}

/** Adds a rule, or changes one. The ingredient is a recipe's line that a new rule is about. It can also be put down as at home instead. */
export function EditRule(props: { rule?: Rule; ingredient?: string; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  // Whoever can't change the household's rule can have their own, which goes first.
  const rule = props.rule && store.can("editor", props.rule.scope) ? props.rule : undefined;
  const places = rulePlaces(store);
  // What has a rule isn't used as it's written, so whether that's at home doesn't matter.
  const canStock = props.ingredient !== undefined && !props.rule;
  const there = canStock ? findAtHome(store, parseIngredient(props.ingredient!).name) : undefined;
  const [what, setWhat] = useState<"skip" | "replace" | "always" | "now">(there ? (there.always ? "always" : "now") : rule?.replacement ? "replace" : "skip");
  const skip = what !== "replace";
  const [ingredient, setIngredient] = useState(rule?.ingredient ?? parseIngredient(props.ingredient ?? "").name);
  const [replacement, setReplacement] = useState(rule?.replacement ?? "");
  const [place, setPlace] = useState(rule ? (isPersonal(store, rule) ? "" : rule.scope) : places[0]!.id);
  const [error, setError] = useState("");
  const save = (e: Event) => {
    e.preventDefault();
    if (!parseIngredient(ingredient).name) return setError("Write which ingredient it is.");
    if (what === "always" || what === "now") {
      const always = what === "always";
      if (there && store.can("editor", there.scope)) store.update(there, { always });
      else if (there?.always !== always) addAtHome(store, place, [parseIngredient(ingredient).name], always);
      return props.onClose();
    }
    if (!skip && !parseIngredient(replacement).name) return setError("Write what to use instead.");
    saveRule(store, place, { ingredient: ingredient.trim(), replacement: skip ? "" : replacement.trim() }, rule);
    props.onClose();
  };
  return (
    <Sheet title={props.ingredient ?? (rule ? "Change ingredient" : "Skip or replace")} onClose={props.onClose}>
      <form onSubmit={save}>
        <div class="chips wrap" role="group" aria-label="What to do with it">
          <button type="button" class="chip" aria-pressed={what === "skip"} onClick={() => setWhat("skip")}>
            Always skip
          </button>
          <button type="button" class="chip" aria-pressed={what === "replace"} onClick={() => setWhat("replace")}>
            Always replace
          </button>
          {canStock && (
            <>
              <button type="button" class="chip" aria-pressed={what === "always"} onClick={() => setWhat("always")}>
                Always at home
              </button>
              <button type="button" class="chip" aria-pressed={what === "now"} onClick={() => setWhat("now")}>
                At home now
              </button>
            </>
          )}
        </div>
        <IngredientField label="Ingredient" value={ingredient} maxLength={maxLength.ingredientRule.ingredient} onChange={setIngredient} />
        {(what === "always" || what === "now") && (
          <p class="hint">
            {what === "now" && "Recipes that use it come first in the queue and in swipe mode. "}
            It starts unticked when you shop for a recipe. The cost still includes it.
          </p>
        )}
        {!skip && (
          <>
            <IngredientField label="Use instead" value={replacement} except={ingredient} maxLength={maxLength.ingredientRule.replacement} onChange={setReplacement} />
            <p class="hint">To convert amounts, write them in both, such as “1 chili” and “1 tsk sambal oelek”.</p>
          </>
        )}
        {places.length > 1 && (
          <label class="field">
            <span>Goes for</span>
            <select value={place} onChange={(e) => setPlace(e.currentTarget.value)}>
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <div class="buttons">
          {there && (what === "always" || what === "now") && store.can("editor", there.scope) && (
            <button
              type="button"
              class="danger"
              onClick={() => {
                store.remove(there);
                props.onClose();
                toast({ text: `${there.name} isn’t at home`, action: { label: "Undo", run: () => store.restore(there) } });
              }}
            >
              Not anymore
            </button>
          )}
          {rule && (
            <button
              type="button"
              class="danger"
              onClick={() => {
                store.remove(rule);
                props.onClose();
                toast({ text: `Removed the rule for ${parseIngredient(rule.ingredient).name}`, action: { label: "Undo", run: () => store.restore(rule) } });
              }}
            >
              Remove
            </button>
          )}
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" class="primary">
            Save
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** A field for an ingredient, with or without an amount, that suggests names while people type. */
function IngredientField(props: { label: string; value: string; except?: string; maxLength: number; onChange: (value: string) => void }) {
  const store = useStore();
  const [typing, setTyping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const found = typing ? suggestIngredients(store, props.value, props.except).filter((s) => s !== props.value.trim() && s.length <= props.maxLength) : [];
  // Until another field is used. Not any sooner, or the buttons would move from under a finger.
  useEffect(() => {
    if (!typing) return;
    const onFocus = (e: FocusEvent) => e.target !== input.current && e.target instanceof HTMLInputElement && setTyping(false);
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [typing]);
  return (
    <div>
      <label class="field">
        <span>{props.label}</span>
        <input
          ref={input}
          value={props.value}
          maxLength={props.maxLength}
          autocomplete="off"
          onInput={(e) => {
            setTyping(true);
            props.onChange(e.currentTarget.value);
          }}
        />
      </label>
      {found.length > 0 && (
        <div class="chips completions" role="group" aria-label={`Suggestions for ${props.label.toLowerCase()}`}>
          {found.map((s) => (
            <button
              key={s}
              type="button"
              class="chip"
              // Keeps the keyboard open.
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setTyping(false);
                props.onChange(s);
                input.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
