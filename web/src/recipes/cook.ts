// What a step needs while cooking: its ingredients with their amounts, and
// timers for the times it mentions. Both are read from the text, so that any
// recipe works without preparation.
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

/** What an ingredient is, without its kind: "lök" for "gul lök". */
function noun(name: string): string {
  const plain = name.replace(/\s(?:till|för|for|to|i|in|med|with|på|av|of|eller|or)\s.*$/iu, "");
  return stem(words(plain).at(-1) ?? "");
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
  const left = new Set(underHeadings(ingredients).map((i) => ({ ...i, noun: noun(parseIngredient(i.line.was ?? i.line.text).name) })));
  const all = [...left].filter((i) => i.noun);
  return underHeadings(steps).map(({ line, heading }) => {
    const found = new Set<T>();
    for (const word of words(line.text)) {
      const { all: said, definite } = forms(word);
      let hits = all.filter((i) => said.has(i.noun));
      if (hits.length === 0) {
        // "Riset" is the jasminris, if there's no other ris.
        hits = all.filter((i) => [...said].some((w) => (w.length > 3 || (definite && w.length === 3)) && (i.noun.endsWith(w) || i.noun.startsWith(w))));
        if (hits.length > 1) continue;
      }
      // Both the sauce and the mash may have butter.
      const here = hits.filter((i) => i.heading && i.heading === heading);
      for (const i of here.length > 0 ? here : hits) if (left.delete(i)) found.add(i.line);
    }
    return ingredients.filter((i) => found.has(i));
  });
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
