import { expect, test } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

test("a recipe is cooked offline, with its steps in any order", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.clock.install({ time: new Date(2026, 11, 23, 18) });
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill("Weekdays");
  await page.getByRole("button", { name: "Create book" }).click();
  await page.getByRole("link", { name: "Write a recipe" }).click();
  await page.getByLabel("Name").fill("Fish and mash");
  await page.getByLabel("Makes").fill("4");
  await page.getByLabel(/^Ingredients/).fill("1 kg potatoes\n400 g salmon\n1 dl milk");
  await page.getByLabel(/^Steps/).fill("# Mash\nBoil the potatoes for 20 minutes.\nMash them with the milk.\n# Fish\nBake the salmon for 15 minutes.");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await page.context().setOffline(true);

  // Twice as much, as it was on the recipe.
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Cook" }).click();
  const mash = page.getByRole("region", { name: "Mash" }).getByRole("listitem");
  const fish = page.getByRole("region", { name: "Fish" }).getByRole("listitem");
  await expect(mash).toHaveText([/Boil the potatoes.*2 kg potatoes/, /Mash them.*2 dl milk/]);
  await expect(fish).toHaveText([/800 g salmon/]);

  // Everything is taken out first, and then prepared.
  const potatoes = page.getByRole("checkbox", { name: "2 kg potatoes" });
  const salmon = page.getByRole("checkbox", { name: "800 g salmon" });
  await page.getByRole("list", { name: "Ingredients" }).getByText("potatoes").click();
  await expect(potatoes).toBeChecked({ indeterminate: true });
  await expect(page.getByText("1 of 3 taken out")).toBeVisible();
  await page.getByRole("list", { name: "Ingredients" }).getByText("salmon").click();
  await page.getByRole("list", { name: "Ingredients" }).getByText("milk").click();
  await page.getByRole("list", { name: "Ingredients" }).getByText("potatoes").click();
  await expect(potatoes).toBeChecked();
  await expect(page.getByText("Everything’s out, 1 of 3 prepared")).toBeVisible();

  // The last step first, while the first one's timer runs.
  await mash.getByRole("button", { name: "Start a timer for 20 minutes" }).click();
  await fish.getByRole("button", { name: "Start a timer for 15 minutes" }).click();
  await fish.getByText("Bake the salmon").click();
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await expect(fish.getByRole("checkbox")).toBeChecked();
  const timers = page.getByRole("list", { name: "Timers" }).getByRole("listitem");
  await expect(timers).toHaveCount(2);
  await page.clock.runFor(16 * 60_000);
  await expect(timers.first()).toContainText("Time’s up");
  await expect(timers.last()).toContainText(/[34]:\d\d/);
  await page.getByRole("button", { name: "Stop the timer of step 3" }).click();

  // It's all still there after looking at something else.
  await page.reload();
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await expect(timers).toHaveCount(1);
  await expect(potatoes).toBeHidden(); // the list is open only at the start
  await page.getByText("Ingredients", { exact: true }).click();
  await expect(potatoes).toBeChecked();
  await expect(salmon).toBeChecked({ indeterminate: true });
  // A third tap takes it back.
  await page.getByRole("list", { name: "Ingredients" }).getByText("potatoes").click();
  await expect(potatoes).not.toBeChecked();
  await expect(potatoes).not.toBeChecked({ indeterminate: true });
  await expect(page.getByText("2 of 3 taken out")).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: "Continue cooking" }).click();
  await fish.getByText("Bake the salmon").click();
  await expect(page.getByText("0 of 3", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "4 stars" }).click();
  await expect(page.getByText("in the calendar as cooked today")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("link", { name: "Cook", exact: true })).toBeVisible();
  await expect(page.getByText("On the menu today")).toBeVisible();
  await page.context().setOffline(false);
  await synced(page);
  await page.goto("/plan");
  await expect(page.getByRole("region", { name: "Wednesday 23 December" }).getByRole("listitem")).toContainText("8 servings");
});
