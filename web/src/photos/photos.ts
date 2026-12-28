import type { Store } from "../sync/store.ts";
import { HttpError } from "../sync/syncer.ts";
import type { PhotoImport, PhotoStorage } from "./storage.ts";

/** The parts of the server's API that photos need. */
export interface PhotoTransport {
  getPhoto(id: string): Promise<Blob>;
  putPhoto(id: string, photo: Blob): Promise<void>;
  importPhoto(url: string): Promise<Blob>;
}

/** Photos that aren't in use are kept a while, for undo and unsaved recipes. */
const KEEP_UNUSED = 24 * 60 * 60 * 1000;

/**
 * Recipe photos, for use without a connection.
 *
 * A recipe only holds the id of its photo, and syncs like everything else. The
 * photo itself is stored on the device first and uploaded when there's a
 * connection. Photos of all other recipes are downloaded ahead of time. As
 * photos never change, there's nothing to merge.
 */
export class Photos {
  private readonly store: Store;
  private readonly storage: PhotoStorage;
  private readonly transport: PhotoTransport;
  private readonly shrink: (photo: Blob) => Promise<Blob>;
  private readonly urls = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private running: Promise<void> | undefined;
  private wanted = false;
  /** Photos that still have to be fetched from the web or sent to the server. */
  waiting = 0;

  constructor(store: Store, storage: PhotoStorage, transport: PhotoTransport, shrink: (photo: Blob) => Promise<Blob> = shrinkPhoto) {
    this.store = store;
    this.storage = storage;
    this.transport = transport;
    this.shrink = shrink;
  }

  /** Called when a photo has arrived, or the number waiting changed. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stores a photo and returns the id to put in a recipe. Fails if it isn't an image. */
  async add(photo: Blob): Promise<string> {
    const id = await this.save(photo);
    void this.sync();
    return id;
  }

  /** Has photos from the web fetched for recipes, now or when there's a connection. */
  async import(imports: PhotoImport[]): Promise<void> {
    const some = imports.filter((i) => i.urls.length > 0);
    if (some.length === 0) return;
    await this.storage.addImports(some);
    void this.sync();
  }

  /** The photo itself, from the server if it isn't here yet. Undefined if neither works. */
  async read(id: string): Promise<Blob | undefined> {
    const photo = await this.storage.get(id);
    if (photo) return new Blob([photo.data], { type: photo.type });
    return this.transport.getPhoto(id).catch(() => undefined);
  }

  /** Adds photos that already have an id, all or none. They're sent with the next sync. */
  async restore(photos: { id: string; data: Blob }[]): Promise<void> {
    const here = new Set(await this.storage.ids());
    const added: string[] = [];
    try {
      for (const { id, data } of photos) {
        if (here.has(id)) continue;
        await this.storage.put({ id, type: data.type, data: await data.arrayBuffer(), waiting: 1, addedAt: Date.now() });
        added.push(id);
      }
    } catch (err) {
      await this.storage.remove(added);
      throw err;
    }
  }

  /** An address for an <img>, or undefined while the photo isn't on this device. */
  async url(id: string): Promise<string | undefined> {
    const photo = this.urls.has(id) ? undefined : await this.storage.get(id);
    // Someone else may have asked for it meanwhile.
    if (photo && !this.urls.has(id)) this.urls.set(id, URL.createObjectURL(new Blob([photo.data], { type: photo.type })));
    return this.urls.get(id);
  }

  /** Brings the device and the server up to date, as far as possible. */
  sync(): Promise<void> {
    this.wanted = true;
    this.running ??= this.run().finally(() => (this.running = undefined));
    return this.running;
  }

  private async run(): Promise<void> {
    while (this.wanted) {
      this.wanted = false;
      try {
        await this.count();
        await this.fetchImports();
        await this.upload();
        await this.download();
        await this.tidy();
      } catch (err) {
        // Offline, signed out or out of storage. The next sync tries again.
        if (!(err instanceof TypeError || err instanceof HttpError)) console.error("photos failed to sync", err);
      }
    }
  }

  private async fetchImports(): Promise<void> {
    for (const { recipe: id, urls } of await this.storage.imports()) {
      const wantsPhoto = () => {
        const recipe = this.store.get("recipe", id);
        return recipe && !recipe.photo && this.store.can("editor", recipe.scope) ? recipe : undefined;
      };
      for (const url of urls) {
        if (!wantsPhoto()) break;
        try {
          const photo = await this.save(await this.transport.importPhoto(url));
          const recipe = wantsPhoto(); // it took a while
          if (recipe) this.store.update(recipe, { photo });
        } catch (err) {
          if (!isFinal(err)) throw err;
        }
      }
      await this.storage.removeImport(id);
      await this.count();
    }
  }

  private async upload(): Promise<void> {
    for (const id of await this.storage.waiting()) {
      const photo = (await this.storage.get(id))!;
      try {
        await this.transport.putPhoto(id, new Blob([photo.data], { type: photo.type }));
      } catch (err) {
        if (!isFinal(err)) throw err;
        console.error("the server refused a photo", err);
      }
      await this.storage.put({ ...photo, waiting: 0 });
      await this.count();
    }
  }

  private async download(): Promise<void> {
    const here = new Set(await this.storage.ids());
    for (const id of this.used()) {
      if (here.has(id)) continue;
      try {
        const photo = await this.transport.getPhoto(id);
        await this.storage.put({ id, type: photo.type, data: await photo.arrayBuffer(), waiting: 0, addedAt: Date.now() });
        this.changed();
      } catch (err) {
        // Not there: the device that has it is still offline. The server says
        // so when it arrives.
        if (!isFinal(err)) throw err;
      }
    }
  }

  private async tidy(): Promise<void> {
    const used = this.used();
    const unused: string[] = [];
    for (const id of await this.storage.ids()) {
      if (used.has(id)) continue;
      const photo = await this.storage.get(id);
      if (photo && !photo.waiting && photo.addedAt < Date.now() - KEEP_UNUSED) unused.push(id);
    }
    if (unused.length > 0) await this.storage.remove(unused);
    for (const id of unused) {
      const url = this.urls.get(id);
      if (url) URL.revokeObjectURL(url);
      this.urls.delete(id);
    }
  }

  private used(): Set<string> {
    return new Set(this.store.all("recipe").map((r) => r.photo).filter(Boolean));
  }

  private async save(photo: Blob): Promise<string> {
    const small = await this.shrink(photo);
    const id: string = crypto.randomUUID();
    await this.storage.put({ id, type: small.type, data: await small.arrayBuffer(), waiting: 1, addedAt: Date.now() });
    return id;
  }

  private async count(): Promise<void> {
    const waiting = (await this.storage.imports()).length + (await this.storage.waiting()).length;
    if (waiting === this.waiting) return;
    this.waiting = waiting;
    this.changed();
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

/** Whether trying again would give the same answer. */
function isFinal(err: unknown): boolean {
  if (err instanceof HttpError) return err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status);
  return err instanceof NotAPhoto;
}

export class NotAPhoto extends Error {}

const MAX_SIDE = 1200;

/** Reads an image that a pasted page brought along, at a blob: or data: address. */
export async function toBlob(address: string): Promise<Blob> {
  // Not with fetch, which the content security policy keeps to the server.
  const image = new Image();
  image.src = address;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new NotAPhoto("the image couldn't be read")))));
}

/** Makes a photo small enough to keep hundreds of them on a phone. */
async function shrinkPhoto(photo: Blob): Promise<Blob> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(photo);
  } catch {
    throw new NotAPhoto("this isn't an image the browser can read");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white"; // for transparent images, as JPEG has no transparency
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((small) => (small ? resolve(small) : reject(new NotAPhoto("the image couldn't be converted"))), "image/jpeg", 0.8),
  );
}
