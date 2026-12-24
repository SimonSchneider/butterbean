import * as lists from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { Sortable } from "../ui/sortable.tsx";
import { AddBar, Icon, NameField, Screen } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";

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
