import type { ComponentChildren } from "preact";
import { items } from "../lists.ts";
import { currentPlan } from "../plan.ts";
import type { Store } from "../sync/store.ts";
import { useStore } from "../ui/context.tsx";
import { Link, match } from "../ui/router.tsx";
import { Icon } from "../ui/widgets.tsx";

const byName = <T extends { id: string; name: string }>(rows: T[]) => rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

/** The address in the sidebar that a screen belongs to. */
function placeOf(store: Store, path: string): string {
  const [, first, id = ""] = path.split("/");
  const recipe = first === "recipes" ? store.get("recipe", id) : undefined;
  if (recipe) return `/books/${recipe.scope}`;
  if (first === "lists") return `/lists/${id}`;
  if (first === "sharing") {
    if (store.get("book", id)) return `/books/${id}`;
    if (store.get("list", id)) return `/lists/${id}`;
    return store.get("plan", id) ? "/plan" : "/households";
  }
  if (path === "/plan/swipe" || match("/books/:id", path)) return path;
  return `/${first}`;
}

/** Where to go, on a screen with room for it: every list and book is one click away. */
export function Sidebar(props: { path: string }) {
  const store = useStore();
  const place = placeOf(store, props.path);
  const plan = currentPlan(store);
  const canSwipe = plan && store.can("editor", plan.id) && store.all("recipe").length > 0;
  const link = (href: string, children: ComponentChildren, within = false) => (
    <Link href={href} class={within ? "within" : ""} aria-current={place === href ? "page" : undefined}>
      {children}
    </Link>
  );
  return (
    <nav class="side" aria-label="Main">
      <p class="brand">
        <img src="/icon.svg" alt="" /> <span>Butterbean</span>
      </p>
      {link("/plan", <><Icon name="plan" /> Plan</>, place === "/plan/swipe")}
      {canSwipe && (
        <ul>
          <li>{link("/plan/swipe", "Swipe")}</li>
        </ul>
      )}
      {link("/recipes", <><Icon name="recipe" /> Recipes</>, place.startsWith("/books/"))}
      <ul aria-label="Recipe books">
        {byName(store.all("book")).map((b) => (
          <li key={b.id}>
            {link(`/books/${b.id}`, <><span>{b.name}</span> <small>{store.all("recipe", b.id).length}</small></>)}
          </li>
        ))}
      </ul>
      {link("/", <><Icon name="list" /> Lists</>, place.startsWith("/lists/"))}
      <ul aria-label="Shopping lists">
        {byName(store.all("list")).map((l) => {
          const left = items(store, l.id).filter((i) => !i.checked).length;
          return <li key={l.id}>{link(`/lists/${l.id}`, <><span>{l.name}</span> {left > 0 && <small>{left}</small>}</>)}</li>;
        })}
      </ul>
      <div class="rest">
        {link("/households", <><Icon name="home" /> Households</>)}
        {link("/account", <><Icon name="account" /> Account</>)}
      </div>
    </nav>
  );
}
