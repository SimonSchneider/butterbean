import { randomUUID } from "node:crypto";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** A name nobody else in the shared database has. */
export function unique(name: string): string {
  return `${name}-${randomUUID().slice(0, 6)}`;
}

/** Signs in on a device of its own, or the given one. */
export async function signIn(on: Browser | BrowserContext, name: string, path = "/"): Promise<Page> {
  const context = "newContext" in on ? await on.newContext() : on;
  const page = await context.newPage();
  await page.goto(path);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  return page;
}

/**
 * Waits until the server has all edits, or until this many are stored on the
 * device. Reloading sooner, as no person could, loses the last edit.
 */
export async function synced(page: Page, waiting = 0): Promise<void> {
  await expect.poll(() => page.evaluate(countUnsynced)).toBe(waiting);
}

/** Reads the app's own database, as nothing on screen shows this online. */
async function countUnsynced(): Promise<number> {
  const { id } = JSON.parse(localStorage.getItem("butterbean.user")!);
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = fail)));
  const db = await wait(indexedDB.open(`butterbean-${id}`));
  const n = await wait(db.transaction("outbox").objectStore("outbox").count());
  db.close();
  return n;
}
