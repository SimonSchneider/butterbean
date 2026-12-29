import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import * as lists from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import { isOver, offersOn, shortDeal, type Found } from "../offers/offers.ts";
import { hidesCrossedOff, savedShop, savedUnfolded, saveHidesCrossedOff, saveShop, saveUnfolded } from "../session.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { OfferPicture } from "../ui/offer-picture.tsx";
import { useDrag } from "../ui/drag.ts";
import { Link } from "../ui/router.tsx";
import { AddBar, Confirm, count, Credit, Icon, Screen, Sheet } from "../ui/widgets.tsx";
import { useWide } from "../ui/wide.ts";
import { sharedWith } from "./Lists.tsx";
import { Missing } from "./Missing.tsx";
import { lastDay } from "./Offers.tsx";
import { OtherVersions } from "./OtherVersions.tsx";
import { ShopOffers } from "./Shops.tsx";

type Item = Row<"listItem">;

/** How soon the second tap of two has to come, in milliseconds. */
const DOUBLE_TAP = 400;

export function List(props: { id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const offers = useOffers();
  const wide = useWide();
  const [chosen, setChosen] = useState(() => savedShop(props.id));
  const [hiding, setHiding] = useState(hidesCrossedOff);
  const [unfolded, setUnfolded] = useState(() => savedUnfolded(props.id));
  const [editing, setEditing] = useState<string>();
  const [comparing, setComparing] = useState<string>();
  const [marked, setMarked] = useState<string>();
  const [barOpen, setBarOpen] = useState(false);
  const [emptying, setEmptying] = useState(false);
  const lastTap = useRef({ id: "", at: 0, box: false });
  const sectionsRef = useRef<HTMLDivElement>(null);
  const setCategory = (id: string, category: string) => {
    const item = store.get("listItem", id);
    if (!item) return;
    const { name, scope } = item;
    const shown = (c: string | undefined) => lists.categories(store, scope).find((k) => k.id === c)?.name ?? "Other";
    if (shown(lists.categoryOf(store, scope, name)) === shown(category)) return;
    const before = lists.chosenCategory(store, scope, name);
    lists.chooseCategory(store, scope, name, category);
    toast({ text: `${name} is now under ${shown(category)}, on every list`, action: { label: "Undo", run: () => lists.chooseCategory(store, scope, name, before) } });
  };
  const { drag, onPointerDown, wasDrag } = useDrag({ container: sectionsRef, onDrop: setCategory, onHold: setMarked, sideways: wide });
  const markedItem = marked && store.get("listItem", marked);
  // Not before a second tap could come, which would otherwise land on the bar.
  useEffect(() => {
    if (!markedItem) return setBarOpen(false);
    const timer = setTimeout(() => setBarOpen(true), DOUBLE_TAP);
    return () => clearTimeout(timer);
  }, [Boolean(markedItem)]);
  useEffect(() => {
    if (barOpen) document.querySelector(".items .marked")?.scrollIntoView({ block: "nearest" });
  }, [barOpen, marked]);
  const list = store.get("list", props.id);
  if (!list) return <Missing what="list" back="/" />;

  const canEdit = store.can("editor", list.id);
  const shops = lists.shops(store, list.id);
  const shop = shops.find((s) => s.id === chosen);
  const choose = (id: string | undefined) => {
    saveShop(list.id, id);
    setChosen(id);
  };
  const items = lists.items(store, list.id).map((item) => ({ item, at: lists.itemShops(store, item, shops) }));
  const recipes = lists.recipesByItem(store, list.id);
  const here = shop ? items.filter((i) => i.at.length === 0 || i.at.some((s) => s.id === shop.id)) : items;
  const done = here.filter((i) => i.item.checked);
  const elsewhere = items.filter((i) => !i.item.checked && !here.includes(i)).length;

  const sections = lists.categories(store, list.id, shop?.id).map((c) => ({ id: c.id, name: c.name, items: [] as typeof here }));
  const other = { id: lists.otherCategory(list.id), name: "Other", items: [] as typeof here };
  const sectionOf = (item: Item) => {
    const category = lists.categoryOf(store, list.id, item.name);
    return sections.find((s) => s.id === category) ?? other;
  };
  // With all stores in view, what's only for some of them goes by store.
  const groups = new Map<string, { id: string; shops: lists.Shop[]; items: typeof here }>();
  // What's crossed off stays where it was, so that nothing moves under a finger.
  for (const i of hiding ? here.filter((i) => !i.item.checked) : here) {
    if (shop || i.at.length === 0) {
      sectionOf(i.item).items.push(i);
      continue;
    }
    const id = i.at.map((s) => s.id).join("+");
    const group = groups.get(id) ?? { id, shops: i.at, items: [] };
    group.items.push(i);
    groups.set(id, group);
  }
  const places = [...sections, other];
  const filled = places.filter((s) => s.items.length > 0);
  const order = (i: (typeof here)[number]) => places.indexOf(sectionOf(i.item));
  const stores = [...groups.values()].sort((a, b) => shops.indexOf(a.shops[0]!) - shops.indexOf(b.shops[0]!) || a.shops.length - b.shops.length);
  for (const g of stores) g.items.sort((a, b) => order(a) - order(b));
  const columns = wide ? inTwo(places, here.filter((i) => shop || i.at.length === 0).map((i) => sectionOf(i.item).id)) : [places];
  const fold = (id: string) => {
    const now = unfolded.includes(id) ? unfolded.filter((u) => u !== id) : [...unfolded, id];
    saveUnfolded(list.id, now);
    setUnfolded(now);
  };
  const check = (item: Item) => {
    store.update(item, { checked: !item.checked });
    if (hiding && !item.checked) toast({ text: `Crossed off ${item.name}`, action: { label: "Undo", run: () => store.update(item, { checked: false }) } });
  };
  const tap = (item: Item, box: boolean) => {
    const last = lastTap.current;
    const twice = last.id === item.id && performance.now() - last.at < DOUBLE_TAP;
    if (twice && last.box) return; // two taps on the checkbox do the same as one
    lastTap.current = twice && !box ? { id: "", at: 0, box } : { id: item.id, at: performance.now(), box };
    if (box) {
      check(item);
      if (marked === item.id) setMarked(undefined);
      return;
    }
    if (twice) check(item);
    setMarked(twice || marked === item.id ? undefined : item.id);
  };

  const row = ({ item, at }: (typeof items)[number], movable = true) => {
    const chosen = lists.chosenOffer(store, item, at);
    const found = item.checked ? [] : offersOn(offers, lists.meaning(store, item.name, list.id), shops);
    const tag = item.checked ? undefined : tagOf(chosen, found, at, shop);
    // The butter color says that a chosen offer is only for its store.
    const only = shop && at.length > 0 && !chosen && (at.length === 1 ? "only here" : `only ${at.map((s) => s.name).join(" or ")}`);
    return (
      <ItemRow
        key={item.id}
        item={item}
        canEdit={canEdit}
        details={item.note}
        terms={item.checked ? "" : [only, tag?.member && "members", tag?.where].filter(Boolean).join(" · ")}
        recipes={(recipes.get(item.id) ?? []).map((r) => r.title)}
        badge={tag && <PriceTag name={item.name} tag={tag} onOpen={() => setComparing(item.id)} />}
        marked={item.id === marked || (wide && item.id === editing)}
        over={item.id === drag?.id ? ([...sections, other].find((s) => s.id === drag.over)?.name ?? "") : undefined}
        onCheck={() => check(item)}
        onTap={(box) => tap(item, box)}
        onPointerDown={(e) => movable && onPointerDown(item.id, e)}
        wasDrag={wasDrag}
        onEdit={() => setEditing(item.id)}
      />
    );
  };
  const add = (text: string, only: string[] = []) => {
    const item = lists.parseItem(text);
    const { result, name } = lists.addItem(store, list.id, { ...item, shops: only });
    const at = shops.filter((s) => only.includes(s.id));
    if (result === "unchanged") toast({ text: `${name} is already on the list` });
    else if (shop && at.length > 0 && !at.some((s) => s.id === shop.id)) {
      toast({ text: `Added ${name} for ${at.map((s) => s.name).join(", ")}`, action: { label: "Show", run: () => choose(undefined) } });
    } else if (result === "combined" && lists.sameName(name) !== lists.sameName(item.name)) toast({ text: `Added to ${name}` });
  };
  const clearDone = () => {
    const rows = done.map((i) => i.item);
    const undo = lists.removeItems(store, rows);
    toast({ text: `Cleared ${count(rows.length, "item")}`, action: { label: "Undo", run: undo } });
  };
  const removeAll = () => {
    setEmptying(false);
    const undo = lists.removeItems(
      store,
      items.map((i) => i.item),
    );
    toast({ text: `Removed ${count(items.length, "item")}`, action: { label: "Undo", run: undo } });
  };
  const unseen = items.length - [...filled, ...stores].reduce((n, s) => n + s.items.length, 0);
  const edited = editing && store.get("listItem", editing);
  const compared = comparing && store.get("listItem", comparing);

  const addBar = (
    <AddBar label="Add an item" maxLength={maxLength.listItem.name} onAdd={(text) => add(text)}
      options={(text) => {
        const { name, quantity } = lists.parseItem(text);
        const found = lists.suggestions(store, list.id, name);
        if (found.length === 0) return [];
        // What was typed comes first, so that's what Enter adds.
        return [{ name, shops: [] }, ...found].map((s: lists.Suggestion) => ({
          key: `${lists.sameName(s.name)} ${s.shops.length > 0}`,
          name: [s.name, quantity].filter(Boolean).join(" "),
          detail: s.shops.length > 0 ? `Only ${s.shops.map((at) => at.name).join(", ")}` : shops.length > 0 ? "Any store" : "",
          add: () => add(`${quantity} ${s.name}`, s.shops.map((at) => at.id)),
        }));
      }}
    />
  );

  return (
    <Screen
      title={list.name}
      full
      subtitle={`${here.length === done.length ? "Nothing left to get" : `${count(here.length - done.length, "item")} to get`}${sharedWith(store, list.id)}`}
      back="/"
      action={
        <>
          <button
            type="button"
            class={wide ? undefined : "icon-button"}
            aria-label={hiding ? "Show what’s crossed off" : "Hide what’s crossed off"}
            onClick={() => {
              saveHidesCrossedOff(!hiding);
              setHiding(!hiding);
            }}
          >
            <Icon name={hiding ? "hidden" : "eye"} /> {wide && (hiding ? "Show what’s crossed off" : "Hide what’s crossed off")}
          </button>
          <Link href={`/sharing/${list.id}`} class="icon-button" aria-label="Sharing and settings">
            <Icon name="people" />
          </Link>
        </>
      }
      footer={
        canEdit && (
          <>
            {barOpen && markedItem && (
              <MarkedBar
                item={markedItem}
                categories={[...sections, other]}
                current={lists.categoryOf(store, list.id, markedItem.name)}
                onCategory={(id) => {
                  setMarked(undefined);
                  setCategory(markedItem.id, id);
                }}
                onCheck={() => {
                  setMarked(undefined);
                  check(markedItem);
                }}
                onEdit={() => {
                  setMarked(undefined);
                  setEditing(markedItem.id);
                }}
                onClose={() => setMarked(undefined)}
              />
            )}
            {/* Only hidden, to keep what's in the field. */}
            {!wide && (
              <div class="footer" hidden={Boolean(barOpen && markedItem)}>
                {addBar}
              </div>
            )}
          </>
        )
      }
    >
      <div class="beside">
        <div>
          <div class="list-tools">
            {wide && canEdit && addBar}
            {(shops.length > 0 || canEdit) && (
              <div class="chips" role="group" aria-label="Store">
                {shops.length > 0 && (
                  <button type="button" class="chip" aria-pressed={!shop} onClick={() => choose(undefined)}>
                    All
                  </button>
                )}
                {shops.map((s) => (
                  <button key={s.id} type="button" class="chip" aria-pressed={s.id === shop?.id} onClick={() => choose(s.id)}>
                    {s.name}
                  </button>
                ))}
                {canEdit && shops.length === 0 && (
                  <Link href={`/lists/${list.id}/stores`} class="chip">
                    <Icon name="plus" /> Add your stores
                  </Link>
                )}
                {canEdit && shops.length > 0 && (
                  <Link href={`/lists/${list.id}/stores`} class="chip" aria-label="Edit stores">
                    <Icon name="edit" />
                  </Link>
                )}
              </div>
            )}
          </div>
          <OtherVersions scope={list.id} />
          {shop && <ShopOffers key={shop.id} shop={shop} canEdit={canEdit} />}
          {items.length === 0 && <p class="empty">{canEdit ? `The list is empty. Add something ${wide ? "above" : "below"}.` : "The list is empty."}</p>}
          {stores.length > 0 && (
            <div class="stores">
              {stores.map((g) => (
                <StoreGroup key={g.id} shops={g.shops} items={g.items.map((i) => i.item)} open={unfolded.includes(g.id)} onFold={() => fold(g.id)}>
                  {g.items.map((i) => row(i, false))}
                </StoreGroup>
              ))}
            </div>
          )}
          {stores.length > 0 && filled.length > 0 && <h2 class="any-store">Any store</h2>}
          <div class={drag ? "sections dragging" : "sections"} ref={sectionsRef}>
            {columns.map((column, n) => (
              <div key={n}>
                {column
                  .filter((s) => drag || s.items.length > 0)
                  .map((s) => (
                    <section key={s.id} data-drop={s.id} class={drag?.over === s.id ? "over" : undefined}>
                      {(drag || filled.length > 1 || s !== other) && <h2 class="group">{s.name}</h2>}
                      {s.items.length > 0 && (
                        <ul class="items" aria-label={s.name}>
                          {s.items.map((i) => row(i))}
                        </ul>
                      )}
                    </section>
                  ))}
              </div>
            ))}
          </div>
          {items.length > 0 && !here.some((i) => !i.item.checked) && <p class="empty">{shop && elsewhere > 0 ? `Nothing to get at ${shop.name}.` : "You’ve got everything."}</p>}
          {elsewhere > 0 && (
            <p class="empty">
              <button type="button" onClick={() => choose(undefined)}>
                Show {count(elsewhere, "item")} for other stores
              </button>
            </p>
          )}
          {done.length > 0 && (
            <div class="with-action crossed-off">
              <p class="hint">
                {done.length} crossed off{hiding && ", hidden"}
              </p>
              {canEdit && (
                <button type="button" onClick={clearDone}>
                  Clear
                </button>
              )}
            </div>
          )}
          {canEdit && items.length > 0 && (
            <div class="danger-zone">
              <button type="button" class="danger wide" onClick={() => setEmptying(true)}>
                Remove all items
              </button>
            </div>
          )}
          {shops.some((s) => offers.status(s)?.credit) && <Credit />}
        </div>
        {edited && <EditItem key={edited.id} item={edited} onClose={() => setEditing(undefined)} />}
      </div>
      {compared && <Compare key={compared.id} item={compared} onClose={() => setComparing(undefined)} />}
      {emptying && items.length > 0 && (
        <Confirm
          title={`Remove ${items.length === 1 ? "the only item" : `all ${items.length} items`}?`}
          text={`This empties ${list.name} for everyone who uses it${unseen > 0 ? `, including ${count(unseen, "item")} not showing now` : ""}. The list itself stays.`}
          action="Remove all"
          onClose={() => setEmptying(false)}
          onConfirm={removeAll}
        />
      )}
    </Screen>
  );
}

/** Divides categories, in order, over two columns that are about as long, given the category of each item. */
function inTwo<T extends { id: string }>(places: T[], used: string[]): T[][] {
  const lengths = places.map((p) => {
    const n = used.filter((id) => id === p.id).length;
    return n && n + 1; // with its heading
  });
  const total = lengths.reduce((a, b) => a + b, 0);
  let [at, before, least] = [places.length, 0, total];
  for (const [i, length] of lengths.entries()) {
    before += length;
    const longest = Math.max(before, total - before);
    if (longest < least) [at, least] = [i + 1, longest];
  }
  return [places.slice(0, at), places.slice(at)];
}

function ItemRow({
  item,
  ...props
}: {
  item: Item;
  canEdit: boolean;
  details: string;
  /** Titles of the recipes that it's for. */
  recipes: string[];
  /** About the offer, and other stores with one, or the only stores to buy it at. */
  terms: string;
  badge: ComponentChildren;
  marked: boolean;
  /** While it's dragged, the category that it's over. */
  over: string | undefined;
  onCheck: () => void;
  /** By touch, on the checkbox or on the rest of the row. */
  onTap: (box: boolean) => void;
  onPointerDown: (e: PointerEvent & { currentTarget: HTMLElement }) => void;
  wasDrag: () => boolean;
  onEdit: () => void;
}) {
  const touched = useRef(false);
  return (
    <li
      data-row={item.id}
      class={props.over !== undefined ? "held" : props.marked ? "marked" : undefined}
      onPointerDown={(e) => {
        touched.current = e.pointerType !== "mouse";
        if (props.canEdit && !(e.target as Element).closest("button")) props.onPointerDown(e);
      }}
    >
      <label
        onClick={(e) => {
          const byTouch = touched.current;
          touched.current = false; // the next click may be the keyboard's
          if (props.wasDrag()) e.preventDefault();
          else if (byTouch && props.canEdit) {
            // One tap on the row is easily made by accident, so only one on the checkbox crosses it off.
            e.preventDefault();
            props.onTap((e.target as Element).closest(".bean") !== null);
          }
        }}
      >
        <input
          type="checkbox"
          checked={item.checked}
          disabled={!props.canEdit}
          onChange={props.onCheck}
        />
        <span class="bean">
          <Icon name="check" />
        </span>
        <span class="name">
          <span>{item.name}</span>
          {item.quantity && <span class="quantity"> {item.quantity}</span>}
          {props.details && <small>{props.details}</small>}
          {(props.recipes.length > 0 || props.terms) && (
            <span class="about">
              {props.recipes.length > 0 && (
                <small class="for">
                  <Icon name="recipe" />
                  <span>{props.recipes[0]}</span>
                  {props.recipes.length > 1 && <span class="others">+{props.recipes.length - 1}</span>}
                </small>
              )}
              {props.terms && <small class="terms">{props.terms}</small>}
            </span>
          )}
        </span>
      </label>
      {props.badge}
      {props.canEdit && (
        <button type="button" class="icon-button quiet edit" aria-label={`Edit ${item.name}`} onClick={props.onEdit}>
          <Icon name="more" />
        </button>
      )}
      {props.over && <span class="target">{props.over}</span>}
    </li>
  );
}

/** What's only for one store, or for a few. Folded, it takes one line. */
function StoreGroup(props: { shops: lists.Shop[]; items: Item[]; open: boolean; onFold: () => void; children: ComponentChildren }) {
  const name = props.shops.map((s) => s.name).join(" or ");
  const left = props.items.filter((i) => !i.checked);
  return (
    <section>
      <h2>
        <button type="button" class="row-link" aria-expanded={props.open} aria-label={`${name}, ${left.length} to get`} onClick={props.onFold}>
          <Icon name="store" />
          <span>
            {name}
            {!props.open && <small>{left.length > 0 ? left.map((i) => i.name).join(", ") : "All crossed off"}</small>}
          </span>
          <small>{left.length > 0 ? left.length : <Icon name="check" />}</small>
          <Icon name={props.open ? "up" : "down"} />
        </button>
      </h2>
      {props.open && (
        <ul class="items" aria-label={name}>
          {props.children}
        </ul>
      )}
    </section>
  );
}

interface Tag {
  /** Chosen offers have the butter color. The rest is only good to know. */
  kind: "chosen" | "known" | "over";
  text: string;
  member?: boolean | undefined;
  /** The store of the offer, or the other stores with one. */
  where?: string | undefined;
}

/** What to say about the offers on an item, in one store or with all in view. */
function tagOf(chosen: lists.ChosenOffer | undefined, found: Found[], at: lists.Shop[], shop: lists.Shop | undefined): Tag | undefined {
  if (chosen && isOver(chosen.to)) return { kind: "over", text: "Offer ended" };
  if (!shop) {
    if (chosen) return { kind: "chosen", text: chosen.deal, member: chosen.member };
    const useful = at.length > 0 ? found.filter((f) => at.some((s) => s.id === f.shop.id)) : found;
    if (useful.length > 1) return { kind: "known", text: count(useful.length, "offer") };
    const one = useful[0];
    return one && { kind: "known", text: one.offer.deal, member: one.offer.member, where: at.length === 1 ? undefined : one.shop.name };
  }
  const others = found.filter((f) => f.shop.id !== shop.id);
  const where = others.length > 1 ? `${others.length} others` : others[0] && `also ${others[0].shop.name}`;
  if (chosen?.shop === shop.id) return { kind: "chosen", text: chosen.deal, member: chosen.member, where };
  const here = found.find((f) => f.shop.id === shop.id)?.offer;
  if (here) return { kind: "known", text: here.deal, member: here.member, where };
  if (others.length === 0) return undefined;
  return { kind: "known", text: others.length === 1 ? `Offer at ${others[0]!.shop.name}` : count(others.length, "other offer") };
}

/** What an item costs on offer. It opens the offers of all stores. */
function PriceTag({ name, tag, onOpen }: { name: string; tag: Tag; onOpen: () => void }) {
  return (
    <button
      type="button"
      class={`price-tag ${tag.kind}`}
      aria-label={`Offers on ${name}: ${[tag.text, tag.where].filter(Boolean).join(", ")}`}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span>{shortDeal(tag.text)}</span>
    </button>
  );
}

/** The offers on an item in each store, to choose the one to buy it on. */
function Compare({ item, onClose }: { item: Item; onClose: () => void }) {
  const store = useStore();
  const offers = useOffers();
  const { toast } = useApp();
  const list = item.scope;
  const canEdit = store.can("editor", list);
  const shops = lists.shops(store, list);
  const at = lists.itemShops(store, item, shops);
  const chosen = lists.chosenOffer(store, item, at);
  const over = chosen && isOver(chosen.to);
  const found = offersOn(offers, lists.meaning(store, item.name, list), shops);
  const names = at.map((s) => s.name).join(" or ");
  const choose = (offer: lists.ChosenOffer | undefined) => {
    const undo = lists.chooseOffer(store, item, offer);
    const shop = shops.find((s) => s.id === offer?.shop);
    toast({ text: shop ? `${item.name} is now only for ${shop.name}` : `${item.name} is now for any store`, action: { label: "Undo", run: undo } });
    onClose();
  };
  return (
    <Sheet title={item.name} onClose={onClose}>
      <p class="hint">
        {over
          ? `${chosen.deal} at ${names} has ended.`
          : chosen
            ? `You chose ${chosen.deal}${lists.sameName(chosen.name) === lists.sameName(item.name) ? "" : ` on ${chosen.name}`} at ${names}${chosen.to ? `, until ${lastDay(chosen.to)}` : ""}.`
            : at.length > 0
              ? `It’s only for ${names}.`
              : canEdit && found.length > 0 && "It’s for any store. Use an offer to buy it only there."}
      </p>
      {found.length === 0 && <p class="empty">No other offers now.</p>}
      <ul class="compare" aria-label={`Offers on ${item.name}`}>
        {found.map(({ offer, shop }) => {
          const its = lists.toChosen(offer, shop.id);
          const used = !over && chosen?.shop === shop.id && chosen.deal === its.deal && chosen.name === its.name;
          return (
            <li key={shop.id}>
              {found.some((f) => f.offer.image) && <OfferPicture image={offer.image} />}
              <span>
                <strong>{shop.name}</strong> · {offer.deal}
                <small>{[offer.name, offer.brand, offer.size, offer.member && "members", offer.to && `until ${lastDay(offer.to)}`].filter(Boolean).join(" · ")}</small>
              </span>
              {used ? (
                <Icon name="check" />
              ) : (
                canEdit && (
                  <button type="button" aria-label={`Use the offer at ${shop.name}`} onClick={() => choose(its)}>
                    Use this
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
      {canEdit && (
        <button type="button" class="wide" onClick={() => (at.length > 0 ? choose(undefined) : onClose())}>
          {at.length > 0 ? "Buy it at any store" : "Keep it for any store"}
        </button>
      )}
      {shops.some((s) => offers.status(s)?.credit) && <Credit />}
    </Sheet>
  );
}

/** What to do with the item that was tapped. */
function MarkedBar(props: {
  item: Item;
  categories: { id: string; name: string }[];
  current: string | undefined;
  onCategory: (id: string) => void;
  onCheck: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { item, categories } = props;
  const current = categories.find((c) => c.id === props.current) ?? categories.at(-1);
  const chips = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const chip = chips.current!.querySelector<HTMLElement>("[aria-pressed=true]");
    if (chip) chips.current!.scrollLeft = chip.offsetLeft - (chips.current!.clientWidth - chip.offsetWidth) / 2;
  }, [item.id, current?.id]);
  return (
    <div class="add marked-bar" role="region" aria-label={`${item.name}, selected`}>
      <div class="what">
        <strong>{item.name}</strong>
        <small>{item.checked ? "Tap twice to put it back" : "Tap twice to cross off, hold to move"}</small>
      </div>
      <button type="button" class="icon-button" aria-label="Edit" onClick={props.onEdit}>
        <Icon name="edit" />
      </button>
      <button type="button" class="icon-button quiet" aria-label="Deselect" onClick={props.onClose}>
        <Icon name="close" />
      </button>
      <div class="chips" role="group" aria-label="Category" ref={chips}>
        {categories.map((c) => (
          <button key={c.id} type="button" class="chip" aria-pressed={c === current} onClick={() => props.onCategory(c.id)}>
            {c.name}
          </button>
        ))}
      </div>
      <button type="button" class="primary wide" onClick={props.onCheck}>
        <Icon name={item.checked ? "undo" : "check"} /> {item.checked ? "Put back" : "Cross off"}
      </button>
    </div>
  );
}

function EditItem({ item, onClose }: { item: Item; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const list = item.scope;
  const categories = lists.categories(store, list);
  const shops = lists.shops(store, list);
  const recipes = lists.recipesByItem(store, list).get(item.id) ?? [];
  // Live updates replace item while the fields still contain the original draft.
  const [before] = useState(item);
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity);
  const [note, setNote] = useState(item.note);
  // Undefined until touched.
  const [category, setCategory] = useState<string>();
  const [at, setAt] = useState<string[]>();
  const [same, setSame] = useState<string>();

  // What's known about the new name wins, and otherwise it's a corrected
  // spelling that keeps what was known about the old one.
  const known = name.trim() && lists.isKnown(store, list, name) ? name : item.name;
  const shownCategory = category ?? lists.chosenCategory(store, list, known) ?? "";
  const shownAt = at ?? (lists.itemShops(store, item, shops).length > 0 ? lists.shopsOf(store, list, known, shops).map((s) => s.id) : []);
  const shownSame = same ?? lists.chosenSameAs(store, list, name);
  const guess = categories.find((c) => c.id === lists.guessedCategory(list, shownSame || name));
  const others = [...new Set(lists.items(store, list).map((i) => i.name))].filter((n) => lists.sameName(n) !== lists.sameName(name));

  const save = () => {
    const wanted = { name: name.trim(), quantity: quantity.trim(), note: note.trim() };
    if (!wanted.name) return;
    const changed = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => value !== before[key as keyof typeof wanted].trim()));
    if (Object.keys(changed).length > 0) store.update(before, changed);
    const renamed = "name" in changed;
    if (renamed || category !== undefined) lists.chooseCategory(store, list, wanted.name, shownCategory || undefined);
    const moved = at !== undefined;
    if (moved || (renamed && shownAt.length > 0)) lists.chooseShops(store, list, wanted.name, shownAt);
    if (moved || renamed) {
      const without = !shownAt.includes(before.offerShop ?? "") && { offerDeal: "", offerShop: null };
      store.update(before, { anywhere: shownAt.length === 0, ...without });
    }
    if (renamed || same !== undefined) lists.chooseSameAs(store, list, wanted.name, shownSame);
    const now = store.get("listItem", item.id);
    const combined = (((renamed || same !== undefined) && shownSame) || moved) && now && lists.combine(store, now);
    if (combined) toast({ text: `Combined with ${combined.name}`, action: { label: "Undo", run: combined.undo } });
    onClose();
  };
  return (
    <EditPanel title={item.name} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label class="field">
          <span>Name</span>
          <input value={name} maxLength={maxLength.listItem.name} required onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Quantity</span>
          <input
            value={quantity}
            maxLength={maxLength.listItem.quantity}
            placeholder="2, 500 g, a few"
            autocomplete="off"
            onInput={(e) => setQuantity(e.currentTarget.value)}
          />
        </label>
        <label class="field">
          <span>Note</span>
          <input value={note} maxLength={maxLength.listItem.note} autocomplete="off" onInput={(e) => setNote(e.currentTarget.value)} />
        </label>
        {recipes.length > 0 && (
          <fieldset>
            <legend class="hint">For</legend>
            <div class="chips wrap">
              {recipes.map(({ title, recipe }, i) =>
                recipe ? (
                  <Link key={recipe.id} href={`/recipes/${recipe.id}`} class="chip">
                    <Icon name="recipe" /> {title}
                  </Link>
                ) : (
                  <span key={i} class="chip">
                    <Icon name="recipe" /> {title}
                  </span>
                ),
              )}
            </div>
          </fieldset>
        )}
        <label class="field">
          <span>Category</span>
          <select value={shownCategory} onChange={(e) => setCategory(e.currentTarget.value)}>
            <option value="">Automatic: {guess?.name ?? "Other"}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={lists.otherCategory(list)}>Other</option>
          </select>
          <small class="hint">For {name.trim() || item.name} on every list.</small>
        </label>
        <label class="field">
          <span>Same as</span>
          <input
            value={shownSame}
            maxLength={maxLength.product.sameAs}
            list="same-as"
            autocomplete="off"
            aria-describedby="same-as-hint"
            onInput={(e) => setSame(e.currentTarget.value)}
          />
          <datalist id="same-as">
            {others.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <small id="same-as-hint" class="hint">
            Another name for it, such as mjölig potatis for King Edward. It then gets the same offers and prices, here and in recipes.
          </small>
        </label>
        {shops.length > 0 && (
          <fieldset>
            <legend class="hint">{shownAt.length === 0 ? "Buy it at any store, or only at" : "Buy it only at"}</legend>
            <div class="chips wrap">
              {shops.map((s) => (
                <label key={s.id} class="chip">
                  <input
                    type="checkbox"
                    checked={shownAt.includes(s.id)}
                    onChange={(e) => setAt(e.currentTarget.checked ? [...shownAt, s.id] : shownAt.filter((id) => id !== s.id))}
                  />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div class="buttons">
          <button
            type="button"
            class="danger"
            onClick={() => {
              const undo = lists.removeItems(store, [item]);
              toast({ text: `Removed ${item.name}`, action: { label: "Undo", run: undo } });
              onClose();
            }}
          >
            Remove
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" class="primary">
            Save
          </button>
        </div>
      </form>
    </EditPanel>
  );
}

/** Next to the list if there's room, so that the list stays in view, and otherwise over it. */
function EditPanel(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  const wide = useWide();
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => ref.current?.querySelector("input")?.focus({ preventScroll: true }), [wide]);
  useLayoutEffect(() => {
    if (!wide) return; // a dialog closes by itself
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  if (!wide) return <Sheet {...props} />;
  return (
    <aside ref={ref} class="panel" aria-label={props.title}>
      <div class="with-action">
        <h2>{props.title}</h2>
        <button type="button" class="icon-button quiet" aria-label="Close" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>
      {props.children}
    </aside>
  );
}
