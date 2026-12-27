// Using a recipe as a part of another, such as the same pastry in every pie.
import { useState } from "preact/hooks";
import { formatServings } from "../recipes/recipes.ts";
import { batchesOf, linkSubrecipe, unusable, type Subrecipe } from "../recipes/subrecipes.ts";
import type { Row, Store } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { Icon, Sheet } from "../ui/widgets.tsx";
import { RecipeChoices } from "./Plan.tsx";

const partOf = (store: Store, link: Subrecipe) => (link.uses ? store.get("recipe", link.uses) : undefined);

const amount = (part: Row<"recipe">, link: Subrecipe, factor: number) => formatServings(part, (part.servings ?? 1) * batchesOf(link) * factor);

/** Above a subrecipe's ingredients, with how much of it to make. */
export function SubrecipeHeading(props: { link: Subrecipe; factor: number; onChange: (link: Subrecipe) => void }) {
  const part = partOf(useStore(), props.link);
  return (
    <button type="button" class="row-link" onClick={() => props.onChange(props.link)}>
      <span>
        {part?.title ?? props.link.title}
        <small>{part ? amount(part, props.link, props.factor) : "Deleted, or in a book that you can’t see"}</small>
      </span>
      <Icon name="next" />
    </button>
  );
}

export function AddSubrecipe(props: { recipe: Row<"recipe">; onClose: () => void }) {
  const store = useStore();
  const [text, setText] = useState("");
  return (
    <Sheet title="Use another recipe" onClose={props.onClose}>
      <p class="hint">Its ingredients and steps come first in this one. Edit this recipe to take out what they replace.</p>
      <input type="search" class="search" value={text} placeholder="Find a recipe" aria-label="Find a recipe" onInput={(e) => setText(e.currentTarget.value)} />
      <div class="picker">
        <RecipeChoices
          query={text.trim().toLowerCase()}
          except={unusable(store, props.recipe)}
          onChoose={(part) => {
            linkSubrecipe(store, props.recipe, part);
            props.onClose();
          }}
        />
      </div>
      <div class="buttons">
        <button type="button" onClick={props.onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

export function ChangeSubrecipe(props: { link: Subrecipe; factor: number; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const { link, factor } = props;
  const part = partOf(store, link);
  const title = part?.title ?? link.title;
  const batches = batchesOf(link);
  const canEdit = store.can("editor", link.scope);
  const set = (to: number) => store.update(link, { batches: to });
  return (
    <Sheet title={title} onClose={props.onClose}>
      <ul class="rows">
        {canEdit && part && (
          <li>
            <span>How much to make</span>
            <div class="stepper">
              <button type="button" class="icon-button" aria-label="Less" disabled={batches <= 0.5} onClick={() => set(Math.max(0.5, Math.ceil(batches * 2) / 2 - 0.5))}>
                <Icon name="minus" />
              </button>
              <span role="status">{amount(part, link, factor)}</span>
              <button type="button" class="icon-button" aria-label="More" onClick={() => set(Math.floor(batches * 2) / 2 + 0.5)}>
                <Icon name="plus" />
              </button>
            </div>
          </li>
        )}
        {part && (
          <li>
            <button type="button" class="row-link" onClick={() => navigate(`/recipes/${part.id}`)}>
              Open the recipe <Icon name="next" />
            </button>
          </li>
        )}
      </ul>
      <div class="buttons">
        {canEdit && (
          <button
            type="button"
            class="danger"
            onClick={() => {
              store.remove(link);
              props.onClose();
              toast({ text: `${title} isn’t used here anymore`, action: { label: "Undo", run: () => store.restore(link) } });
            }}
          >
            Remove
          </button>
        )}
        <button type="button" class="primary" onClick={props.onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
