import { defaults, type RootTypeName, type TypeName, type Types } from "../schema.gen.ts";
import { Clock, newDeviceId } from "./clock.ts";
import { merge } from "./merge.ts";
import type { Entity, Fields, Op, Role, Scope, SyncResponse } from "./protocol.ts";
import type { Storage, Update } from "./storage.ts";

/** An entity as the app sees it: every field present, local edits included. */
export type Row<T extends TypeName> = Types[T] & { readonly id: string; readonly type: T; readonly scope: string };

/** Tells the other tabs that the on-device database changed. */
export interface Channel {
  postMessage(message: "changed"): void;
}

/**
 * Everything the user can see, in memory, backed by the on-device database.
 *
 * It keeps the server's state and the unconfirmed local edits apart. What the
 * app sees is one merged onto the other, so an edit shows at once, and
 * disappears again if the server turns it down.
 */
export class Store {
  readonly userId: string;
  readonly clock: Clock;
  /** Called after a local edit has been saved. */
  onEdit = (): void => {};
  /** Called when edits can't be saved on this device, e.g. because it's full. */
  onSaveError = (_err: unknown): void => {};

  private readonly storage: Storage;
  private readonly channel: Channel | undefined;
  private base = new Map<string, Entity>();
  private scopes = new Map<string, Scope>();
  private outbox = new Map<string, Op>();
  private view = new Map<string, Row<TypeName>>();
  /** Edits that are only in memory so far. */
  private unsaved = new Set<string>();
  private listeners = new Set<() => void>();
  /** Edits of the batch that is being made. */
  private batched: Op[] | undefined;
  /** Database operations run one after another, in the order they're made. */
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(userId: string, storage: Storage, channel: Channel | undefined, clock: Clock) {
    this.userId = userId;
    this.storage = storage;
    this.channel = channel;
    this.clock = clock;
  }

  static async open(userId: string, storage: Storage, channel?: Channel, clock = new Clock(newDeviceId())): Promise<Store> {
    const store = new Store(userId, storage, channel, clock);
    await store.reload();
    return store;
  }

  // Reading

  get<T extends TypeName>(type: T, id: string): Row<T> | undefined {
    const row = this.view.get(id);
    return row?.type === type ? (row as unknown as Row<T>) : undefined;
  }

  /** All entities of a type, optionally of one scope, in no particular order. */
  all<T extends TypeName>(type: T, scope?: string): Row<T>[] {
    const out: Row<T>[] = [];
    for (const row of this.view.values()) {
      if (row.type === type && (scope === undefined || row.scope === scope)) out.push(row as unknown as Row<T>);
    }
    return out;
  }

  /** Sharing details. A scope that was never synced has only its creator. */
  scope(id: string): Scope | undefined {
    const known = this.scopes.get(id);
    if (known) return known;
    const creation = this.creations().get(id);
    if (!creation) return undefined;
    const households = creation.household ? [creation.household] : [];
    return { id, type: creation.type, role: "owner", members: 1, households, cursor: 0 };
  }

  can(role: Role, scopeId: string): boolean {
    const order: Role[] = ["viewer", "editor", "owner"];
    const mine = this.scope(scopeId)?.role;
    return mine !== undefined && order.indexOf(mine) >= order.indexOf(role);
  }

  get unsyncedCount(): number {
    return this.outbox.size;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // Writing. All of these take effect immediately and work offline.

  /** Creates an entity in an existing scope and returns its id. */
  create<T extends Exclude<TypeName, RootTypeName>>(type: T, scope: string, fields: Partial<Types[T]>): string {
    const id = crypto.randomUUID();
    this.edit({ type, id, scope, fields: fields as Fields });
    return id;
  }

  /**
   * Creates or changes the entity with an id that follows from what it's
   * about, so that devices which do this at the same time mean the same one.
   * The id has to start with the scope's, to be unique.
   */
  put<T extends Exclude<TypeName, RootTypeName>>(type: T, id: string, scope: string, fields: Partial<Types[T]>): void {
    this.edit({ type, id, scope, fields: { ...(fields as Fields), deleted: false } });
  }

  /** Creates a root entity along with its scope, optionally sharing it. */
  createRoot<T extends RootTypeName>(type: T, fields: Partial<Types[T]>, household?: string): string {
    const id = crypto.randomUUID();
    this.edit({ type, id, scope: id, fields: fields as Fields, create: true, ...(household ? { household } : {}) });
    return id;
  }

  /** Changes only the given fields, so edits to others elsewhere survive. */
  update<T extends TypeName>(row: Row<T>, fields: Partial<Types[T]>): void {
    this.edit({ type: row.type, id: row.id, scope: row.scope, fields: fields as Fields });
  }

  /** Deleting a root entity deletes everything in its scope, for everyone. */
  remove(row: Row<TypeName>): void {
    this.edit({ type: row.type, id: row.id, scope: row.scope, fields: { deleted: true } });
  }

  /** Undoes remove. This doesn't work for root entities. */
  restore(row: Row<TypeName>): void {
    this.edit({ type: row.type, id: row.id, scope: row.scope, fields: { deleted: false } });
  }

  /**
   * Makes all edits in f at once: they are saved together or not at all, and
   * the app renders once. Reads inside f don't see the edits yet.
   */
  batch<T>(f: () => T): T {
    if (this.batched) return f();
    const ops: Op[] = (this.batched = []);
    try {
      const result = f();
      this.batched = undefined;
      if (ops.length > 0) this.commit(ops);
      return result;
    } finally {
      this.batched = undefined;
    }
  }

  private edit(op: Omit<Op, "stamp">): void {
    const stamped: Op = { ...op, stamp: this.clock.next() };
    if (this.batched) this.batched.push(stamped);
    else this.commit([stamped]);
  }

  private commit(ops: Op[]): void {
    for (const op of ops) {
      this.outbox.set(op.stamp, op);
      this.unsaved.add(op.stamp);
    }
    this.changed();
    this.enqueue(() => this.storage.addOps(ops)).then(
      () => {
        for (const op of ops) this.unsaved.delete(op.stamp);
        this.channel?.postMessage("changed");
        this.onEdit();
      },
      (err) => this.onSaveError(err),
    );
  }

  // Syncing

  /** Rereads the on-device database, after another tab changed it. */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.storage.load();
      const unsaved = [...this.outbox.values()].filter((op) => this.unsaved.has(op.stamp));
      this.base = new Map(snapshot.entities.map((e) => [e.id, e]));
      this.scopes = new Map(snapshot.scopes.map((s) => [s.id, s]));
      this.outbox = new Map([...snapshot.outbox, ...unsaved].map((op) => [op.stamp, op]));
      this.clock.offset = snapshot.clockOffset;
      for (const e of this.base.values()) for (const stamp of Object.values(e.stamps)) this.clock.observe(stamp);
      for (const stamp of this.outbox.keys()) this.clock.observe(stamp);
      this.changed();
    });
  }

  /** What to send next: saved edits, oldest first, up to about maxBytes. */
  pending(maxOps = 200, maxBytes = 1_000_000): Op[] {
    const ops: Op[] = [];
    let bytes = 0;
    for (const stamp of [...this.outbox.keys()].sort()) {
      const op = this.outbox.get(stamp)!;
      if (this.unsaved.has(stamp)) continue;
      bytes += JSON.stringify(op).length;
      if (ops.length > 0 && (ops.length >= maxOps || bytes > maxBytes)) break;
      ops.push(op);
    }
    return ops;
  }

  cursors(): Record<string, number> {
    return Object.fromEntries([...this.scopes.values()].map((s) => [s.id, s.cursor]));
  }

  /** Takes in the server's answer to a request that sent the given ops. */
  applySync(sent: Op[], res: SyncResponse, clockOffset: number): Promise<void> {
    return this.enqueue(async () => {
      const visible = new Set(res.scopes.map((s) => s.id));
      const reset = new Set(res.scopes.filter((s) => s.reset).map((s) => s.id));
      const removed = [...this.base.values()].filter((e) => !visible.has(e.scope) || reset.has(e.scope)).map((e) => e.id);
      const update: Update = {
        done: sent.map((op) => op.stamp),
        removed,
        entities: res.changes,
        scopes: res.scopes.map(({ reset: _, ...scope }) => scope),
        clockOffset,
      };
      await this.storage.applyUpdate(update);
      for (const stamp of update.done) this.outbox.delete(stamp);
      for (const id of removed) this.base.delete(id);
      for (const e of update.entities) {
        this.base.set(e.id, e);
        for (const stamp of Object.values(e.stamps)) this.clock.observe(stamp);
      }
      this.scopes = new Map(update.scopes.map((s) => [s.id, s]));
      this.clock.offset = clockOffset;
      if (this.outbox.size === 0) this.clock.settle();
      this.changed();
      this.channel?.postMessage("changed");
    });
  }

  private enqueue<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f);
    this.queue = run.catch(() => {});
    return run;
  }

  /** Creating ops of scopes the server hasn't confirmed, by scope. */
  private creations(): Map<string, Op> {
    const out = new Map<string, Op>();
    for (const op of this.outbox.values()) if (op.create && !this.scopes.has(op.scope)) out.set(op.scope, op);
    return out;
  }

  private changed(): void {
    const edited = new Map<string, Op[]>();
    for (const stamp of [...this.outbox.keys()].sort()) {
      const op = this.outbox.get(stamp)!;
      const ops = edited.get(op.id);
      if (ops) ops.push(op);
      else edited.set(op.id, [op]);
    }
    const created = this.creations();
    const view = new Map<string, Row<TypeName>>();
    const add = (e: Pick<Entity, "id" | "type" | "scope" | "fields">) => {
      if (e.fields["deleted"] === true || !(e.type in defaults)) return;
      if (!this.scopes.has(e.scope) && !created.has(e.scope)) return;
      view.set(e.id, toRow(e));
    };
    for (const e of this.base.values()) if (!edited.has(e.id)) add(e);
    for (const [id, ops] of edited) {
      const base = this.base.get(id);
      const { type, scope } = base ?? ops[0]!;
      const merged = { id, type, scope, fields: { ...base?.fields }, stamps: { ...base?.stamps } };
      for (const op of ops) merge(merged, op.fields, op.stamp);
      add(merged);
    }
    // Deleting a root entity hides what's in its scope right away.
    for (const [id, row] of view) if (id !== row.scope && !view.has(row.scope)) view.delete(id);
    this.view = view;
    for (const listener of [...this.listeners]) listener();
  }
}

function toRow(e: Pick<Entity, "id" | "type" | "scope" | "fields">): Row<TypeName> {
  const type = e.type as TypeName;
  const row: Record<string, unknown> = { ...defaults[type], id: e.id, type, scope: e.scope };
  for (const [name, value] of Object.entries(e.fields)) {
    if (value !== null && name !== "deleted") row[name] = value;
  }
  return row as Row<TypeName>;
}
