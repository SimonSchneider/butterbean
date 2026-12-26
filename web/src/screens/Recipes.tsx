import { useState } from "preact/hooks";
import { formatMinutes, ratings } from "../recipes/recipes.ts";
import type { Row } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { keep, kept, Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen, Sheet, Stars } from "../ui/widgets.tsx";
import { sharedWith } from "./Lists.tsx";
import { Missing } from "./Missing.tsx";
import { NewShared } from "./NewShared.tsx";

/** All recipe books, and the recipes in them. */
export function Recipes() {
  const store = useStore();
  const [adding, setAdding] = useState<"choose" | "book">();
  const books = store.all("book").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return (
    <Screen
      title="Recipes"
      action={
        <button type="button" class="primary" onClick={() => setAdding("choose")}>
          <Icon name="plus" /> Add
        </button>
      }
    >
      {store.all("recipe").length === 0 && <p class="empty">No recipes yet. Import one from a website, write your own, or bring them over from AnyList.</p>}
      {books.length > 0 && (
        <ul class="chips" aria-label="Recipe books">
          {books.map((b) => (
            <li key={b.id}>
              <Link href={`/books/${b.id}`} class="chip">
                <Icon name="recipe" /> {b.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <RecipeList recipes={store.all("recipe")} />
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
  const book = store.get("book", props.id);
  if (!book) return <Missing what="recipe book" back="/recipes" />;
  const recipes = store.all("recipe", book.id);
  return (
    <Screen
      title={book.name}
      back="/recipes"
      action={
        <Link href={`/sharing/${book.id}`} class="icon-button" aria-label="Sharing and settings">
          <Icon name="people" />
        </Link>
      }
      footer={
        store.can("editor", book.id) && (
          <div class="add">
            <Link href={`/recipes/import?book=${book.id}`} class="button wide">
              From a website
            </Link>
            <Link href={`/recipes/new?book=${book.id}`} class="button primary wide">
              <Icon name="plus" /> Write a recipe
            </Link>
          </div>
        )
      }
    >
      <p class="hint">
        {count(recipes.length, "recipe")}
        {sharedWith(store, book.id)}
      </p>
      <RecipeList recipes={recipes} book={book.id} />
    </Screen>
  );
}

function RecipeList(props: { recipes: Row<"recipe">[]; book?: string }) {
  const store = useStore();
  // Still there when coming back from a recipe.
  const [{ search, tag }, setFilter] = useState(() => (kept() as { search: string; tag?: string | undefined } | undefined) ?? { search: "" });
  const filter = (to: { search: string; tag?: string | undefined }) => {
    keep(to);
    setFilter(to);
  };
  if (props.recipes.length === 0) return props.book ? <p class="empty">This book is empty.</p> : null;

  const visible = new Set(props.recipes.map((r) => r.id));
  const tagsOf = new Map<string, string[]>();
  const uses = new Map<string, number>();
  for (const t of store.all("recipeTag", props.book)) {
    if (!t.recipe || !visible.has(t.recipe)) continue;
    tagsOf.set(t.recipe, [...(tagsOf.get(t.recipe) ?? []), t.name]);
    uses.set(t.name, (uses.get(t.name) ?? 0) + 1);
  }
  const tags = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)! || a.localeCompare(b));
  const chosen = tag !== undefined && uses.has(tag) ? tag : undefined;

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  // What each recipe can be found by: its title, tags and ingredients.
  const texts = new Map(props.recipes.map((r) => [r.id, [r.title, ...(tagsOf.get(r.id) ?? [])].join("\n").toLowerCase()]));
  if (words.length > 0) {
    for (const i of store.all("ingredient", props.book)) {
      if (i.recipe && texts.has(i.recipe)) texts.set(i.recipe, `${texts.get(i.recipe)}\n${i.name.toLowerCase()}`);
    }
  }
  const found = props.recipes
    .filter((r) => (chosen === undefined || tagsOf.get(r.id)?.includes(chosen)) && words.every((w) => texts.get(r.id)!.includes(w)))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const stars = ratings(store, props.book);
  return (
    <>
      <input
        type="search"
        class="search"
        value={search}
        placeholder="Search by name or ingredient"
        aria-label="Search recipes"
        onInput={(e) => filter({ tag, search: e.currentTarget.value })}
      />
      {tags.length > 0 && (
        <ul class="chips" aria-label="Tags">
          {tags.map((t) => (
            <li key={t}>
              <button type="button" class="chip" aria-pressed={t === chosen} onClick={() => filter({ search, tag: t === chosen ? undefined : t })}>
                {t}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length === 0 && <p class="empty">Nothing matches.</p>}
      <ul class="cards" aria-label="Recipes">
        {found.map((r) => {
          const rating = stars.get(r.id);
          const minutes = (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);
          const details = [
            minutes > 0 && formatMinutes(minutes),
            !props.book && store.get("book", r.scope)?.name,
          ];
          return (
            <li key={r.id}>
              <Link href={`/recipes/${r.id}`} class={r.photo ? "card with-photo" : "card"}>
                <strong>{r.title}</strong>
                <span class="details">
                  {rating && <Stars value={rating.average} />}
                  <span>{details.filter(Boolean).join(" · ")}</span>
                </span>
                {r.photo && <Photo id={r.photo} class="thumbnail" />}
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
