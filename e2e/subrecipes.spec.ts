import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function write(page: Page, title: string, ingredients: string, steps: string, makes: string): Promise<void> {
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill(title);
  await page.getByLabel(/^Ingredients/).fill(ingredients);
  await page.getByLabel(/^Steps/).fill(steps);
  await page.getByLabel("Makes").fill(makes);
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await synced(page);
}

test("a pie uses the pastry from another recipe", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.goto("/recipes/new");
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByRole("button", { name: "Create book" }).click();
  await synced(page);
  await write(page, "Pajdeg", "3 dl vetemjöl\n125 g smör", "Nyp ihop mjöl och smör.", "1 sats");
  await write(page, "Spenatpaj", "Pajskal:\n2 dl grahamsmjöl\nFyllning:\n250 g spenat", "Gör skalet.\nFräs spenaten.", "4 portioner");

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Use another recipe in this one" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("listitem")).toHaveText([/Pajdeg/]); // not the pie itself
  await sheet.getByLabel("Find a recipe").fill("deg");
  await sheet.getByRole("button", { name: /Pajdeg/ }).click();
  // People take out what it replaces themselves.
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByLabel(/^Ingredients/)).toHaveValue("# Pajskal\n2 dl grahamsmjöl\n# Fyllning\n250 g spenat");
  await page.getByLabel(/^Ingredients/).fill("# Fyllning\n250 g spenat");
  await page.getByLabel(/^Steps/).fill("Fräs spenaten.");
  await page.getByRole("button", { name: "Save recipe" }).click();
  const lines = page.getByRole("region", { name: "Ingredients" }).getByRole("listitem");
  await expect(lines).toHaveText([/^Pajdeg\s*1 sats$/, "3 dl vetemjöl", "125 g smör", "Fyllning", "250 g spenat"]);
  await expect(page.getByRole("region", { name: "Steps" }).getByRole("listitem")).toHaveText(["Nyp ihop mjöl och smör.", "Fräs spenaten."]);

  await page.getByRole("button", { name: /^Pajdeg/ }).click();
  await sheet.getByRole("button", { name: "More" }).click();
  await expect(sheet.getByRole("status")).toHaveText("1.5 sats");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(lines.nth(1)).toHaveText("4 ½ dl vetemjöl");

  await page.getByRole("link", { name: "Cook" }).click();
  await page.getByRole("button", { name: "Start cooking" }).click();
  await expect(page.getByRole("region", { name: "Pajdeg" })).toContainText("4 ½ dl vetemjöl");
  await page.getByRole("link", { name: "Back" }).click();

  await page.getByRole("button", { name: /^Pajdeg/ }).click();
  await sheet.getByRole("button", { name: "Open the recipe" }).click();
  await expect(page.getByRole("heading", { name: "Pajdeg", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("button", { name: /^Pajdeg/ }).click();
  await sheet.getByRole("button", { name: "Remove" }).click();
  await expect(lines).toHaveText(["Fyllning", "250 g spenat"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lines).toHaveCount(5);
});
