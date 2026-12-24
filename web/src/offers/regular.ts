// What things ordinarily cost. The server gets it from Primat and keeps it for
// months. This device keeps what it has seen, so that it works offline.
import { OfferIndex, type Named } from "./match.ts";

/** Matches Product in internal/offers/prices.go. */
export interface Product extends Named {
  /** Kronor per kg, l or st. */
  compare: number;
  comparePer: string;
}

export interface KnownPrices {
  products: Product[];
  fetchedAt: number;
}

export interface PriceSource {
  prices(names: string[]): Promise<Record<string, KnownPrices>>;
}

export interface PriceCache {
  loadPrices(): Promise<Record<string, KnownPrices>>;
  savePrices(prices: Record<string, KnownPrices>): Promise<void>;
}

const HOUR = 3_600_000;
const MONTH = 30 * 24 * HOUR;
const AT_ONCE = 50;

export class RegularPrices {
  private readonly source: PriceSource;
  private readonly cache: PriceCache;
  private readonly known: Map<string, KnownPrices>;
  private readonly askedAt = new Map<string, number>();
  private readonly typical = new Map<string, Product | undefined>();
  private readonly listeners = new Set<() => void>();

  private constructor(source: PriceSource, cache: PriceCache, known: Record<string, KnownPrices>) {
    this.source = source;
    this.cache = cache;
    this.known = new Map(Object.entries(known));
  }

  static async open(source: PriceSource, cache: PriceCache): Promise<RegularPrices> {
    return new RegularPrices(source, cache, await cache.loadPrices());
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The typical price of a thing, if it's known on this device. */
  of(name: string): Product | undefined {
    if (!this.typical.has(name)) this.typical.set(name, typicalPrice(name, this.known.get(name)?.products ?? []));
    return this.typical.get(name);
  }

  /**
   * Gets what isn't known here, or is old. Says how many the server doesn't
   * know yet: it reads those soon. Being offline is fine.
   */
  async refresh(names: string[], maxAge = HOUR, now = Date.now()): Promise<number> {
    const due = [...new Set(names)].filter((n) => now - (this.known.get(n)?.fetchedAt ?? 0) > MONTH && now - (this.askedAt.get(n) ?? 0) >= maxAge);
    let waiting = 0;
    for (let i = 0; i < due.length; i += AT_ONCE) {
      const some = due.slice(i, i + AT_ONCE);
      for (const n of some) this.askedAt.set(n, now);
      let got: Record<string, KnownPrices>;
      try {
        got = await this.source.prices(some);
      } catch {
        return 0; // offline, or a server without prices: later is fine
      }
      const unknown = some.filter((n) => !got[n]);
      waiting += unknown.length;
      for (const n of unknown) this.askedAt.delete(n); // the server is looking them up
      if (Object.keys(got).length === 0) continue;
      for (const [name, prices] of Object.entries(got)) {
        this.known.set(name, prices);
        this.typical.delete(name);
      }
      for (const l of this.listeners) l();
      await this.cache.savePrices(Object.fromEntries(this.known)).catch(() => {}); // out of space: they're still on screen
    }
    return waiting;
  }
}

/** The one in the middle, as a single shop's cheapest or fanciest says little. */
export function typicalPrice(name: string, products: Product[]): Product | undefined {
  const units = new Map<string, Product[]>();
  for (const p of new OfferIndex(products).find(name)) units.set(p.comparePer, [...(units.get(p.comparePer) ?? []), p]);
  const most = [...units.values()].sort((a, b) => b.length - a.length)[0];
  return most?.sort((a, b) => a.compare - b.compare)[Math.floor((most.length - 1) / 2)];
}
