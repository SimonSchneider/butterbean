import { expect, test } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

test("ingredients are always skipped or replaced, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Food");
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
  await page.goto("/households");
  await page.getByRole("button", { name: "New household" }).click();
  await page.getByLabel("Name").fill("Home");
  await page.getByRole("button", { name: "Create household" }).click();
  await expect(page.getByRole("button", { name: "Invite someone" })).toBeVisible();
  await page.goto("/recipes/new");
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByRole("button", { name: "Create book" }).click();
  await page.getByLabel("Name").fill("Tacos");
  await page.getByLabel(/^Ingredients/).fill("400 g nötfärs\n2 röda chili\n1 dl koriander");
  await page.getByLabel("Makes").fill("4");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await expect(page.getByRole("heading", { name: "Tacos" })).toBeVisible();
  await page.context().setOffline(true);

  const line = page.getByRole("region", { name: "Ingredients" }).getByRole("listitem");
  await page.getByRole("button", { name: "1 dl koriander" }).click();
  await expect(page.getByLabel("Goes for")).toHaveValue(/./); // the household
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(line.nth(2)).toHaveText("1 dl korianderAlways skipped");

  await page.getByRole("button", { name: "2 röda chili" }).click();
  await page.getByRole("button", { name: "Always replace" }).click();
  await page.getByLabel("Ingredient", { exact: true }).fill("1 chil");
  await page.getByRole("group", { name: "Suggestions for ingredient" }).getByRole("button", { name: "1 chili", exact: true }).click();
  await expect(page.getByLabel("Ingredient", { exact: true })).toHaveValue("1 chili");
  await expect(page.getByRole("group", { name: "Suggestions for ingredient" })).toBeHidden();
  await page.getByLabel("Use instead").fill("1 tsk samb");
  await page.getByRole("button", { name: "1 tsk sambal oelek" }).click();
  await page.getByLabel("Goes for").selectOption("Only me");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(line.nth(1)).toHaveText("2 tsk sambal oelekInstead of 2 röda chili");

  // The list gets the replacement, and nothing that's skipped.
  await page.getByRole("button", { name: "Add to a shopping list" }).click();
  await expect(page.getByRole("checkbox", { name: /koriander/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Add 2 ingredients" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByText("sambal oelek")).toBeVisible();
  await expect(page.getByText("koriander")).toHaveCount(0);

  await page.context().setOffline(false);
  await synced(page);
  await page.goto("/account");
  await page.getByRole("link", { name: /Skipped and replaced/ }).click();
  const rules = page.getByRole("list", { name: "Skipped and replaced ingredients" }).getByRole("listitem");
  await expect(rules).toHaveText(["1 chili → 1 tsk sambal oelekOnly me", "Skip korianderEveryone in Home"]);
  await rules.nth(1).getByRole("button").click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(rules).toHaveCount(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rules).toHaveCount(2);
});

test("a household shares its rules, but not those of one person", async ({ browser }) => {
  const anna = await signIn(browser, unique("Anna"));
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Home");
  await anna.getByRole("button", { name: "Create household" }).click();
  const add = async (name: string, place: string) => {
    await anna.getByRole("button", { name: "Add" }).click();
    await anna.getByLabel("Ingredient", { exact: true }).fill(name);
    await anna.getByLabel("Goes for").selectOption(place);
    await anna.getByRole("button", { name: "Save", exact: true }).click();
  };
  await anna.getByRole("button", { name: "Invite someone" }).click();
  const link = await anna.getByLabel("Invitation link").inputValue();
  await synced(anna);
  await anna.goto("/account/ingredients");
  await add("dill", "Only me");
  await add("koriander", "Everyone in Home");
  await synced(anna);

  const ben = await signIn(browser, unique("Ben"), link);
  await ben.getByRole("button", { name: /^Join/ }).click();
  await ben.getByRole("link", { name: "Account" }).click();
  await ben.getByRole("link", { name: /Skipped and replaced/ }).click();
  await expect(ben.getByRole("list", { name: "Skipped and replaced ingredients" }).getByRole("listitem")).toHaveText(["Skip korianderEveryone in Home"]);
});

test("staples aren't bought for a recipe, unless ticked, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Food");
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
  await synced(page);
  await page.goto("/recipes/new");
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByRole("button", { name: "Create book" }).click();
  await page.getByLabel("Name").fill("Pancakes");
  await page.getByLabel(/^Ingredients/).fill("3 ägg\n5 dl vetemjöl\n1 msk socker\n6 dl mjölk\n1 msk rapsolja");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: "Pancakes" })).toBeVisible();
  await synced(page);
  await page.context().setOffline(true);

  await page.getByRole("button", { name: "1 msk rapsolja" }).click();
  await page.getByRole("button", { name: "Always at home" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Add to a shopping list" }).click();
  const have = page.getByRole("list", { name: "You have these" });
  await expect(have.getByRole("listitem")).toHaveText(["1 msk rapsolja"]);
  await expect(have.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Add 4 ingredients" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  // The recipe's line knows, and can take it back.
  await page.getByRole("button", { name: "1 msk rapsolja" }).click();
  await expect(page.getByRole("button", { name: "Always at home" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Not anymore" }).click();
  await page.context().setOffline(false);
  await synced(page);
  const recipe = page.url();

  await page.goto("/account");
  await page.getByRole("button", { name: /^What’s at home/ }).click();
  await page.getByRole("group", { name: "From your recipes" }).getByRole("button", { name: "socker" }).click();
  await page.getByRole("button", { name: "Add 2 staples" }).click();
  await expect(page.getByRole("list", { name: "Always at home" }).getByRole("listitem")).toHaveText(["rapsolja", "vetemjöl"]);
  await page.getByLabel("Add a staple").fill("sock");
  await page.getByRole("button", { name: "Add socker" }).click();
  await page.getByRole("button", { name: "Remove rapsolja" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await synced(page);

  await page.goto(recipe);
  await page.getByRole("button", { name: "Add to a shopping list" }).click();
  await expect(have.getByRole("listitem")).toHaveText(["5 dl vetemjöl", "1 msk socker"]);
  await have.getByText("5 dl vetemjöl").click(); // running out
  await page.getByRole("button", { name: "Add 4 ingredients" }).click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /vetemjöl/ })).toBeVisible();
  await expect(page.getByText("socker")).toHaveCount(0);
});
