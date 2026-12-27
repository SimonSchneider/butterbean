// Ingredients and steps are entities, but people edit them as text with one
// line each. This turns one into the other.

export interface Line {
  text: string;
  heading: boolean;
  /** What to do with an ingredient before cooking. */
  preparation?: string;
}

export interface LineRow extends Line {
  id: string;
  position: number | null;
}

/** What to do to the rows so that they say what the text says. */
export interface LineChanges {
  created: (Line & { position: number })[];
  updated: { id: string; line?: Line; position?: number }[];
  removed: string[];
}

export function byPosition(a: LineRow, b: LineRow): number {
  return (a.position ?? 0) - (b.position ?? 0) || (a.id < b.id ? -1 : 1);
}

/** A spaced > starts a preparation. Escape it in ingredient text, including an already escaped sign. */
export function toText(lines: Line[], kind: "ingredients" | "steps" = "ingredients"): string {
  return lines.map((l) => {
    if (l.heading) return `# ${l.text}`;
    if (kind === "steps") return l.text;
    const text = l.text.replace(/(\s)(\\*)>(?=\s|$)/g, "$1$2\\>");
    return l.preparation ? `${text} > ${l.preparation}` : text;
  }).join("\n");
}

export function parseIngredientLines(text: string, source: "editor" | "import" = "editor"): Line[] {
  // "Sås:" on a line of its own is how most people write a heading.
  const lines = parseLines(text, /^[-•*·]\s+/, (line) => line.endsWith(":") && !/\d/.test(line));
  if (source === "import") return lines;
  return lines.map((line) => {
    if (line.heading) return line;
    // Keep comparisons such as "fat > 3%" and "(size > 2 cm)" as part of the ingredient.
    const separator = /\s+>(?=\s|$)(?!\s*\d+(?:[.,]\d+)?\s*%|[^()]*\))/.exec(line.text);
    const name = separator ? line.text.slice(0, separator.index) : line.text;
    const preparation = separator && line.text.slice(separator.index + separator[0].length).trim();
    return { text: name.replace(/(\s)\\(\\*)>(?=\s|$)/g, "$1$2>"), heading: false, ...(preparation && { preparation }) };
  });
}

export function parseStepLines(text: string): Line[] {
  return parseLines(text, /^(?:[-•*·]|\d{1,2}[.)])\s+/, () => false);
}

function parseLines(text: string, bullet: RegExp, isHeading: (line: string) => boolean): Line[] {
  const out: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = line.startsWith("#") || isHeading(line);
    const clean = heading ? line.replace(/^#+\s*/, "").replace(/:$/, "").trim() : line.replace(bullet, "").trim();
    if (clean) out.push({ text: clean, heading });
  }
  return out;
}

/**
 * Compares rows with their edited text. Lines that stay the same aren't
 * touched, so that edits others made to them meanwhile survive.
 */
export function diffLines(before: LineRow[], after: Line[]): LineChanges {
  const rows = [...before].sort(byPosition);
  const equal = (a: Line, b: Line) => a.text === b.text && a.heading === b.heading && (a.preparation ?? "") === (b.preparation ?? "");
  const same = (i: number, j: number) => equal(rows[i]!, after[j]!);

  // Length of the longest common subsequence from i and j onwards.
  const common = Array.from({ length: rows.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = rows.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i]![j] = same(i, j) ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }

  // The row for each line, if it has one already. Between unchanged lines,
  // the first changed row becomes the first changed line, and so on.
  const rowFor: (LineRow | undefined)[] = [];
  const removed: string[] = [];
  let i = 0;
  let j = 0;
  while (i < rows.length || j < after.length) {
    const gone: LineRow[] = [];
    const start = j;
    while ((i < rows.length || j < after.length) && !(i < rows.length && j < after.length && same(i, j))) {
      if (j >= after.length || (i < rows.length && common[i + 1]![j]! >= common[i]![j + 1]!)) gone.push(rows[i++]!);
      else j++;
    }
    for (let k = start; k < j; k++) rowFor[k] = gone.shift();
    removed.push(...gone.map((r) => r.id));
    if (i < rows.length && j < after.length) rowFor[j++] = rows[i++];
  }

  const positions = fillPositions(rowFor.map((r) => r?.position ?? undefined));
  const changes: LineChanges = { created: [], updated: [], removed };
  after.forEach((line, k) => {
    const row = rowFor[k];
    const position = positions[k]!;
    if (!row) {
      changes.created.push({ ...line, position });
      return;
    }
    const changed = !equal(row, line);
    const moved = row.position !== position;
    if (changed || moved) changes.updated.push({ id: row.id, ...(changed && { line }), ...(moved && { position }) });
  });
  return changes;
}

/** Fits new positions in between the known ones, or numbers all anew if there's no room. */
function fillPositions(known: (number | undefined)[]): number[] {
  const out = [...known];
  for (let k = 0; k < out.length; k++) {
    if (out[k] !== undefined) continue;
    let end = k;
    while (end < out.length && out[end] === undefined) end++;
    const prev = out[k - 1];
    const next = out[end];
    const n = end - k;
    for (let m = 0; m < n; m++) {
      if (prev !== undefined && next !== undefined) out[k + m] = prev + ((next - prev) * (m + 1)) / (n + 1);
      else if (next !== undefined) out[k + m] = next - n + m;
      else out[k + m] = (prev ?? -1) + m + 1;
    }
    k = end;
  }
  const filled = out as number[];
  return filled.every((p, k) => k === 0 || p > filled[k - 1]!) ? filled : filled.map((_, k) => k);
}

/** The lines under each heading. Those before the first one come without. */
export function sections<T extends Line>(lines: T[]): { heading?: string; lines: T[] }[] {
  const out: { heading?: string; lines: T[] }[] = [];
  for (const l of lines) {
    if (l.heading) out.push({ heading: l.text, lines: [] });
    else if (out.length === 0) out.push({ lines: [l] });
    else out.at(-1)!.lines.push(l);
  }
  return out;
}
