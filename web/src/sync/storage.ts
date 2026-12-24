import type { BranchOffers } from "../offers/offers.ts";
import type { KnownPrices } from "../offers/regular.ts";
import type { Entity, Op, Scope } from "./protocol.ts";

export interface Snapshot {
  entities: Entity[];
  scopes: Scope[];
  /** Edits the server hasn't confirmed, oldest first. */
  outbox: Op[];
  clockOffset: number;
}

/** What one sync changed. */
export interface Update {
  /** Stamps of the edits the server has dealt with. */
  done: string[];
  /** Scopes to forget everything of, before adding the entities. */
  cleared: string[];
  entities: Entity[];
  scopes: Scope[];
  clockOffset: number;
}

const VERSION = 2;
/** Where the random name of the last change is kept. */
const LAST_CHANGE = "lastChange";

// Browsers read thousands of small records slowly, which would keep people
// waiting whenever the app opens. So entities are kept as JSON in bundles, 16
// or so for each scope. That way an edit still rewrites only a small part.
const BUNDLES = "bundles";
const bundleOf = (e: Entity) => `${e.scope}/${e.id.at(-1)}`;
/** All bundles of a scope: "0" is the character after "/". */
const bundlesOf = (scope: string) => IDBKeyRange.bound(`${scope}/`, `${scope}0`, false, true);

export function databaseName(userId: string): string {
  return `butterbean-${userId}`;
}

/** The on-device database, one per user. */
export class Storage {
  private readonly db: IDBDatabase;
  /** The last change to the database that our user knows about. */
  private seen: string | undefined;

  private constructor(db: IDBDatabase) {
    this.db = db;
    // Signing out in another tab deletes the database, which waits for us.
    db.onversionchange = () => db.close();
  }

  static async open(userId: string): Promise<Storage> {
    const req = indexedDB.open(databaseName(userId), VERSION);
    req.onupgradeneeded = ({ oldVersion }) => {
      const db = req.result;
      if (oldVersion < 1) {
        db.createObjectStore("scopes", { keyPath: "id" });
        db.createObjectStore("outbox", { keyPath: "stamp" });
        db.createObjectStore("meta");
      }
      const bundles = db.createObjectStore(BUNDLES);
      if (oldVersion < 1) return;
      // Version 1 had a record for every entity.
      const old = req.transaction!.objectStore("entities").getAll();
      old.onsuccess = () => {
        addTo(bundles, old.result);
        db.deleteObjectStore("entities");
      };
    };
    return new Storage(await result(req));
  }

  static async delete(userId: string): Promise<void> {
    await result(indexedDB.deleteDatabase(databaseName(userId)));
  }

  close(): void {
    this.db.close();
  }

  /** Everything, or undefined if only we changed it since the last time. */
  async load(): Promise<Snapshot | undefined> {
    const tx = this.db.transaction([BUNDLES, "scopes", "outbox", "meta"]);
    const last = (await result<string | undefined>(tx.objectStore("meta").get(LAST_CHANGE))) ?? "";
    if (last === this.seen) return undefined;
    const [bundles, scopes, outbox, clockOffset] = await Promise.all([
      result<string[]>(tx.objectStore(BUNDLES).getAll()),
      result<Scope[]>(tx.objectStore("scopes").getAll()),
      result<Op[]>(tx.objectStore("outbox").getAll()),
      result<number | undefined>(tx.objectStore("meta").get("clockOffset")),
    ]);
    this.seen = last;
    return { entities: bundles.flatMap((b) => JSON.parse(b) as Entity[]), scopes, outbox, clockOffset: clockOffset ?? 0 };
  }

  async addOps(ops: Op[]): Promise<void> {
    const tx = this.db.transaction(["outbox", "meta"], "readwrite", { durability: "strict" });
    for (const op of ops) tx.objectStore("outbox").put(op);
    const saved = this.changed(tx);
    tx.commit(); // it's saved sooner than when the browser finds out that nothing follows
    await saved;
  }

  /** The last offers seen, by chain and branch. They aren't synced. */
  async loadOffers(): Promise<Record<string, BranchOffers>> {
    const saved = await result(this.db.transaction("meta").objectStore("meta").get("offers"));
    return (saved as Record<string, BranchOffers> | undefined) ?? {};
  }

  async saveOffers(offers: Record<string, BranchOffers>): Promise<void> {
    const tx = this.db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(offers, "offers");
    await finished(tx);
  }

  /** Ordinary prices by name, not synced either. */
  async loadPrices(): Promise<Record<string, KnownPrices>> {
    const saved = await result(this.db.transaction("meta").objectStore("meta").get("prices2"));
    return (saved as Record<string, KnownPrices> | undefined) ?? {};
  }

  async savePrices(prices: Record<string, KnownPrices>): Promise<void> {
    const tx = this.db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(prices, "prices2");
    await finished(tx);
  }

  /** All or nothing, so that a cursor never runs ahead of its entities. */
  async applyUpdate(u: Update): Promise<void> {
    const tx = this.db.transaction([BUNDLES, "scopes", "outbox", "meta"], "readwrite");
    const bundles = tx.objectStore(BUNDLES);
    for (const scope of u.cleared) bundles.delete(bundlesOf(scope));
    addTo(bundles, u.entities);
    const scopes = tx.objectStore("scopes");
    scopes.clear();
    for (const s of u.scopes) scopes.put(s);
    for (const stamp of u.done) tx.objectStore("outbox").delete(stamp);
    tx.objectStore("meta").put(u.clockOffset, "clockOffset");
    await this.changed(tx);
  }

  /** Notes that there was a change, and waits until it's saved. */
  private async changed(tx: IDBTransaction): Promise<void> {
    const meta = tx.objectStore("meta");
    const name = crypto.randomUUID();
    const before = meta.get(LAST_CHANGE);
    meta.put(name, LAST_CHANGE);
    await finished(tx);
    // Otherwise another tab made changes that we still have to load.
    if (this.seen === (before.result ?? "")) this.seen = name;
  }
}

/** Adds entities to their bundles, or replaces them there. */
function addTo(bundles: IDBObjectStore, entities: Entity[]): void {
  const changed = new Map<string, Entity[]>();
  for (const e of entities) {
    const key = bundleOf(e);
    const some = changed.get(key);
    if (some) some.push(e);
    else changed.set(key, [e]);
  }
  for (const [key, some] of changed) {
    const before = bundles.get(key);
    before.onsuccess = () => {
      const all = new Map((JSON.parse(before.result ?? "[]") as Entity[]).map((e) => [e.id, e]));
      for (const e of some) all.set(e.id, e);
      bundles.put(JSON.stringify([...all.values()]), key);
    };
  }
}

export function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
