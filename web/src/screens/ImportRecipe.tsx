import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type WebRecipe } from "../api.ts";
import { parseServings } from "../recipes/ingredient.ts";
import { parseIngredientLines } from "../recipes/lines.ts";
import type { RecipeContent } from "../recipes/recipes.ts";
import { useStore } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Screen } from "../ui/widgets.tsx";
import { RecipeForm } from "./EditRecipe.tsx";

function toContent(r: WebRecipe): RecipeContent {
  return {
    fields: {
      title: r.title,
      ...parseServings(r.servings),
      prepMinutes: r.prepMinutes || null,
      cookMinutes: r.cookMinutes || null,
      notes: r.description,
      nutrition: r.nutrition,
      sourceName: r.sourceName,
      sourceUrl: r.sourceUrl,
      photoUrl: r.photoUrl,
    },
    ingredients: parseIngredientLines(r.ingredients.join("\n"), "import"),
    steps: r.steps,
    tags: r.tags,
  };
}

/** The address in what another app shared. Some put it in the text. */
function sharedAddress(params: URLSearchParams): string {
  return params.get("url") || /https?:\/\/\S+/.exec(params.get("text") ?? "")?.[0] || "";
}

/** Fetches a recipe from a website, and lets the user check it before saving. */
export function ImportRecipe() {
  const store = useStore();
  const [params] = useState(() => new URLSearchParams(location.search));
  const [url, setUrl] = useState(sharedAddress(params));
  const [recipe, setRecipe] = useState<WebRecipe>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setRecipe(await api.importRecipe(url));
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  };
  useEffect(() => {
    if (url) void load();
  }, []);

  if (recipe) {
    const known = store.all("recipe").find((r) => r.sourceUrl === recipe.sourceUrl);
    return (
      <RecipeForm
        title="Check and save"
        back="/recipes"
        book={params.get("book") ?? undefined}
        start={toContent(recipe)}
        notice={
          known && (
            <>
              You already have this recipe: <Link href={`/recipes/${known.id}`}>{known.title}</Link>
            </>
          )
        }
      />
    );
  }
  return (
    <Screen title="Import a recipe" back="/recipes" returns>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label class="field">
          <span>Web address of the recipe</span>
          <input
            value={url}
            inputMode="url"
            autocapitalize="none"
            autocomplete="off"
            placeholder="www.example.com/recipe"
            onInput={(e) => setUrl(e.currentTarget.value)}
            autofocus
            required
          />
        </label>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" class="primary wide" disabled={busy}>
          {busy ? "Fetching…" : "Get recipe"}
        </button>
      </form>
    </Screen>
  );
}
