import { expect, test, type Browser, type Page } from "@playwright/test";
import { passkeysUrl, setupCode } from "./playwright.config.ts";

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
