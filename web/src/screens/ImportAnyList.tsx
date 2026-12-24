import { useState } from "preact/hooks";
import { formatDay, openPlan, plans } from "../plan.ts";
import { importList, importMeals, importRecipes, newLists, newMeals, newRecipes, readAnyList, type AnyListData } from "../recipes/anylist.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { count, Screen } from "../ui/widgets.tsx";

/** Brings recipes, lists and the meal plan over from AnyList. */
export function ImportAnyList() {
  const [data, setData] = useState<AnyListData>();
  const [error, setError] = useState<string>();
  const read = async (file: File | undefined) => {
    if (!file) return;
    try {
      setData(readAnyList(new Uint8Array(await file.arrayBuffer())));
      setError(undefined);
    } catch {
      setData(undefined);
      setError("That file isn’t a complete AnyList export.");
    }
  };
  return (
    <Screen title="Move from AnyList" back="/recipes">
      <p>
        AnyList can’t export everything itself, so a small script does that on your computer.{" "}
        <a href="https://github.com/simonschneider/butterbean/blob/main/docs/anylist.md" target="_blank" rel="noreferrer">
          How to get the file
        </a>
      </p>
      <label class="field">
        <span>Your AnyList export</span>
        <input type="file" class="file" onChange={(e) => void read(e.currentTarget.files?.[0])} />
      </label>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {data && <Choose data={data} />}
    </Screen>
  );
}

function Choose({ data }: { data: AnyListData }) {
  const store = useStore();
  const { user, photos, toast } = useApp();
  const households = store.all("household").filter((h) => store.can("editor", h.id));
  const books = store
    .all("book")
    .filter((b) => store.can("editor", b.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const [book, setBook] = useState("");
  const usable = plans(store).filter((p) => store.can("editor", p.id));
  const [plan, setPlan] = useState(usable[0]?.id ?? "");
  const [withMeals, setWithMeals] = useState(true);
  const [household, setHousehold] = useState(households[0]?.id ?? "");
  const [skipped, setSkipped] = useState<string[]>([]);
  const recipes = newRecipes(store, data.recipes);
  const lists = newLists(store, data.lists);
  const meals = newMeals(store, data.meals);
  const wantedMeals = withMeals ? meals : [];
  const wanted = lists.filter((l) => !skipped.includes(l.name));
  const known = data.recipes.length - recipes.length;

  if (recipes.length + lists.length + meals.length === 0) return <p class="empty">Everything in this file is here already.</p>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const share = household || undefined;
        // The lists first, as the book is what opens next.
        for (const list of wanted) importList(store, list, share);
        if (recipes.length > 0) {
          const target = book || store.createRoot("book", { name: "From AnyList" }, share);
          void photos.import(importRecipes(store, target, user.id, recipes));
          navigate(`/books/${target}`, { replace: true });
        } else navigate(wantedMeals.length > 0 ? "/plan" : "/", { replace: true });
        if (wantedMeals.length > 0) {
          const target = plan || store.createRoot("plan", { name: "Meals" }, share);
          importMeals(store, target, wantedMeals);
          openPlan(target);
        }
        const done = [
          recipes.length > 0 && count(recipes.length, "recipe"),
          wanted.length > 0 && count(wanted.length, "list"),
          wantedMeals.length > 0 && count(wantedMeals.length, "planned meal"),
        ];
        toast({ text: `Imported ${done.filter(Boolean).join(", ")}` });
      }}
    >
      <h2>Recipes</h2>
      <p>
        {count(recipes.length, "recipe")} to import
        {known > 0 && `, ${known} here already`}. {data.collections > 0 && "Your collections become tags, so a recipe can be in several."}
        {recipes.some((r) => r.photos.length > 0) && " Photos follow in the background. Account shows how many are left."}
      </p>
      {recipes.length > 0 && books.length > 0 && (
        <label class="field">
          <span>Put them in</span>
          <select value={book} onChange={(e) => setBook(e.currentTarget.value)}>
            <option value="">A new recipe book</option>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {lists.length > 0 && (
        <>
          <h2>Shopping lists</h2>
          <ul class="rows">
            {lists.map((l) => (
              <li key={l.name}>
                <label class="switch">
                  <span>
                    {l.name}
                    <small>{count(l.items.length, "item")} to get</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={!skipped.includes(l.name)}
                    onChange={(e) => setSkipped(e.currentTarget.checked ? skipped.filter((n) => n !== l.name) : [...skipped, l.name])}
                  />
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {meals.length > 0 && (
        <>
          <h2>Meal plan</h2>
          <ul class="rows">
            <li>
              <label class="switch">
                <span>
                  {count(meals.length, "meal")}
                  <small>
                    {formatDay(meals[0]!.date, "short")} to {formatDay(meals.at(-1)!.date, "short")}. Past ones tell when you last cooked something.
                  </small>
                </span>
                <input type="checkbox" checked={withMeals} onChange={(e) => setWithMeals(e.currentTarget.checked)} />
              </label>
            </li>
          </ul>
          {withMeals && usable.length > 0 && (
            <label class="field">
              <span>Put them in</span>
              <select value={plan} onChange={(e) => setPlan(e.currentTarget.value)}>
                {usable.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="">A new meal plan</option>
              </select>
            </label>
          )}
        </>
      )}
      {households.length > 0 && (
        <label class="field">
          <span>Who can use what’s new</span>
          <select value={household} onChange={(e) => setHousehold(e.currentTarget.value)}>
            {households.map((h) => (
              <option key={h.id} value={h.id}>
                Everyone in {h.name}
              </option>
            ))}
            <option value="">Only me</option>
          </select>
        </label>
      )}
      <button type="submit" class="primary wide" disabled={recipes.length + wanted.length + wantedMeals.length === 0}>
        Import
      </button>
    </form>
  );
}
