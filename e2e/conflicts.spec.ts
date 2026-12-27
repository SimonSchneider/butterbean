import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

/** Runs both without a connection, then connects one after the other. */
async function apart(first: Page, second: Page, edit: () => Promise<void>): Promise<void> {
  for (const page of [first, second]) await page.context().setOffline(true);
  await edit();
  for (const page of [second, first]) {
    await page.context().setOffline(false);
    await synced(page);
  }
}

test("two people edit a recipe offline, and both edits count", async ({ browser }) => {
  const name = unique("Anna");
  const phone = await signIn(browser, name);
  await phone.goto("/recipes");
  await phone.getByRole("button", { name: "Add" }).click();
  await phone.getByRole("button", { name: "New recipe book" }).click();
  await phone.getByLabel("Name").fill("Weekdays");
  await phone.getByRole("button", { name: "Create book" }).click();
  await phone.getByRole("link", { name: "Write a recipe" }).click();
  await phone.getByLabel("Name").fill("Pasta");
  await phone.getByLabel(/^Ingredients/).fill("400 g pasta\n2 dl grädde\n1 gul lök");
  await phone.getByLabel(/^Notes/).fill("Good.");
  await phone.getByRole("button", { name: "Save recipe" }).click();
  await expect(phone.getByRole("heading", { name: "Pasta" })).toBeVisible();
  await synced(phone);
  const tablet = await signIn(browser, name);
  await tablet.goto(new URL(phone.url()).pathname);
  await expect(tablet.getByRole("heading", { name: "Pasta" })).toBeVisible();

  const edit = async (page: Page, ingredients: string, notes: string) => {
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel(/^Ingredients/).fill(ingredients);
    await page.getByLabel(/^Notes/).fill(notes);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("region", { name: "Notes" })).toContainText(notes);
  };
  await apart(phone, tablet, async () => {
    await edit(phone, "500 g pasta\n3 dl grädde\n1 gul lök", "Good. Needs more salt.");
    await edit(tablet, "600 g pasta\n2 dl vispgrädde\n1 gul lök", "Good. The kids loved it.");
  });
  for (const page of [phone, tablet]) {
    await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["600 g pasta", "3 dl vispgrädde", "1 gul lök"]);
    await expect(page.getByRole("region", { name: "Notes" })).toContainText("Good. Needs more salt. The kids loved it.");
    await expect(page.getByRole("region", { name: "Other versions" })).toContainText("500 g pasta");
  }

  await phone.getByRole("button", { name: "Use this instead" }).click();
  for (const page of [phone, tablet]) {
    await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("listitem").first()).toHaveText("500 g pasta");
    await expect(page.getByRole("region", { name: "Other versions" })).toBeHidden();
  }
});

test("what two people add to a list offline adds up", async ({ browser }) => {
  const name = unique("Anna");
  const phone = await signIn(browser, name);
  await phone.getByRole("button", { name: "New list" }).first().click();
  await phone.getByLabel("Name").fill("Food");
  await phone.getByRole("button", { name: "Create list" }).click();
  const add = async (page: Page, text: string) => {
    await page.getByLabel("Add an item").fill(text);
    await page.getByLabel("Add an item").press("Enter");
  };
  await add(phone, "500 g potatis");
  await expect(phone.getByText("500 g")).toBeVisible();
  await synced(phone);
  const tablet = await signIn(browser, name, new URL(phone.url()).pathname);
  await expect(tablet.getByText("500 g")).toBeVisible();
  await apart(phone, tablet, async () => {
    await add(phone, "300 g potatis");
    await expect(phone.getByText("800 g")).toBeVisible();
    await add(tablet, "1000 g potatis");
    await expect(tablet.getByText("1500 g")).toBeVisible();
  });
  for (const page of [phone, tablet]) await expect(page.getByText("1800 g")).toBeVisible();
});
