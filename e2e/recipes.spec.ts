import { expect, test, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function newBook(page: Page, name: string): Promise<void> {
  await page.goto("/recipes");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Create book" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("a recipe can be written offline, scaled, rated, found and deleted", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await page.context().setOffline(true);
  await page.getByRole("link", { name: "Write a recipe" }).click();
  await page.getByLabel("Name").fill("Linsgryta");
  await page.getByLabel(/^Ingredients/).fill("2 dl röda linser\n1 gul lök, hackad\nTopping:\n1/2 dl yoghurt");
  await page.getByLabel(/^Steps/).fill("Hacka löken.\nKoka allt.");
  await page.getByLabel("Makes").fill("4 portioner");
  await page.getByLabel("Cooking, min").fill("25");
  await page.getByLabel(/^Tags/).fill("vegetariskt, vardag");
  await page.getByRole("button", { name: "Save recipe" }).click();

  const ingredients = page.getByRole("region", { name: "Ingredients" });
  await expect(ingredients.getByRole("listitem")).toHaveText(["2 dl röda linser", "1 gul lök, hackad", "Topping", "1/2 dl yoghurt"]);
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "More" }).click();
  await expect(ingredients.getByRole("status")).toHaveText("6 servings");
  await expect(ingredients.getByRole("listitem")).toHaveText(["3 dl röda linser", "1 ½ gul lök, hackad", "Topping", "¾ dl yoghurt"]);
  await ingredients.getByText(/^About 160 kcal per serving, [\d,]+ kcal in all$/).click();
  await expect(ingredients.getByText(/Swedish Food Agency/)).toBeVisible();
  await page.getByRole("button", { name: "4 stars" }).click();
  await expect(page.getByRole("button", { name: "4 stars" })).toHaveAttribute("aria-pressed", "true");

  await page.context().setOffline(false);
  await synced(page);
  await page.goto("/recipes");
  const recipe = page.getByRole("link", { name: /Linsgryta/ });
  await expect(recipe).toHaveAccessibleName("Linsgryta Rated 4 of 5 25 min · Weekdays");
  await page.getByLabel("Search recipes").fill("lök");
  await expect(recipe).toBeVisible();
  await page.getByLabel("Search recipes").fill("fisk");
  await expect(page.getByText("Nothing matches")).toBeVisible();
  await page.getByLabel("Search recipes").fill("");
  await page.getByRole("button", { name: "vegetariskt" }).click();
  await recipe.click();

  await page.getByRole("button", { name: "Delete recipe" }).click();
  await expect(page.getByText("No recipes yet")).toBeVisible(); // back where the recipe was opened
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(recipe).toBeVisible();
});

test("tags show how many recipes have them", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  const write = async (title: string, tags: string) => {
    await page.getByRole("link", { name: "Write a recipe" }).click();
    await page.getByLabel("Name").fill(title);
    await page.getByLabel(/^Tags/).fill(tags);
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await page.goBack();
  };
  await newBook(page, "Desserts");
  await write("Cake", "Quick");
  await newBook(page, "Weekdays");
  await write("Dal", "Quick, Vegetarian");
  await write("Stew", "Quick");

  const tags = page.getByRole("list", { name: "Tags" }).getByRole("button");
  await expect(tags).toHaveText(["Quick 2", "Vegetarian 1"]); // in this book
  await page.goto("/recipes");
  await expect(tags).toHaveText(["Quick 3", "Vegetarian 1"]);
  await expect(tags.first()).toHaveAccessibleName("Quick, 3 recipes");
  await tags.first().click();
  await expect(page.getByRole("list", { name: "Recipes" }).getByRole("listitem")).toHaveCount(3);
});

test("tags are searched, chosen and made while writing a recipe", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  const start = async (title: string) => {
    await page.goto("/recipes/new");
    await page.getByLabel("Name").fill(title);
  };
  const tags = page.getByLabel(/^Tags/);
  const options = page.getByRole("option");
  const chosen = page.getByRole("list", { name: "Chosen tags" }).getByRole("listitem");
  await start("Cake");
  await tags.fill("Dessert, Quick, Vegetarian");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: "Cake" })).toBeVisible();
  await synced(page);

  await start("Pie");
  await expect(options).toHaveText(["Dessert", "Quick", "Vegetarian"]);
  await options.getByText("Quick").click();
  await expect(options).toHaveText(["Dessert", "Vegetarian"]);
  await tags.pressSequentially("veg");
  await expect(options).toHaveText(["Vegetarian", "Add “veg”"]);
  await tags.press("Enter");
  await expect(chosen).toHaveText(["Quick", "Vegetarian"]);
  await tags.pressSequentially("veg");
  await tags.press("Enter");
  await tags.pressSequentially("des");
  await tags.press("ArrowDown");
  await tags.press("Enter");
  await expect(chosen).toHaveText(["Quick", "Vegetarian", "veg", "des"]);
  await tags.press("Backspace");
  await page.getByRole("button", { name: "Remove Quick" }).click();
  await expect(chosen).toHaveText(["Vegetarian", "veg"]);
  // What's written but not added is saved too, spelled as before.
  await tags.fill("dessert");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(chosen).toHaveText(["Dessert", "veg", "Vegetarian"]);
});

test("a first recipe needs no recipe book beforehand", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("link", { name: "Recipes" }).click();
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "Write a recipe" }).click();
  await page.getByRole("button", { name: "New recipe book" }).click();
  await page.getByRole("button", { name: "Create book" }).click();
  await page.getByLabel("Name").fill("Pea soup");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("heading", { name: "Pea soup" })).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("link", { name: /Pea soup/ })).toContainText("Recipes");
});

test("going back from a recipe returns to where it was opened", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await newBook(page, "Sundays");
  await synced(page);
  for (let i = 10; i < 26; i++) {
    await page.goto("/recipes/new");
    await page.getByLabel("Name").fill(`Stew ${i}`);
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByRole("heading", { name: `Stew ${i}` })).toBeVisible();
    await synced(page);
  }
  const back = page.getByRole("link", { name: "Back" });

  // The search and the place in the list are kept, also after an edit.
  await page.goto("/recipes");
  await page.getByLabel("Search recipes").fill("stew");
  await page.getByRole("link", { name: /Stew 25/ }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel(/^Ingredients/).fill("1 onion");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "1 onion" })).toBeVisible();
  await back.click();
  await expect(page.getByLabel("Search recipes")).toHaveValue("stew");
  await expect(page.getByRole("link", { name: /Stew 25/ })).toBeInViewport();

  // Moving it to another book doesn't leave the old one in the way.
  await page.getByRole("link", { name: /Stew 25/ }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Recipe book").selectOption("Weekdays");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("button", { name: "Delete recipe" })).toBeVisible();
  await back.click();
  await expect(page.getByLabel("Search recipes")).toHaveValue("stew");

  // From the plan, it leads back to the plan.
  await page.goto("/plan");
  await page.getByRole("button", { name: "Start a meal plan" }).click();
  await page.getByRole("button", { name: "Create plan" }).click();
  await page.getByRole("link", { name: "Swipe" }).click();
  await page.getByRole("button", { name: "Yes" }).click();
  await page.getByRole("link", { name: "Queue · 1" }).click();
  await page.getByRole("list", { name: "Queue" }).getByRole("link").click();
  await back.click();
  await expect(page).toHaveURL(/\/plan\/queue$/);

  // Opened by its address, it leads to its book.
  await page.getByRole("list", { name: "Queue" }).getByRole("link").click();
  await expect(page.getByRole("button", { name: "Delete recipe" })).toBeVisible();
  const fresh = await page.context().newPage();
  await fresh.goto(page.url());
  await fresh.getByRole("link", { name: "Back" }).click();
  await expect(fresh).toHaveURL(/\/books\//);
});

test("recipes are sorted the way someone chose last", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  for (const [name, minutes] of [["Apple pie", "50"], ["Bread", ""], ["Curry", "20"]] as const) {
    await page.goto("/recipes/new");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Cooking, min").fill(minutes);
    await page.getByRole("button", { name: "Save recipe" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await synced(page);
  }
  await page.goto("/recipes");
  const titles = page.getByRole("list", { name: "Recipes", exact: true }).locator("strong");
  await expect(titles).toHaveText(["Apple pie", "Bread", "Curry"]);
  await page.context().setOffline(true);
  await page.getByLabel("Sort by").selectOption("Quickest");
  await expect(titles).toHaveText(["Curry", "Apple pie", "Bread"]);
  await page.reload();
  await expect(titles).toHaveText(["Curry", "Apple pie", "Bread"]);

  // It goes for a single book too.
  await page.getByRole("list", { name: "Recipe books" }).getByRole("link", { name: "Weekdays" }).click();
  await expect(page.getByLabel("Sort by")).toHaveValue("time");
  await page.getByLabel("Sort by").selectOption("Newest");
  await expect(titles).toHaveText(["Curry", "Bread", "Apple pie"]);
});

test("ingredients go on a shopping list", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill("Groceries");
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name: "Groceries" })).toBeVisible();
  await synced(page);
  await newBook(page, "Weekdays");
  await page.getByRole("link", { name: "Write a recipe" }).click();
  await page.getByLabel("Name").fill("Soup");
  await page.getByLabel(/^Ingredients/).fill("3 dl röda linser\n1 gul lök, hackad\n2 morötter\n1 l vatten");
  await page.getByLabel("Makes").fill("1");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "Add to a shopping list" }).click();
  await expect(page.getByRole("checkbox", { name: "2 l vatten" })).not.toBeChecked();
  await page.getByRole("dialog").getByText("4 morötter").click();
  await page.getByRole("button", { name: "Add 2 ingredients" }).click();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: /röda linser/ })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /gul lök.*Soup/ })).toBeVisible();

  // Something that no recipe needs doesn't say anything.
  await page.getByLabel("Add an item").fill("Kaffe");
  await page.getByLabel("Add an item").press("Enter");
  await expect(page.getByRole("checkbox", { name: "Kaffe", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit gul lök" }).press("Enter");
  await page.getByRole("dialog").getByRole("link", { name: "Soup" }).click();
  await expect(page.getByRole("heading", { name: "Soup" })).toBeVisible();
});

test("a recipe is imported from a website", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await page.getByRole("link", { name: "From a website" }).click();
  // The server refuses to visit itself or its neighbours.
  await page.getByLabel("Web address of the recipe").fill("http://localhost/recipe");
  await page.getByRole("button", { name: "Get recipe" }).click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t open that page");

  await page.route("/api/import", (route) =>
    route.fulfill({
      json: {
        title: "Pannkakor",
        description: "Tunna och goda.",
        servings: "4 portioner",
        prepMinutes: 0,
        cookMinutes: 30,
        ingredients: ["3 ägg", "6 dl mjölk", "Till servering:", "sylt"],
        steps: [{ text: "Smet", heading: true }, { text: "Vispa.", heading: false }],
        tags: ["Middag"],
        nutrition: "Energy: 999 kcal\nFat: 7 g",
        sourceName: "Receptsajten",
        sourceUrl: "https://example.com/pannkakor",
        photoUrl: "",
      },
    }),
  );
  await page.getByRole("button", { name: "Get recipe" }).click();
  await expect(page.getByLabel(/^Ingredients/)).toHaveValue("3 ägg\n6 dl mjölk\n# Till servering\nsylt");
  await page.getByLabel(/^Ingredients/).fill("3 ägg\n6 dl mjölk\n3 dl mjöl");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("link", { name: "Receptsajten" })).toHaveAttribute("href", "https://example.com/pannkakor");
  await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["3 ägg", "6 dl mjölk", "3 dl mjöl"]);
  await expect(page.locator(".facts")).toContainText("30 min");

  // Our own estimate follows what's used, whatever the recipe states.
  const ingredients = page.getByRole("region", { name: "Ingredients" });
  await expect(ingredients.getByText(/^About 310 kcal per serving/)).toBeVisible();
  await page.getByRole("button", { name: "6 dl mjölk" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(ingredients.getByText(/^About 210 kcal per serving/)).toBeVisible();
  await expect(ingredients.getByText(/999 kcal/)).toBeHidden();
  await synced(page);
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel(/^Ingredients/).fill("2 dl gojibär");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(ingredients.getByText("According to the recipe: Energy: 999 kcal.")).toBeVisible();
  await synced(page);

  // Sharing the page to the app again, as Android does, notices the duplicate.
  await page.goto("/recipes/import?text=Pannkakor%20https%3A%2F%2Fexample.com%2Fpannkakor");
  await expect(page.getByText("You already have this recipe")).toBeVisible();
});

test("a shared recipe book is edited together", async ({ browser }) => {
  const [annaName, bertName] = [unique("Anna"), unique("Bert")];
  const anna = await signIn(browser, annaName);
  await newBook(anna, "Our food");
  await anna.getByRole("link", { name: "Sharing and settings" }).click();
  await expect(anna.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(anna.getByRole("link", { name: "Categories" })).toBeHidden(); // those are for lists
  await anna.getByRole("button", { name: "Invite someone" }).click();
  const link = await anna.getByLabel("Invitation link").inputValue();
  const bert = await signIn(browser, bertName, link);
  await expect(bert.getByText("to the recipe book Our food")).toBeVisible();
  await bert.getByRole("button", { name: "Join Our food" }).click();

  await bert.getByRole("link", { name: "Write a recipe" }).click();
  await bert.getByLabel("Name").fill("Pancakes");
  await bert.getByLabel(/^Ingredients/).fill("3 eggs\n6 dl milk\n3 dl flour");
  await bert.getByRole("button", { name: "Save recipe" }).click();
  await bert.getByRole("button", { name: "5 stars" }).click();

  await anna.goto("/recipes");
  await anna.getByRole("link", { name: /Pancakes/ }).click();
  await expect(anna.getByRole("region", { name: "Rating" }).getByText("from 1 person")).toBeVisible();

  // Both edit it at the same time, and both changes survive.
  await anna.getByRole("link", { name: "Edit" }).click();
  await bert.getByRole("link", { name: "Edit" }).click();
  await anna.getByLabel(/^Ingredients/).fill("4 eggs\n6 dl milk\n3 dl flour");
  await bert.getByLabel(/^Ingredients/).fill("3 eggs\n6 dl milk\n3 dl flour\nsalt");
  await anna.getByRole("button", { name: "Save recipe" }).click();
  await expect(anna.getByRole("region", { name: "Ingredients" })).toBeVisible();
  await bert.getByRole("button", { name: "Save recipe" }).click();
  for (const page of [anna, bert]) {
    await expect(page.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["4 eggs", "6 dl milk", "3 dl flour", "salt"]);
  }

  // Anna moves it to a book of her own, where Bert can't see it.
  await newBook(anna, "Secret");
  await synced(anna);
  await anna.goto("/recipes");
  await anna.getByRole("link", { name: /Pancakes/ }).click();
  await anna.getByRole("link", { name: "Edit" }).click();
  await anna.getByLabel("Recipe book").selectOption("Secret");
  await anna.getByRole("button", { name: "Save recipe" }).click();
  await expect(anna.getByRole("region", { name: "Rating" }).getByText("from 1 person")).toBeVisible();
  await expect(bert.getByText("was deleted, or isn’t shared with you")).toBeVisible();
});

const png = (color: string) => ({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(color, "base64") });
const red = png("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC");

/** Whether the picture on the screen really loaded. */
async function expectPhoto(page: Page, name: string): Promise<void> {
  const image = page.getByRole("img", { name });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
}

test("a photo is added offline, and seen offline by others", async ({ browser }) => {
  const user = unique("Anna");
  const phone = await signIn(browser, user);
  await newBook(phone, "Weekdays");
  await synced(phone);
  const laptop = await signIn(browser, user);
  await phone.context().setOffline(true);
  await phone.getByRole("link", { name: "Write a recipe" }).click();
  await phone.getByLabel("Name").fill("Tomato soup");
  await phone.getByLabel("Choose a photo").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(phone.getByText("Couldn’t use that photo")).toBeVisible();
  await phone.getByLabel("Choose a photo").setInputFiles(red);
  await expectPhoto(phone, "The chosen photo");
  await phone.getByRole("button", { name: "Save recipe" }).click();
  await expectPhoto(phone, "Tomato soup");
  await synced(phone, 1);
  await phone.reload();
  await expectPhoto(phone, "Tomato soup");

  await phone.context().setOffline(false);
  await laptop.goto("/recipes");
  await expect(laptop.getByRole("link", { name: /Tomato soup/ }).locator("img")).toBeVisible();
  await laptop.context().setOffline(true);
  await laptop.reload();
  await laptop.getByRole("link", { name: /Tomato soup/ }).click();
  await expectPhoto(laptop, "Tomato soup");
});

test("an imported recipe gets its photo from the website", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await page.route("/api/import", (route) =>
    route.fulfill({
      json: {
        ...{ title: "Pannkakor", description: "", servings: "4", prepMinutes: 0, cookMinutes: 0, ingredients: ["3 ägg"], steps: [], tags: [] },
        ...{ nutrition: "", sourceName: "", sourceUrl: "https://example.com/p", photoUrl: "https://example.com/p.png" },
      },
    }),
  );
  await page.route("/api/import/photo", (route) => {
    expect(route.request().postDataJSON()).toEqual({ url: "https://example.com/p.png" });
    return route.fulfill({ contentType: "image/png", body: red.buffer });
  });
  await page.getByRole("link", { name: "From a website" }).click();
  await page.getByLabel("Web address of the recipe").fill("example.com/p");
  await page.getByRole("button", { name: "Get recipe" }).click();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expectPhoto(page, "Pannkakor");

  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Remove photo" }).click();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByRole("region", { name: "Ingredients" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Pannkakor" })).toBeHidden();
});

test("a recipe is imported by pasting the page it's on", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await synced(page);
  await page.route("/api/import", (route) => route.fulfill({ status: 422, json: { error: "That website doesn’t let Butterbean in. You can paste the page instead." } }));
  let photo = { status: 422, contentType: "application/json", body: Buffer.from('{"error":"no"}') };
  await page.route("/api/import/photo", (route) => {
    expect(route.request().postDataJSON()).toEqual({ url: "https://img.example.com/god_soppa.jpg" });
    return route.fulfill(photo);
  });
  const box = page.getByLabel("Copied page or recipe");
  const paste = (html: string, text: string) =>
    box.evaluate(
      (e, [html, text]) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/html", html!);
        clipboardData.setData("text/plain", text!);
        e.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      },
      [html, text],
    );
  const text = "Meny\nGod soppa\nIngredienser\n4 portioner\n2 dl\nlinser\n1 gul lök\nGör så här\nKoka allt.\nMixa.\nKommentarer\nMums!";
  const html = (src: string) => `<img src="https://img.example.com/ad.jpg"><h1>God soppa</h1><img src="${src}" alt="God soppa">`;
  const start = async () => {
    await page.goto("/recipes/import");
    await page.getByLabel("Web address of the recipe").fill("example.com/god-soppa");
    await page.getByRole("button", { name: "Get recipe" }).click();
    await expect(page.getByRole("alert")).toContainText("paste the page");
  };

  // The website may refuse the photo too. Then it can be pasted by itself.
  await start();
  await box.fill("Nothing here");
  await page.getByRole("button", { name: "Read recipe" }).click();
  await expect(page.getByText("Couldn’t find a recipe in that text")).toBeVisible();
  await box.fill("");
  await paste(html("https://img.example.com/god_soppa.jpg"), text);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("God soppa");
  await expect(page.getByLabel(/^Ingredients/)).toHaveValue("2 dl linser\n1 gul lök");
  await expect(page.getByLabel(/^Steps/)).toHaveValue("Koka allt.\nMixa.");
  await expect(page.getByLabel("Web address")).toHaveValue("https://example.com/god-soppa");
  await expect(page.getByText("Couldn’t get the photo from the page")).toBeVisible();
  await page.evaluate((png) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "image.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, red.buffer.toString("base64"));
  await expect(page.getByRole("img", { name: "The chosen photo" })).toBeVisible();

  // Otherwise it's shown before saving.
  photo = { status: 200, contentType: "image/png", body: red.buffer };
  await start();
  await paste(html("https://img.example.com/god_soppa.jpg"), text);
  await expect(page.getByRole("img", { name: "The chosen photo" })).toBeVisible();

  // Some browsers copy the image itself. That needs no website.
  photo = { status: 500, contentType: "text/plain", body: Buffer.from("not asked for") };
  await start();
  await paste(html(`data:image/png;base64,${red.buffer.toString("base64")}`), text);
  await expect(page.getByRole("img", { name: "The chosen photo" })).toBeVisible();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expectPhoto(page, "God soppa");
  await expect(page.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com/god-soppa");
});

test("recipes come over from an AnyList export", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await page.getByRole("link", { name: "Recipes" }).click();
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: "Move from AnyList" }).click();
  const choose = (buffer: Buffer) => page.getByLabel("Your AnyList export").setInputFiles({ name: "export.pb", mimeType: "application/octet-stream", buffer });
  await choose(Buffer.from("something else"));
  await expect(page.getByRole("alert")).toContainText("isn’t a complete AnyList export");

  // One recipe, with an id, a title, an ingredient and a rating of 5.
  const field = (n: number, ...value: Buffer[]) => Buffer.concat([Buffer.from([n * 8 + 2, Buffer.concat(value).length]), ...value]);
  const text = (n: number, value: string) => field(n, Buffer.from(value));
  const recipe = field(3, text(1, "r1"), text(3, "Pannkakor"), field(8, text(1, "3 ägg")), Buffer.from([15 * 8, 5]));
  const collection = field(5, text(1, "c1"), text(3, "Barnens"), text(4, "r1"));
  const calendar = field(4, text(1, "c"), field(4, text(1, "e1"), text(4, "2026-12-24"), text(7, "r1")));
  await choose(Buffer.concat([field(3, recipe, collection), calendar]));
  await expect(page.getByText("1 recipe to import")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "1 meal" })).toBeChecked();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: "From AnyList" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Barnens" })).toBeVisible();
  await page.getByRole("link", { name: /Pannkakor/ }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "3 ägg" })).toBeVisible();
  await expect(page.getByRole("button", { name: "5 stars" })).toHaveAttribute("aria-pressed", "true");

  await synced(page);
  await page.goto("/plan?day=2026-12-24");
  await expect(page.getByRole("region", { name: "Thursday 24 December" }).getByRole("listitem")).toContainText("Pannkakor");
});

test("a recipe's cost follows from prices people add, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newBook(page, "Weekdays");
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill("Omelett");
  await page.getByLabel(/^Ingredients/).fill("6 ägg\n50 g smör\nsalt");
  await page.getByLabel("Makes").fill("2 portioner");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await synced(page);
  await page.context().setOffline(true);

  await page.getByText("Cost: 0 of 2 prices known").click();
  await page.getByRole("button", { name: "Add price of ägg" }).click();
  await page.getByLabel("Price, kr").fill("45");
  await page.getByLabel("For how much").fill("15 st");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Add price of smör" }).click();
  await page.getByLabel("Price, kr").fill("60,00");
  await page.getByLabel("For how much").fill("1 påse");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toContainText("can’t be compared");
  await page.getByLabel("For how much").fill("500 g");
  await page.getByRole("button", { name: "Save" }).click();
  // The rows are for the amounts they show, also when the recipe is scaled.
  await expect(page.getByText("About 12 kr per serving, 24 kr in all")).toBeVisible();
  const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Change price of ägg" }) });
  await expect(row).toHaveText("6 ägg18 kr");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: "More" }).click();
  await expect(page.getByText("About 12 kr per serving, 48 kr in all")).toBeVisible();
  await expect(row).toHaveText("12 ägg36 kr");

  await page.getByRole("button", { name: "Change price of smör" }).click();
  await expect(page.getByLabel("For how much")).toHaveValue("500 g");
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Cost: 1 of 2 prices known")).toBeVisible();
});

test("ordinary prices fill in a recipe's cost, also offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  // Made up, in the shape that our server answers with.
  const prices = { smör: { products: [{ name: "Smör 500g", compare: 120, comparePer: "kg" }], fetchedAt: Date.now() } };
  let known = false; // the recipe's screen and the app itself both ask, in any order
  await page.context().route("**/api/prices?**", (r) => r.fulfill({ json: known ? prices : {} }));
  await newBook(page, "Weekdays");
  await page.goto("/recipes/new");
  await page.getByLabel("Name").fill("Smör");
  await page.getByLabel(/^Ingredients/).fill("500 g smör");
  await page.getByLabel("Makes").fill("2 portioner");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await expect(page.getByText("Cost: 0 of 1 prices known")).toBeVisible();
  known = true;
  await page.getByText("About 30 kr per serving").click({ timeout: 10_000 });
  await expect(page.getByText("Smör 500g")).toBeVisible();
  await expect(page.getByRole("link", { name: "primat.nu" })).toBeVisible();
  await synced(page);
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByText("About 30 kr per serving")).toBeVisible();
});
