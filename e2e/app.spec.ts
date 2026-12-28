import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";

async function newList(page: Page, name: string, sharing?: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: "New list" }).click();
  await page.getByLabel("Name").fill(name);
  if (sharing) await page.getByLabel("Who can use it").selectOption(sharing);
  await page.getByRole("button", { name: "Create list" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

async function add(page: Page, ...items: string[]): Promise<void> {
  for (const item of items) {
    await page.getByLabel("Add an item").fill(item);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("checkbox", { name: item.replace(/^\d+ (?:l|k?g) /, "") })).toBeVisible();
  }
}

/** Creates an invitation on the sharing screen that is open. */
async function invite(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Invite someone" }).click();
  return page.getByLabel("Invitation link").inputValue();
}

async function join(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await page.getByRole("button", { name: /^Join/ }).click();
}

test("changes reach the user's other device right away", async ({ browser }) => {
  const user = unique("Anna");
  const phone = await signIn(browser, user);
  await newList(phone, "Groceries");
  const laptop = await signIn(browser, user);
  await laptop.getByRole("link", { name: /Groceries/ }).click();
  await add(phone, "Milk", "Eggs");
  await laptop.getByText("Milk").click();
  await expect(phone.getByRole("checkbox", { name: "Milk" })).toBeChecked({ timeout: 2000 });
  await expect(phone.getByRole("list", { name: "Dairy" })).toContainText("Milk");
  await phone.getByRole("button", { name: "Edit Eggs" }).press("Enter");
  await phone.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(laptop.getByText("Eggs")).toBeHidden({ timeout: 2000 });
  await phone.getByRole("button", { name: "Undo" }).click();
  await expect(laptop.getByText("Eggs")).toBeVisible({ timeout: 2000 });
});

test("the app opens and works offline, and catches up afterwards", async ({ browser }) => {
  const user = unique("Anna");
  const phone = await signIn(browser, user);
  await newList(phone, "Groceries");
  await add(phone, "Milk");
  await synced(phone);
  const laptop = await signIn(browser, user);
  await laptop.getByRole("link", { name: /Groceries/ }).click();
  await expect(laptop.getByText("Milk")).toBeVisible();

  await phone.context().setOffline(true);
  await phone.reload();
  await expect(phone.getByRole("banner").getByText("Groceries")).toBeVisible();
  await expect(phone.getByText("Offline.")).toBeVisible();
  await phone.getByText("Milk").click();
  await add(phone, "Bread");
  await synced(phone, 2);
  await newList(phone, "Hardware store");
  await add(phone, "Nails");
  await synced(phone, 4);
  await phone.reload();
  await expect(phone.getByText("Nails")).toBeVisible();
  await expect(phone.getByText(/4 changes will sync/)).toBeVisible();

  await add(laptop, "Cheese");
  await phone.context().setOffline(false);
  await expect(laptop.getByRole("checkbox", { name: "Milk" })).toBeChecked();
  await expect(laptop.getByText("Bread")).toBeVisible();
  await phone.goto("/");
  await phone.getByRole("link", { name: /Groceries/ }).click();
  await expect(phone.getByText("Cheese")).toBeVisible();
  await laptop.goto("/");
  await expect(laptop.getByRole("link", { name: /Hardware store/ })).toContainText("1 item to get");
});

test("a list can be shared with one person, and unshared", async ({ browser }) => {
  const [annaName, bertName] = [unique("Anna"), unique("Bert")];
  const anna = await signIn(browser, annaName);
  await newList(anna, "Party");
  await add(anna, "Crisps");
  await anna.getByRole("link", { name: "Sharing and settings" }).click();
  const link = await invite(anna);

  // Bert follows the link before ever having signed in.
  const bert = await signIn(browser, bertName, link);
  await expect(bert.getByText(`${annaName} invited you to the list Party`)).toBeVisible();
  await bert.getByRole("button", { name: "Join Party" }).click();
  await add(bert, "Balloons");
  await expect(anna.getByLabel(`Access for ${bertName}`)).toHaveValue("editor");

  await anna.getByLabel(`Access for ${bertName}`).selectOption("Can view");
  await expect(bert.getByLabel("Add an item")).toBeHidden();
  await expect(bert.getByRole("checkbox", { name: "Crisps" })).toBeDisabled();

  await anna.getByLabel(`Access for ${bertName}`).selectOption("Remove");
  await expect(bert.getByText("isn’t shared with you")).toBeVisible();
  await bert.goto("/");
  await expect(bert.getByText("No lists yet")).toBeVisible();

  await bert.goto(link);
  await expect(bert.getByText("already used")).toBeVisible();
});

test("an edit made offline after losing access is dropped with a notice", async ({ browser }) => {
  const [annaName, bertName] = [unique("Anna"), unique("Bert")];
  const anna = await signIn(browser, annaName);
  await newList(anna, "Party");
  await anna.getByRole("link", { name: "Sharing and settings" }).click();
  const bert = await signIn(browser, bertName);
  await join(bert, await invite(anna));
  await add(bert, "Balloons");
  await synced(bert);

  await bert.context().setOffline(true);
  await add(bert, "Fireworks");
  await anna.getByLabel(`Access for ${bertName}`).selectOption("Remove");
  await expect(anna.getByLabel(`Access for ${bertName}`)).toBeHidden();
  await bert.context().setOffline(false);
  await expect(bert.getByText("1 change couldn’t be saved")).toBeVisible();
  await expect(bert.getByText("isn’t shared with you")).toBeVisible();
  await anna.getByRole("link", { name: "Back" }).click();
  await expect(anna.getByText("Balloons")).toBeVisible();
  await expect(anna.getByText("Fireworks")).toBeHidden();
});

test("a household shares its lists", async ({ browser }) => {
  const [annaName, bertName] = [unique("Anna"), unique("Bert")];
  const anna = await signIn(browser, annaName);
  await anna.getByRole("link", { name: "Households" }).click();
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Bean Street 4");
  await anna.getByRole("button", { name: "Create household" }).click();
  const link = await invite(anna);
  await newList(anna, "Weekly shop"); // shared with the household by default
  await synced(anna);
  await newList(anna, "Presents", "Only me");
  await synced(anna);

  const bert = await signIn(browser, bertName);
  await join(bert, link);
  await bert.getByRole("link", { name: "Lists" }).click();
  await expect(bert.getByRole("link", { name: /Weekly shop/ })).toContainText("Bean Street 4");
  await expect(bert.getByText("Presents")).toBeHidden();
  await bert.getByRole("link", { name: /Weekly shop/ }).click();
  await add(bert, "Butter beans");

  await anna.goto("/");
  await anna.getByRole("link", { name: /Weekly shop/ }).click();
  await expect(anna.getByText("Butter beans")).toBeVisible();
  await anna.getByRole("link", { name: "Sharing and settings" }).click();
  await anna.getByLabel("Everyone in Bean Street 4").uncheck();
  await expect(bert.getByText("isn’t shared with you")).toBeVisible();
});

test("a household's page shows and changes what it can use, and leaving it doesn't hide that", async ({ browser }) => {
  const anna = await signIn(browser, unique("Anna"));
  await newList(anna, "Older list");
  await synced(anna);
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Pea Road 2");
  await anna.getByRole("button", { name: "Create household" }).click();
  const link = await invite(anna);
  const bert = await signIn(browser, unique("Bert"));
  await join(bert, link);

  // What was there before the household is shared from its page.
  await anna.getByLabel("Older list").check();
  await bert.getByRole("link", { name: "Lists" }).click();
  await expect(bert.getByRole("link", { name: /Older list/ })).toBeVisible();

  await newList(bert, "Bert's list"); // shared by default
  await synced(bert);
  await bert.goto("/households");
  await bert.getByRole("link", { name: /Pea Road 2/ }).click();
  await expect(bert.getByRole("listitem").filter({ hasText: "Older list" })).toContainText("Shared");
  await bert.getByRole("button", { name: "Leave this household" }).click();
  await expect(bert.getByRole("dialog").getByRole("listitem")).toHaveText([/Bert's list/]);
  await bert.getByRole("button", { name: "Leave and keep sharing them" }).click();
  await expect(bert.getByRole("link", { name: /Pea Road 2/ })).toBeHidden();

  // The household still has the list, until Bert stops that.
  await bert.getByRole("link", { name: "Lists" }).click();
  await bert.getByRole("link", { name: /Bert's list/ }).click();
  await bert.getByRole("link", { name: "Sharing and settings" }).click();
  await anna.goto("/");
  await expect(anna.getByRole("link", { name: /Bert's list/ })).toBeVisible();
  await bert.getByLabel("Everyone in Pea Road 2").click(); // not uncheck, as the switch goes away
  await expect(bert.getByLabel("Everyone in Pea Road 2")).toBeHidden();
  await expect(anna.getByRole("link", { name: /Bert's list/ })).toBeHidden();
});

test("leaving a household can take back what it uses", async ({ browser }) => {
  const anna = await signIn(browser, unique("Anna"));
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Oat Lane 7");
  await anna.getByRole("button", { name: "Create household" }).click();
  const link = await invite(anna);
  const bert = await signIn(browser, unique("Bert"));
  await join(bert, link);
  await expect(bert.getByRole("link", { name: /Oat Lane 7/ })).toBeVisible(); // or the list would be private
  await newList(bert, "Bert's list");
  await synced(bert);
  await anna.goto("/");
  const seen = anna.getByRole("link", { name: /Bert's list/ });
  await expect(seen).toBeVisible();

  await bert.goto("/households");
  await bert.getByRole("link", { name: /Oat Lane 7/ }).click();
  const leave = bert.getByRole("button", { name: "Leave this household" });

  // Without a connection nothing changes, not even half of it.
  await leave.click();
  await bert.context().setOffline(true);
  await bert.getByRole("button", { name: "Leave and stop sharing them" }).click();
  await expect(bert.getByText("This needs a connection")).toBeVisible();
  await bert.context().setOffline(false);

  await leave.click();
  await bert.getByRole("button", { name: "Leave and stop sharing them" }).click();
  await expect(bert.getByRole("link", { name: /Oat Lane 7/ })).toBeHidden();
  await expect(seen).toBeHidden();
  await bert.getByRole("link", { name: "Lists" }).click();
  await expect(bert.getByRole("link", { name: /Bert's list/ })).toBeVisible();
});

test("a list is sorted by category and filtered by store", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, "Havremjölk", "Tomater", "Nails", "Rågbröd");
  const sections = page.getByRole("main").getByRole("list");
  const order = () => sections.evaluateAll((all) => all.map((l) => l.getAttribute("aria-label")));
  expect(await order()).toEqual(["Fruit & veg", "Bakery", "Dairy", "Other"]);

  await page.getByRole("link", { name: "Add your stores" }).click();
  await page.getByRole("button", { name: "Hemköp" }).click();
  await page.getByRole("button", { name: "Lidl" }).click();
  await page.getByLabel("Add another store").fill("Ironmonger");
  await page.keyboard.press("Enter");

  // Lidl has its dairy first.
  await page.getByRole("link", { name: "Lidl" }).click();
  const handle = (await page.getByRole("button", { name: "Move Dairy" }).boundingBox())!;
  const first = (await page.getByRole("button", { name: "Move Fruit & veg" }).boundingBox())!;
  await page.mouse.move(handle.x + 20, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(first.x + 20, first.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole("listitem").first()).toContainText("Dairy");
  await page.getByRole("button", { name: "Move Bakery" }).press("ArrowUp");
  await expect(page.getByRole("listitem").nth(1)).toContainText("Bakery");
  await expect(page.getByRole("button", { name: "Move Bakery" })).toBeFocused();
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: "Back" }).click();

  await page.getByRole("button", { name: "Edit Nails" }).press("Enter");
  await page.getByLabel("Quantity").fill("1 box");
  await page.getByRole("dialog").getByText("Ironmonger").click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Ironmonger, 1 to get" })).toContainText("Nails");

  await page.getByRole("button", { name: "Lidl" }).click();
  await expect(page.getByText("Nails")).toBeHidden();
  expect(await order()).toEqual(["Dairy", "Bakery", "Fruit & veg"]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Lidl" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Show 1 item for other stores" }).click();
  await expect(page.getByText("Nails")).toBeVisible();
  expect(await order()).toEqual(["Fruit & veg", "Bakery", "Dairy"]);
});

test("a list remembers what was bought, and works offline", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await synced(page);
  await page.context().setOffline(true);
  await add(page, "2 l Oat drink");
  await page.getByLabel("Add an item").fill("oat drink");
  await page.keyboard.press("Enter");
  await expect(page.getByText("already on the list")).toBeVisible();
  await page.getByRole("button", { name: "Edit Oat drink" }).press("Enter");
  await page.getByLabel("Category").selectOption("Dairy");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Dairy" })).toContainText("Oat drink 2 l");

  await page.getByRole("list", { name: "Dairy" }).getByText("Oat drink").click();
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByText("The list is empty")).toBeVisible();
  await page.getByLabel("Add an item").fill("oat");
  await page.getByRole("option", { name: "Oat drink" }).click();
  await expect(page.getByRole("list", { name: "Dairy" })).toContainText("Oat drink");
  await page.context().setOffline(false);
  await synced(page);
});

/** Drags by touch: holds, moves in steps, and lets go. */
async function dragByTouch(page: Page, from: Locator, to: () => Promise<{ x: number; y: number }>): Promise<void> {
  const box = (await from.boundingBox())!;
  const at = { x: box.x + 60, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  await send("touchStart", [at]);
  await expect(page.locator(".held")).toBeVisible();
  const end = await to();
  for (let i = 1; i <= 8; i++) await send("touchMove", [{ x: at.x, y: at.y + ((end.y - at.y) * i) / 8 }]);
  await send("touchEnd", []);
}

test("on a phone one tap marks an item, and two cross it off", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, "Milk", "Bread");
  const milk = page.getByRole("checkbox", { name: "Milk" });
  await page.getByText("Milk", { exact: true }).tap();
  const bar = page.getByRole("region", { name: "Milk, selected" });
  await expect(bar).toBeVisible();
  await expect(milk).not.toBeChecked();
  await expect(bar.getByRole("button", { name: "Dairy" })).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "Cross off" }).tap();
  await expect(milk).toBeChecked();
  await expect(bar).toBeHidden();

  const twice = async (text: string) => {
    const box = (await page.getByText(text, { exact: true }).boundingBox())!;
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(box.x + 5, box.y + 5);
  };
  await twice("Bread");
  await expect(page.getByRole("checkbox", { name: "Bread" })).toBeChecked();
  await twice("Milk");
  await expect(milk).not.toBeChecked();
  await expect(page.getByRole("region", { name: /selected/ })).toBeHidden();
});

test("on a phone one tap on the checkbox crosses an item off", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, "Milk", "Bread");
  const milk = page.getByRole("checkbox", { name: "Milk" });
  const selected = page.getByRole("region", { name: /selected/ });
  const row = page.getByRole("listitem").filter({ hasText: "Milk" });
  /** Taps the checkbox, or a bit below it, as fingers aren't exact. */
  const tapBox = async (below = 0) => {
    const box = (await row.locator(".bean").boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 + below);
  };
  const pause = () => page.waitForTimeout(500); // so that the next tap isn't the second of two
  await tapBox();
  await expect(milk).toBeChecked();
  await pause();
  await expect(selected).toBeHidden();
  await tapBox(20);
  await expect(milk).not.toBeChecked();

  // Two taps, out of habit, cross it off once.
  await pause();
  await tapBox();
  await tapBox();
  await pause();
  await expect(milk).toBeChecked();
  await tapBox();
  await expect(milk).not.toBeChecked();

  // An item that was marked isn't anymore.
  await pause();
  await page.getByText("Milk", { exact: true }).tap();
  await expect(selected).toBeVisible();
  await tapBox();
  await expect(milk).toBeChecked();
  await expect(selected).toBeHidden();
  await expect(page.getByRole("checkbox", { name: "Bread" })).not.toBeChecked();
});

test("what's crossed off stays in its place, and can be hidden", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, "Milk", "Cheese", "Bread");
  await page.getByText("Milk", { exact: true }).click();
  const dairy = page.getByRole("list", { name: "Dairy" }).getByRole("listitem");
  await expect(dairy).toHaveText(["Milk", "Cheese"]);
  await expect(page.getByRole("checkbox", { name: "Milk" })).toBeChecked();

  await page.getByRole("button", { name: "Hide what’s crossed off" }).click();
  await expect(dairy).toHaveText(["Cheese"]);
  await expect(page.getByText("1 crossed off, hidden")).toBeVisible();
  await page.getByText("Bread", { exact: true }).click();
  await expect(page.getByRole("list", { name: "Bakery" })).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("list", { name: "Bakery" })).toBeVisible();
  await synced(page);
  await page.reload();
  await expect(dairy).toHaveText(["Cheese"]);
  await page.getByRole("button", { name: "Show what’s crossed off" }).click();
  await expect(dairy).toHaveText(["Milk", "Cheese"]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(dairy).toHaveText(["Cheese"]);
});

test("all items can be removed at once, offline too, and come back with undo", async ({ browser }) => {
  const user = unique("Anna");
  const page = await signIn(browser, user);
  await newList(page, "Groceries");
  await expect(page.getByRole("button", { name: "Remove all items" })).toBeHidden();
  await add(page, "Milk", "Cheese", "Bread");
  await synced(page);
  const laptop = await signIn(browser, user);
  await laptop.getByRole("link", { name: /Groceries/ }).click();
  await expect(laptop.getByRole("checkbox")).toHaveCount(3);

  await page.context().setOffline(true);
  await page.getByText("Milk", { exact: true }).click();
  await page.getByRole("button", { name: "Hide what’s crossed off" }).click();
  await page.getByRole("button", { name: "Remove all items" }).click();
  const sheet = page.getByRole("dialog", { name: "Remove all 3 items?" });
  await expect(sheet).toContainText("including 1 item not showing now");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("checkbox")).toHaveCount(2);

  await page.getByRole("button", { name: "Remove all items" }).click();
  await sheet.getByRole("button", { name: "Remove all" }).click();
  await expect(page.getByText("The list is empty")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByText("1 crossed off, hidden")).toBeVisible();

  await page.getByRole("button", { name: "Remove all items" }).click();
  await sheet.getByRole("button", { name: "Remove all" }).click();
  await page.context().setOffline(false);
  await expect(laptop.getByText("The list is empty")).toBeVisible();
  await expect(laptop.getByRole("banner").getByText("Groceries")).toBeVisible();
});

test("an ingredient that gets another category has it on every list, offline too", async ({ browser }) => {
  const [anna, bert] = [await signIn(browser, unique("Anna")), await signIn(browser, unique("Bert"))];
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Bean Street 4");
  await anna.getByRole("button", { name: "Create household" }).click();
  await join(bert, await invite(anna));
  await newList(anna, "Weekly");
  await add(anna, "Milk", "Tomatoes", "Bread");
  await synced(anna);
  await bert.goto("/");
  await newList(bert, "Party");
  await add(bert, "Tomatoes", "Milk", "Oat milk");

  // Tap, and choose.
  await anna.context().setOffline(true);
  await anna.getByText("Milk", { exact: true }).tap();
  await anna.getByRole("group", { name: "Category" }).getByRole("button", { name: "Drinks" }).tap();
  await expect(anna.getByRole("list", { name: "Drinks" })).toContainText("Milk");
  await expect(anna.getByText("Milk is now under Drinks, on every list")).toBeVisible();

  // Hold, and drag to a category that was empty.
  await expect(anna.getByText("2 changes will sync")).toBeVisible(); // or this moves the row away meanwhile
  const place = async () => {
    const box = (await anna.getByRole("heading", { name: "Pantry" }).boundingBox())!;
    return { x: box.x, y: box.y + box.height / 2 };
  };
  await expect(anna.getByRole("heading", { name: "Pantry" })).toBeHidden();
  await dragByTouch(anna, anna.getByRole("listitem").filter({ hasText: "Tomatoes" }), place);
  await expect(anna.getByRole("list", { name: "Pantry" })).toContainText("Tomatoes");
  await expect(anna.getByRole("checkbox", { name: "Tomatoes" })).not.toBeChecked();
  await expect(anna.getByRole("heading", { name: "Pets" })).toBeHidden();

  // With a mouse there's no need to hold.
  const bread = (await anna.getByText("Bread", { exact: true }).boundingBox())!;
  const drinks = (await anna.getByRole("heading", { name: "Drinks" }).boundingBox())!;
  await anna.mouse.move(bread.x + 10, bread.y + 10);
  await anna.mouse.down();
  await anna.mouse.move(bread.x + 10, bread.y + 40, { steps: 3 });
  await expect(anna.getByRole("heading", { name: "Pets" })).toBeAttached();
  const now = (await anna.getByRole("heading", { name: "Drinks" }).boundingBox()) ?? drinks;
  await anna.mouse.move(bread.x + 10, now.y + 10, { steps: 5 });
  await anna.mouse.up();
  await expect(anna.getByRole("list", { name: "Drinks" })).toContainText("Bread");
  await expect(anna.getByRole("checkbox", { name: "Bread" })).not.toBeChecked();
  await anna.getByRole("button", { name: "Undo" }).click();
  await expect(anna.getByRole("list", { name: "Bakery" })).toContainText("Bread");

  await anna.context().setOffline(false);
  await expect(bert.getByRole("list", { name: "Pantry" })).toContainText("Tomatoes");
  await expect(bert.getByRole("list", { name: "Drinks" })).toHaveText(/^Milk$/);
  await expect(bert.getByRole("list", { name: "Dairy" })).toContainText("Oat milk");
});

test("other names for the same thing are combined, offline too", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await synced(page);
  await page.context().setOffline(true);
  await add(page, "1 kg mjölig potatis", "2 kg fast potatis", "500 g King Edward");
  await page.getByLabel("Add an item").fill("1 kg potatisar");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added to mjölig potatis")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await expect(page.getByRole("checkbox", { name: "mjölig potatis 2 kg" })).toBeVisible();

  await page.getByRole("button", { name: "Edit King Edward" }).press("Enter");
  await page.getByLabel("Same as").fill("mjölig potatis");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("checkbox", { name: "mjölig potatis 2 kg + 500 g" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("checkbox", { name: "King Edward 500 g" })).toBeVisible();
  await page.context().setOffline(false);
  await synced(page);
});

test("categories can be renamed, added and removed", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, "Milk");
  await page.getByRole("link", { name: "Sharing and settings" }).click();
  await page.getByRole("link", { name: "Categories" }).click();
  await page.getByLabel("Add a category").fill("Garden");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem").last()).toContainText("Garden");
  await page.getByRole("button", { name: "Dairy", exact: true }).click();
  await page.getByLabel("Name").fill("Fridge");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("list", { name: "Fridge" })).toContainText("Milk");

  await page.goBack();
  await page.getByRole("button", { name: "Fridge", exact: true }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Its items are under Other")).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("list", { name: "Other" })).toContainText("Milk");
});

test("tabs of one browser stay in step", async ({ browser }) => {
  const one = await signIn(browser, unique("Anna"));
  await newList(one, "Groceries");
  const two = await one.context().newPage();
  await two.goto(one.url());
  await add(two, "Milk");
  await expect(one.getByText("Milk")).toBeVisible();
  await one.context().setOffline(true);
  await add(one, "Eggs");
  await expect(two.getByText("Eggs")).toBeVisible();
  await one.context().setOffline(false);
  await synced(two);
});

test("an ended session doesn't lose edits", async ({ browser }) => {
  const user = unique("Anna");
  const phone = await signIn(browser, user);
  await newList(phone, "Groceries");
  await synced(phone);
  await phone.context().clearCookies();
  await add(phone, "Milk");
  await expect(phone.getByText("You’re signed out")).toBeVisible();
  await phone.reload();
  await expect(phone.getByText("Milk")).toBeVisible();

  await phone.getByRole("link", { name: "Sign in" }).click();
  await phone.getByLabel("Name").fill(user);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByText("Milk")).toBeVisible();
  await synced(phone);
});

test("signing in as someone else doesn't mix up their data", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Anna's list");
  await synced(page);
  await page.context().clearCookies();
  await add(page, "Anna's secret");
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill(unique("Bert"));
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("isn’t shared with you")).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("No lists yet")).toBeVisible();
});

test("signing out clears the device", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await synced(page);
  await page.goto("/account");
  await expect(page.getByText("Up to date")).toBeVisible();
  // A sync meanwhile finds that the session has ended, which is nothing to tell them.
  await page.route("/auth/logout", async (route) => {
    const response = await route.fetch();
    const refused = page.waitForResponse((r) => r.url().endsWith("/api/sync") && r.status() === 401);
    await page.evaluate(() => dispatchEvent(new Event("online")));
    await refused;
    await expect(page.getByText("Up to date")).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeHidden();
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([]);
});

test("nothing is logged as an error in normal use", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  await newList(page, "Groceries");
  await add(page, "Milk");
  await page.getByRole("link", { name: "Sharing and settings" }).click();
  await page.getByLabel("Name").fill("Food");
  await page.getByLabel("Name").press("Enter");
  await expect(page.getByRole("heading", { name: "Food" })).toBeVisible();
  await page.getByRole("button", { name: "Delete this list" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No lists yet")).toBeVisible();
  await synced(page);
  expect(problems).toEqual([]);
});

test("a popup closes with its button or by dragging it down, and the page behind stays", async ({ browser }) => {
  const page = await signIn(browser, unique("Anna"));
  await newList(page, "Groceries");
  await add(page, ...Array.from({ length: 16 }, (_, i) => `Thing ${i + 1}`));
  await page.evaluate(() => scrollTo(0, 200));
  const scrolled = await page.evaluate(() => scrollY);
  expect(scrolled).toBeGreaterThan(0);
  const sheet = page.getByRole("dialog");
  const open = () => page.getByRole("button", { name: "Edit Thing 9" }).press("Enter");
  const touch = await page.context().newCDPSession(page);
  const drag = async (from: { x: number; y: number }, by: number) => {
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    for (let i = 1; i <= 10; i++) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y + (by * i) / 10 }] });
      await page.waitForTimeout(20);
    }
    await page.waitForTimeout(150); // so that it's no flick
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const title = async () => {
    const box = (await sheet.getByRole("heading").first().boundingBox())!;
    return { x: box.x + 20, y: box.y + box.height / 2 };
  };

  await open();
  await expect(sheet.getByRole("button", { name: "Close" })).not.toBeFocused();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();

  await open();
  const before = await title();
  await drag(before, 50);
  await expect.poll(title).toEqual(before);
  await drag({ x: 100, y: 60 }, 200); // beside it
  await drag(before, -150);
  await expect(sheet).toBeVisible();
  await drag(await title(), 200);
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
});
