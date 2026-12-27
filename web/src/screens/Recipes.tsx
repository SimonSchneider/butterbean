import { useState } from "preact/hooks";
import { ingredientsByUse } from "../recipes/subrecipes.ts";
import { describeCooked, lastCooked } from "../plan.ts";
import { formatMinutes, ratings, recipeOrders, sortRecipes, totalMinutes, type RecipeOrder } from "../recipes/recipes.ts";
import { savedOrder, saveOrder } from "../session.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { BeanTile, Photo } from "../ui/photo.tsx";
import { keep, kept, Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet, Stars } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { sharedWith } from "./Lists.tsx";
import { Missing } from "./Missing.tsx";
import { NewShared } from "./NewShared.tsx";

/** All recipe books, and the recipes in them. */
export function Recipes() {
  const store = useStore();
  const [adding, setAdding] = useState<"choose" | "book">();
  const [filter, setFilter] = useFilter();
  const books = store.all("book").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (
    <Screen
      title="Recipes"
      full
      middle={store.all("recipe").length > 0 && <Search filter={filter} onFilter={setFilter} />}
      action={
        <button type="button" class="primary" onClick={() => setAdding("choose")}>
          <Icon name="plus" /> Add
        </button>
      }
    >
      {store.all("recipe").length === 0 && <p class="empty">No recipes yet. Import one from a website, write your own, or bring them over from AnyList.</p>}
      {books.length > 0 && (
        <ul class="chips no-sidebar" aria-label="Recipe books">
          {books.map((b) => (
            <li key={b.id}>
              <Link href={`/books/${b.id}`} class="chip">
                <Icon name="recipe" /> {b.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <RecipeList recipes={store.all("recipe")} filter={filter} onFilter={setFilter} />
      {adding === "choose" && (
        <Sheet title="Add" onClose={() => setAdding(undefined)}>
          <div class="choices">
            <button type="button" class="wide" onClick={() => navigate("/recipes/import")}>
              Import from a website
            </button>
            <button type="button" class="wide" onClick={() => navigate("/recipes/new")}>
              Write a recipe
            </button>
            <button type="button" class="wide" onClick={() => setAdding("book")}>
              New recipe book
            </button>
            <button type="button" class="wide" onClick={() => navigate("/recipes/anylist")}>
              Move from AnyList
            </button>
          </div>
        </Sheet>
      )}
      {adding === "book" && (
        <NewShared
          key="book"
          type="book"
          title="New recipe book"
          action="Create book"
          onClose={() => setAdding(undefined)}
          onCreated={(id) => navigate(`/books/${id}`)}
        />
      )}
    </Screen>
  );
}

export function Book(props: { id: string }) {
  const store = useStore();
  const wide = useWide();
  const [filter, setFilter] = useFilter();
  const book = store.get("book", props.id);
  if (!book) return <Missing what="recipe book" back="/recipes" />;
  const recipes = store.all("recipe", book.id);
  const add = store.can("editor", book.id) && (
    <>
      <Link href={`/recipes/import?book=${book.id}`} class="button wide">
        From a website
      </Link>
      <Link href={`/recipes/new?book=${book.id}`} class="button primary wide">
        <Icon name="plus" /> Write a recipe
      </Link>
    </>
  );
  return (
    <Screen
      title={book.name}
      back="/recipes"
      full
      middle={recipes.length > 0 && <Search filter={filter} onFilter={setFilter} />}
      action={
        <>
          <Link href={`/sharing/${book.id}`} class="icon-button" aria-label="Sharing and settings">
            <Icon name="people" />
          </Link>
          {wide && add}
        </>
      }
      footer={!wide && add && <div class="add">{add}</div>}
    >
      <p class="hint">
        {count(recipes.length, "recipe")}
        {sharedWith(store, book.id)}
      </p>
      <RecipeList recipes={recipes} book={book.id} filter={filter} onFilter={setFilter} />
    </Screen>
  );
}

interface Filter {
  search: string;
  tag?: string | undefined;
}

/** Which recipes to show. Still there when coming back from a recipe. */
function useFilter(): [Filter, (to: Filter) => void] {
  const [filter, setFilter] = useState(() => (kept() as Filter | undefined) ?? { search: "" });
  return [
    filter,
    (to) => {
      keep(to);
      setFilter(to);
    },
  ];
}

interface Filtering {
  filter: Filter;
  onFilter: (to: Filter) => void;
}

function Search({ filter, onFilter }: Filtering) {
  return (
    <input
      type="search"
      class="search"
      value={filter.search}
      placeholder="Search by name or ingredient"
      aria-label="Search recipes"
      onInput={(e) => onFilter({ ...filter, search: e.currentTarget.value })}
    />
  );
}

/** How to sort recipes, which this device remembers for all books. */
function useOrder(): [RecipeOrder, (to: RecipeOrder) => void] {
  const [order, setOrder] = useState<RecipeOrder>(() => {
    const saved = savedOrder();
    return saved && Object.hasOwn(recipeOrders, saved) ? (saved as RecipeOrder) : "name";
  });
  return [
    order,
    (to) => {
      saveOrder(to);
      setOrder(to);
    },
  ];
}

function RecipeList(props: { recipes: Row<"recipe">[]; book?: string } & Filtering) {
  const store = useStore();
  const wide = useWide();
  const [order, setOrder] = useOrder();
  const { search, tag } = props.filter;
  if (props.recipes.length === 0) return props.book ? <p class="empty">This book is empty.</p> : null;

  const visible = new Set(props.recipes.map((r) => r.id));
  const tagsOf = new Map<string, string[]>();
  const uses = new Map<string, number>();
  for (const t of store.all("recipeTag", props.book)) {
    // Two devices may have put the same tag on a recipe, which still counts once.
    if (!t.recipe || !visible.has(t.recipe) || tagsOf.get(t.recipe)?.includes(t.name)) continue;
    tagsOf.set(t.recipe, [...(tagsOf.get(t.recipe) ?? []), t.name]);
    uses.set(t.name, (uses.get(t.name) ?? 0) + 1);
  }
  const tags = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)! || a.localeCompare(b));
  const chosen = tag !== undefined && uses.has(tag) ? tag : undefined;

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // What each recipe can be found by: its title, tags and ingredients, also those of subrecipes.
  const texts = new Map(props.recipes.map((r) => [r.id, [r.title, ...(tagsOf.get(r.id) ?? [])].join("\n").toLowerCase()]));
  if (words.length > 0) {
    for (const i of ingredientsByUse(store)) {
      if (i.recipe && texts.has(i.recipe)) texts.set(i.recipe, `${texts.get(i.recipe)}\n${i.name.toLowerCase()}`);
    }
  }
  const matching = props.recipes.filter(
    (r) => (chosen === undefined || tagsOf.get(r.id)?.includes(chosen)) && words.every((w) => texts.get(r.id)!.includes(w)),
  );
  const found = sortRecipes(store, matching, order);
  const cooked = order === "cooked" ? lastCooked(store) : undefined;
  const stars = ratings(store, props.book);
  return (
    <>
      {!wide && <Search filter={props.filter} onFilter={props.onFilter} />}
      <div class="chips">
        <span class="chip sort">
          <Icon name="sort" />
          <select aria-label="Sort by" value={order} onChange={(e) => setOrder(e.currentTarget.value as RecipeOrder)}>
            {Object.entries(recipeOrders).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </span>
        {tags.length > 0 && (
          <ul aria-label="Tags">
            {tags.map((t) => (
              <li key={t}>
                <button
                  type="button"
                  class="chip"
                  aria-label={`${t}, ${count(uses.get(t)!, "recipe")}`}
                  aria-pressed={t === chosen}
                  onClick={() => props.onFilter({ search, tag: t === chosen ? undefined : t })}
                >
                  {t} <span class="uses">{uses.get(t)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {found.length === 0 && <p class="empty">Nothing matches.</p>}
      <ul class={wide ? "gallery" : "cards"} aria-label="Recipes">
        {found.map((r) => {
          const rating = stars.get(r.id);
          const minutes = totalMinutes(r);
          const last = cooked?.get(r.id);
          const details = [
            minutes > 0 && formatMinutes(minutes),
            !props.book && store.get("book", r.scope)?.name,
            last && describeCooked(last),
          ];
          return (
            <li key={r.id}>
              <Link href={`/recipes/${r.id}`} class={wide ? "" : r.photo ? "card with-photo" : "card"}>
                <strong>{r.title}</strong>
                <span class="details">
                  {rating && <Stars value={rating.average} />}
                  <span>{details.filter(Boolean).join(" · ")}</span>
                </span>
                {r.photo ? <Photo id={r.photo} class={wide ? "tile" : "thumbnail"} /> : wide && <BeanTile title={r.title} />}
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
