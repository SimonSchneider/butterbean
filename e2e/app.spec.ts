import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";

/** A name nobody else in the shared database has. */
function unique(name: string): string {
  return `${name}-${randomUUID().slice(0, 6)}`;
}

/** Signs in on a device of its own. */
async function signIn(browser: Browser, name: string, path = "/"): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(path);
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner")).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  return page;
}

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
    await expect(page.getByRole("checkbox", { name: item })).toBeVisible();
  }
}

async function synced(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(countUnsynced)).toBe(0);
}

/** Reads the app's own database, as nothing on screen shows this online. */
async function countUnsynced(): Promise<number> {
  const { id } = JSON.parse(localStorage.getItem("butterbean.user")!);
  const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = fail)));
  const db = await wait(indexedDB.open(`butterbean-${id}`));
  const n = await wait(db.transaction("outbox").objectStore("outbox").count());
  db.close();
  return n;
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
  await expect(phone.getByRole("list", { name: "In the basket" })).toContainText("Milk");
  await phone.getByRole("button", { name: "Remove Eggs" }).click();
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
  await newList(phone, "Hardware store");
  await add(phone, "Nails");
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
  await newList(anna, "Presents", "Only me");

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
