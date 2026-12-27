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
  await page.getByRole("article", { name: second }).getByRole("button", { name: "Ingredients" }).click();
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveText(["2 dl beans", "1 onion"]);
  await page.getByRole("button", { name: "Open the recipe" }).click();
  await expect(page.getByRole("region", { name: "Ingredients" })).toBeVisible();
  await page.goBack();
  expect(await topCard(page)).toBe(second);

  // An answer counts from the moment that the next card comes up.
  const third = ["Stew", "Soup", "Tacos"].find((t) => t !== first && t !== second)!;
  await page.evaluate(() => {
    const press = new MutationObserver(() => {
      press.disconnect();
      dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    press.observe(document.querySelector(".deck")!, { subtree: true, attributeFilter: ["inert"] });
  });
  await drag(page, -200);
  await expect(queue).toHaveText("Queue · 2");
  await expect(page.getByText("That’s all for now")).toBeVisible();
  const startOver = page.getByRole("banner").getByRole("button", { name: "Start over" });
  await page.locator(".deck").getByRole("button", { name: "Start over" }).click();
  expect(await topCard(page)).toBe(second);
  await expect(queue).toHaveText("Queue · 2");
  await expect(startOver).toBeDisabled();

  // Starting over can be taken back, and is possible at any time.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("That’s all for now")).toBeVisible();
  await startOver.click();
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
  await page.getByLabel(/^Ingredients/).fill("3 dl linser\n1 rödlök\npeppar");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("link", { name: "Swipe" }).click();
  await expect(page.getByText("On offer: rödlök")).toBeVisible();
  const card = page.getByRole("article", { name: "Linssoppa" });
  await expect(card).toContainText(/−\d+% with offers/);
  await page.getByRole("button", { name: "Ingredients" }).click();
  await expect(page.getByRole("dialog").getByRole("listitem")).toHaveText(["3 dl linser", "1 rödlökHemköp · Rödlök · 10 kr/kg", "peppar"]);
  // Names start at the same place, with an amount or without.
  const start = async (name: string) => (await page.getByRole("dialog").getByText(name, { exact: true }).boundingBox())!.x;
  expect(await start("peppar")).toBe(await start("linser"));
});

test("recipes are tagged while swiping, and tags left out", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await synced(page);
  for (const title of ["Cake", "Pie", "Stew"]) await newRecipe(page, title);
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await synced(page);
  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Swipe" }).click();

  // A new tag changes nothing about what's suggested.
  const first = await topCard(page);
  await page.locator("article:not([inert])").getByRole("button", { name: "Tags" }).click();
  await page.getByLabel("Search or add a tag").fill("Dessert");
  await page.keyboard.press("Enter");
  const tag = page.getByRole("dialog").getByRole("option", { name: "Dessert" });
  const dessert = page.getByRole("dialog").getByRole("button", { name: "Dessert" });
  await expect(tag).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Done" }).click();
  expect(await topCard(page)).toBe(first);

  await page.getByRole("button", { name: "What to leave out" }).click();
  await dessert.click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("article", { name: first })).toHaveCount(0);
  const from = page.getByLabel("Recipes from");
  await expect(from.locator("option").first()).toHaveText("All except Dessert");

  // From then on, the tag takes a recipe away. Changing one's mind brings it back.
  const second = await topCard(page);
  await page.locator("article:not([inert])").getByRole("button", { name: "Tags" }).click();
  await tag.click();
  await expect(page.getByText("this recipe won’t be suggested")).toBeVisible();
  await tag.click();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await topCard(page)).toBe(second);
  await page.locator("article:not([inert])").getByRole("button", { name: "Tags" }).click();
  await tag.click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByText("2 recipes left out because of a tag or book")).toBeVisible();

  // They're there when asked for, and the choice is kept.
  await from.selectOption("Dessert");
  await expect(page.getByRole("article")).toHaveCount(2);
  await page.context().setOffline(false);
  await synced(page);
  await page.reload();
  await expect(from.locator("option").first()).toHaveText("All except Dessert");
});

test("what's at home moves recipes up, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.goto("/recipes/new");
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByRole("button", { name: "Create book" }).click();
  const write = async (title: string, ingredients: string) => {
    await page.getByLabel("Name").fill(title);
    await page.getByLabel(/^Ingredients/).fill(ingredients);
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await synced(page);
    await page.goto("/recipes/new");
  };
  await write("Salad", "1 gurka");
  await write("Curry", "4 dl kokosmjölk\n1 lime");
  await write("Soup", "2 dl kokosmjölk\n1 lök\n1 purjolök");
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await synced(page);
  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Queue" }).click();
  await page.getByRole("button", { name: "Add recipes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Salad/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Curry/ }).click();
  await page.getByRole("button", { name: "Done" }).click();
  const queued = page.getByRole("list", { name: "Queue" }).getByRole("listitem");
  await expect(queued.first()).toContainText("Salad");

  await page.getByRole("button", { name: /^At home/ }).click();
  const suggested = page.getByRole("group", { name: "From your recipes" });
  await suggested.getByRole("button", { name: "Don’t suggest gurka" }).click();
  await expect(suggested.getByRole("button", { name: "Add gurka" })).toHaveCount(0);
  await page.getByLabel("Add something").fill("kokos");
  await page.getByRole("button", { name: "Add kokosmjölk" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(queued.first()).toContainText("Curry");
  await expect(queued.first()).toContainText("Uses kokosmjölk · 1 to buy");
  const more = page.getByRole("region", { name: "More that use what’s at home" });
  await expect(more.getByRole("listitem")).toHaveText(["SoupUses kokosmjölk · 2 to buy"]);

  await page.getByRole("link", { name: "Swipe" }).click();
  await page.getByLabel("Recipes from").selectOption("Uses what’s at home");
  expect(await topCard(page)).toBe("Soup");
  await expect(page.getByRole("article")).toContainText("Uses kokosmjölk · 2 to buy");
  await page.getByRole("link", { name: /^Queue/ }).click();
  await page.getByRole("button", { name: "Add Soup to the queue" }).click();
  await expect(queued).toHaveCount(3);
  await expect(more).toHaveCount(0);

  // Once it's gone, the longest waiting comes first again.
  await page.getByRole("button", { name: /^At home/ }).click();
  await page.getByRole("button", { name: "Remove kokosmjölk" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(queued.first()).toContainText("Salad");
  await page.context().setOffline(false);
  await synced(page);
});

test("unrated recipes are easy to find, and can be swiped through alone", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await synced(page);
  for (const title of ["Tacos", "Curry", "Bread"]) await newRecipe(page, title);
  for (const title of ["Bread", "Tacos"]) {
    await page.goto("/recipes");
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("button", { name: "4 stars" }).click();
    await synced(page);
  }
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await synced(page);
  await page.context().setOffline(true);

  await page.goto("/recipes");
  await page.getByLabel("Sort by").selectOption("Not rated yet");
  await expect(page.getByRole("list", { name: "Recipes", exact: true }).locator("strong")).toHaveText(["Curry", "Bread", "Tacos"]);

  await page.goto("/plan/swipe");
  await page.getByLabel("Recipes from").selectOption("Not rated yet");
  await expect(page.getByRole("article")).toHaveCount(1);
  expect(await topCard(page)).toBe("Curry");
  await expect(page.getByRole("article")).toContainText("Not rated yet");
  await page.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByRole("article")).toHaveCount(0);
});
