import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function add(page: Page, line: string) {
  await page.getByLabel("Add an item").fill(line);
  await page.getByLabel("Add an item").press("Enter");
}

async function pair(browser: Browser) {
  const name = unique("Shopper");
  const a = await signIn(browser, name);
  await a.getByRole("button", { name: "New list" }).first().click();
  await a.getByLabel("Name").fill("Groceries");
  await a.getByRole("button", { name: "Create list" }).click();
  await add(a, "500 g potatis");
  await expect(a.getByText("500 g")).toBeVisible();
  await synced(a);
  const b = await signIn(browser, name, new URL(a.url()).pathname);
  await expect(b.getByText("500 g")).toBeVisible();
  return { a, b };
}

test("Add a copy preserves newer household and personal rules", async ({ browser }) => {
  const a = await signIn(browser, unique("Cook"));
  await a.goto("/households");
  await a.getByRole("button", { name: "New household" }).click();
  await a.getByLabel("Name").fill("Home");
  await a.getByRole("button", { name: "Create household" }).click();
  await expect(a.getByRole("button", { name: "Invite someone" })).toBeVisible();
  const rules = a.getByRole("list", { name: "Skipped and replaced ingredients" }).getByRole("listitem");
  async function rule(ingredient: string, place: string) {
    await a.getByRole("button", { name: "Add", exact: true }).click();
    await a.getByLabel("Ingredient", { exact: true }).fill(ingredient);
    await a.getByLabel("Goes for").selectOption(place);
    await a.getByRole("button", { name: "Save", exact: true }).click();
    await expect(rules.filter({ hasText: ingredient })).toHaveCount(1);
    await synced(a);
  }
  await a.goto("/account/ingredients");
  await rule("dill", "Only me");
  await rule("koriander", "Everyone in Home");
  await a.goto("/account/move");
  const download = a.waitForEvent("download");
  await a.getByRole("button", { name: "Export", exact: true }).click();
  const file = await (await download).path();
  await a.goto("/account/ingredients");
  await rule("parsley", "Only me");
  await rule("milk", "Everyone in Home");
  await expect(rules).toHaveCount(4);
  await a.goto("/account/move");
  await a.getByLabel("A file from Butterbean").setInputFiles(file);
  await a.getByRole("button", { name: "Add a copy" }).click();
  await a.getByRole("button", { name: "Import", exact: true }).click();
  await expect(a.getByText("Up to date")).toBeVisible();
  await synced(a);
  await a.goto("/account/ingredients");
  await expect(rules.filter({ hasText: "dill" })).toHaveCount(1);
  await expect(rules).toHaveCount(4);
  for (const name of ["koriander", "parsley", "milk"]) await expect(rules.filter({ hasText: name })).toHaveCount(1);
});

test("Replace requires fresh confirmation when a second device adds an item", async ({ browser }) => {
  const { a, b } = await pair(browser);
  await a.goto("/account/move");
  const download = a.waitForEvent("download");
  await a.getByRole("button", { name: "Export", exact: true }).click();
  await a.getByLabel("A file from Butterbean").setInputFiles(await (await download).path());
  await a.getByRole("button", { name: "Check and replace" }).click();
  const dialog = a.getByRole("dialog");
  await expect(dialog).toContainText("nothing is deleted");
  const arrived = a.waitForResponse(async (r) => r.url().endsWith("/api/sync") && (await r.text()).includes("Milk"));
  await add(b, "Milk");
  await expect(b.getByText("Milk")).toBeVisible();
  await synced(b);
  await arrived;
  await dialog.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Things changed");
  await expect(dialog.getByRole("list", { name: "What will be deleted" })).toContainText("Milk");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await b.reload();
  await expect(b.getByText("500 g")).toBeVisible();
  await expect(b.getByText("Milk")).toBeVisible();
});

test("Saving only a note leaves a live quantity change intact", async ({ browser }) => {
  const { a, b } = await pair(browser);
  await a.getByRole("button", { name: /Edit potatis/i }).press("Enter");
  await a.getByLabel("Note", { exact: true }).fill("organic");
  await add(b, "300 g potatis");
  await expect(a.getByText("800 g", { exact: true })).toBeAttached();
  await a.getByRole("button", { name: "Save", exact: true }).click();
  await expect(b.getByText("organic")).toBeVisible();
  await expect(b.getByText("800 g")).toBeVisible();
});

test("Two different devices adding 300 g each contribute 600 g", async ({ browser }) => {
  const { a, b } = await pair(browser);
  for (const page of [a, b]) await page.context().setOffline(true);
  for (const page of [a, b]) {
    await add(page, "300 g potatis");
    await expect(page.getByText("800 g")).toBeVisible();
    await synced(page, 1);
  }
  for (const page of [b, a]) {
    await page.context().setOffline(false);
    await synced(page);
  }
  await b.reload();
  await expect(b.getByText("potatis", { exact: true })).toBeVisible();
  for (const page of [a, b]) await expect(page.getByText("1100 g")).toBeVisible();
});

test("A changed ingredient can replace what was originally added", async ({ browser }) => {
  const { a, b } = await pair(browser);
  await a.goto("/recipes/new");
  await a.getByRole("button", { name: "New recipe book" }).click();
  await a.getByRole("button", { name: "Create book" }).click();
  await a.getByLabel("Name").fill("Snack");
  await a.getByLabel(/^Ingredients/).fill("1 egg");
  await a.getByRole("button", { name: "Save recipe" }).click();
  const shop = () => a.getByRole("button", { name: "Add to a shopping list" }).click();
  await shop();
  await a.getByRole("button", { name: "Add 1 ingredient", exact: true }).click();
  await expect(b.getByRole("checkbox", { name: /egg/ })).toBeVisible();
  await a.getByRole("link", { name: "Edit" }).click();
  await a.getByLabel(/^Ingredients/).fill("2 apples");
  await a.getByRole("button", { name: "Save", exact: true }).click();
  await shop();
  await expect(a.getByRole("checkbox", { name: "2 apples" })).toBeVisible();
  await expect(a.getByRole("checkbox", { name: "2 apples" })).toBeChecked();
  const earlier = a.getByRole("list", { name: "Added earlier" });
  await expect(earlier.getByRole("checkbox", { name: /egg/ })).toBeChecked();
  await expect(a.getByRole("button", { name: "Add 1 ingredient", exact: true })).toBeEnabled();
  await earlier.getByText("1 egg", { exact: true }).click();
  await a.getByRole("button", { name: "Add 1, remove 1", exact: true }).click();
  await expect(b.getByRole("checkbox", { name: /apples/ })).toBeVisible();
  await expect(b.getByRole("checkbox", { name: /egg/ })).toHaveCount(0);
});

test("Replacement preview discloses deletion of a custom category", async ({ browser }) => {
  const { a } = await pair(browser);
  const list = a.url();
  await a.goto("/account/move");
  const download = a.waitForEvent("download");
  await a.getByRole("button", { name: "Export", exact: true }).click();
  const file = await (await download).path();
  async function categories() {
    await a.goto(list);
    await a.getByRole("link", { name: "Sharing and settings" }).click();
    await a.getByRole("link", { name: "Categories" }).click();
  }
  await categories();
  await a.getByLabel("Add a category").fill("Garden");
  await a.keyboard.press("Enter");
  await expect(a.getByRole("listitem").last()).toContainText("Garden");
  await synced(a);
  await a.goto("/account/move");
  await a.getByLabel("A file from Butterbean").setInputFiles(file);
  await a.getByRole("button", { name: "Check and replace" }).click();
  const dialog = a.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText("nothing is deleted");
  await expect(dialog.getByRole("list", { name: "What will be deleted" })).toContainText("1 categoryGarden");
  await dialog.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(a.getByText("Up to date")).toBeVisible();
  await categories();
  await expect(a.getByLabel("Add a category")).toBeVisible();
  await expect(a.getByRole("listitem").filter({ hasText: "Garden" })).toHaveCount(0);
});
