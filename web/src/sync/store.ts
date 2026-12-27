import { defaults, merging, partOf, type RootTypeName, type TypeName, type Types } from "../schema.gen.ts";
import { Clock, newDeviceId } from "./clock.ts";
import { merge } from "./merge.ts";
import type { Entity, Fields, Json, Op, Role, Scope, SyncResponse } from "./protocol.ts";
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

  /** Goes up with every change, for whoever keeps something worked out from the data. */
  version = 0;

  private readonly storage: Storage;
  private readonly channel: Channel | undefined;
  private base = new Map<string, Entity>();
  private scopes = new Map<string, Scope>();
  private outbox = new Map<string, Op>();
  private view = new Map<string, Row<TypeName>>();
  /** Edits that are only in memory so far. */
  private unsaved = new Set<string>();
  private failed: { ops: Op[]; error: unknown } | undefined;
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
   * Start with the scope id or a globally unique parent id, as ratings do.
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

  /**
   * Changes only the given fields, so edits to others elsewhere survive. The row
   * has to be the one that the user saw. If someone else changed the same field
   * since, the two changes are combined where possible.
   *
   * @param how what was added to a quantity or taken away from it, if that's
   * how it got its new value. It then counts whatever the quantity has become.
   */
  update<T extends TypeName>(row: Row<T>, fields: Partial<Types[T]>, how: { add?: Partial<Types[T]>; take?: Partial<Types[T]> } = {}): void {
    const { type, id, scope } = row;
    const was = seen(row, (name, value) => name in fields && (fields as Fields)[name] !== value);
    this.edit({ type, id, scope, fields: fields as Fields, ...(was && { was }), ...(how as Pick<Op, "add" | "take">) });
  }

  /** Deleting a root entity deletes everything in its scope, for everyone. */
  remove(row: Row<TypeName>): void {
    // So that what someone else changed about a line isn't lost without a word.
    const was = partOf[row.type] ? seen(row, () => true) : undefined;
    this.edit({ type: row.type, id: row.id, scope: row.scope, fields: { deleted: true }, ...(was && { was }) });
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
    this.touched(ops);
    void this.save(ops);
  }

  get saveFailed(): boolean {
    return this.failed !== undefined;
  }

  retrySave(): Promise<void> {
    return this.save([]);
  }

  private save(ops: Op[]): Promise<void> {
    return this.enqueue(async () => {
      // A later edit may depend on one that failed, e.g. creating its list.
      const pending = this.failed ? [...this.failed.ops, ...ops] : ops;
      if (!pending.length) return;
      try {
        await this.storage.addOps(pending);
      } catch (error) {
        this.failed = { ops: pending, error };
        this.notify();
        this.onSaveError(error);
        return;
      }
      for (const op of pending) this.unsaved.delete(op.stamp);
      if (this.failed) {
        this.failed = undefined;
        this.notify();
      }
      this.channel?.postMessage("changed");
      this.onEdit();
    });
  }

  /** A failed write must prevent a reload even after other queued work succeeds. */
  async saved(): Promise<void> {
    do {
      await this.queue;
      if (this.failed) throw this.failed.error;
    } while (this.unsaved.size > 0);
  }

  // Syncing

  /** Rereads the on-device database, after another tab changed it. */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      const snapshot = await this.storage.load();
      if (!snapshot) return;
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
      const removed = [...this.base.values()].filter((e) => !visible.has(e.scope) || reset.has(e.scope));
      const update: Update = {
        done: sent.map((op) => op.stamp),
        cleared: [...new Set(removed.map((e) => e.scope))],
        entities: res.changes,
        scopes: res.scopes.map(({ reset: _, ...scope }) => scope),
        clockOffset,
      };
      await this.storage.applyUpdate(update);
      for (const stamp of update.done) this.outbox.delete(stamp);
      for (const e of removed) this.base.delete(e.id);
      for (const e of update.entities) {
        this.base.set(e.id, e);
        for (const stamp of Object.values(e.stamps)) this.clock.observe(stamp);
      }
      const sameScopes = this.scopes.size === visible.size && [...visible].every((id) => this.scopes.has(id));
      this.scopes = new Map(update.scopes.map((s) => [s.id, s]));
      this.clock.offset = clockOffset;
      if (this.outbox.size === 0) this.clock.settle();
      if (sameScopes && removed.length === 0) this.touched([...sent, ...update.entities]);
      else this.changed();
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

  /** Brings the view up to date with changes to these, without going through everything else. */
  private touched(changes: { id: string; scope: string }[]): void {
    // Creating or deleting a scope also shows or hides what's in it.
    if (changes.some((c) => c.id === c.scope)) return this.changed();
    const ids = new Set(changes.map((c) => c.id));
    const edits = this.editsById(ids);
    const created = this.creations();
    for (const id of ids) {
      const row = this.merged(id, edits.get(id) ?? [], created);
      if (row && this.view.has(row.scope)) this.view.set(id, row);
      else this.view.delete(id);
    }
    this.notify();
  }

  private changed(): void {
    const edits = this.editsById();
    const created = this.creations();
    const view = new Map<string, Row<TypeName>>();
    for (const e of this.base.values()) {
      const row = edits.has(e.id) ? undefined : this.visible(e, created);
      if (row) view.set(e.id, row);
    }
    for (const [id, ops] of edits) {
      const row = this.merged(id, ops, created);
      if (row) view.set(id, row);
    }
    // Deleting a root entity hides what's in its scope right away.
    for (const [id, row] of view) if (id !== row.scope && !view.has(row.scope)) view.delete(id);
    this.view = view;
    this.notify();
  }

  /** The unconfirmed edits by entity, oldest first. Optionally only of some entities. */
  private editsById(ids?: Set<string>): Map<string, Op[]> {
    const out = new Map<string, Op[]>();
    const wanted = [...this.outbox.values()].filter((op) => !ids || ids.has(op.id));
    for (const op of wanted.sort((a, b) => (a.stamp < b.stamp ? -1 : 1))) {
      const ops = out.get(op.id);
      if (ops) ops.push(op);
      else out.set(op.id, [op]);
    }
    return out;
  }

  /** An entity with the unconfirmed edits to it, if the app should see it. */
  private merged(id: string, ops: Op[], created: Map<string, Op>): Row<TypeName> | undefined {
    const base = this.base.get(id);
    const known = base ?? ops[0];
    if (!known) return undefined;
    const { type, scope } = known;
    const entity = { id, type, scope, fields: { ...base?.fields }, stamps: { ...base?.stamps } };
    for (const op of ops) merge(entity, op);
    return this.visible(entity, created);
  }

  private visible(e: Pick<Entity, "id" | "type" | "scope" | "fields">, created: Map<string, Op>): Row<TypeName> | undefined {
    if (e.fields["deleted"] === true || !(e.type in defaults)) return undefined;
    if (!this.scopes.has(e.scope) && !created.has(e.scope)) return undefined;
    return toRow(e);
  }

  private notify(): void {
    this.version++;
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

/** The row's fields for which edits can be combined. */
function seen(row: Row<TypeName>, include: (name: string, value: Json) => boolean): Fields | undefined {
  const all = row as unknown as Fields;
  const some = Object.keys(merging[row.type] ?? {}).flatMap((name) => (include(name, all[name]!) ? [[name, all[name]!] as const] : []));
  return some.length > 0 ? Object.fromEntries(some) : undefined;
}
