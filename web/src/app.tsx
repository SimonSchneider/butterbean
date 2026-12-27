import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type User } from "./api.ts";
import { Photos } from "./photos/photos.ts";
import { PhotoStorage } from "./photos/storage.ts";
import { Account } from "./screens/Account.tsx";
import { Agents, Connect } from "./screens/Agents.tsx";
import { Categories } from "./screens/Categories.tsx";
import { Households } from "./screens/Households.tsx";
import { ImportAnyList } from "./screens/ImportAnyList.tsx";
import { ImportRecipe } from "./screens/ImportRecipe.tsx";
import { Invite } from "./screens/Invite.tsx";
import { List } from "./screens/List.tsx";
import { Lists } from "./screens/Lists.tsx";
import { Missing } from "./screens/Missing.tsx";
import { Cook } from "./screens/Cook.tsx";
import { EditRecipe, NewRecipe } from "./screens/EditRecipe.tsx";
import { Passkeys } from "./screens/Passkeys.tsx";
import { Plan } from "./screens/Plan.tsx";
import { Swipe } from "./screens/Swipe.tsx";
import { Recipe } from "./screens/Recipe.tsx";
import { Book, Recipes } from "./screens/Recipes.tsx";
import { Rules } from "./screens/Rules.tsx";
import { Sidebar } from "./screens/Sidebar.tsx";
import { Sharing } from "./screens/Sharing.tsx";
import { Shop, Shops } from "./screens/Shops.tsx";
import { Move } from "./screens/Move.tsx";
import { Offers } from "./offers/offers.ts";
import { RegularPrices } from "./offers/regular.ts";
import { Offers as OffersScreen } from "./screens/Offers.tsx";
import { namesToPrice } from "./recipes/cost.ts";
import { forgetUser, saveUser } from "./session.ts";
import { LiveSync } from "./sync/live.ts";
import { databaseName, Storage } from "./sync/storage.ts";
import { Store } from "./sync/store.ts";
import type { SyncStatus } from "./sync/syncer.ts";
import { AppContext, type App as AppValue, type Toast } from "./ui/context.tsx";
import { Link, match, usePath } from "./ui/router.tsx";
import { count, Icon, ToastView } from "./ui/widgets.tsx";
import { useWide } from "./ui/wide.ts";

/** Everything that lives as long as somebody is signed in. */
export interface Session {
  user: User;
  storage: Storage;
  store: Store;
  offers: Offers;
  regularPrices: RegularPrices;
  photoStorage: PhotoStorage;
  photos: Photos;
  live: LiveSync;
  channel: BroadcastChannel;
  /** Set by the app once it's on screen. */
  onStatus: (status: SyncStatus) => void;
  onToast: (toast: Toast) => void;
  /** Whether a message is showing. */
  toasting: boolean;
}

/** Opens the on-device data and starts syncing. Works offline. */
export async function openSession(user: User): Promise<Session> {
  const storage = await Storage.open(user.id);
  const channel = new BroadcastChannel(databaseName(user.id));
  const store = await Store.open(user.id, storage, channel);
  const offers = await Offers.open(api, storage);
  const regularPrices = await RegularPrices.open(api, storage);
  const photoStorage = await PhotoStorage.open(user.id);
  const photos = new Photos(store, photoStorage, api);
  const live = new LiveSync(
    {
      store,
      transport: api,
      eventsUrl: "/api/events",
      onStatus: (status) => {
        session.onStatus(status);
        // Recipes come before their photos, in both directions.
        if (status === "synced" && document.visibilityState === "visible") void photos.sync();
        if (status === "synced") priceRecipes(session);
      },
      onRejected: (r) => session.onToast({ text: `${count(r.length, "change")} couldn’t be saved, probably because your access changed.` }),
      onWrongUser: () => void switchUser(),
    },
    channel,
  );
  const session: Session = { user, storage, store, offers, regularPrices, photoStorage, photos, live, channel, onStatus: () => {}, onToast: () => {}, toasting: false };
  store.onSaveError = () => session.onToast({ text: "This device is out of storage, so your last change won’t be kept." });
  channel.addEventListener("message", (e) => e.data === "signed out" && location.reload());
  return session;
}

let pricedAt = 0;

/** Has the server look up what the ingredients of all recipes cost, a bit every day, before anyone opens them. */
function priceRecipes({ store, regularPrices }: Session): void {
  if (document.visibilityState !== "visible" || Date.now() - pricedAt < 3_600_000) return;
  const names = namesToPrice(store);
  if (names.length === 0) return;
  pricedAt = Date.now();
  void regularPrices.refresh(names);
}

/** Someone else signed in. Starts over with their data. */
async function switchUser(): Promise<void> {
  saveUser(await api.me());
  location.reload();
}

async function signOut(session: Session): Promise<void> {
  // A sync meanwhile may find that the session has ended. They know, and it isn't done yet.
  const { onStatus } = session;
  session.onStatus = () => {};
  try {
    await api.logout();
  } catch (err) {
    session.onStatus = onStatus;
    throw err;
  }
  forgetUser();
  session.channel.postMessage("signed out");
  session.storage.close();
  session.photoStorage.close();
  await Promise.all([Storage.delete(session.user.id), PhotoStorage.delete(session.user.id)]);
  location.href = "/";
}

export function App({ session }: { session: Session }) {
  const [status, setStatus] = useState<SyncStatus>("syncing");
  const [toast, setToast] = useState<Toast>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = (t: Toast) => {
    clearTimeout(timer.current);
    setToast(t);
    timer.current = setTimeout(() => setToast(undefined), 6000);
  };
  session.toasting = toast !== undefined;
  useEffect(() => {
    session.onStatus = setStatus;
    session.onToast = showToast;
    session.live.start();
  }, [session]);
  const value = useMemo<AppValue>(
    () => ({ user: session.user, store: session.store, offers: session.offers, regularPrices: session.regularPrices, photos: session.photos, status, toast: showToast, signOut: () => signOut(session) }),
    [session, status],
  );
  return (
    <AppContext.Provider value={value}>
      <Screens onJoined={() => session.live.request()} />
      {toast && <ToastView toast={toast} onClose={() => setToast(undefined)} />}
    </AppContext.Provider>
  );
}

function Screens(props: { onJoined: () => void }) {
  const path = usePath();
  const wide = useWide();
  // Nothing else to look at while cooking.
  const side = wide && !match("/recipes/:id/cook", path);
  return (
    <>
      {side && <Sidebar path={path} />}
      <CurrentScreen path={path} tabs={!wide} onJoined={props.onJoined} />
    </>
  );
}

function CurrentScreen(props: { path: string; tabs: boolean; onJoined: () => void }) {
  const { path } = props;
  let params: Record<string, string> | undefined;
  if ((params = match("/lists/:id", path))) return <List key={path} id={params["id"]!} />;
  if ((params = match("/lists/:id/categories", path))) return <Categories list={params["id"]!} />;
  if ((params = match("/lists/:id/stores", path))) return <Shops list={params["id"]!} />;
  if ((params = match("/lists/:id/stores/:shop/offers", path))) return <OffersScreen list={params["id"]!} shop={params["shop"]!} />;
  if ((params = match("/lists/:id/stores/:shop", path))) return <Shop key={path} list={params["id"]!} id={params["shop"]!} />;
  if (path === "/recipes/new") return <NewRecipe />;
  if (path === "/recipes/import") return <ImportRecipe />;
  if (path === "/recipes/anylist") return <ImportAnyList />;
  if ((params = match("/recipes/:id/edit", path))) return <EditRecipe key={path} id={params["id"]!} />;
  if ((params = match("/recipes/:id/cook", path))) return <Cook key={path} id={params["id"]!} />;
  if ((params = match("/recipes/:id", path))) return <Recipe key={path} id={params["id"]!} />;
  if ((params = match("/books/:id", path))) return <Book key={path} id={params["id"]!} />;
  if (path === "/plan/swipe") return <Swipe />;
  if (path === "/account/ingredients") return <Rules />;
  if (path === "/account/passkeys") return <Passkeys />;
  if (path === "/account/assistants") return <Agents />;
  if (path === "/connect") return <Connect />;
  if (path === "/account/move") return <Move />;
  if ((params = match("/sharing/:id", path))) return <Sharing key={path} id={params["id"]!} />;
  if ((params = match("/invite/:token", path))) return <Invite token={params["token"]!} onAccepted={props.onJoined} />;
  return (
    <>
      {path === "/" ? <Lists /> : path === "/recipes" ? <Recipes /> : path === "/plan" ? <Plan view="calendar" /> : path === "/plan/queue" ? <Plan view="queue" /> : path === "/households" ? <Households /> : path === "/account" ? <Account /> : <Missing what="page" back="/" />}
      {props.tabs && <Tabs path={path} />}
    </>
  );
}

function Tabs({ path }: { path: string }) {
  return (
    <nav class="tabs">
      <Tab href="/" path={path} icon="list" label="Lists" />
      <Tab href="/recipes" path={path} icon="recipe" label="Recipes" />
      <Tab href="/plan" path={path === "/plan/queue" ? "/plan" : path} icon="plan" label="Plan" />
      <Tab href="/households" path={path} icon="home" label="Households" />
      <Tab href="/account" path={path} icon="account" label="Account" />
    </nav>
  );
}

function Tab(props: { href: string; path: string; icon: "list" | "recipe" | "plan" | "home" | "account"; label: string }) {
  return (
    <Link href={props.href} aria-current={props.href === props.path ? "page" : undefined}>
      <Icon name={props.icon} />
      {props.label}
    </Link>
  );
}
