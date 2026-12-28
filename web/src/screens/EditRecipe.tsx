import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api.ts";
import { toBlob } from "../photos/photos.ts";
import { parseServings } from "../recipes/ingredient.ts";
import { parseIngredientLines, parseStepLines, toText } from "../recipes/lines.ts";
import { cleanTags, createRecipe, moveRecipe, readRecipe, spellTag, updateRecipe, type FullRecipe, type RecipeContent } from "../recipes/recipes.ts";
import { maxLength } from "../schema.gen.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Photo } from "../ui/photo.tsx";
import { goBack, navigate } from "../ui/router.tsx";
import { Screen } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";
import { NewShared } from "./NewShared.tsx";
import { TagField } from "./Tags.tsx";

export function NewRecipe() {
  return <RecipeForm title="New recipe" back="/recipes" book={new URLSearchParams(location.search).get("book") ?? undefined} />;
}

export function EditRecipe(props: { id: string }) {
  const store = useStore();
  // What the user starts from. Only their changes to it are saved.
  const [first, setFirst] = useState(() => readRecipe(store, props.id));
  if (!first) {
    const loaded = readRecipe(store, props.id); // it may still be syncing
    if (loaded) setFirst(loaded);
    return <Missing what="recipe" back="/recipes" />;
  }
  if (!store.get("recipe", props.id) || !store.can("editor", first.recipe.scope)) return <Missing what="recipe" back="/recipes" />;
  return <RecipeForm title="Edit recipe" back={`/recipes/${props.id}`} book={first.recipe.scope} before={first} />;
}

/** The recipe as text, the way it's edited. */
function toDraft(content: RecipeContent | undefined) {
  const f = content?.fields;
  return {
    title: f?.title ?? "",
    servings: [f?.servings, f?.servingsUnit || (f?.servings && (f.servings === 1 ? "serving" : "servings"))].filter(Boolean).join(" "),
    prep: f?.prepMinutes?.toString() ?? "",
    cook: f?.cookMinutes?.toString() ?? "",
    ingredients: toText(content?.ingredients ?? []),
    steps: toText(content?.steps ?? [], "steps"),
    tag: "", // one that is written but not added yet
    notes: f?.notes ?? "",
    sourceUrl: f?.sourceUrl ?? "",
  };
}

/** Edits a saved recipe, or a new one that may start from an import. */
export function RecipeForm(props: {
  title: string;
  back: string;
  book?: string | undefined;
  before?: FullRecipe;
  start?: RecipeContent;
  /** The address of a photo that may be the right one, to get right away and show. */
  suggestedPhoto?: string | undefined;
  notice?: ComponentChildren;
}) {
  const store = useStore();
  const { photos, toast } = useApp();
  const { before } = props;
  const [photo, setPhoto] = useState(before?.recipe.photo ?? "");
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState(() =>
    toDraft(before ? { ...before, fields: before.recipe, tags: before.tags.map((t) => t.name) } : props.start),
  );
  const [tags, setTags] = useState(() => cleanTags(before ? before.tags.map((t) => t.name) : (props.start?.tags ?? [])));
  const [suggestion, setSuggestion] = useState<"loading" | "failed" | undefined>(props.suggestedPhoto ? "loading" : undefined);
  useEffect(() => {
    const url = props.suggestedPhoto;
    if (!url) return;
    void (async () => {
      try {
        const id = await photos.add(await (/^https?:/.test(url) ? api.importPhoto(url) : toBlob(url)));
        setPhoto((chosen) => chosen || id);
        setSuggestion(undefined);
      } catch {
        setSuggestion("failed");
      }
    })();
  }, []);
  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      setPhoto(await photos.add(file));
    } catch {
      toast({ text: "Couldn’t use that photo. Try another one." });
    }
    setReading(false);
  };

  // A copied image can be pasted anywhere in the form. Text copied from some
  // programs comes with a picture of itself, which nobody means.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (!file || e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      void choosePhoto(file);
    };
    addEventListener("paste", paste);
    return () => removeEventListener("paste", paste);
  }, []);
  const books = store
    .all("book")
    .filter((b) => store.can("editor", b.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const [chosen, setBook] = useState(props.book);
  const [makingBook, setMakingBook] = useState(false);
  const book = books.find((b) => b.id === chosen)?.id ?? books[0]?.id;
  if (!book) {
    return (
      <Screen title={props.title} back="/recipes" returns>
        <div class="empty">
          <p>{props.start?.fields.title ? `“${props.start.fields.title}” needs a recipe book to go in.` : "Recipes go in a recipe book. Make your first one to start."}</p>
          <button type="button" class="primary" onClick={() => setMakingBook(true)}>
            New recipe book
          </button>
        </div>
        {makingBook && <NewShared type="book" title="New recipe book" action="Create book" name="Recipes" onClose={() => setMakingBook(false)} onCreated={setBook} />}
      </Screen>
    );
  }

  const field = (name: keyof typeof draft) => ({
    value: draft[name],
    onInput: (e: { currentTarget: { value: string } }) => {
      const { value } = e.currentTarget;
      setDraft((d) => ({ ...d, [name]: value }));
    },
  });
  const minutes = (text: string) => (Number(text) > 0 ? Math.round(Number(text)) : null);

  const save = () => {
    if (!draft.title.trim() || reading) return;
    const content: RecipeContent = {
      fields: {
        ...props.start?.fields,
        title: draft.title.trim(),
        ...parseServings(draft.servings),
        prepMinutes: minutes(draft.prep),
        cookMinutes: minutes(draft.cook),
        notes: draft.notes.trim(),
        sourceUrl: draft.sourceUrl.trim(),
        photo,
      },
      ingredients: before && draft.ingredients === toText(before.ingredients) ? before.ingredients : parseIngredientLines(draft.ingredients),
      steps: before && draft.steps === toText(before.steps, "steps") ? before.steps : parseStepLines(draft.steps),
      tags: [...tags, spellTag(store, draft.tag.trim())],
    };
    let id: string;
    if (before) {
      updateRecipe(store, before, content);
      id = before.recipe.id;
      const recipe = store.get("recipe", id);
      if (recipe && book !== recipe.scope) id = moveRecipe(store, recipe, book);
    } else {
      id = createRecipe(store, book, content);
      if (!photo && content.fields.photoUrl) void photos.import([{ recipe: id, urls: [content.fields.photoUrl] }]);
    }
    // Back to the recipe, which has another address if it was moved.
    if (before) goBack(`/recipes/${id}`, id === before.recipe.id ? undefined : `/recipes/${id}`);
    else navigate(`/recipes/${id}`, { replace: true });
  };

  return (
    <Screen
      title={props.title}
      back={props.back}
      returns
      action={
        <button type="submit" form="recipe" class="primary" disabled={reading}>
          Save
        </button>
      }
    >
      {props.notice && <p class="hint">{props.notice}</p>}
      <form
        id="recipe"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label class="field">
          <span>Name</span>
          <input {...field("title")} maxLength={maxLength.recipe.title} required />
        </label>
        {books.length > 1 && (
          <label class="field">
            <span>Recipe book</span>
            <select value={book} onChange={(e) => setBook(e.currentTarget.value)}>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div class="field">
          <span>Photo</span>
          {photo && <Photo id={photo} class="photo" alt="The chosen photo" />}
          {!photo && !props.suggestedPhoto && props.start?.fields.photoUrl && <span>The one from the website is added when you save.</span>}
          {!photo && suggestion === "loading" && <span>Getting the photo from the page…</span>}
          {!photo && suggestion === "failed" && <span>Couldn’t get the photo from the page. Copy the photo there and paste it here, or save it and choose it.</span>}
          <div class="photo-buttons">
            <label class="button">
              {reading ? "Reading…" : photo ? "Change photo" : "Choose a photo"}
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  void choosePhoto(e.currentTarget.files?.[0]);
                  e.currentTarget.value = ""; // so that the same one can be chosen again
                }}
              />
            </label>
            {photo && (
              <button type="button" onClick={() => setPhoto("")}>
                Remove photo
              </button>
            )}
          </div>
        </div>
        <label class="field">
          <span>Ingredients, one per line. Start a heading with #, and write how to prepare something after a spaced &gt;. Use \&gt; for a literal sign.</span>
          <textarea {...field("ingredients")} rows={8} placeholder={"2 dl red lentils\n1 onion > finely chopped"} />
        </label>
        <label class="field">
          <span>Steps, one per line</span>
          <textarea {...field("steps")} rows={8} />
        </label>
        <div class="columns">
          <label class="field">
            <span>Makes</span>
            <input {...field("servings")} maxLength={100} placeholder="4 servings" />
          </label>
          <label class="field">
            <span>Prep, min</span>
            <input {...field("prep")} type="number" inputMode="numeric" min="0" max="100000" />
          </label>
          <label class="field">
            <span>Cooking, min</span>
            <input {...field("cook")} type="number" inputMode="numeric" min="0" max="100000" />
          </label>
        </div>
        <TagField tags={tags} text={draft.tag} onTags={setTags} onText={(tag) => setDraft((d) => ({ ...d, tag }))} />
        <label class="field">
          <span>Notes</span>
          <textarea {...field("notes")} rows={3} maxLength={maxLength.recipe.notes} />
        </label>
        <label class="field">
          <span>Web address</span>
          <input {...field("sourceUrl")} type="url" maxLength={maxLength.recipe.sourceUrl} />
        </label>
        <button type="submit" class="primary wide" disabled={reading}>
          Save recipe
        </button>
      </form>
    </Screen>
  );
}
