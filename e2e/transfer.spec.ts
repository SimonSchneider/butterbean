import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function writeRecipe(page: Page, title: string): Promise<void> {
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill(title);
  await page.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await synced(page);
}

test("an export replaces what it came from, for everyone in the household", async ({ browser }) => {
  const anna = await signIn(browser, unique("Anna"));
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Home");
  await anna.getByRole("button", { name: "Create household" }).click();
  await anna.getByRole("button", { name: "Invite someone" }).click();
  const link = await anna.getByLabel("Invitation link").inputValue();
  const bert = await signIn(browser, unique("Bert"), new URL(link).pathname);
  await bert.getByRole("button", { name: /^Join/ }).click();
  await expect(bert.getByRole("link", { name: /Home/ })).toBeVisible();

  await anna.goto("/recipes");
  await anna.getByRole("button", { name: "Add" }).click();
  await anna.getByRole("button", { name: "New recipe book" }).click();
  await anna.getByLabel("Name").fill("Weekdays");
  await anna.getByRole("button", { name: "Create book" }).click();
  await expect(anna.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await writeRecipe(anna, "Stew");
  await anna.goto("/account/move");
  const download = anna.waitForEvent("download");
  await anna.getByRole("button", { name: "Export", exact: true }).click();
  const file = await (await download).path();

  await writeRecipe(anna, "Soup");
  await bert.goto("/recipes");
  await bert.getByRole("link", { name: /Stew/ }).click();
  await bert.getByRole("button", { name: "4 stars" }).click();
  await bert.getByRole("link", { name: "Edit" }).click();
  await bert.getByLabel(/^Ingredients/).fill("2 dl lentils");
  await bert.getByRole("button", { name: "Save recipe" }).click();
  await synced(bert);

  await anna.goto("/account/move");
  await anna.getByLabel("A file from Butterbean").setInputFiles(file);
  await expect(anna.getByRole("list", { name: "What to import" }).getByRole("listitem")).toHaveText(["HomeHousehold · Replaces yours", "WeekdaysRecipe book · 1 recipe · Replaces yours"]);
  await anna.getByRole("button", { name: "Add a copy" }).click();
  await expect(anna.getByRole("button", { name: "Import", exact: true })).toBeVisible();
  await anna.getByRole("button", { name: "Replace it" }).click();
  await anna.getByRole("button", { name: "Check and replace" }).click();
  const dialog = anna.getByRole("dialog");
  await expect(dialog.getByRole("listitem")).toHaveText(["1 recipeSoup"]);
  await expect(dialog.getByText("1 recipe will change")).toBeVisible();
  if (process.env["SHOTS"]) await anna.screenshot({ path: `${process.env["SHOTS"]}/confirm.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await anna.getByRole("button", { name: "Check and replace" }).click();
  await dialog.getByRole("button", { name: "Replace" }).click();
  await expect(anna.getByText("Up to date")).toBeVisible();

  // Bert still sees the book, as it was, with the same rating.
  await expect(bert.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["2 dl beans", "1 onion"]);
  await expect(bert.getByRole("button", { name: "4 stars" })).toHaveAttribute("aria-pressed", "true");
  await bert.goto("/recipes");
  await expect(bert.getByRole("link", { name: /Stew/ })).toHaveCount(1);
  await expect(bert.getByRole("link", { name: /Soup/ })).toBeHidden();
});
