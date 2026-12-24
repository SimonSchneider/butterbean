import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NotAPhoto, Photos, type PhotoTransport } from "../src/photos/photos.ts";
import { PhotoStorage } from "../src/photos/storage.ts";
import { Storage } from "../src/sync/storage.ts";
import { Store } from "../src/sync/store.ts";
import { HttpError } from "../src/sync/syncer.ts";

/** The server's photos, and the web's. */
class FakeServer implements PhotoTransport {
  online = true;
  photos = new Map<string, Blob>();
  web = new Map<string, Blob>();
  requests: string[] = [];

  private request(what: string): void {
    if (!this.online) throw new TypeError("offline");
    this.requests.push(what);
  }
  async getPhoto(id: string) {
    this.request("get");
    const photo = this.photos.get(id);
    if (!photo) throw new HttpError(404, "not found");
    return photo;
  }
  async putPhoto(id: string, photo: Blob) {
    this.request("put");
    this.photos.set(id, photo);
  }
  async importPhoto(url: string) {
    this.request(url);
    const photo = this.web.get(url);
    if (!photo) throw new HttpError(422, "no photo");
    return photo;
  }
}

const photo = (text: string) => new Blob([text], { type: "image/jpeg" });
let users = 0;

async function device(server: FakeServer) {
  const user = `photo-user-${++users}`;
  const store = await Store.open(user, await Storage.open(user));
  const storage = await PhotoStorage.open(user);
  const shrink = async (p: Blob) => {
    if ((await p.text()) === "not a photo") throw new NotAPhoto();
    return p;
  };
  const open = () => new Photos(store, storage, server, shrink);
  const book = store.createRoot("book", { name: "Home" });
  const recipe = (fields: { photo?: string } = {}) => store.create("recipe", book, { title: "Stew", ...fields });
  const has = async (id: string) => (await storage.get(id)) !== undefined;
  return { store, storage, open, photos: open(), book, recipe, has };
}

test("a photo added offline shows at once, and is sent later", async () => {
  const server = new FakeServer();
  server.online = false;
  const { photos, recipe } = await device(server);
  const id = await photos.add(photo("stew"));
  recipe({ photo: id });
  await photos.sync();
  assert.equal(photos.waiting, 1);
  assert.match((await photos.url(id))!, /^blob:/);

  server.online = true;
  await photos.sync();
  assert.equal(await server.photos.get(id)!.text(), "stew");
  assert.equal(photos.waiting, 0);
  await photos.sync();
  assert.deepEqual(server.requests, ["put"]);
});

test("others' photos are downloaded ahead of time, as soon as they exist", async () => {
  const server = new FakeServer();
  const { photos, recipe } = await device(server);
  recipe({ photo: "late-photo" });
  await photos.sync();
  assert.equal(await photos.url("late-photo"), undefined);

  server.photos.set("late-photo", photo("late"));
  let told = 0;
  photos.subscribe(() => told++);
  await photos.sync();
  assert.equal(told, 1);
  server.online = false;
  assert.match((await photos.url("late-photo"))!, /^blob:/);
});

test("imports try each address, and survive a restart", async () => {
  const server = new FakeServer();
  server.online = false;
  server.web.set("https://a/ok.jpg", photo("ok")).set("https://a/broken.jpg", photo("not a photo"));
  const d = await device(server);
  const [first, second] = [d.recipe(), d.recipe()];
  await d.photos.import([
    { recipe: first, urls: ["https://a/missing.jpg", "https://a/broken.jpg", "https://a/ok.jpg", "https://a/extra.jpg"] },
    { recipe: second, urls: ["https://a/missing.jpg"] },
  ]);
  await d.photos.sync();
  assert.equal(d.photos.waiting, 2);

  server.online = true;
  const photos = d.open();
  await photos.sync();
  assert.equal(photos.waiting, 0);
  const id = d.store.get("recipe", first)!.photo;
  assert.equal(await server.photos.get(id)!.text(), "ok");
  assert.equal(d.store.get("recipe", second)!.photo, "");
  assert.ok(!server.requests.includes("https://a/extra.jpg"));
});

test("an import doesn't replace a photo that someone chose", async () => {
  const server = new FakeServer();
  server.web.set("https://a/ok.jpg", photo("ok"));
  const { photos, recipe, store } = await device(server);
  const id = recipe({ photo: "chosen-photo" });
  await photos.import([{ recipe: id, urls: ["https://a/ok.jpg"] }]);
  await photos.sync();
  assert.equal(store.get("recipe", id)!.photo, "chosen-photo");
  assert.equal(photos.waiting, 0);
});

test("unused photos leave the device after a while", async () => {
  const server = new FakeServer();
  const { photos, storage, recipe, has } = await device(server);
  const old = { type: "image/jpeg", data: new ArrayBuffer(1), addedAt: Date.now() - 48 * 60 * 60 * 1000 };
  await storage.put({ ...old, id: "used", waiting: 0 });
  await storage.put({ ...old, id: "unused", waiting: 0 });
  await storage.put({ ...old, id: "recent", waiting: 0, addedAt: Date.now() });
  recipe({ photo: "used" });
  await photos.sync();
  assert.deepEqual([await has("used"), await has("unused"), await has("recent")], [true, false, true]);
});

test("what isn't a photo is refused", async () => {
  const { photos } = await device(new FakeServer());
  await assert.rejects(photos.add(photo("not a photo")), NotAPhoto);
  assert.equal(photos.waiting, 0);
});
