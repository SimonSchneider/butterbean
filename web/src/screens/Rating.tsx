import { rate, ratings } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { count, Icon, Stars } from "../ui/widgets.tsx";

function useMine(recipe: Row<"recipe">): number {
  const { store, user } = useApp();
  return store.all("rating", recipe.scope).find((r) => r.recipe === recipe.id && r.user === user.id)?.stars ?? 0;
}

/** Five buttons. The one that's chosen already takes the rating away. */
export function RateStars(props: { recipe: Row<"recipe"> }) {
  const store = useStore();
  const { user } = useApp();
  const mine = useMine(props.recipe);
  return (
    <div class="rate" role="group" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          class={`icon-button star${n <= mine ? " on" : ""}`}
          aria-label={count(n, "star")}
          aria-pressed={n === mine}
          onClick={() => rate(store, props.recipe, user.id, n === mine ? null : n)}
        >
          <Icon name="star" />
        </button>
      ))}
    </div>
  );
}

/** The user's own rating, and what others gave. */
export function Rating(props: { recipe: Row<"recipe">; canEdit: boolean }) {
  const store = useStore();
  const { recipe } = props;
  const mine = useMine(recipe);
  const all = ratings(store, recipe.scope).get(recipe.id);
  const others = all && all.count > (mine ? 1 : 0);
  if (!props.canEdit && !all) return null;
  return (
    <section class="rating" aria-label="Rating">
      {props.canEdit && (
        <>
          <h2>Your rating</h2>
          <RateStars recipe={recipe} />
        </>
      )}
      {all && (others || !props.canEdit) && (
        <p class="hint">
          <Stars value={all.average} /> from {all.count === 1 ? "1 person" : `${all.count} people`}
        </p>
      )}
    </section>
  );
}
