import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn, synced, unique } from "./helpers.ts";
import { passkeysUrl, providerUrl, setupCode } from "./playwright.config.ts";

// The first account can only be made once, so these run in order.
test.describe.configure({ mode: "serial" });
test.use({ baseURL: passkeysUrl });

/** A device that has a screen lock, and whose owner always unlocks it. */
async function device(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return page;
}

let anna: Page;

test("the first account takes the setup code", async ({ browser }) => {
  anna = await device(browser);
  await anna.goto("/");
  await anna.getByLabel("Setup code").fill("not the setup code");
  await anna.getByLabel("Your name").fill("Anna");
  await anna.getByRole("button", { name: "Create account" }).click();
  await expect(anna.getByText("That isn’t the setup code")).toBeVisible();
  await anna.getByLabel("Setup code").fill(setupCode);
  await anna.getByRole("button", { name: "Create account" }).click();
  await expect(anna.getByText("No lists yet")).toBeVisible();

  const stranger = await device(browser);
  await stranger.goto("/");
  await expect(stranger.getByText("Ask someone who uses this Butterbean for an invitation")).toBeVisible();
  await expect(stranger.getByLabel("Setup code")).toBeHidden();
  await stranger.getByRole("button", { name: "Sign in" }).click();
  await expect(stranger.getByRole("alert")).toBeVisible();
});

test("an invitation to a household creates an account in it", async ({ browser }) => {
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Home");
  await anna.getByRole("button", { name: "Create household" }).click();
  if (!/sharing/.test(anna.url())) await anna.getByRole("link", { name: /Home/ }).click();
  await anna.getByRole("button", { name: "Invite someone" }).click();
  const link = await anna.getByLabel("Invitation link").inputValue();

  const bert = await device(browser);
  await bert.goto(link);
  await expect(bert.getByText("Anna invited you to the household Home")).toBeVisible();
  await bert.getByLabel("Your name").fill("Bert");
  await bert.getByRole("button", { name: "Create account and join" }).click();
  await expect(bert.getByRole("link", { name: /Home/ })).toBeVisible();
  await expect(anna.getByLabel("Access for Bert")).toHaveValue("editor");

  const late = await device(browser);
  await late.goto(link);
  await expect(late.getByText("already used")).toBeVisible();
  await expect(late.getByLabel("Your name")).toBeHidden();
});

test("signing out and in again takes only the passkey", async () => {
  await anna.goto("/account");
  await anna.getByRole("button", { name: "Sign out" }).click();
  await anna.getByRole("button", { name: "Sign in" }).click();
  await anna.getByRole("link", { name: "Households" }).click();
  await expect(anna.getByRole("link", { name: /Home/ })).toBeVisible();
});

test("an ended session leads back to where they were", async () => {
  await anna.goto("/account");
  await anna.context().clearCookies();
  await anna.reload();
  await anna.getByRole("link", { name: "Sign in", exact: true }).click();
  await anna.getByRole("button", { name: "Sign in" }).click();
  await expect(anna).toHaveURL(/\/account$/);
  await expect(anna.getByText("Up to date")).toBeVisible();
});

test("another device gets in by a link, until its passkey is removed", async ({ browser }) => {
  await anna.goto("/account");
  await anna.getByRole("link", { name: "Passkeys" }).click();
  await anna.getByRole("button", { name: "Remove" }).click();
  await anna.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(anna.getByText("your only way to sign in")).toBeVisible();
  await anna.getByRole("button", { name: "Add a passkey on this device" }).click();
  await expect(anna.getByText("already has a passkey")).toBeVisible();

  await anna.getByRole("button", { name: "Sign in on another device" }).click();
  const link = await anna.getByLabel("Passkey link").inputValue();
  const laptop = await device(browser);
  await laptop.goto(link);
  await expect(laptop.getByText("Sign in to Anna’s account")).toBeVisible();
  await laptop.getByRole("button", { name: "Add passkey" }).click();
  await laptop.getByRole("link", { name: "Households" }).click();
  await expect(laptop.getByRole("link", { name: /Home/ })).toBeVisible();

  await anna.reload();
  await expect(anna.getByRole("button", { name: "Remove" })).toHaveCount(2);
  await anna.getByRole("button", { name: "Remove" }).last().click();
  await anna.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(anna.getByRole("button", { name: "Remove" })).toHaveCount(1);
  await laptop.reload();
  await expect(laptop.getByText("You’re signed out")).toBeVisible();
  await laptop.goto(link);
  await expect(laptop.getByText("already used")).toBeVisible();
});

/** A small picture, unlike any other in the tests. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
    canvas.getContext("2d")!.fillRect(0, 0, 30, 40);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });

test("a household moves here from another server, with its photos", async ({ browser }) => {
  // On the other server, where people sign in with a provider.
  const context = await browser.newContext({ baseURL: providerUrl });
  const old = await signIn(context, unique("Anna"));
  await old.goto("/households");
  await old.getByRole("button", { name: "New household" }).click();
  await old.getByLabel("Name").fill("Home");
  await old.getByRole("button", { name: "Create household" }).click();
  await synced(old);
  await old.goto("/recipes/new");
  await old.getByRole("button", { name: "New recipe book" }).click();
  await old.getByLabel("Name").last().fill("Weekdays");
  await old.getByRole("button", { name: "Create book" }).click();
  await old.getByLabel("Name").fill("Bean stew");
  await old.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion");
  await old.locator("input[type=file]").setInputFiles({ name: "stew.png", mimeType: "image/png", buffer: Buffer.from(await picture(old), "base64") });
  await expect(old.locator("form img")).toBeVisible();
  await old.getByRole("button", { name: "Save recipe" }).click();
  await old.getByRole("button", { name: "4 stars" }).click();
  await synced(old);
  await old.goto("/account");
  await old.getByRole("link", { name: "Export and import" }).click();
  await expect(old.getByRole("list", { name: "What to export" }).getByRole("listitem")).toHaveText(["HomeHousehold", "WeekdaysRecipe book · Home"]);
  const download = old.waitForEvent("download");
  await old.getByRole("button", { name: "Export", exact: true }).click();
  const file = await (await download).path();

  await anna.goto("/account/move");
  await anna.getByLabel("A file from Butterbean").setInputFiles({ name: "wrong", mimeType: "text/plain", buffer: Buffer.from("not an export") });
  await expect(anna.getByRole("alert")).toContainText("isn’t a complete export");
  await anna.getByLabel("A file from Butterbean").setInputFiles(file);
  await expect(anna.getByRole("list", { name: "What to import" }).getByRole("listitem")).toHaveText(["HomeHousehold", "WeekdaysRecipe book · 1 recipe"]);
  // There's a household called Home here too, and it's taken to be the same.
  await expect(anna.getByLabel("Who can use what Home shares").locator("option:checked")).toHaveText("Everyone in Home");
  await anna.getByRole("button", { name: "Import", exact: true }).click();
  await expect(anna.getByText("Up to date")).toBeVisible();
  await synced(anna);

  // Seen from a device that has everything from the server.
  await anna.getByRole("button", { name: "Sign out" }).click();
  await anna.getByRole("button", { name: "Sign in" }).click();
  await anna.getByRole("link", { name: "Households" }).click();
  await expect(anna.getByRole("link", { name: /Home/ })).toHaveCount(1);
  await anna.getByRole("link", { name: "Recipes" }).click();
  await expect(anna.getByRole("link", { name: /Bean stew Rated 4 of 5/ })).toBeVisible();
  await anna.getByRole("link", { name: /Bean stew/ }).click();
  await expect(anna.getByRole("button", { name: "4 stars" })).toHaveAttribute("aria-pressed", "true");
  await expect(anna.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveText(["2 dl beans", "1 onion"]);
  const photo = anna.getByRole("img", { name: "Bean stew" });
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(60);
});
