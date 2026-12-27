import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge } from "../src/sync/merge.ts";
import type { Entity, Rejection, Scope, SyncRequest, SyncResponse } from "../src/sync/protocol.ts";
import { databaseName, result, Storage } from "../src/sync/storage.ts";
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
      merge(e, op);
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

test("trying again while offline doesn't show", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  server.after = () => {
    throw new TypeError("offline");
  };
  await d.syncer.request();
  await d.syncer.request();
  assert.deepEqual(d.statuses, ["offline"]); // or the notice would come and go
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

/** Lets what doesn't wait for a timer finish. */
async function settle() {
  for (let i = 0; i < 50; i++) await new Promise((done) => setImmediate(done));
}

test("many edits made offline don't make it wait longer once the connection is back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  const list = d.store.createRoot("list", { name: "Food" });
  server.before = () => {
    throw new TypeError("offline");
  };
  for (let i = 0; i < 8; i++) {
    d.store.create("listItem", list, { name: `Item ${i}` });
    await d.sync();
  }
  await d.syncer.reconnected(); // too soon for the network, as happens
  assert.equal(d.syncer.status, "offline");
  server.before = () => {};
  t.mock.timers.tick(2_500);
  await settle();
  assert.equal(d.store.unsyncedCount, 0);
});

test("without a connection it tries less and less often, until there is one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new FakeServer();
  const d = await device(server);
  server.before = () => {
    throw new TypeError("offline");
  };
  await d.syncer.request();
  for (let second = 0; second < 600; second++) {
    t.mock.timers.tick(1_000);
    await new Promise((done) => setImmediate(done));
  }
  const tries = server.requests.length;
  assert.ok(tries > 8 && tries < 22, `${tries} requests in ten minutes`);
  await d.syncer.reconnected();
  server.before = () => {};
  t.mock.timers.tick(2_500);
  await settle();
  assert.equal(d.syncer.status, "synced");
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

test("the view after an edit is the same as when it's built anew", async () => {
  const d = await device(new FakeServer());
  const { store } = d;
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const view = (of = store) => JSON.stringify([...of.all("list"), ...of.all("listItem")].sort((a, b) => (a.id < b.id ? -1 : 1)));
  const anew = async () => {
    const storage = await Storage.open(d.user);
    const built = view(await Store.open(d.user, storage));
    storage.close();
    return built;
  };
  let lists = [store.createRoot("list", { name: "First" })];
  let items: ReturnType<typeof store.all<"listItem">> = [];
  for (let i = 0; i < 300; i++) {
    const list = lists[random(lists.length)]!;
    const item = items[random(items.length || 1)]; // possibly deleted, or in a list that is
    const what = random(20);
    if (what === 0) lists.push(store.createRoot("list", { name: `List ${i}` }));
    else if (what === 1 && store.get("list", list)) store.remove(store.get("list", list)!);
    else if (what < 5 && item) store.remove(item);
    else if (what < 7 && item) store.restore(item);
    else if (what < 12 && item) store.batch(() => [1, 2].forEach((n) => store.update(item, { name: `Changed ${i} ${n}` })));
    else items.push({ ...store.all("listItem")[0]!, id: store.create("listItem", list, { name: `Item ${i}` }), scope: list, type: "listItem" });
    const quick = view();
    await store.reload();
    assert.equal(quick, await anew(), `after edit ${i}`);
    if (i % 7 > 0) continue;
    await d.syncer.request();
    assert.equal(view(), await anew(), `after the sync of edit ${i}`);
  }
  assert.ok(store.all("listItem").length > 10);
});

test("a device with data from before bundles keeps all of it", async () => {
  const user = `user-${++users}`;
  const list = "11111111-aaaa";
  const stamp = "01a2a72180700000-aaaaaaaa";
  const entity = (type: string, id: string, name: string) => ({ id, type, scope: list, fields: { name }, stamps: { name: stamp } });
  const req = indexedDB.open(databaseName(user), 1);
  req.onupgradeneeded = () => {
    const db = req.result;
    const entities = db.createObjectStore("entities", { keyPath: "id" });
    const scopes = db.createObjectStore("scopes", { keyPath: "id" });
    const outbox = db.createObjectStore("outbox", { keyPath: "stamp" });
    db.createObjectStore("meta").put(5, "clockOffset");
    entities.put(entity("list", list, "Food"));
    for (let i = 10; i < 60; i++) entities.put(entity("listItem", `item-0000-${i}`, `Item ${i}`));
    scopes.put({ id: list, type: "list", role: "owner", members: 1, households: [], cursor: 7 });
    outbox.put({ type: "listItem", id: "item-0000-10", scope: list, fields: { name: "Not sent" }, stamp: "01a2a72180710000-aaaaaaaa" });
  };
  (await result(req)).close();

  const store = await Store.open(user, await Storage.open(user));
  assert.equal(store.all("listItem").length, 50);
  assert.equal(store.get("listItem", "item-0000-10")?.name, "Not sent");
  assert.equal(store.get("list", list)?.name, "Food");
  assert.deepEqual([store.unsyncedCount, store.clock.offset, store.cursors()[list]], [1, 5, 7]);
});

test("a failed device write blocks reload until the edits are saved", async () => {
  const name = crypto.randomUUID();
  const storage = await Storage.open(name);
  const store = await Store.open(name, storage);
  const list = store.createRoot("list", { name: "Food" });
  await store.saved();
  const write = storage.addOps.bind(storage);
  const problem = new DOMException("Test quota exceeded", "QuotaExceededError");
  const errors: unknown[] = [];
  store.onSaveError = (e) => errors.push(e);
  storage.addOps = async () => { throw problem; };
  store.create("listItem", list, { name: "Milk" });
  await assert.rejects(store.saved(), problem);
  assert.deepEqual(errors, [problem]);
  assert.equal((await Store.open(name, await Storage.open(name))).all("listItem").length, 0);
  assert.equal(store.all("listItem").length, 1);
  assert.equal(store.pending().length, 1); // only the saved list
  await store.reload();
  await assert.rejects(store.saved(), problem);
  storage.addOps = write;
  await store.retrySave();
  await store.saved();
  assert.equal(store.pending().length, 2);
  assert.equal((await Store.open(name, await Storage.open(name))).all("listItem")[0]!.name, "Milk");
});
