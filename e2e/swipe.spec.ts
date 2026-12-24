import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function newRecipe(page: Page, title: string): Promise<void> {
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill(title);
  await page.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await synced(page);
}

/** The recipe on top, once it's the only one that isn't behind another. */
async function topCard(page: Page): Promise<string> {
  const card = page.locator("article:not([inert])");
  await expect(card).toHaveCount(1);
  return (await card.getAttribute("aria-label"))!;
}

async function drag(page: Page, by: number): Promise<void> {
  const box = (await page.locator("article:not([inert])").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + 60];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by / 2, y, { steps: 4 });
  await page.mouse.move(x + by, y, { steps: 4 });
  await page.waitForTimeout(300); // so that it isn't a flick
  await page.mouse.up();
}

test("recipes are swiped into the queue offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await synced(page);
  for (const title of ["Stew", "Soup", "Tacos"]) await newRecipe(page, title);
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await synced(page);
  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Swipe" }).click();
  const queue = page.getByRole("banner").getByRole("link", { name: /^Queue/ });

  // A short drag is no answer, a long one is.
  const first = await topCard(page);
  await drag(page, 60);
  expect(await topCard(page)).toBe(first);
  await expect(queue).toHaveText("Queue");
  await drag(page, 200);
  await expect(queue).toHaveText("Queue · 1");
  const second = await topCard(page);
  expect(second).not.toBe(first);

  // Taking it back brings back the card.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(queue).toHaveText("Queue");
  expect(await topCard(page)).toBe(first);
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(queue).toHaveText("Queue · 1");

  // Looking closer and coming back keeps the place.
  expect(await topCard(page)).toBe(second);
  await expect(page.getByRole("article", { name: second }).getByRole("list", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["2 dl beans", "1 onion"]);
  await page.getByRole("article", { name: second }).getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveText(["2 dl beans", "1 onion"]);
  await page.getByRole("button", { name: "Open the recipe" }).click();
  await expect(page.getByRole("region", { name: "Ingredients" })).toBeVisible();
  await page.goBack();
  expect(await topCard(page)).toBe(second);

  await drag(page, -200);
  await expect(page.getByRole("article", { name: second })).toHaveCount(0);
  const third = await topCard(page);
  await page.keyboard.press("ArrowRight");
  await expect(queue).toHaveText("Queue · 2");
  await expect(page.getByText("That’s all for now")).toBeVisible();
  await page.getByRole("button", { name: "See the 1 recipe you passed on" }).click();
  expect(await topCard(page)).toBe(second);

  await page.context().setOffline(false);
  await synced(page);
  await page.getByRole("link", { name: /^Queue/ }).click();
  const queued = page.getByRole("list", { name: "Queue" });
  await expect(queued.getByRole("listitem")).toHaveCount(2);
  for (const title of [first, third]) await expect(queued.getByRole("link", { name: title })).toBeVisible();
});

test("recipes with ingredients on offer say so", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  // Made up, in the style of a real store.
  const offers = [{ id: "a", name: "Rödlök", deal: "10 kr/kg", price: 10, count: 1, unit: "kg", compare: 10, comparePer: "kg", regular: 20, to: "2099-01-01" }];
  await page.context().route("**/api/chains/hemkop/branches", (r) => r.fulfill({ json: [{ id: "2", name: "Hemköp Hamnen", place: "Malmö" }] }));
  await page.context().route("**/api/chains/hemkop/branches/2/offers", (r) => r.fulfill({ json: { offers, fetchedAt: 1, failing: false } }));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("link", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Show Hemköp’s offers" }).click();
  await expect(page.getByText("Offers are from Hemköp Hamnen, Malmö.")).toBeVisible();
  await synced(page);

  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await synced(page);
  // The rest of the cost is an ordinary price, so that the offer's part in it can be told.
  const prices = { "röda linser": { products: [{ name: "Röda linser", compare: 30, comparePer: "kg" }], fetchedAt: Date.now() } };
  await page.context().route("**/api/prices?**", (r) => r.fulfill({ json: prices }));
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill("Linssoppa");
  await page.getByLabel(/^Ingredients/).fill("3 dl linser\n1 rödlök");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("link", { name: "Swipe" }).click();
  await expect(page.getByRole("list", { name: "Why this one" })).toContainText("On offer: rödlök");
  const card = page.getByRole("article", { name: "Linssoppa" });
  await expect(card.getByRole("listitem").filter({ hasText: "1 rödlök" })).toContainText(/On offer, .* kr off/);
  await expect(card.locator(".facts")).toContainText(/Offers−\d+% .* kr in all/);
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveText(["3 dl linser", "1 rödlökHemköp · Rödlök · 10 kr/kg"]);
});
