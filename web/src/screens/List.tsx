import { useState } from "preact/hooks";
import * as lists from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import { offersOn, type Found } from "../offers/offers.ts";
import { savedShop, saveShop } from "../session.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { AddBar, count, Credit, Icon, Screen, Sheet } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";
import { ShopOffers } from "./Shops.tsx";

type Item = Row<"listItem">;

export function List(props: { id: string }) {
  const store = useStore();
  const { toast } = useApp();
  const offers = useOffers();
  const [chosen, setChosen] = useState(() => savedShop(props.id));
  const [editing, setEditing] = useState<string>();
  const list = store.get("list", props.id);
  if (!list) return <Missing what="list" back="/" />;

  const canEdit = store.can("editor", list.id);
  const shops = lists.shops(store, list.id);
  const shop = shops.find((s) => s.id === chosen);
  const choose = (id: string | undefined) => {
    saveShop(list.id, id);
    setChosen(id);
  };
  const items = lists.items(store, list.id).map((item) => ({ item, at: lists.shopsOf(store, list.id, item.name, shops) }));
  const open = items.filter((i) => !i.item.checked);
  const here = shop ? open.filter((i) => i.at.length === 0 || i.at.some((s) => s.id === shop.id)) : open;
  const done = items.filter((i) => i.item.checked);
  const elsewhere = open.length - here.length;

  const sections = lists.categories(store, list.id, shop?.id).map((c) => ({ id: c.id, name: c.name, items: [] as typeof here }));
  const other = { id: "", name: "Other", items: [] as typeof here };
  for (const i of here) {
    const category = lists.chosenCategory(store, list.id, i.item.name) ?? lists.guessedCategory(list.id, lists.meaning(store, i.item.name, list.id));
    (sections.find((s) => s.id === category) ?? other).items.push(i);
  }
  const filled = [...sections, other].filter((s) => s.items.length > 0);

  const row = ({ item, at }: (typeof items)[number]) => (
    <ItemRow
      key={item.id}
      item={item}
      canEdit={canEdit}
      details={[item.note, !shop && !item.checked && at.map((s) => s.name).join(", ")].filter(Boolean).join(" · ")}
      offers={item.checked ? [] : offersOn(offers, lists.meaning(store, item.name, list.id), shop ? [shop] : at.length > 0 ? at : shops)}
      showShop={!shop}
      onEdit={() => setEditing(item.id)}
    />
  );
  const add = (text: string) => {
    const item = lists.parseItem(text);
    const { result, name } = lists.addItem(store, list.id, item);
    const at = lists.shopsOf(store, list.id, name, shops);
    if (result === "unchanged") toast({ text: `${name} is already on the list` });
    else if (shop && at.length > 0 && !at.some((s) => s.id === shop.id)) {
      toast({ text: `Added ${name} for ${at.map((s) => s.name).join(", ")}`, action: { label: "Show", run: () => choose(undefined) } });
    } else if (result === "combined" && lists.sameName(name) !== lists.sameName(item.name)) toast({ text: `Added to ${name}` });
  };
  const clearBasket = () => {
    const rows = done.map((i) => i.item);
    lists.removeItems(store, rows);
    toast({ text: `Cleared ${count(rows.length, "item")}`, action: { label: "Undo", run: () => store.batch(() => rows.forEach((r) => store.restore(r))) } });
  };
  const edited = editing && store.get("listItem", editing);

  return (
    <Screen
      title={list.name}
      back="/"
      action={
        <Link href={`/sharing/${list.id}`} class="icon-button" aria-label="Sharing and settings">
          <Icon name="people" />
        </Link>
      }
      footer={
        canEdit && (
          <AddBar label="Add an item" maxLength={maxLength.listItem.name} onAdd={add}>
            {(text, clear) => {
              const { name, quantity } = lists.parseItem(text);
              const found = lists.suggestions(store, list.id, name);
              return (
                found.length > 0 && (
                  <div class="chips" role="group" aria-label="Bought before">
                    {found.map((s) => (
                      <button
                        key={s}
                        type="button"
                        class="chip"
                        // Keeps the keyboard open.
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => {
                          add(`${quantity} ${s}`);
                          clear();
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )
              );
            }}
          </AddBar>
        )
      }
    >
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
      {shop && <ShopOffers key={shop.id} shop={shop} canEdit={canEdit} />}
      {items.length === 0 && <p class="empty">{canEdit ? "The list is empty. Add something below." : "The list is empty."}</p>}
      {items.length > 0 && here.length === 0 && <p class="empty">{shop && elsewhere > 0 ? `Nothing to get at ${shop.name}.` : "You’ve got everything."}</p>}
      {filled.map((s) => (
        <section key={s.id}>
          {(filled.length > 1 || s !== other) && <h2 class="group">{s.name}</h2>}
          <ul class="items" aria-label={s.name}>
            {s.items.map(row)}
          </ul>
        </section>
      ))}
      {elsewhere > 0 && (
        <p class="empty">
          <button type="button" onClick={() => choose(undefined)}>
            Show {count(elsewhere, "item")} for other stores
          </button>
        </p>
      )}
      {done.length > 0 && (
        <>
          <div class="with-action">
            <h2>In the basket</h2>
            {canEdit && (
              <button type="button" onClick={clearBasket}>
                Clear
              </button>
            )}
          </div>
          <ul class="items" aria-label="In the basket">
            {done.map(row)}
          </ul>
        </>
      )}
      {shops.some((s) => offers.status(s)?.credit) && <Credit />}
      {edited && <EditItem key={edited.id} item={edited} onClose={() => setEditing(undefined)} />}
    </Screen>
  );
}

function ItemRow({ item, ...props }: { item: Item; canEdit: boolean; details: string; offers: Found[]; showShop: boolean; onEdit: () => void }) {
  const store = useStore();
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={item.checked}
          disabled={!props.canEdit}
          onChange={(e) => store.update(item, { checked: e.currentTarget.checked })}
        />
        <span class="bean">
          <Icon name="check" />
        </span>
        <span class="name">
          <span>{item.name}</span>
          {item.quantity && <span class="quantity"> {item.quantity}</span>}
          {props.details && <small>{props.details}</small>}
          {props.offers.map(({ offer, shop }) => (
            <small key={shop.id} class="deal">
              {[props.showShop && shop.name, offer.name, offer.deal, offer.member && "members"].filter(Boolean).join(" · ")}
            </small>
          ))}
        </span>
      </label>
      {props.canEdit && (
        <button type="button" class="icon-button quiet" aria-label={`Edit ${item.name}`} onClick={props.onEdit}>
          <Icon name="more" />
        </button>
      )}
    </li>
  );
}

function EditItem({ item, onClose }: { item: Item; onClose: () => void }) {
  const store = useStore();
  const { toast } = useApp();
  const list = item.scope;
  const categories = lists.categories(store, list);
  const shops = lists.shops(store, list);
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
  const shownAt = at ?? lists.shopsOf(store, list, known, shops).map((s) => s.id);
  const shownSame = same ?? lists.chosenSameAs(store, list, name);
  const guess = categories.find((c) => c.id === lists.guessedCategory(list, shownSame || name));
  const others = [...new Set(lists.items(store, list).map((i) => i.name))].filter((n) => lists.sameName(n) !== lists.sameName(name));

  const save = () => {
    const wanted = { name: name.trim(), quantity: quantity.trim(), note: note.trim() };
    if (!wanted.name) return;
    const changed = Object.fromEntries(Object.entries(wanted).filter(([key, value]) => value !== item[key as keyof typeof wanted]));
    if (Object.keys(changed).length > 0) store.update(item, changed);
    lists.chooseCategory(store, list, wanted.name, shownCategory || undefined);
    lists.chooseShops(store, list, wanted.name, shownAt);
    lists.chooseSameAs(store, list, wanted.name, shownSame);
    const now = store.get("listItem", item.id);
    const combined = shownSame && now && lists.combine(store, now);
    if (combined) toast({ text: `Combined with ${combined.name}`, action: { label: "Undo", run: combined.undo } });
    onClose();
  };
  return (
    <Sheet title={item.name} onClose={onClose}>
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
        <label class="field">
          <span>Category</span>
          <select value={shownCategory} onChange={(e) => setCategory(e.currentTarget.value)}>
            <option value="">Automatic: {guess?.name ?? "Other"}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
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
              lists.removeItems(store, [item]);
              toast({ text: `Removed ${item.name}`, action: { label: "Undo", run: () => store.restore(item) } });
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
    </Sheet>
  );
}
