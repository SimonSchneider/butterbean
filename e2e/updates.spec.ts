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
