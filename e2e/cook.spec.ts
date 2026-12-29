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
  await page.getByLabel(/^Ingredients/).fill("# Mash\n1 kg potatoes > peeled\n1 dl milk\n# Fish\n400 g salmon");
  await page.getByLabel(/^Steps/).fill("# Mash\nBoil the potatoes for 20 minutes.\nMash them with the milk.\n# Fish\nBake the salmon for 15 minutes.");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await page.context().setOffline(true);

  // Twice as much, as it was on the recipe.
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("link", { name: "Cook" }).click();

  // First everything is taken out.
  const stages = page.getByRole("group", { name: "Stages" });
  const out = page.getByRole("list", { name: "Ingredients" });
  await expect(out.getByRole("listitem")).toHaveText(["Mash", "2 kg potatoes", "2 dl milk", "Fish", "800 g salmon"]);
  await out.getByText("potatoes").click();
  await out.getByText("salmon").click();
  await expect(page.getByLabel("2 of 3 taken out")).toBeVisible();
  // Then what needs it is prepared.
  await page.getByRole("button", { name: "Start preparing" }).click();
  const work = page.getByRole("list", { name: "To prepare" });
  await expect(work.getByRole("listitem")).toHaveText(["Mash", /2 kg potatoes\s*peeled/]);
  await expect(work.getByRole("checkbox")).not.toBeChecked();
  await work.getByText("potatoes").click();
  await expect(page.getByLabel("1 of 1 prepared")).toBeVisible();
  await page.getByRole("button", { name: "Start cooking" }).click();

  const mash = page.getByRole("region", { name: "Mash" }).getByRole("listitem");
  const fish = page.getByRole("region", { name: "Fish" }).getByRole("listitem");
  await expect(mash).toHaveText([/Boil the potatoes.*2 kg potatoes/, /Mash them.*2 dl milk/]);
  await expect(fish).toHaveText([/800 g salmon/]);

  // The last step first, while the first one's timer runs.
  await mash.getByRole("button", { name: "Start a timer for 20 minutes" }).click();
  await fish.getByRole("button", { name: "Start a timer for 15 minutes" }).click();
  await fish.getByText("Bake the salmon").click();
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await expect(fish.getByRole("checkbox")).toBeChecked();
  // Each counts down on its own step.
  const timer = (step: number) => page.getByRole("group", { name: `Timer of step ${step}` });
  await expect(mash.first().getByRole("group", { name: "Timer of step 1" })).toBeVisible();
  await expect(fish.getByRole("group", { name: "Timer of step 3" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Timers" })).toBeHidden();
  await page.clock.fastForward(16 * 60_000);
  await expect(timer(3)).toContainText("Time’s up");
  await expect(timer(1)).toContainText(/[34]:\d\d/);
  await page.getByRole("button", { name: "Stop the timer of step 3" }).click();
  await expect(timer(3)).toBeHidden();

  // It's all still there after looking at something else.
  await page.reload();
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  await expect(mash.first().getByRole("group", { name: "Timer of step 1" })).toBeVisible();
  // Away from its step, the timer is at the bottom.
  const away = page.getByRole("list", { name: "Timers" });
  await stages.getByRole("button", { name: "Gather" }).click();
  await expect(away.getByRole("listitem")).toContainText(["Step 1"]);
  await expect(away).toBeInViewport();
  await expect(out.getByRole("checkbox", { name: "potatoes" })).toBeChecked();
  await expect(out.getByRole("checkbox", { name: "milk" })).not.toBeChecked();
  await stages.getByRole("button", { name: "Cook" }).click();
  await expect(away).toBeHidden();
  await expect(timer(1)).toBeVisible();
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
