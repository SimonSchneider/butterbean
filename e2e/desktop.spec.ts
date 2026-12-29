import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });

async function newBook(page: Page, name: string): Promise<void> {
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

async function newRecipe(page: Page, title: string): Promise<void> {
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill(title);
  await page.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion > chopped");
  await page.getByLabel(/^Steps/).fill("Chop the onion.\nBoil the beans for 10 minutes.");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await synced(page);
}

test("the sidebar leads to every book and list", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  const side = page.getByRole("navigation", { name: "Main" });
  await newBook(page, "Weekdays");
  await synced(page);
  await newRecipe(page, "Stew");
  await side.getByRole("link", { name: "Lists" }).click();
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await page.getByLabel("Add an item").fill("milk");
  await page.keyboard.press("Enter");
  await expect(side.getByRole("link", { name: "Groceries 1" })).toHaveAttribute("aria-current", "page");

  await side.getByRole("link", { name: "Weekdays 1" }).click();
  await page.getByRole("list", { name: "Recipes" }).getByRole("link", { name: "Stew" }).click();
  await expect(side.getByRole("link", { name: "Weekdays 1" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Steps" })).toBeInViewport();
  await page.getByRole("link", { name: "Cook" }).click();
  await expect(side).toBeHidden();
  await expect(page.getByRole("list", { name: "Ingredients" }).getByRole("checkbox")).toHaveCount(2);
  await page.getByRole("button", { name: "Prep" }).click();
  await expect(page.getByRole("list", { name: "To prepare" }).getByRole("listitem")).toHaveText([/onion\s*chopped/]);
  await page.getByRole("button", { name: /^Start a timer/ }).click();
  const boil = page.getByRole("listitem").filter({ hasText: "Boil the beans" });
  await expect(boil.getByRole("group", { name: "Timer of step 2" })).toBeInViewport();
  // With its step scrolled out of sight, the timer is at the bottom.
  const away = page.getByRole("list", { name: "Timers" });
  await expect(away).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 190 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(away).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(away).toBeHidden();
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();

  // A narrow window gets the layout for phones.
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(side).toBeHidden();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("link", { name: "Households" })).toBeVisible();
});

test("meals are dragged between the queue and the days", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.clock.setFixedTime(new Date(2026, 11, 23, 12));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await newBook(page, "Weekdays");
  await synced(page);
  await newRecipe(page, "Stew");
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("button", { name: "Add recipes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stew" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  const queue = page.getByRole("list", { name: "Queue" }).getByRole("listitem");
  await expect(queue).toHaveCount(1);
  await page.context().setOffline(true);

  const thursday = page.getByRole("region", { name: "Thursday 24 December" });
  const friday = page.getByRole("region", { name: "Friday 25 December" });
  await queue.dragTo(thursday);
  await expect(thursday.getByRole("listitem")).toHaveText([/^Stew/]);
  await expect(queue).toHaveCount(0);
  await thursday.getByRole("listitem").dragTo(friday);
  await expect(friday.getByRole("listitem")).toHaveText([/^Stew/]);
  await expect(thursday.getByRole("listitem")).toHaveCount(0);
  await friday.getByRole("listitem").dragTo(page.getByRole("region", { name: "Queue" }));
  await expect(queue).toHaveCount(1);
  await expect(friday.getByRole("listitem")).toHaveCount(0);

  // Planning for another week offers to show that week.
  await page.getByRole("button", { name: "Plan Stew" }).click();
  await page.getByLabel("Another day").fill("2026-12-30");
  await page.getByRole("button", { name: "Choose" }).click();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("region", { name: "Wednesday 30 December" }).getByRole("listitem")).toHaveText([/^Stew/]);

  // The button to shop comes and goes with the meals, without moving the choice of week.
  const next = page.getByRole("button", { name: "Next week" });
  const shop = page.getByRole("button", { name: /^Shop for/ });
  await expect(shop).toBeVisible();
  const place = await next.boundingBox();
  await next.click();
  await expect(shop).toBeHidden();
  expect(await next.boundingBox()).toEqual(place);
  await page.getByRole("button", { name: "This week", exact: true }).click();
  await expect(thursday).toBeVisible();
  expect(await next.boundingBox()).toEqual(place);
});

test("a shopping list has columns, and edits next to it", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  for (const item of ["bananas", "carrots", "milk", "eggs"]) {
    await page.getByLabel("Add an item").fill(item);
    await page.keyboard.press("Enter");
  }
  const fruit = page.getByRole("list", { name: "Fruit & veg" });
  const dairy = page.getByRole("list", { name: "Dairy" });
  await expect(fruit.getByRole("listitem")).toHaveCount(2);
  await expect(dairy.getByRole("listitem")).toHaveCount(2);
  const [left, right] = [(await fruit.boundingBox())!, (await dairy.boundingBox())!];
  expect(right.x).toBeGreaterThan(left.x + left.width);
  expect(right.y).toBe(left.y);

  // To the other column.
  const from = (await fruit.getByText("carrots").boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 5, { steps: 3 });
  const to = (await page.getByRole("heading", { name: "Dairy" }).boundingBox())!;
  await page.mouse.move(to.x + 20, to.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect(dairy.getByRole("listitem")).toHaveCount(3);

  await page.getByRole("button", { name: "Edit milk" }).click();
  const panel = page.getByRole("complementary", { name: "milk" });
  await panel.getByLabel("Quantity").fill("2 l");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(panel).toBeHidden();
  await expect(dairy.getByText("2 l")).toBeVisible();
  await page.getByRole("button", { name: "Edit eggs" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary")).toBeHidden();
  await dairy.getByText("eggs").click();
  await expect(page.getByText("1 crossed off")).toBeVisible();
});

test("swiping shows the ingredients next to the card", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await newRecipe(page, "Stew");
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("link", { name: "Swipe" }).click();
  await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText([/beans.*to buy/, /onion.*to buy/]);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("That’s all for now")).toBeVisible();
  await page.getByRole("link", { name: "Queue · 1" }).click();
  await expect(page.getByRole("list", { name: "Queue" }).getByRole("listitem")).toHaveCount(1);
});
