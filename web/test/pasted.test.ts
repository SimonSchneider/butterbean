import assert from "node:assert/strict";
import { test } from "node:test";
import { findPhoto, readPasted, type PageImage } from "../src/recipes/pasted.ts";

const address = "www.example.se/recept/mammas-goda-soppa-1234/";

// Everything on a page of a store's recipe site, with its menus and buttons.
const wholePage = `Hoppa till innehåll
Handla
Recept
Ingredienser
Gör så här
Logga in
Mammas goda soppa
4,2 av 5 (31)
45 MIN
Enkel
Spara
En värmande soppa på rotfrukter som blir ännu godare dagen efter, när smakerna har satt sig.
Ingredienser
4 portioner
Minska
Öka
640 g
potatis
2 msk
smör
1
gul lök
4 port ris eller annat gryn
salt
Till servering:
1 dl persilja, hackad
Handla ingredienser
Gör så här
Håll skärmen tänd
1
Skala och tärna potatisen.
2
Fräs löken i smöret i 5 minuter.
Starta timer
3. Koka allt mjukt.
Till servering:
Strö över persiljan.
Näringsvärde per portion
Energi (kcal) 564
Kommentarer (3)
2 dl grädde i är gott!
Fler recept
Fisksoppa
30 MIN`;

test("a whole copied page is read without its menus, buttons and comments", () => {
  const { content } = readPasted(wholePage, { address })!;
  assert.deepEqual(content.fields, {
    title: "Mammas goda soppa",
    servings: 4,
    servingsUnit: "",
    prepMinutes: null,
    cookMinutes: 45,
    notes: "En värmande soppa på rotfrukter som blir ännu godare dagen efter, när smakerna har satt sig.",
    sourceName: "example.se",
    sourceUrl: "https://www.example.se/recept/mammas-goda-soppa-1234/",
    photoUrl: "",
  });
  assert.deepEqual(
    content.ingredients.map((l) => (l.heading ? `# ${l.text}` : l.text)),
    ["640 g potatis", "2 msk smör", "1 gul lök", "4 port ris eller annat gryn", "salt", "# Till servering", "1 dl persilja, hackad"],
  );
  assert.deepEqual(
    content.steps.map((l) => (l.heading ? `# ${l.text}` : l.text)),
    ["Skala och tärna potatisen.", "Fräs löken i smöret i 5 minuter.", "Koka allt mjukt.", "# Till servering", "Strö över persiljan."],
  );
});

test("recipes are read in English, and with little to go by", () => {
  const english = readPasted("Pancakes\nPrep time: 10 mins\nCook time\n1 hr 20 min\nServes 4-6\nIngredients\n▢ 2 cups flour\n• 3 eggs\nMethod\nStep 1\nMix.\nStep 2\nFry.\nNotes\nKeeps well.")!.content;
  assert.deepEqual([english.fields.title, english.fields.servings, english.fields.prepMinutes, english.fields.cookMinutes], ["Pancakes", 4, 10, 80]);
  assert.deepEqual(english.ingredients.map((l) => l.text), ["2 cups flour", "3 eggs"]);
  assert.deepEqual(english.steps.map((l) => l.text), ["Mix.", "Fry."]);
  assert.equal(english.fields.sourceUrl, "");

  const buttons = readPasted("Soppa\nIngredienser\n-4 portioner+\n2 dl linser\nGör så här\nLägg i linserna.\nSpara lite sås.")!.content;
  assert.equal(buttons.fields.servings, 4);
  assert.deepEqual([buttons.ingredients.length, buttons.steps.length], [1, 2]);

  const bare = readPasted("Pannkakor\n3 ägg\n6 dl mjölk\nsalt\nVispa ihop allt till en slät smet och låt den vila.\nStek.")!.content;
  assert.equal(bare.fields.title, "Pannkakor");
  assert.deepEqual(bare.ingredients.map((l) => l.text), ["3 ägg", "6 dl mjölk", "salt"]);
  assert.deepEqual(bare.steps.map((l) => l.text), ["Vispa ihop allt till en slät smet och låt den vila.", "Stek."]);
});

test("text without a recipe isn't one", () => {
  for (const text of ["", "Access Denied", "Ingredienser", "Hello\nThis is a page about nothing much at all, really."]) assert.equal(readPasted(text), undefined, text);
});

test("the page's headings and images give the title and the photo", () => {
  const image = (src: string, more: Partial<PageImage> = {}): PageImage => ({ src, alt: "", small: false, headings: 1, ...more });
  const page = { headings: ["Mammas goda soppa"], images: [image("https://img.example.se/logo.png", { headings: 0 }), image("https://img.example.se/a.jpg")] };
  const { content, photo } = readPasted(wholePage, { address, page })!;
  assert.equal(photo, "https://img.example.se/a.jpg");
  assert.equal(content.fields.photoUrl, photo);

  const find = (...images: PageImage[]) => findPhoto(images, "Mammas goda soppa", 0, new URL("https://www.example.se/recept/"));
  // One with the recipe's name wins, wherever it is.
  assert.equal(find(image("https://x.se/ad.jpg"), image("/id_1/mammas_goda_soppa.jpg", { headings: 0 })), "https://www.example.se/id_1/mammas_goda_soppa.jpg");
  assert.equal(find(image("https://x.se/ad.jpg"), image("blob:https://b/1", { alt: "Mammas goda soppa" })), "blob:https://b/1");
  assert.equal(find(image("https://x.se/icon.svg"), image("https://x.se/face.jpg", { small: true }), image("javascript:alert(1)")), undefined);

  // An image that was copied along has no address to keep.
  assert.equal(readPasted(wholePage, { address, page: { ...page, images: [image("blob:https://b/1")] } })!.content.fields.photoUrl, "");
});
