import { useEffect, useState } from "preact/hooks";
import { builtIn, departmentCategory, guessCategory, type BuiltIn } from "../guess.ts";
import * as lists from "../lists.ts";
import { OfferIndex } from "../offers/match.ts";
import type { Offer } from "../offers/offers.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useOffers, useStore } from "../ui/context.tsx";
import { Credit, Icon, Screen } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";

/** Whether the server has yet to read this store's offers. Asks again for a minute, as it may be doing that right now. */
export function useWaiting(shop: Row<"shop"> | undefined): boolean {
  const { offers } = useApp();
  const waiting = !!shop?.branch && !offers.status(shop)?.fetchedAt;
  useEffect(() => {
    if (!shop || !waiting) return;
    let left = 6;
    const timer = setInterval(() => (left-- > 0 ? void offers.refresh([shop], 0) : clearInterval(timer)), 10_000);
    return () => clearInterval(timer);
  }, [waiting, shop?.branch]);
  return waiting;
}

/** What's on offer in one store. What's on the list comes first. */
export function Offers(props: { list: string; shop: string }) {
  const store = useStore();
  const offers = useOffers();
  const { toast } = useApp();
  const [search, setSearch] = useState("");
  const shop = store.get("shop", props.shop);
  const status = shop && offers.status(shop);
  const waiting = useWaiting(shop);

  if (!shop || shop.scope !== props.list || !shop.branch) return <Missing what="store" back={`/lists/${props.list}/stores`} />;
  const canEdit = store.can("editor", props.list);
  const all = offers.current(shop);
  const open = lists.items(store, props.list).filter((i) => !i.checked);
  const listed = new Set(open.flatMap((i) => offers.index(shop).find(lists.meaning(store, i.name, props.list))));
  // What's only for other stores can still be moved to this one.
  const forHere = open.filter((i) => {
    const at = lists.shopsOf(store, props.list, i.name);
    return at.length === 0 || at.some((s) => s.id === shop.id);
  });
  const names = new Set(forHere.map((i) => lists.sameName(i.name)));
  const query = search.trim();
  const byName = new Set(query ? new OfferIndex(all).find(query) : []);
  const found = all.filter((o) => byName.has(o) || `${o.name} ${o.brand ?? ""}`.toLowerCase().includes(query.toLowerCase()));

  const groups = new Map<string, Offer[]>([["On your list", []], ...Object.values(builtIn).map((name): [string, Offer[]] => [name, []]), ["Other", []]]);
  for (const o of found) {
    const guess: BuiltIn | undefined = (o.category && departmentCategory(o.category)) || guessCategory(o.name);
    groups.get(listed.has(o) ? "On your list" : guess ? builtIn[guess] : "Other")!.push(o);
  }
  const add = (o: Offer) => {
    // The other stores don't have this offer. It may have joined an item with another name.
    store.batch(() => {
      const { name } = lists.addItem(store, props.list, { name: o.name });
      lists.chooseShops(store, props.list, name, [shop.id]);
    });
    toast({ text: `Added ${o.name} for ${shop.name}` });
  };
  return (
    <Screen title={`Offers at ${shop.name}`} back={`/lists/${props.list}`}>
      {status?.failing && <p class="hint">The store’s website couldn’t be read last time, so these may not be complete.</p>}
      {all.length === 0 && (
        <p class="empty">
          {!status ? "The offers will show up here when you’re online." : waiting ? "The offers haven’t been read yet. They should be here within a day." : "No current offers."}
        </p>
      )}
      {all.length > 0 && (
        <input
          type="search"
          class="search"
          value={search}
          placeholder="Search offers"
          aria-label="Search offers"
          onInput={(e) => setSearch(e.currentTarget.value)}
        />
      )}
      {all.length > 0 && found.length === 0 && <p class="empty">Nothing matches.</p>}
      {[...groups].map(
        ([name, rows]) =>
          rows.length > 0 && (
            <section key={name}>
              <h2 class="group">{name}</h2>
              <ul class="offers" aria-label={name}>
                {rows.map((o) => (
                  <li key={o.id}>
                    <div>
                      <strong>{o.name}</strong>
                      <small>{[o.brand, o.size].filter(Boolean).join(" · ")}</small>
                      <span class="deal">{o.deal}</span>
                      <small>{[o.member && "Members only", o.limit, comparison(o), o.to && `Until ${lastDay(o.to)}`].filter(Boolean).join(" · ")}</small>
                    </div>
                    {canEdit &&
                      (names.has(lists.sameName(o.name)) ? (
                        <Icon name="check" />
                      ) : (
                        <button type="button" class="icon-button" aria-label={`Add ${o.name}`} onClick={() => add(o)}>
                          <Icon name="plus" />
                        </button>
                      ))}
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
      {all.length > 0 && status?.credit && <Credit />}
    </Screen>
  );
}

function comparison(o: Offer): string | undefined {
  return o.compare && o.unit !== o.comparePer ? `${o.compare.toFixed(2).replace(".", ",")} kr/${o.comparePer}` : undefined;
}

function lastDay(day: string): string {
  return new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}
