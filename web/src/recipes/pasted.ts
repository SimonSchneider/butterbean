// Finds the recipe in text that was copied from a web page, in Swedish and
// English. That's for websites that don't let the server in. People select the
// whole page, so its menus, buttons and comments are in there too, and they
// check the result.
import { parseIngredient, parseServings } from "./ingredient.ts";
import { parseIngredientLines, parseStepLines, type Line } from "./lines.ts";
import type { RecipeContent } from "./recipes.ts";

const ingredientsHeading = /^(?:ingrediens(?:er)?|ingredients?|du behöver|det här behöver du|what you need|you will need)(?![\p{L}])/iu;
const stepsHeading =
  /^(?:(?:gör )?så ?här(?: gör du)?|gör så ?här|instruktion(?:er)?|tillagning(?:ssätt)?|tillvägagångssätt|steg för steg|instructions?|directions?|method|preparation|steps|how to make(?: it)?)\s*:?$/i;
/** What comes after a recipe. */
const after =
  /^(?:närings|nutrition|energi(?![\p{L}])|energy(?!\p{L})|kommentar|comments?(?!\p{L})|recensioner|reviews?(?!\p{L})|tips?\s*[:!]?$|notes?\s*:?$|fler recept|liknande|relatera|related|more recipes|du kanske|you may|you might|betygsätt|rate (?:this|the)|taggar|tags|kategorier|categories|klimat)/iu;
/** Buttons between the lines. */
const button =
  /^(?:handla|köp|lägg (?:till|i)|spara|skriv ut|dela|kopiera|visa|dölj|välj|öka|minska|bocka|markera|shop|buy|add (?:to|all)|save|print|share|copy|show|hide|jump to|hoppa till|deselect|select all)(?!\p{L})/iu;
/** The same between steps, which may well start with "Lägg i" or "Add". */
const stepButton = /^(?:(?:starta |start |set )?timer|håll skärmen|keep (?:the |your )?screen|cook mode)(?!\p{L})/iu;
const servings = /^(?:(?:för|antal|serves|servings?|portioner|makes|ger)\s*:?\s*)?(\d+(?:\s*[-–]\s*\d+)?)\s*(portion(?:er|s)?|pers(?:on(?:er|s)?)?|servings?|people)?\.?$/iu;
const time = /(?:(\d+)\s*(?:h|tim(?:mar|me)?|hours?|hrs?)\.?(?!\p{L}))?\s*(?:(?:och|and)\s*)?(?:(\d+)(?:\s*[-–]\s*(\d+))?\s*min(?:uter|utes?|s)?\.?(?!\p{L}))?/iu;
/** Boxes to tick, and bullets that parseIngredientLines doesn't know. */
const box = /^[▢□☐☑✓✔◯○●▪‣]\s*/;
/** Buttons for more or fewer servings, on the same line. */
const stepper = /^[-–−+]\s*(\d+\s*\p{L}*)\s*[-–−+]$/u;
const stepNumber = /^(?:(?:steg|step)\s*)?\d{1,2}(?:\s*(?:av|of|\/)\s*\d{1,2})?\s*[.):]?$/i;

const isShort = (line: string) => line.length < 40;
const isSentence = (line: string) => line.length >= 40 && /[.!]$/.test(line);
const isServings = (line: string) => /\p{L}/u.test(line) && servings.test(line);
const hasAmount = (line: string) => !isServings(line) && !minutes(line) && parseIngredient(line).quantity !== null;

function minutes(line: string): number {
  if (!isShort(line)) return 0;
  // The pattern can match nothing at all, so it has to be tried at each number.
  for (const { index } of line.matchAll(/\d+/g)) {
    const m = time.exec(line.slice(index))!;
    const found = Number(m[1] ?? 0) * 60 + Number(m[3] ?? m[2] ?? 0);
    if (m.index === 0 && found) return found;
  }
  return 0;
}

/** "Krämig gryta!" as it would be in an address: "kramig-gryta". */
const slug = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "");

/** The web address that someone typed, or "" if it isn't one. */
function toAddress(text: string): URL | undefined {
  const typed = text.trim();
  const url = typed ? URL.parse(typed.includes("://") ? typed : `https://${typed}`) : null;
  return url && /^https?:$/.test(url.protocol) ? url : undefined;
}

/** What the HTML of a copied page tells besides its text. */
export interface Page {
  headings: string[];
  images: PageImage[];
}

export interface PageImage {
  /** As written: a web address, or blob: or data: if the browser copied the image too. */
  src: string;
  alt: string;
  /** Known to be smaller than a photo would be. */
  small: boolean;
  /** How many of the headings come before it. */
  headings: number;
}

export interface Pasted {
  content: RecipeContent;
  /** The address of what's probably the photo. */
  photo?: string;
}

/** Reads copied HTML. Nothing in it runs or loads. */
export function readPage(html: string): Page {
  const page: Page = { headings: [], images: [] };
  for (const e of new DOMParser().parseFromString(html, "text/html").querySelectorAll<HTMLElement>("h1, img")) {
    if (e.tagName === "H1") {
      const text = e.textContent.replace(/\s+/g, " ").trim();
      if (text) page.headings.push(text);
      continue;
    }
    const attribute = (name: string) => e.getAttribute(name)?.trim() ?? "";
    const sides = [attribute("width"), attribute("height"), e.style.width, e.style.height].filter((s) => /^[\d.]+(px)?$/.test(s)).map(parseFloat);
    page.images.push({ src: attribute("src"), alt: attribute("alt"), small: sides.some((s) => s < 120), headings: page.headings.length });
  }
  return page;
}

/** The image that's named after the recipe, or else the first one after its heading. */
export function findPhoto(images: PageImage[], title: string, heading: number, address?: URL): string | undefined {
  const name = slug(title);
  const usable = images.flatMap((image) => {
    if (image.small) return [];
    if (/^(?:blob:|data:image\/(?:jpeg|png|webp|avif))/.test(image.src)) return [{ ...image, file: "" }];
    const url = URL.parse(image.src, address?.href);
    if (!url || !/^https?:$/.test(url.protocol) || /\.(?:svg|gif)$/i.test(url.pathname)) return [];
    return [{ ...image, src: url.href, file: slug(url.pathname) }];
  });
  const named = name.length > 3 ? usable.find((i) => slug(i.alt).includes(name) || i.file.includes(name)) : undefined;
  return (named ?? (heading < 0 ? undefined : usable.find((i) => i.headings === heading + 1)))?.src;
}

/** Where the ingredients start and end, and where the steps start. */
function findParts(lines: string[]): { start: number; end: number; steps: number } | undefined {
  const isSteps = (i: number) => stepsHeading.test(lines[i]!) && !minutes(lines[i + 1] ?? "");
  const next = (from: number, is: (i: number) => boolean) => {
    for (let i = from; i < lines.length; i++) if (is(i)) return i;
    return -1;
  };
  const parts = (start: number) => {
    const heading = next(start, isSteps);
    const stop = next(start, (i) => (isShort(lines[i]!) && after.test(lines[i]!)) || (heading < 0 && isSentence(lines[i]!)));
    const end = Math.min(...[heading, stop, lines.length].filter((i) => i >= 0));
    return { start, end, steps: heading < 0 ? end : heading + 1 };
  };
  // Menus and tabs use the same words, so it's the heading with ingredients under it.
  let best: ReturnType<typeof parts> | undefined;
  let most = 0;
  lines.forEach((line, i) => {
    if (!isShort(line) || !ingredientsHeading.test(line)) return;
    const found = parts(i + 1);
    const amounts = lines.slice(found.start, found.end).filter(hasAmount).length;
    if (amounts > most) [best, most] = [found, amounts];
  });
  if (best) return best;
  const first = next(0, (i) => hasAmount(lines[i]!) && !isSentence(lines[i]!) && lines.slice(i + 1, i + 4).some(hasAmount));
  if (first >= 0) return parts(first);
  const heading = next(0, isSteps);
  return heading < 0 ? undefined : { start: heading, end: heading, steps: heading + 1 };
}

/** Puts together amounts and names that the page has in separate columns. */
function joinAmounts(lines: string[]): string[] {
  const out: string[] = [];
  let amount = "";
  for (const line of lines) {
    const { quantity, name } = parseIngredient(line);
    if (quantity !== null && !name) {
      amount = `${amount} ${line}`.trim();
      continue;
    }
    out.push(`${amount} ${line}`.trim());
    amount = "";
  }
  return out;
}

/**
 * Reads a recipe from text. Its address and the page's HTML help to find the
 * title and the photo, if they're known. Returns nothing without ingredients
 * or steps.
 */
export function readPasted(text: string, from: { address?: string; page?: Page } = {}): Pasted | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/[\u00ad\u200b]/g, "").replace(/\s+/g, " ").trim().replace(box, "").replace(stepper, "$1"))
    .filter((l) => l);
  const parts = findParts(lines);
  if (!parts) return undefined;

  const isButton = (line: string) => (isShort(line) && button.test(line)) || !/[\p{L}\p{N}]/u.test(line);
  const ingredients = parseIngredientLines(joinAmounts(lines.slice(parts.start, parts.end).filter((l) => !isButton(l) && !isServings(l))).join("\n"), "import");
  const rest = lines.slice(parts.steps);
  const stop = rest.findIndex((l) => isShort(l) && (after.test(l) || ingredientsHeading.test(l)));
  const steps: Line[] = parseStepLines(
    rest
      .slice(0, stop < 0 ? undefined : stop)
      .filter((l) => !(isShort(l) && stepButton.test(l)) && !stepNumber.test(l))
      .map((l) => (isShort(l) && l.endsWith(":") ? `# ${l}` : l))
      .join("\n"),
  );
  if (ingredients.length === 0 && steps.length === 0) return undefined;

  const address = toAddress(from.address ?? "");
  const path = address ? slug(address.pathname) : "";
  const before = lines.slice(0, parts.start);
  const mayBeTitle = (l: string) => l.length > 2 && l.length <= 120 && !isButton(l) && !isServings(l) && !minutes(l) && !ingredientsHeading.test(l) && !stepsHeading.test(l);
  const titles = before.filter(mayBeTitle);
  const inAddress = titles.filter((l) => slug(l).length > 3 && `-${path}-`.includes(`-${slug(l)}-`)).sort((a, b) => b.length - a.length)[0];
  const headings = from.page?.headings ?? [];
  // Some sites have their own name as a heading as well.
  const heading = Math.max(headings.findIndex((h) => inAddress && slug(h) === slug(inAddress)), headings.length === 1 ? 0 : -1);
  const title = headings[heading] ?? inAddress ?? headings.at(-1) ?? titles[0] ?? "";
  const photo = findPhoto(from.page?.images ?? [], title, headings.indexOf(title), address);
  const about = before.slice(before.indexOf(title) + 1).filter((l) => l !== title && l.length >= 60);

  let prepMinutes = 0;
  let cookMinutes = 0;
  before.forEach((line, i) => {
    const found = minutes(line);
    if (!found) return;
    if (/förbered|prep/i.test(/\p{L}{4}/u.test(line) ? line : (before[i - 1] ?? ""))) prepMinutes ||= found;
    else cookMinutes ||= found;
  });

  const content: RecipeContent = {
    fields: {
      title,
      ...findServings(lines.slice(0, parts.end)),
      prepMinutes: prepMinutes || null,
      cookMinutes: cookMinutes || null,
      notes: about[0] ?? "",
      sourceName: address?.hostname.replace(/^www\./, "") ?? "",
      sourceUrl: address?.href ?? "",
      photoUrl: photo && /^https?:/.test(photo) ? photo : "",
    },
    ingredients,
    steps,
    tags: [],
  };
  return { content, ...(photo && { photo }) };
}

function findServings(lines: string[]): ReturnType<typeof parseServings> {
  const label = /^(?:antal )?(?:portioner|servings?|serves)\s*:?$/i;
  for (const [i, line] of lines.entries()) {
    const text = line.replace(ingredientsHeading, "").replace(/^\s*[:(]\s*|\)$/g, "").trim();
    if (!text) continue;
    const alone = /^\d+$/.test(text);
    if (alone ? label.test(lines[i - 1] ?? "") || label.test(lines[i + 1] ?? "") : isServings(text)) {
      const m = servings.exec(text)!;
      return parseServings(`${m[1]!} ${m[2] ?? ""}`);
    }
  }
  return { servings: null, servingsUnit: "" };
}
