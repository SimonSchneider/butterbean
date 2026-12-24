import { finished, result } from "../sync/storage.ts";

export interface StoredPhoto {
  id: string;
  type: string;
  data: ArrayBuffer;
  /** 1 while the server doesn't have it. A number, as indexes can't hold booleans. */
  waiting: 0 | 1;
  addedAt: number;
}

/** A photo to fetch from the web for a recipe that was imported on this device. */
export interface PhotoImport {
  recipe: string;
  /** Where it may be, the best first. */
  urls: string[];
}

function databaseName(userId: string): string {
  return `butterbean-${userId}-photos`;
}

/**
 * The photos on this device. They have a database of their own, so that they
 * can't get in the way of the one with people's edits.
 */
export class PhotoStorage {
  private readonly db: IDBDatabase;

  private constructor(db: IDBDatabase) {
    this.db = db;
    db.onversionchange = () => db.close();
  }

  static async open(userId: string): Promise<PhotoStorage> {
    const req = indexedDB.open(databaseName(userId), 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("photos", { keyPath: "id" }).createIndex("waiting", "waiting");
      req.result.createObjectStore("imports", { keyPath: "recipe" });
    };
    return new PhotoStorage(await result(req));
  }

  static async delete(userId: string): Promise<void> {
    await result(indexedDB.deleteDatabase(databaseName(userId)));
  }

  close(): void {
    this.db.close();
  }

  get(id: string): Promise<StoredPhoto | undefined> {
    return result(this.photos().get(id));
  }

  async ids(): Promise<string[]> {
    return (await result(this.photos().getAllKeys())) as string[];
  }

  async waiting(): Promise<string[]> {
    return (await result(this.photos().index("waiting").getAllKeys(1))) as string[];
  }

  put(photo: StoredPhoto): Promise<void> {
    return this.write("photos", (s) => s.put(photo));
  }

  remove(ids: string[]): Promise<void> {
    return this.write("photos", (s) => ids.forEach((id) => s.delete(id)));
  }

  imports(): Promise<PhotoImport[]> {
    return result(this.db.transaction("imports").objectStore("imports").getAll());
  }

  addImports(imports: PhotoImport[]): Promise<void> {
    return this.write("imports", (s) => imports.forEach((i) => s.put(i)));
  }

  removeImport(recipe: string): Promise<void> {
    return this.write("imports", (s) => s.delete(recipe));
  }

  private photos(): IDBObjectStore {
    return this.db.transaction("photos").objectStore("photos");
  }

  private async write(name: string, f: (store: IDBObjectStore) => void): Promise<void> {
    const tx = this.db.transaction(name, "readwrite");
    f(tx.objectStore(name));
    await finished(tx);
  }
}
