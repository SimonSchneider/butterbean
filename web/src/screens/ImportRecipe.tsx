import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type WebRecipe } from "../api.ts";
import { parseServings } from "../recipes/ingredient.ts";
import { parseIngredientLines } from "../recipes/lines.ts";
import { readPage, readPasted, type Pasted } from "../recipes/pasted.ts";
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

/** Fetches a recipe from a website, or finds it in a pasted page, and lets the user check it before saving. */
export function ImportRecipe() {
  const store = useStore();
  const [params] = useState(() => new URLSearchParams(location.search));
  const [url, setUrl] = useState(sharedAddress(params));
  const [recipe, setRecipe] = useState<WebRecipe>();
  const [text, setText] = useState("");
  const [page, setPage] = useState("");
  const [pasted, setPasted] = useState<Pasted>();
  const [unreadable, setUnreadable] = useState(false);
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

  const read = (text: string, html: string) => {
    const found = readPasted(text, { address: url, ...(html && { page: readPage(html) }) });
    setUnreadable(!found);
    return found;
  };
  const paste = (e: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const html = e.clipboardData?.getData("text/html") ?? "";
    setPage(html);
    if (e.currentTarget.value.trim() || !text.trim()) return; // they're putting it together from parts
    const found = read(text, html);
    // With anything missing, they get to see the text and can add to it.
    if (found?.content.ingredients.length && found.content.steps.length) {
      e.preventDefault();
      setPasted(found);
    }
  };

  const start = recipe ? toContent(recipe) : pasted?.content;
  if (start) {
    const { sourceUrl } = start.fields;
    const known = sourceUrl && store.all("recipe").find((r) => r.sourceUrl === sourceUrl);
    return (
      <RecipeForm
        title="Check and save"
        back="/recipes"
        book={params.get("book") ?? undefined}
        start={start}
        suggestedPhoto={pasted?.photo}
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
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPasted(read(text, page));
        }}
      >
        <h2>Or paste the page</h2>
        <p class="hint">For websites that don’t let Butterbean in. Open the recipe in your browser, select all, copy, and paste it here. If you know its web address, fill that in above first.</p>
        <label class="field">
          <span>Copied page or recipe</span>
          <textarea value={text} rows={5} onPaste={paste} onInput={(e) => setText(e.currentTarget.value)} required />
        </label>
        {unreadable && (
          <p class="error" role="alert">
            Couldn’t find a recipe in that text. Check that the ingredients and steps are in it.
          </p>
        )}
        <button type="submit" class="wide">
          Read recipe
        </button>
      </form>
    </Screen>
  );
}
