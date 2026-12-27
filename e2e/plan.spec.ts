import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function newRecipe(page: Page, title: string): Promise<void> {
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill(title);
  await page.getByLabel("Makes").fill("4");
  await page.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await synced(page);
}

async function newBook(page: Page): Promise<void> {
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await synced(page);
}

test("meals are planned offline, from recipes and the queue", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  // A Wednesday, so that the days used below are in one week.
  await page.clock.setFixedTime(new Date(2026, 11, 23, 12));
  await newBook(page);
  await newRecipe(page, "Stew");
  await newRecipe(page, "Soup");
  await page.context().setOffline(true);

  // The first recipe planned starts a plan.
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "Plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("button", { name: /^Tomorrow/ }).click();
  await page.getByRole("button", { name: "Open" }).click();
  const thursday = page.getByRole("region", { name: "Thursday 24 December" });
  await expect(thursday.getByRole("listitem")).toHaveText(["Soup5 servings"]);

  await page.getByRole("link", { name: "Queue" }).click();
  await expect(page.getByText("Nothing in the queue")).toBeVisible();
  await page.getByRole("button", { name: "Add recipes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stew" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Stew" })).toBeHidden();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("link", { name: "Queue · 1" })).toBeVisible();

  await page.getByRole("link", { name: "Calendar" }).click();
  await thursday.getByRole("button", { name: "Add to" }).click();
  await page.getByLabel("Meal").selectOption("Lunch");
  await page.getByRole("list", { name: "From the queue" }).getByRole("button", { name: "Stew" }).click();
  await expect(thursday.getByRole("listitem")).toHaveText(["StewLunch", "Soup5 servings"]);
  await expect(page.getByRole("link", { name: "Queue", exact: true })).toBeVisible();

  const friday = page.getByRole("region", { name: "Friday 25 December" });
  await friday.getByRole("button", { name: "Add to" }).click();
  await page.getByLabel("What to eat").fill("Leftovers");
  await page.getByRole("button", { name: "Add “Leftovers”" }).click();
  await expect(friday.getByRole("listitem")).toHaveText(["Leftovers"]);

  // Move it to next week.
  await friday.getByRole("button", { name: "Leftovers" }).click();
  await page.getByLabel("Day", { exact: true }).fill("2026-12-28");
  await page.getByLabel("Note").fill("eat up");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(friday.getByRole("listitem")).toHaveCount(0);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByRole("region", { name: "Monday 28 December" }).getByRole("listitem")).toHaveText(["Leftoverseat up"]);
  await page.getByRole("button", { name: "This week", exact: true }).click();

  await thursday.getByRole("button", { name: "Stew" }).click();
  await page.getByRole("button", { name: "To the queue" }).click();
  await expect(page.getByRole("link", { name: "Queue · 1" })).toBeVisible();
  await thursday.getByRole("link", { name: "Soup" }).click();
  await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("status")).toHaveText("5 servings");

  await page.context().setOffline(false);
  await synced(page);
  await page.goto("/plan");
  await expect(thursday.getByRole("listitem")).toHaveText(["Soup5 servings"]);

  // Once the day is over, it counts as cooked.
  await page.clock.setFixedTime(new Date(2026, 11, 26, 12));
  await page.goto("/recipes");
  await page.getByRole("link", { name: "Soup" }).click();
  await expect(page.getByText("Last cooked 24 Dec")).toBeVisible();
});

test("a plan is shared, also with someone who can't see the recipes", async ({ browser }) => {
  const anna = await signIn(browser, unique("Anna"));
  await newBook(anna);
  await newRecipe(anna, "Stew");
  await anna.getByRole("button", { name: "Plan" }).click();
  await anna.getByRole("button", { name: "Create plan" }).click();
  await anna.getByRole("button", { name: /^Today/ }).click();
  await anna.getByRole("button", { name: "Open" }).click();
  await anna.getByRole("button", { name: "Plans and sharing" }).click();
  await anna.getByRole("button", { name: "Share or change Meals" }).click();
  await anna.getByRole("button", { name: "Invite someone" }).click();
  const link = await anna.getByLabel("Invitation link").inputValue();

  const bert = await signIn(browser, unique("Bert"), link);
  await expect(bert.getByText("to the meal plan Meals")).toBeVisible();
  await bert.getByRole("button", { name: "Join Meals" }).click();
  await bert.getByRole("button", { name: "Stew" }).click();
  await expect(bert.getByText("in a book that isn’t shared with you")).toBeVisible();
  await bert.getByRole("button", { name: "To the queue" }).click();

  await anna.getByRole("link", { name: "Back" }).click();
  await expect(anna.getByRole("link", { name: "Queue · 1" })).toBeVisible();
  await anna.getByRole("link", { name: "Queue · 1" }).click();
  await expect(anna.getByRole("list", { name: "Queue" }).getByRole("link", { name: "Stew" })).toBeVisible();
});

test("a week's meals go on a shopping list once, and come off again", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.clock.setFixedTime(new Date(2026, 11, 23, 12));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "Groceries" })).toBeVisible();
  await synced(page);
  await newBook(page);
  await newRecipe(page, "Stew");
  await page.getByRole("button", { name: "Plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("button", { name: /^Today/ }).click();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "Plan" }).click();
  await page.getByRole("button", { name: /^Tomorrow/ }).click();
  await page.getByRole("button", { name: "Open" }).click();

  // Today's 4 servings without the onion, and tomorrow's 6 with it.
  await page.getByRole("button", { name: "Shop for this week" }).click();
  await page.getByRole("list", { name: "Stew, Today" }).getByText("1 onion").click();
  await page.getByRole("button", { name: "Add 3 ingredients" }).click();
  await expect(page.getByRole("region", { name: "Wednesday 23 December" }).getByRole("listitem")).toContainText("on a list");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("checkbox", { name: /beans/ })).toHaveAccessibleName(/5 dl/);
  await expect(page.getByRole("checkbox", { name: /onion/ })).toHaveAccessibleName(/1[.,]5/);

  await page.goto("/plan");
  await page.getByRole("button", { name: "Shop for this week" }).click();
  await expect(page.getByRole("button", { name: "Add 0 ingredients" })).toBeDisabled();
  const today = page.getByRole("list", { name: "Stew, Today" });
  await expect(today.getByRole("checkbox", { name: /beans/ })).toBeChecked();
  await expect(today.getByRole("checkbox", { name: /onion/ })).not.toBeChecked();

  // Tomorrow's come off, also offline, and today's stay.
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Remove all for Stew, Tomorrow" }).click();
  await page.getByRole("button", { name: "Remove 2 ingredients" }).click();
  await expect(page.getByRole("region", { name: "Thursday 24 December" }).getByRole("listitem")).not.toContainText("on a list");
  await expect(page.getByRole("region", { name: "Wednesday 23 December" }).getByRole("listitem")).toContainText("on a list");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("region", { name: "Thursday 24 December" }).getByRole("listitem")).toContainText("on a list");
  await page.getByRole("button", { name: "Shop for this week" }).click();
  await page.getByRole("button", { name: "Remove all for Stew, Tomorrow" }).click();
  await today.getByText("1 onion").click();
  await page.getByRole("button", { name: "Add 1, remove 2" }).click();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("checkbox", { name: /beans/ })).toHaveAccessibleName(/2 dl/);
  await expect(page.getByRole("checkbox", { name: /onion/ })).toHaveAccessibleName(/1(?![.,]5)/);
});

test("swiping sideways turns to another week", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.clock.setFixedTime(new Date(2026, 11, 23, 12));
  await newBook(page);
  await newRecipe(page, "Stew");
  await page.getByRole("button", { name: "Plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("button", { name: /^Today/ }).click();
  await page.getByRole("button", { name: "Open" }).click();
  const meal = page.getByRole("region", { name: "Wednesday 23 December" }).getByRole("link", { name: "Stew" });
  const box = (await meal.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  // Always starting on the meal, which must not open.
  const swipe = async (x: number, y = 0) => {
    const at = { x: box.x + 100, y: box.y + 20 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    for (let i = 1; i <= 8; i++) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x + (x * i) / 8, y: at.y + (y * i) / 8 }] });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await swipe(-120);
  await expect(page.getByRole("region", { name: "Monday 28 December" })).toBeVisible();
  await expect(page).toHaveURL(/day=2026-12-28$/);
  await swipe(120);
  await expect(meal).toBeVisible();
  await swipe(0, -120);
  await expect(meal).toBeVisible();
  await swipe(150);
  await expect(page.getByRole("region", { name: "Monday 14 December" })).toBeVisible();
  await page.getByRole("button", { name: "This week", exact: true }).click();
  await meal.click();
  await expect(page.getByRole("heading", { name: "Stew" })).toBeVisible();
});

test("the plan opens at the last opened week", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.clock.setFixedTime(new Date(2026, 11, 23, 12));
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  const thisWeek = page.getByRole("button", { name: "This week", exact: true });
  const monday = (date: string) => page.getByRole("region", { name: `Monday ${date}` });
  const reopen = async () => {
    await page.getByRole("link", { name: "Recipes" }).click();
    await page.getByRole("link", { name: "Plan", exact: true }).click();
  };
  await expect(thisWeek).toBeDisabled();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(monday("28 December")).toBeVisible();
  await reopen();
  await expect(monday("28 December")).toBeVisible();
  await page.goto("/plan");
  await expect(monday("28 December")).toBeVisible();

  // The address has no week in it now, and the button still works.
  await thisWeek.click();
  await expect(monday("21 December")).toBeVisible();
  await reopen();
  await expect(monday("21 December")).toBeVisible();

  // A week ahead isn't returned to once it's over.
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(monday("28 December")).toBeVisible();
  await page.clock.setFixedTime(new Date(2027, 0, 5, 12));
  await page.goto("/plan");
  await expect(monday("4 January")).toBeVisible();
});
