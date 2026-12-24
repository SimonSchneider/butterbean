import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge } from "../src/sync/merge.ts";
import type { Entity, Rejection, Scope, SyncRequest, SyncResponse } from "../src/sync/protocol.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";
import { HttpError, Syncer, type SyncStatus, type Transport } from "../src/sync/syncer.ts";

/** The server's part of the protocol for one user, much simplified. */
class FakeServer implements Transport {
  entities = new Map<string, Entity & { seq: number }>();
  scopes = new Map<string, Scope>();
  seq = 0;
  requests: SyncRequest[] = [];
  /** Runs before a request is handled; may throw. */
  before = (_req: SyncRequest): void | Promise<void> => {};
  /** Runs after, when the answer could still get lost. */
  after = (): void => {};
  now = () => Date.now();

  async sync(request: SyncRequest): Promise<SyncResponse> {
    const req = structuredClone(request);
    this.requests.push(req);
    await this.before(req);
    const results = req.ops.map((op): Rejection => {
      if (op.create && !this.scopes.has(op.scope)) {
        this.scopes.set(op.scope, { id: op.scope, type: op.type, role: "owner", members: 1, households: [], cursor: 0 });
      }
      const role = this.scopes.get(op.scope)?.role;
      if (!role || role === "viewer") return "forbidden";
      const e = this.entities.get(op.id) ?? { id: op.id, type: op.type, scope: op.scope, fields: {}, stamps: {}, seq: 0 };
      merge(e, op.fields, op.stamp);
      e.seq = ++this.seq;
      this.entities.set(op.id, e);
      if (op.id === op.scope && e.fields["deleted"]) this.scopes.delete(op.scope);
      return "";
    });
    const scopes = [...this.scopes.values()].map((s) => ({ ...s, cursor: this.seq, reset: !req.cursors[s.id] }));
    const changes = [...this.entities.values()]
      .filter((e) => this.scopes.has(e.scope) && e.seq > (req.cursors[e.scope] ?? 0))
      .map(({ seq: _, ...e }) => e);
    this.after();
    return structuredClone({ results, scopes, changes, more: false, now: this.now() });
  }
}

let users = 0;

async function device(server: FakeServer, user = `user-${++users}`) {
  const storage = await Storage.open(user);
  const store = await Store.open(user, storage);
  const syncer = new Syncer(store, server);
  const statuses: SyncStatus[] = [];
  const rejections: Rejection[] = [];
  syncer.onStatus = (s) => statuses.push(s);
  syncer.onRejected = (r) => rejections.push(...r);
  return {
    user,
    store,
    syncer,
    statuses,
    rejections,
    /** Waits until edits are stored, then syncs. */
    async sync() {
      await store.reload();
      await syncer.request();
    },
    names: () => store.all("listItem").map((i) => i.name).sort(),
  };
}

test("edits show at once and survive a restart without a server", async () => {
  const d = await device(new FakeServer());
  const list = d.store.createRoot("list", { name: "Food" }, "home-1234");
  const item = d.store.create("listItem", list, { name: "Milk" });
  assert.equal(d.store.get("listItem", item)?.name, "Milk");
  assert.equal(d.store.get("listItem", item)?.checked, false);
  assert.deepEqual(d.store.scope(list)?.households, ["home-1234"]);
  assert.ok(d.store.can("owner", list));
  d.store.update(d.store.get("listItem", item)!, { checked: true });
  await d.store.reload();

  const restarted = await device(new FakeServer(), d.user);
  assert.equal(restarted.store.get("listItem", item)?.checked, true);
  assert.equal(restarted.store.unsyncedCount, 3);
});

test("two devices converge, and edits to different fields both survive", async () => {
  const server = new FakeServer();
  const a = await device(server);
  const b = await device(server);
  const list = a.store.createRoot("list", { name: "Food" });
  const id = a.store.create("listItem", list, { name: "Milk" });
  await a.sync();
  await b.sync();
  assert.equal(a.store.unsyncedCount, 0);

  a.store.update(a.store.get("listItem", id)!, { name: "Oat milk" });
  b.store.update(b.store.get("listItem", id)!, { checked: true });
  await b.sync();
  await a.sync();
  await b.sync();
  for (const d of [a, b]) {
    const { name, checked } = d.store.get("listItem", id)!;
    assert.deepEqual({ name, checked }, { name: "Oat milk", checked: true });
  }
});

test("a rejected edit is undone and reported, a rejected delete isn't reported", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  const id = d.store.create("listItem", list, { name: "Milk" });
  await d.sync();
  server.scopes.get(list)!.role = "viewer";
  d.store.update(d.store.get("listItem", id)!, { name: "Beer" });
  assert.equal(d.store.get("listItem", id)?.name, "Beer");
  await d.sync();
  assert.equal(d.store.get("listItem", id)?.name, "Milk");
  assert.deepEqual(d.rejections, ["forbidden"]);
  assert.equal(d.store.can("editor", list), false);
  d.store.remove(d.store.get("listItem", id)!);
  await d.sync();
  assert.equal(d.store.get("listItem", id)?.name, "Milk");
  assert.deepEqual(d.rejections, ["forbidden"]);
});

test("losing access removes the data from the device", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  d.store.create("listItem", list, { name: "Milk" });
  const kept = d.store.createRoot("list", { name: "Tools" });
  await d.sync();
  const scope = server.scopes.get(list)!;
  server.scopes.delete(list);
  await d.sync();
  assert.deepEqual(d.store.all("list").map((l) => l.id), [kept]);
  assert.deepEqual(d.names(), []);
  const restarted = await device(server, d.user);
  assert.deepEqual(restarted.names(), []);

  server.scopes.set(list, scope);
  await d.sync();
  assert.deepEqual(d.names(), ["Milk"]);
});

test("deleting and undoing", async () => {
  const d = await device(new FakeServer());
  const list = d.store.createRoot("list", { name: "Food" });
  const item = d.store.get("listItem", d.store.create("listItem", list, { name: "Milk" }))!;
  await d.sync();
  d.store.remove(item);
  assert.deepEqual(d.names(), []);
  await d.sync();
  d.store.restore(item);
  await d.sync();
  assert.deepEqual(d.names(), ["Milk"]);
  d.store.remove(d.store.get("list", list)!);
  assert.deepEqual(d.names(), []); // its items go right away too
  await d.sync();
  assert.equal(d.store.unsyncedCount, 0);
  assert.deepEqual(d.rejections, []);
});

test("an answer that gets lost does no harm", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  d.store.create("listItem", list, { name: "Milk" });
  server.after = () => {
    server.after = () => {};
    throw new TypeError("connection lost");
  };
  await d.sync();
  assert.equal(d.syncer.status, "offline");
  assert.equal(d.store.unsyncedCount, 2);
  t.mock.timers.tick(10_000);
  await d.syncer.request();
  assert.equal(d.syncer.status, "synced");
  assert.equal(d.store.unsyncedCount, 0);
  assert.deepEqual(d.names(), ["Milk"]);
});

test("a request made while another one fails isn't forgotten", async () => {
  const server = new FakeServer();
  const d = await device(server);
  d.store.createRoot("list", { name: "Food" });
  server.before = async () => {
    server.before = () => {};
    await Promise.resolve();
    void d.syncer.request(); // the connection is back
    throw new TypeError("offline");
  };
  await d.sync();
  assert.equal(d.syncer.status, "synced");
  assert.equal(d.store.unsyncedCount, 0);
});

test("edits made during a sync are kept and sent next", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  const id = d.store.create("listItem", list, { name: "Milk" });
  server.before = async () => {
    server.before = () => {};
    d.store.update(d.store.get("listItem", id)!, { name: "Oat milk" });
  };
  await d.sync();
  assert.equal(d.store.get("listItem", id)?.name, "Oat milk");
  assert.equal(server.entities.get(id)?.fields["name"], "Oat milk");
  assert.equal(d.store.unsyncedCount, 0);
  assert.equal(server.requests.length, 2);
});

test("a big backlog goes out in order, in parts", async () => {
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  for (let i = 0; i < 450; i++) d.store.create("listItem", list, { name: `${i}` });
  await d.sync();
  assert.deepEqual(server.requests.map((r) => r.ops.length), [200, 200, 51]);
  assert.equal(server.entities.size, 451);
  assert.deepEqual(d.rejections, []);
});

test("an ended session keeps edits, someone else's session never gets them", async () => {
  const server = new FakeServer();
  const d = await device(server);
  d.store.createRoot("list", { name: "Food" });
  server.before = () => {
    throw new HttpError(401, "not signed in");
  };
  await d.sync();
  assert.equal(d.syncer.status, "signedOut");
  assert.equal(d.store.unsyncedCount, 1);

  let wrongUser = 0;
  d.syncer.onWrongUser = () => wrongUser++;
  server.before = () => {
    throw new HttpError(409, "signed in as someone else");
  };
  await d.sync();
  assert.equal(wrongUser, 1);
  assert.equal(d.store.unsyncedCount, 1);
});

test("the server's time corrects the device's clock", async () => {
  const server = new FakeServer();
  server.now = () => Date.now() - 3_600_000;
  const d = await device(server);
  await d.sync();
  d.store.createRoot("list", { name: "Food" });
  await d.store.reload();
  const ms = parseInt(d.store.pending()[0]!.stamp.slice(0, 12), 16);
  assert.ok(Math.abs(ms - server.now()) < 5_000);
});

test("tabs follow each other through the database", async () => {
  const user = `user-${++users}`;
  const storage = await Storage.open(user);
  let changes = 0;
  const one = await Store.open(user, storage, { postMessage: () => changes++ });
  const two = await Store.open(user, await Storage.open(user));
  const list = one.createRoot("list", { name: "Food" });
  await one.reload();
  assert.equal(changes, 1);
  two.createRoot("list", { name: "Tools" }); // not saved yet when the reload starts
  await two.reload();
  assert.equal(two.get("list", list)?.name, "Food");
  assert.equal(two.all("list").length, 2);
});
