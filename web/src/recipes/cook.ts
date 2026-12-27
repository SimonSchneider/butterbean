// What cooking needs to know about a recipe, read from its text so that any
// recipe works without preparation: which ingredients need work beforehand,
// which of them a step uses, and which times are worth a timer.
import { fold, stem } from "../names.ts";
import { parseIngredient } from "./ingredient.ts";
import type { Line } from "./lines.ts";

type Text = Pick<Line, "text" | "heading">;

/** The basic forms a word in a step may have: "löken" is lök, and "paprikan" paprika. */
function forms(word: string): { all: Set<string>; definite: boolean } {
  const all = new Set([stem(word)]);
  let definite = false;
  for (const ending of ["en", "et", "na", "n", "t"]) {
    if (!word.endsWith(ending) || word.length - ending.length < 3) continue;
    all.add(stem(word.slice(0, -ending.length)));
    if (ending.length === 2) definite = true;
  }
  return { all, definite };
}

const words = (text: string) => fold(text).match(/\p{L}+/gu) ?? [];

/** The noun and the words that distinguish it from others, as in "gul lök". */
function ingredientWords(name: string) {
  const plain = name.replace(/\s(?:till|för|for|to|i|in|med|with|på|av|of|eller|or)\s.*$/iu, "");
  const qualifiers = words(plain).map(stem);
  return { noun: qualifiers.pop() ?? "", qualifiers };
}

/** Each line with the heading above it. */
function underHeadings<T extends Text>(lines: T[]): { line: T; heading: string }[] {
  let heading = "";
  return lines.flatMap((line) => {
    if (!line.heading) return { line, heading };
    heading = fold(line.text);
    return [];
  });
}

/**
 * The ingredients that each step is the first to mention, for steps without
 * the headings. An ingredient that no step names isn't in any.
 */
export function ingredientsOfSteps<T extends Text & { was?: string }>(steps: Text[], ingredients: T[]): T[][] {
  const left = new Set(underHeadings(ingredients).map((i) => ({ ...i, ...ingredientWords(parseIngredient(i.line.was ?? i.line.text).name) })));
  const all = [...left].filter((i) => i.noun);
  return underHeadings(steps).map(({ line, heading }) => {
    const found = new Set<T>();
    const tokens = words(line.text);
    for (const [index, word] of tokens.entries()) {
      const { all: said, definite } = forms(word);
      let hits = all.filter((i) => said.has(i.noun));
      if (hits.length === 0) {
        // "Riset" is the jasminris, if there's no other ris.
        hits = all.filter((i) => [...said].some((w) => (w.length > 3 || (definite && w.length === 3)) && (i.noun.endsWith(w) || i.noun.startsWith(w))));
      }
      // Both the sauce and the mash may have butter.
      const here = hits.filter((i) => i.heading && i.heading === heading);
      if (here.length) hits = here;
      for (let distance = 1; hits.length > 1 && distance <= index; distance++) {
        const qualifier = stem(tokens[index - distance]!);
        hits = hits.filter((i) => i.qualifiers.at(-distance) === qualifier);
      }
      if (hits.length === 1 && left.delete(hits[0]!)) found.add(hits[0]!.line);
    }
    return ingredients.filter((i) => found.has(i));
  });
}

// What people do to an ingredient themselves, in any form of the words. Not
// "kokta" or "torkade", which are mostly bought that way.
const work =
  /(?<!\p{L})(?:(?:fin|grov)?(?:hack|riv)(?:ad|at|ade|en|et|na)|(?:tunt?|fin|grov|färsk)?(?:skiva|tärna|strimla|skala|pressa|klyfta|krossa|mosa|dela|halvera|ansa|tina|smula|plocka|rosta|rensa|mortla)(?:d|t|de)|skölj(?:d|t|da)|avrunn(?:en|et|a)|urkärna(?:d|t|de)|(?:grov|fin)?skur(?:en|et|na)|klipp(?:t|ta)|separera(?:d|t|de)|smäl(?:t|ta)|rumsvarm(?:t|a)?|saften|skalet|zesten|kuber|tärningar|bitar|klyftor|strimlor|stavar|slantar|chopped|grated|sliced|diced|minced|peeled|crushed|melted|softened|rinsed|drained|shredded|cubed|halved|quartered|thawed|trimmed|mashed|torn|cut|zest|juice)(?!\p{L})/iu;
const alternative = /^(?:eller|or|t\.?\s?ex|ex\.|e\.g|à|ca)(?!\p{L})/iu;

/** Whether there's something to do to an ingredient before cooking: its preparation says so, or the line itself, as in "1 lök, hackad". */
export function needsWork(line: Pick<Line, "text" | "preparation">): boolean {
  return Boolean(line.preparation) || parseIngredient(line.text).note.split(", ").some((part) => work.test(part) && !alternative.test(part));
}

export interface StepTime {
  seconds: number;
  /** As it's written: "10–15 minuter". */
  text: string;
}

const time = /(?:(\d+(?:[.,]\d+)?)?\s*(½)|(\d+(?:[.,]\d+)?))(?:\s*(?:-|–|till|to)\s*\d+(?:[.,]\d+)?)?\s*(timmar|timme|tim|hours?|hrs?|h|minuter|minutes?|minut|mins?|sekunder|seconds?|sek)(?!\p{L})(?:\s*(?:och|and)?\s*(\d+)\s*(?:minuter|minutes?|mins?)(?!\p{L}))?/giu;

/** The times in a step that are worth a timer. Of "10–15 minutes" it's the first, as that's when to have a look. */
export function timesIn(text: string): StepTime[] {
  const out: StepTime[] = [];
  for (const m of text.matchAll(time)) {
    const n = Number((m[1] ?? m[3] ?? "0").replace(",", ".")) + (m[2] ? 0.5 : 0);
    const unit = m[4]!.toLowerCase();
    const seconds = Math.round(n * (/^[th]/.test(unit) ? 3600 : unit.startsWith("m") ? 60 : 1)) + Number(m[5] ?? 0) * 60;
    // Half a day in the fridge is for the calendar.
    if (seconds >= 20 && seconds <= 6 * 3600) out.push({ seconds, text: m[0].trim() });
  }
  return out;
}

/** "7:42", or "1:05:00" from an hour on. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60);
  return minutes < 60 ? `${minutes}:${two(s % 60)}` : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(s % 60)}`;
}
