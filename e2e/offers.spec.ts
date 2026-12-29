import { expect, test } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

// What the server would have read from a store. Made up, in the style of one.
const branches = [
  { id: "1", name: "Hemköp Torget", place: "Lund" },
  { id: "2", name: "Hemköp Hamnen", place: "Malmö" },
];
const offers = [
  { id: "a", name: "Mellanmjölk", brand: "Gården", size: "1,5 l", deal: "2 för 25 kr", member: true, to: "2099-01-01" },
  { id: "b", name: "Rödlök", size: "Klass 1", deal: "10 kr/kg", compare: 10, comparePer: "kg", to: "2099-01-01" },
  { id: "c", name: "Mjölkchoklad", deal: "20 kr", to: "2020-01-01" },
];

test("offers have pictures, and a blank box without one", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  const pictures = "https://www.lidl.se/assets/";
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.context().route(`${pictures}milk.png`, (r) => r.fulfill({ contentType: "image/png", body: pixel }));
  await page.context().route(`${pictures}gone.png`, (r) => r.fulfill({ status: 404 }));
  const illustrated = [
    { ...offers[0], image: `${pictures}milk.png` },
    { ...offers[1], image: `${pictures}gone.png` },
    { id: "d", name: "Smör", deal: "45 kr", to: "2099-01-01" },
  ];
  await page.context().route("**/api/chains/hemkop/branches", (r) => r.fulfill({ json: branches }));
  await page.context().route("**/api/chains/hemkop/branches/2/offers", (r) => r.fulfill({ json: { offers: illustrated, fetchedAt: 1, failing: false } }));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("Mjölk");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("link", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Choose Hemköp store" }).click();
  await page.getByRole("button", { name: /Hamnen/ }).click();
  await page.getByRole("link", { name: "See this week’s offers" }).click();

  const offer = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect.poll(() => offer("Mellanmjölk").locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
  for (const name of ["Rödlök", "Smör"]) {
    await expect(offer(name).locator(".offer-picture.none")).toBeVisible();
    await expect(offer(name).locator("img")).toHaveCount(0);
  }
});

test("a store's offers show on the list, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.context().route("**/api/chains/hemkop/branches", (r) => r.fulfill({ json: branches }));
  await page.context().route("**/api/chains/hemkop/branches/2/offers", (r) => r.fulfill({ json: { offers, fetchedAt: 1, failing: false } }));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("Mjölk");
  await page.keyboard.press("Enter");

  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("link", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Choose Hemköp store" }).click();
  await page.getByLabel("Search stores").fill("malmö");
  await page.getByRole("button", { name: /Hamnen/ }).click();
  await expect(page.getByText("Offers are from Hemköp Hamnen, Malmö.")).toBeVisible();

  await page.getByRole("link", { name: "See this week’s offers" }).click();
  await expect(page.getByRole("list", { name: "On your list" })).toContainText("2 för 25 kr");
  await expect(page.getByText("Mjölkchoklad")).toBeHidden();
  await page.getByRole("button", { name: "Add Rödlök" }).click();
  await page.getByRole("link", { name: "Back" }).click();

  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "Mjölk" }).first()).toContainText("Hemköp2 för 25 kr");
  await page.getByRole("button", { name: "Hemköp, 1 to get" }).click();
  await expect(page.getByRole("list", { name: "Hemköp" }).getByRole("listitem")).toContainText("Rödlök");
  await expect(page.getByRole("list", { name: "Hemköp" }).getByRole("listitem")).toContainText("10 kr/kg");
});

test("what's added from a store's offers is only for that store", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  for (const chain of ["hemkop", "coop"]) {
    await page.context().route(`**/api/chains/${chain}/branches`, (r) => r.fulfill({ json: branches }));
    await page.context().route(`**/api/chains/${chain}/branches/2/offers`, (r) => r.fulfill({ json: { offers, fetchedAt: 1, failing: false } }));
  }
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("Mjölk");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Coop" }).click();
  await page.getByRole("link", { name: "Back" }).click();

  const item = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  const show = (shop: string) => page.getByRole("button", { name: shop, exact: true }).click();
  for (const shop of ["Hemköp", "Coop"]) {
    await show(shop);
    await page.getByRole("button", { name: `Choose which ${shop} to see its offers` }).click();
    await page.getByRole("button", { name: /Hamnen/ }).click();
    await expect(page.getByRole("link", { name: `Offers at ${shop}` })).toBeVisible();
  }

  await show("Hemköp");
  await page.getByRole("link", { name: "Offers at Hemköp" }).click();
  await page.getByRole("button", { name: "Add Rödlök" }).click();
  await expect(page.getByRole("button", { name: "Add Rödlök" })).toBeHidden();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(item("Rödlök")).toBeVisible();
  await show("Coop");
  await expect(item("Mjölk")).toBeVisible();
  await expect(item("Rödlök")).toBeHidden();

  // The other store's offer moves it there.
  await page.getByRole("link", { name: "Offers at Coop" }).click();
  await page.getByRole("button", { name: "Add Rödlök" }).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(item("Rödlök")).toBeVisible();
  await show("Hemköp");
  await expect(item("Mjölk")).toBeVisible();
  await expect(item("Rödlök")).toBeHidden();

  // Typing the name adds it for any store, next to the one that's for Coop.
  const field = page.getByLabel("Add an item");
  await field.fill("rödlök");
  await expect(page.getByRole("option")).toHaveCount(0); // that one is on the list
  await field.press("Enter");
  await expect(item("rödlök")).toBeVisible();
  await show("All");
  await expect(item("rödlök")).toHaveCount(1);
  await page.getByRole("button", { name: "Coop, 1 to get" }).click();
  await expect(item("rödlök")).toHaveCount(2);

  // Both can be chosen once they aren't on the list.
  await page.getByRole("button", { name: "Remove all items" }).click();
  await page.getByRole("button", { name: "Remove all", exact: true }).click();
  await field.fill("2 rödlök");
  await expect(page.getByRole("option")).toHaveText([/rödlök 2.*Any store/, /Rödlök 2.*Only Coop/]);
  await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await field.press("Enter");
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await expect(item("rödlök")).toContainText("2 offers"); // those of all stores
  await field.fill("rödlök");
  await page.getByRole("option", { name: "Only Coop" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await show("Hemköp");
  await expect(page.getByRole("checkbox")).toHaveCount(1);
});

test("an item that's needed can be bought on an offer, and the list says when that has ended", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  const milk = (deal: string, to = "2099-01-01") => ({ id: deal, name: "Mellanmjölk", size: "1,5 l", deal, member: true, to });
  await page.clock.setFixedTime("2026-12-28T12:00:00");
  for (const [chain, deals] of [["hemkop", [milk("2 för 25 kr", "2026-12-29")]], ["coop", [milk("14 kr")]]] as const) {
    await page.context().route(`**/api/chains/${chain}/branches`, (r) => r.fulfill({ json: branches.slice(0, 1) }));
    await page.context().route(`**/api/chains/${chain}/branches/1/offers`, (r) => r.fulfill({ json: { offers: deals, fetchedAt: 1, failing: false } }));
  }
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("Mjölk");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Coop" }).click();
  await page.getByRole("link", { name: "Back" }).click();
  const show = (shop: string) => page.getByRole("button", { name: shop, exact: true }).click();
  for (const shop of ["Hemköp", "Coop"]) {
    await show(shop);
    await page.getByRole("button", { name: `Show ${shop}’s offers` }).click();
    await expect(page.getByRole("link", { name: `Offers at ${shop}` })).toBeVisible();
  }

  const row = page.getByRole("listitem").filter({ hasText: "Mjölk" });
  await show("Hemköp");
  await expect(row).toContainText("2 för 25 kr");
  await expect(row).toContainText("members · also Coop");
  await show("All");
  await page.getByRole("button", { name: "Offers on Mjölk: 2 offers" }).click();
  const sheet = page.getByRole("dialog", { name: "Mjölk" });
  await expect(sheet.getByRole("listitem")).toHaveCount(2);
  await sheet.getByRole("button", { name: "Use the offer at Hemköp" }).click();
  await expect(page.getByText("Mjölk is now only for Hemköp")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Any store" })).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("2 offers");

  await page.getByRole("button", { name: "Offers on Mjölk" }).click();
  await sheet.getByRole("button", { name: "Use the offer at Hemköp" }).click();
  await page.getByRole("button", { name: "Hemköp, 1 to get" }).click();
  await expect(row).toContainText("2 för 25 kr");
  await synced(page);
  await page.reload();
  await expect(row).toContainText("members"); // still unfolded
  await page.getByRole("button", { name: "Offers on Mjölk" }).click();
  await expect(sheet).toContainText("You chose 2 för 25 kr on Mellanmjölk at Hemköp, until");
  await page.keyboard.press("Escape");
  await show("Coop");
  await expect(row).toBeHidden();
  await show("All");

  await page.clock.setFixedTime("2026-12-30T12:00:00");
  await page.reload();
  await expect(row).toContainText("Offer ended");
  await page.getByRole("button", { name: "Offers on Mjölk" }).click();
  await expect(sheet).toContainText("2 för 25 kr at Hemköp has ended.");
  await sheet.getByRole("button", { name: "Buy it at any store" }).click();
  await expect(page.getByRole("button", { name: /^Hemköp, / })).toBeHidden();
  await expect(row).toContainText("members · Coop");
});

test("the list itself asks which store it is", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.context().route("**/api/chains/hemkop/branches", (r) => r.fulfill({ json: branches }));
  await page.context().route("**/api/chains/hemkop/branches/2/offers", (r) => r.fulfill({ json: { offers, fetchedAt: 1, failing: false } }));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("Rödlök");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("link", { name: "Back" }).click();

  await page.getByRole("button", { name: "Hemköp", exact: true }).click();
  await page.getByRole("button", { name: "Choose which Hemköp to see its offers" }).click();
  await page.getByRole("button", { name: /Hamnen/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Rödlök" })).toContainText("10 kr/kg");
  await expect(page.getByRole("link", { name: "Offers at Hemköp" })).toBeVisible();

  await page.getByRole("link", { name: "Edit stores" }).click();
  await expect(page.getByRole("heading", { name: "Stores" })).toBeVisible();
});

test("a chain whose offers can't be read says nothing about them", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Lidl" }).click();
  await page.getByRole("link", { name: "Lidl" }).click();
  await expect(page.getByRole("heading", { name: "In the order you walk through it" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Offers" })).toBeHidden();
});
