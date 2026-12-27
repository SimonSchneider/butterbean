import { useEffect, useRef, useState } from "preact/hooks";
import { cleanTags, spellTag, suggestTags, tagKey } from "../recipes/recipes.ts";
import { useStore } from "../ui/context.tsx";
import { Icon } from "../ui/widgets.tsx";

/**
 * Searches all tags while people type, and offers to make a new one of what
 * matches none. Enter takes the marked one, and a comma ends a tag as written.
 */
export function TagSearch(props: {
  id?: string;
  label?: string;
  text: string;
  onText: (text: string) => void;
  /** The tags that are on, by tagKey. */
  on: Set<string>;
  onSet: (tag: string, on: boolean) => void;
  /** Shows all tags above the field, with those that are on marked, and not only what's left in a row below it. */
  all?: boolean;
  onBackspace?: () => void;
}) {
  const store = useStore();
  const options = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState<number>();
  const [typed] = cleanTags([props.text]);
  const found = suggestTags(store, props.text).filter((t) => props.all || !props.on.has(tagKey(t)));
  const isNew = typed !== undefined && !props.on.has(tagKey(typed)) && !found.some((t) => tagKey(t) === tagKey(typed));
  const choices = isNew ? [...found, typed] : found;
  // Nothing is marked before people type or use the arrow keys.
  const marked = moved !== undefined ? Math.min(moved, choices.length - 1) : typed ? 0 : -1;
  const id = props.id ?? "tag-search";

  useEffect(() => {
    options.current?.querySelector(".marked")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [marked, props.text]);

  const change = (text: string) => {
    setMoved(undefined);
    props.onText(text);
  };
  const set = (tag: string, on: boolean) => {
    props.onSet(spellTag(store, tag), on);
    change("");
  };

  const list = choices.length > 0 && (
    <div ref={options} id={`${id}-options`} class={props.all ? "chips wrap" : "chips completions"} role="listbox" aria-label="Suggested tags" aria-multiselectable="true">
      {choices.map((tag, i) => {
        const on = props.on.has(tagKey(tag));
        return (
          <button
            key={tagKey(tag)}
            id={`${id}-${i}`}
            type="button"
            role="option"
            class={i === marked ? "chip marked" : "chip"}
            aria-selected={on}
            // Keeps the keyboard open.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => set(tag, !on)}
          >
            {isNew && i === choices.length - 1 ? `Add “${tag}”` : tag}
          </button>
        );
      })}
    </div>
  );
  return (
    <>
      {props.all && <div class="picker groups">{list}</div>}
      <input
        id={id}
        value={props.text}
        role="combobox"
        aria-label={props.label}
        aria-expanded={choices.length > 0}
        aria-controls={`${id}-options`}
        aria-autocomplete="list"
        aria-activedescendant={marked >= 0 ? `${id}-${marked}` : undefined}
        placeholder="Search or add a tag"
        autocapitalize="none"
        autocomplete="off"
        enterKeyHint="done"
        onInput={(e) => {
          const parts = e.currentTarget.value.split(",");
          const rest = parts.pop()!;
          for (const tag of cleanTags(parts)) props.onSet(spellTag(store, tag), true);
          change(parts.length > 0 ? rest.trimStart() : rest);
        }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault(); // it would save the whole form
            const tag = choices[marked] ?? typed;
            if (tag) set(tag, true);
          } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && choices.length > 0) {
            e.preventDefault();
            const next = e.key === "ArrowDown" ? marked + 1 : Math.max(marked, 0) - 1;
            setMoved((next + choices.length) % choices.length);
          } else if (e.key === "Backspace" && !props.text && !e.repeat) props.onBackspace?.();
        }}
      />
      {!props.all && list}
    </>
  );
}

/** A field for a recipe's tags. What's written in it but not added yet is the text. */
export function TagField(props: { tags: string[]; text: string; onTags: (change: (tags: string[]) => string[]) => void; onText: (text: string) => void }) {
  const input = "recipe-tags";
  const remove = (key: string) => props.onTags((tags) => tags.filter((t) => tagKey(t) !== key));
  return (
    <div class="field">
      <label for={input}>Tags</label>
      {props.tags.length > 0 && (
        <ul class="chips wrap own-tags" aria-label="Chosen tags">
          {props.tags.map((t) => (
            <li key={tagKey(t)}>
              <button type="button" class="chip" aria-label={`Remove ${t}`} onPointerDown={(e) => e.preventDefault()} onClick={() => remove(tagKey(t))}>
                {t} <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <TagSearch
        id={input}
        text={props.text}
        onText={props.onText}
        on={new Set(props.tags.map(tagKey))}
        onSet={(tag, on) => (on ? props.onTags((tags) => cleanTags([...tags, tag])) : remove(tagKey(tag)))}
        onBackspace={() => props.onTags((tags) => tags.slice(0, -1))}
      />
    </div>
  );
}
