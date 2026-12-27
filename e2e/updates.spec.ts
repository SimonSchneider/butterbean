import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { providerUrl } from "./playwright.config.ts";
import { signIn, synced, unique } from "./helpers.ts";

/** Passes everything on to the real server, but makes a version of the app out of it that says its number. */
async function releases(): Promise<{ url: string; server: Server; release: (n: number) => void }> {
  let version = 1;
  const server = createServer((req, res) => {
    const headers: IncomingHttpHeaders = { ...req.headers, host: new URL(providerUrl).host };
    if (headers.origin) headers.origin = providerUrl;
    const changed = req.url === "/" || req.url === "/sw.js";
    if (changed) for (const name of ["if-none-match", "if-modified-since", "accept-encoding", "range"]) delete headers[name];
    const onward = request(providerUrl + req.url, { method: req.method, headers }, async (got) => {
      if (!changed) return got.pipe(res.writeHead(got.statusCode!, got.headers));
      let text = "";
      for await (const chunk of got.setEncoding("utf8")) text += chunk;
      text = req.url === "/" ? text.replace("<html ", `<html data-version="${version}" `) : text.replace(/butterbean-(?=\w{16})/, `$&${version}-`);
      const { "content-length": _, ...rest } = got.headers;
      res.writeHead(got.statusCode!, rest).end(text);
    });
    onward.on("error", () => res.destroy());
    res.on("close", () => onward.destroy());
    req.pipe(onward);
  });
  await new Promise<void>((ready) => server.listen(0, "localhost", ready));
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, server, release: (n) => (version = n) };
}

test("a new version shows by itself, but not while someone is busy", async ({ browser }) => {
  const { url, server, release } = await releases();
  try {
    // Cookies don't mind the port, so this signs in there too.
    const page = await signIn(browser, unique("Anna"));
    await page.goto(url);
    await expect(page.getByRole("banner")).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    const shows = (n: number) => expect(page.locator("html")).toHaveAttribute("data-version", String(n));
    const fetched = () =>
      page.evaluate(async () => {
        const changed = new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }));
        await (await navigator.serviceWorker.ready).update();
        await changed;
      });
    await page.reload();
    await shows(1);

    // Opening the app once is enough.
    release(2);
    await page.reload();
    await shows(2);

    // What someone is typing stays, and what they save too.
    await page.getByRole("button", { name: "New list" }).click();
    await page.getByLabel("Name").fill("Groceries");
    release(3);
    await fetched();
    await page.waitForTimeout(1000);
    await shows(2);
    await expect(page.getByLabel("Name")).toHaveValue("Groceries");
    await page.getByRole("button", { name: "Create list" }).click();
    await shows(3);
    await expect(page.getByRole("heading", { name: "Groceries" })).toBeVisible();
    await synced(page);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a failed device write holds a new version until the user can retry", async ({ browser }) => {
  const { url, server, release } = await releases();
  try {
    const page = await signIn(browser, unique("Anna"));
    await page.goto(url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.getByRole("button", { name: "New list" }).click();
    await page.getByLabel("Name").fill("Groceries");
    // Make the first outbox write fail before IndexedDB has persisted it.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === "outbox") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Test quota exceeded", "QuotaExceededError");
        }
        return put.call(this, value, key);
      };
    });
    await page.getByRole("button", { name: "Create list" }).click();
    const warning = page.getByRole("alert").filter({ hasText: "Unsaved changes" });
    await expect(warning).toBeVisible();
    release(2);
    await page.evaluate(async () => {
      const changed = new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }));
      await (await navigator.serviceWorker.ready).update();
      await changed;
    });
    // Navigate again once the transient message has gone. This would usually reload.
    await expect(page.getByText(/Couldn’t save changes/)).toBeHidden({ timeout: 9000 });
    await page.getByRole("link", { name: "Back" }).click();
    await page.getByRole("link", { name: "Account" }).click();
    await page.waitForTimeout(800);
    await expect(page.locator("html")).toHaveAttribute("data-version", "1");
    await expect(warning).toBeVisible();
    await warning.getByRole("button", { name: "Retry" }).click();
    await expect(warning).toBeHidden();
    await expect(page.getByText("Up to date")).toBeVisible();
    await page.getByRole("link", { name: "Lists", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-version", "2");
    await expect(page.getByRole("link", { name: /Groceries/ })).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
