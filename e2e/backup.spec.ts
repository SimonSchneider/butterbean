import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { signIn, synced, unique } from "./helpers.ts";

const magic = "Butterbean export 1 ";
type Contents = { user: string; entities: { id: string }[]; households: unknown; photos: { id: string; size: number }[] };
const sorted = (c: Contents) => ({ ...c, entities: c.entities.toSorted((a, b) => (a.id < b.id ? -1 : 1)) });

test("a program downloads what the app exports, and the app imports it", async ({ browser, playwright, baseURL }, info) => {
  const anna = await signIn(browser, unique("Anna"));
  await anna.goto("/households");
  await anna.getByRole("button", { name: "New household" }).click();
  await anna.getByLabel("Name").fill("Home");
  await anna.getByRole("button", { name: "Create household" }).click();
  await anna.goto("/recipes");
  await anna.getByRole("button", { name: "Add" }).click();
  await anna.getByRole("button", { name: "New recipe book" }).click();
  await anna.getByLabel("Name").fill("Weekdays");
  await anna.getByRole("button", { name: "Create book" }).click();
  await expect(anna.getByRole("heading", { name: "Weekdays" })).toBeVisible();
  await anna.goto("/recipes/new");
  await anna.getByLabel("Name").fill("Stew");
  await anna.getByLabel(/^Ingredients/).fill("2 dl beans\n1 onion > chopped");
  await anna.locator("input[type=file]").first().setInputFiles(new URL("../web/static/icon-192.png", import.meta.url).pathname);
  await anna.getByRole("button", { name: "Save recipe" }).click();
  await expect(anna.getByRole("heading", { name: "Stew" })).toBeVisible();
  await synced(anna);

  await anna.goto("/account/move");
  const download = anna.waitForEvent("download");
  await anna.getByRole("button", { name: "Export", exact: true }).click();
  const exported = await readFile(await (await download).path());
  const line = exported.subarray(0, exported.indexOf("\n")).toString();
  const start = line.length + 1;
  const fromApp: Contents = JSON.parse(exported.subarray(start, start + Number(line.slice(magic.length))).toString());

  await anna.getByRole("button", { name: "Create a backup token" }).click();
  const token = await anna.getByLabel("Backup token", { exact: true }).inputValue();
  if (process.env["SHOTS"]) await anna.screenshot({ path: `${process.env["SHOTS"]}/backups.png`, fullPage: true });
  const program = await playwright.request.newContext({ baseURL: baseURL!, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
  const answer = await program.get("/api/backup");
  expect(answer.status()).toBe(200);
  const json = await answer.body();
  const fromServer: Contents = JSON.parse(json.toString());
  expect(sorted(fromServer)).toEqual(sorted(fromApp));
  expect(fromServer.photos).toHaveLength(1);

  const photos = await Promise.all(fromServer.photos.map(async (p) => (await program.get(`/api/backup/photos/${p.id}`)).body()));
  const file = info.outputPath("backup.butterbean");
  await writeFile(file, Buffer.concat([Buffer.from(`${magic}${json.length}\n`), json, ...photos]));
  const bert = await signIn(browser, unique("Bert"));
  await bert.goto("/account/move");
  await bert.getByLabel("A file from Butterbean").setInputFiles(file);
  await bert.getByRole("button", { name: "Import", exact: true }).click();
  await expect(bert.getByText("Up to date")).toBeVisible();
  await bert.goto("/recipes");
  await bert.getByRole("link", { name: /Stew/ }).click();
  await expect(bert.getByRole("region", { name: "Ingredients" }).getByRole("listitem")).toHaveCount(2);

  await anna.reload();
  await anna.getByRole("button", { name: /^Remove the backup token/ }).click();
  await anna.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(anna.getByRole("list", { name: "Backup tokens" })).toBeHidden();
  expect((await program.get("/api/backup")).status()).toBe(401);
});
