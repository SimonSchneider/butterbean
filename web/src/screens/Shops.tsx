import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api.ts";
import * as lists from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import type { Branch } from "../offers/offers.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { Sortable } from "../ui/sortable.tsx";
import { AddBar, Icon, NameField, Screen, Sheet } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";
import { useWaiting } from "./Offers.tsx";

/** The stores of a list. */
export function Shops(props: { list: string }) {
  const store = useStore();
  const list = store.get("list", props.list);
  if (!list) return <Missing what="list" back="/" />;
  const canEdit = store.can("editor", list.id);
  const shops = lists.shops(store, list.id);
  const add = (name: string) => void lists.addShop(store, list.id, name);
  const unused = Object.entries(lists.chains).filter(([chain]) => !shops.some((s) => s.chain === chain));
  return (
    <Screen
      title="Stores"
      back={`/lists/${list.id}`}
      footer={canEdit && <AddBar label="Add another store" maxLength={maxLength.shop.name} onAdd={add} />}
    >
      <p class="hint">
        Choose a store on the list to see only what to get there, in the order you walk through it. Edit an item to say which stores have it.
      </p>
      <Sortable label="Stores" items={shops} disabled={!canEdit} onMove={(from, to) => lists.moveShop(store, list.id, from, to)}>
        {(shop) => (
          <Link href={`/lists/${list.id}/stores/${shop.id}`} class="row-link">
            {shop.name}
            <Icon name="next" />
          </Link>
        )}
      </Sortable>
      {canEdit && unused.length > 0 && (
        <div class="chips wrap" role="group" aria-label="Common stores">
          {unused.map(([chain, name]) => (
            <button key={chain} type="button" class="chip" onClick={() => add(name)}>
              <Icon name="plus" /> {name}
            </button>
          ))}
        </div>
      )}
    </Screen>
  );
}

/** One store: its name and the order of its categories. */
export function Shop(props: { list: string; id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const shop = store.get("shop", props.id);
  const back = `/lists/${props.list}/stores`;
  if (!shop || shop.scope !== props.list) return <Missing what="store" back={back} />;
  const canEdit = store.can("editor", props.list);
  return (
    <Screen title={shop.name} back={back}>
      <NameField
        label="Name"
        value={shop.name}
        maxLength={maxLength.shop.name}
        disabled={!canEdit}
        onSave={(name) => lists.renameShop(store, shop, name)}
      />
      {shop.chain && <BranchChoice shop={shop} canEdit={canEdit} />}
      <h2>In the order you walk through it</h2>
      <Sortable
        label="Categories"
        items={lists.categories(store, props.list, shop.id)}
        disabled={!canEdit}
        onMove={(from, to) => lists.moveCategory(store, props.list, from, to, shop.id)}
      >
        {(category) => <span>{category.name}</span>}
      </Sortable>
      {canEdit && (
        <div class="danger-zone">
          <button
            type="button"
            class="danger wide"
            onClick={() => {
              store.remove(shop);
              toast({ text: `Removed ${shop.name}`, action: { label: "Undo", run: () => store.restore(shop) } });
              navigate(back, { replace: true });
            }}
          >
            Remove this store
          </button>
        </div>
      )}
    </Screen>
  );
}

/** Without accents, which some chains leave out of their stores' names. */
function plain(text: string): string {
  return lists.sameName(text).normalize("NFD").replace(/\p{M}/gu, "");
}

/** The real stores of a chain. Undefined while that's unknown: offline, or for a chain without offers. */
function useBranches(chain: string): Branch[] | undefined {
  const [branches, setBranches] = useState<Branch[]>();
  useEffect(() => {
    setBranches(undefined);
    if (!chain) return;
    let tries = 6;
    let timer: ReturnType<typeof setTimeout>;
    const load = () =>
      void api.branches(chain).then(
        (found) => {
          if (tries === 0) return;
          setBranches(found);
          // The server starts reading them when it's first asked.
          if (found.length === 0 && --tries > 0) timer = setTimeout(load, 5000);
        },
        () => {}, // offline, or a chain we can't read
      );
    load();
    return () => ((tries = 0), clearTimeout(timer));
  }, [chain]);
  return branches;
}

const chainName = (shop: Row<"shop">) => (lists.chains as Record<string, string>)[shop.chain] ?? shop.chain;
const label = (b: Branch) => [b.name, b.place].filter(Boolean).join(", ");

/** On the list: the way to a store's offers, or to choosing which store it is. */
export function ShopOffers({ shop, canEdit }: { shop: Row<"shop">; canEdit: boolean }) {
  useWaiting(shop);
  if (shop.branch) {
    return (
      <Link href={`/lists/${shop.scope}/stores/${shop.id}/offers`} class="row-link offers-link">
        Offers at {shop.name}
        <Icon name="next" />
      </Link>
    );
  }
  return canEdit && shop.chain ? <ChooseOnList shop={shop} /> : null;
}

function ChooseOnList({ shop }: { shop: Row<"shop"> }) {
  const branches = useBranches(shop.chain);
  if (!branches) return null;
  if (branches.length === 0) return <Reading chain={chainName(shop)} />;
  return (
    <ChooseBranch shop={shop} branches={branches} class="row-link offers-link">
      {branches.length === 1 ? `Show ${chainName(shop)}’s offers` : `Choose which ${chainName(shop)} to see its offers`}
      <Icon name="next" />
    </ChooseBranch>
  );
}

function Reading(props: { chain: string }) {
  return <p class="hint">Getting {props.chain}’s stores from its website. That can take a while the first time.</p>;
}

/** Which store of its chain it is. Shows nothing for chains without offers. */
function BranchChoice({ shop, canEdit }: { shop: Row<"shop">; canEdit: boolean }) {
  const branches = useBranches(shop.chain);
  const chain = chainName(shop);
  const chosen = branches?.find((b) => b.id === shop.branch);
  if (!shop.branch && !branches) return null;
  return (
    <>
      <h2>Offers</h2>
      <div class="branch">
        {branches?.length === 0 && <Reading chain={chain} />}
        {shop.branch && (
          <Link href={`/lists/${shop.scope}/stores/${shop.id}/offers`} class="button wide">
            See this week’s offers
          </Link>
        )}
        {canEdit && branches && branches.length > 0 && (
          <>
            <p class="hint">{chosen ? `Offers are from ${label(chosen)}.` : "Choose which store this is to see its offers on your list."}</p>
            <ChooseBranch shop={shop} branches={branches} class="wide">
              {shop.branch ? "Change store" : branches.length === 1 ? `Show ${chain}’s offers` : `Choose ${chain} store`}
            </ChooseBranch>
          </>
        )}
      </div>
    </>
  );
}

/** A button to say which store it is. With only one to choose from, it asks nothing. */
function ChooseBranch({ shop, branches, ...props }: { shop: Row<"shop">; branches: Branch[]; class: string; children: ComponentChildren }) {
  const store = useStore();
  const { offers } = useApp();
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState("");
  const choose = (branch: string) => {
    lists.chooseBranch(store, shop, branch);
    setChoosing(false);
    if (branch) void offers.refresh([{ chain: shop.chain, branch }]);
  };
  const words = plain(search).split(" ");
  const found = branches.filter((b) => words.every((w) => plain(label(b)).includes(w)));
  return (
    <>
      <button type="button" class={props.class} onClick={() => (branches.length === 1 && !shop.branch ? choose(branches[0]!.id) : setChoosing(true))}>
        {props.children}
      </button>
      {choosing && (
        <Sheet title={`Which ${chainName(shop)}?`} onClose={() => setChoosing(false)}>
          <input
            type="search"
            class="search"
            value={search}
            placeholder="Town or name"
            aria-label="Search stores"
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <ul class="branches" aria-label="Stores">
            {found.slice(0, 50).map((b) => (
              <li key={b.id}>
                <button type="button" class="row-link" aria-pressed={b.id === shop.branch} onClick={() => choose(b.id)}>
                  <span>
                    {b.name}
                    <small>{b.place}</small>
                  </span>
                  {b.id === shop.branch && <Icon name="check" />}
                </button>
              </li>
            ))}
          </ul>
          {found.length === 0 && <p class="empty">No store matches.</p>}
          {found.length > 50 && <p class="hint">Search to see more.</p>}
          {shop.branch && (
            <button type="button" class="wide" onClick={() => choose("")}>
              Don’t show offers
            </button>
          )}
        </Sheet>
      )}
    </>
  );
}
