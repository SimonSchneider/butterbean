// What things ordinarily cost. The server gets it from Primat and keeps it for
// months. This device keeps what it has seen, so that it works offline.
import { readWords } from "../names.ts";
import { OfferIndex, type Named } from "./match.ts";

/** Matches Product in internal/offers/prices.go. */
export interface Product extends Named {
  /** Kronor per kg, l or st. */
  compare: number;
  comparePer: string;
  /** Kronor for a package, and its size in g or ml. */
  pack?: number;
  packSize?: number;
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

// A search for the first gives soft drinks. The other one finds it.
const foundUnder: Record<string, string> = { citronsaft: "citron", limejuice: "lime", "torkade kidneybönor": "kidneybönor", "torkade svarta bönor": "svarta bönor", "frysta gröna ärtor": "ärtor", laxfilé: "lax", pumpakärnor: "pumpafrön" };

/** Where else the products may be: shops have frozen peas among the peas. */
const elsewhere = (name: string) => foundUnder[name] ?? name.replace(/^(?:fryst|frysta|frozen) /, "");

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

  /** The typical price of a thing, if it's known on this device, and preferably of this variety. */
  of(name: string, variety: string[] = []): Product | undefined {
    const key = [name, ...variety].join("\n");
    if (!this.typical.has(key)) this.typical.set(key, typicalPrice(name, this.known.get(name)?.products ?? [], variety) ?? typicalPrice(name, this.known.get(elsewhere(name))?.products ?? [], variety));
    return this.typical.get(key);
  }

  /** The typical package of a thing, about as big as the size in g or ml if there is one. */
  pack(name: string, size?: number): Product | undefined {
    return typicalPack(name, this.known.get(name)?.products ?? [], size);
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
      let got: Record<string, KnownPrices>;
      try {
        got = await this.source.prices(some);
      } catch {
        return 0; // offline, or a server without prices: later is fine
      }
      const unknown = some.filter((n) => !got[n]);
      waiting += unknown.length;
      // What's missing is being looked up by the server, so that's asked for again.
      for (const n of some) if (got[n]) this.askedAt.set(n, now);
      if (Object.keys(got).length === 0) continue;
      for (const [name, prices] of Object.entries(got)) {
        this.known.set(name, prices);
      }
      this.typical.clear();
      for (const l of this.listeners) l();
      await this.cache.savePrices(Object.fromEntries(this.known)).catch(() => {}); // out of space: they're still on screen
    }
    return waiting;
  }
}

/** Asked for instead of a variety, for a pot of oregano and not a jar. */
export const fresh = "färsk";
const jarred = /(?<!\p{L})(?:burk|torka[dt]e?|mal(?:en|et|da)|krydda|påse|refill)(?!\p{L})/iu;

/** The one in the middle, as a single shop's cheapest or fanciest says little. */
export function typicalPrice(name: string, products: Product[], variety: string[] = []): Product | undefined {
  const units = new Map<string, Product[]>();
  if (variety.includes(fresh)) return typicalPrice(name, products.filter((p) => !jarred.test(p.name)), variety.filter((v) => v !== fresh));
  const all = new OfferIndex(products).closest(name);
  const exact = variety.length > 0 ? all.filter((p) => variety.every((v) => readWords(p.name).variety.includes(v))) : [];
  for (const p of exact.length > 0 ? exact : all) units.set(p.comparePer, [...(units.get(p.comparePer) ?? []), p]);
  const most = [...units.values()].sort((a, b) => b.length - a.length)[0];
  return most?.sort((a, b) => a.compare - b.compare)[Math.floor((most.length - 1) / 2)];
}

/**
 * The package with the price in the middle. Sizes needn't agree exactly: shops
 * often give a tin's size without the liquid, such as 65 g for a tin of 100 g.
 */
export function typicalPack(name: string, products: Product[], size?: number): Product | undefined {
  const fits = new OfferIndex(products).closest(name).filter((p) => p.pack && p.packSize && (!size || (p.packSize >= size * 0.6 && p.packSize <= size * 1.4)));
  return fits.sort((a, b) => a.pack! - b.pack!)[Math.floor((fits.length - 1) / 2)];
}
