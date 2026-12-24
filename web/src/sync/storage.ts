import type { BranchOffers } from "../offers/offers.ts";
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
  removed: string[];
  entities: Entity[];
  scopes: Scope[];
  clockOffset: number;
}

const VERSION = 1;

export function databaseName(userId: string): string {
  return `butterbean-${userId}`;
}

/** The on-device database, one per user. */
export class Storage {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
    // Signing out in another tab deletes the database, which waits for us.
    db.onversionchange = () => db.close();
  }

  static async open(userId: string): Promise<Storage> {
    const req = indexedDB.open(databaseName(userId), VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("entities", { keyPath: "id" });
      db.createObjectStore("scopes", { keyPath: "id" });
      db.createObjectStore("outbox", { keyPath: "stamp" });
      db.createObjectStore("meta");
    };
    return new Storage(await result(req));
  }

  static async delete(userId: string): Promise<void> {
    await result(indexedDB.deleteDatabase(databaseName(userId)));
  }

  close(): void {
    this.db.close();
  }

  async load(): Promise<Snapshot> {
    const tx = this.db.transaction(["entities", "scopes", "outbox", "meta"]);
    const [entities, scopes, outbox, clockOffset] = await Promise.all([
      result<Entity[]>(tx.objectStore("entities").getAll()),
      result<Scope[]>(tx.objectStore("scopes").getAll()),
      result<Op[]>(tx.objectStore("outbox").getAll()),
      result<number | undefined>(tx.objectStore("meta").get("clockOffset")),
    ]);
    return { entities, scopes, outbox, clockOffset: clockOffset ?? 0 };
  }

  async addOps(ops: Op[]): Promise<void> {
    const tx = this.db.transaction("outbox", "readwrite", { durability: "strict" });
    for (const op of ops) tx.objectStore("outbox").put(op);
    await finished(tx);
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

  /** All or nothing, so that a cursor never runs ahead of its entities. */
  async applyUpdate(u: Update): Promise<void> {
    const tx = this.db.transaction(["entities", "scopes", "outbox", "meta"], "readwrite");
    const entities = tx.objectStore("entities");
    for (const id of u.removed) entities.delete(id);
    for (const e of u.entities) entities.put(e);
    const scopes = tx.objectStore("scopes");
    scopes.clear();
    for (const s of u.scopes) scopes.put(s);
    for (const stamp of u.done) tx.objectStore("outbox").delete(stamp);
    tx.objectStore("meta").put(u.clockOffset, "clockOffset");
    await finished(tx);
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
