// The offers of the real stores that people's lists refer to. The server reads
// them from the stores' websites. They aren't synced, but this device keeps
// the last ones it saw, so that they're there in a shop without reception.
import type { Row, Store } from "../sync/store.ts";
import { OfferIndex } from "./match.ts";

/** Matches Offer in internal/offers/offers.go, which explains the fields. */
export interface Offer {
  id: string;
  name: string;
  brand?: string;
  size?: string;
  deal: string;
  price?: number;
  count?: number;
  unit?: string;
  compare?: number;
  comparePer?: string;
  regular?: number;
  member?: boolean;
  limit?: string;
  category?: string;
  image?: string;
  from?: string;
  to?: string;
}

export interface Branch {
  id: string;
  name: string;
  place: string;
}

/** What the server says about one branch. */
export interface BranchOffers {
  offers: Offer[];
  /** Null until the server has read the store's website. */
  fetchedAt: number | null;
  /** The server couldn't read the website last time. */
  failing: boolean;
  /** "primat" if they come from there, which has to show. */
  credit?: string;
}

export interface Source {
  branchOffers(chain: string, branch: string): Promise<BranchOffers>;
}

export interface Cache {
  loadOffers(): Promise<Record<string, BranchOffers>>;
  saveOffers(offers: Record<string, BranchOffers>): Promise<void>;
}

type Place = Pick<Row<"shop">, "chain" | "branch">;

const HOUR = 3_600_000;
const none = new OfferIndex<Offer>([]);

export class Offers {
  private readonly source: Source;
  private readonly cache: Cache;
  private readonly known: Map<string, BranchOffers>;
  private readonly askedAt = new Map<string, number>();
  private readonly indexes = new Map<string, { day: string; index: OfferIndex<Offer> }>();
  private readonly listeners = new Set<() => void>();

  private constructor(source: Source, cache: Cache, known: Record<string, BranchOffers>) {
    this.source = source;
    this.cache = cache;
    this.known = new Map(Object.entries(known));
  }

  static async open(source: Source, cache: Cache): Promise<Offers> {
    return new Offers(source, cache, await cache.loadOffers());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  status(shop: Place): BranchOffers | undefined {
    return this.known.get(keyOf(shop));
  }

  /** What can be bought at a discount in this shop today. */
  current(shop: Place, now = new Date()): Offer[] {
    const day = localDay(now);
    return (this.status(shop)?.offers ?? []).filter((o) => (!o.from || o.from <= day) && (!o.to || day <= o.to));
  }

  /** Today's offers in this shop, for looking up names. */
  index(shop: Place, now = new Date()): OfferIndex<Offer> {
    if (!shop.branch) return none;
    const key = keyOf(shop);
    const day = localDay(now);
    let cached = this.indexes.get(key);
    if (cached?.day !== day) this.indexes.set(key, (cached = { day, index: new OfferIndex(this.current(shop, now)) }));
    return cached.index;
  }

  /** Asks the server again for what may have changed. Being offline is fine. */
  async refresh(shops: Place[], maxAge = 3 * HOUR): Promise<void> {
    const due = new Map(shops.filter((s) => s.branch).map((s) => [keyOf(s), s]));
    for (const [key, shop] of due) {
      if (Date.now() - (this.askedAt.get(key) ?? 0) < maxAge) continue;
      this.askedAt.set(key, Date.now());
      try {
        const got = await this.source.branchOffers(shop.chain, shop.branch);
        this.known.set(key, got);
        this.indexes.delete(key);
        for (const l of this.listeners) l();
        await this.cache.saveOffers(Object.fromEntries(this.known)).catch(() => {}); // out of space: they're still on screen
      } catch {
        this.askedAt.delete(key);
      }
    }
  }
}

function keyOf(shop: Place): string {
  return `${shop.chain}/${shop.branch}`;
}

/** Whether an offer's last day has been. Without one, nobody knows. */
export function isOver(to: string, now = new Date()): boolean {
  return to !== "" && to < localDay(now);
}

/** A deal in the few words that fit on a price tag: "3 för 2" for "Köp 3 betala för 2". */
export function shortDeal(deal: string): string {
  return deal.replace(/^(?:köp|ta) (\d+),? betala för (\d+)$/i, "$1 för $2");
}

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface Found {
  offer: Offer;
  shop: Row<"shop">;
}

/** The best matching offer on something in each of the shops that has one. */
export function offersOn(offers: Offers, name: string, shops: Row<"shop">[]): Found[] {
  return shops.flatMap((shop) => {
    const offer = offers.index(shop).find(name)[0];
    return offer ? [{ offer, shop }] : [];
  });
}

/** Every real store the user's lists refer to, once each. */
export function myBranches(store: Store): Row<"shop">[] {
  const out = new Map(store.all("shop").filter((s) => s.chain && s.branch).map((s) => [keyOf(s), s]));
  return [...out.values()];
}
