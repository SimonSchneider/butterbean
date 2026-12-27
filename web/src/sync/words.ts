// Merging two changes to one text, word by word. internal/store/words.go is the
// other implementation, and testdata/conflicts.json holds cases for both.

// The two languages disagree on what else is a space.
const wordsAndSpaces = /[ \t\r\n\u00a0]+|[^ \t\r\n\u00a0]+/g;
const onlySpaces = /^[ \t\r\n\u00a0]*$/;

/** Limits the work for texts that have little in common. */
const MAX_CELLS = 1_000_000;

/** Replaces the words of the original from and up to some place. */
interface Hunk {
  from: number;
  to: number;
  text: string;
}

const split = (text: string): string[] => text.match(wordsAndSpaces) ?? [];

/**
 * Makes both changes to a text, unless they are to the same words. In prose
 * they may touch, so that what both add at the end is kept.
 */
export function mergeTexts(was: string, earlier: string, later: string, prose: boolean): string | undefined {
  const words = split(was);
  const a = hunks(words, earlier);
  const b = hunks(words, later);
  let out = "";
  let at = 0;
  const apply = (h: Hunk) => {
    out += words.slice(at, h.from).join("") + h.text;
    at = h.to;
  };
  while (a.length > 0 && b.length > 0) {
    const [x, y] = [a[0]!, b[0]!];
    if (x.from === y.from && x.to === y.to && (x.text === y.text || (prose && x.from === x.to))) {
      apply({ ...x, text: x.text === y.text ? x.text : joinAdded(x.text, y.text) });
      a.shift();
      b.shift();
      continue;
    }
    const yFirst = y.from < x.from || (y.from === x.from && y.to < x.to);
    const [first, second] = yFirst ? [y, x] : [x, y];
    if (second.from < first.to) return undefined;
    if (!prose && onlySpaces.test(words.slice(first.to, second.from).join(""))) return undefined;
    apply(first);
    (yFirst ? b : a).shift();
  }
  [...a, ...b].forEach(apply);
  return out + words.slice(at).join("");
}

/** Joins what two people added in the same place. */
function joinAdded(a: string, b: string): string {
  if (b.startsWith(a)) return b;
  if (a.startsWith(b)) return a;
  return /[ \t\r\n]$/.test(a) || /^[ \t\r\n]/.test(b) ? a + b : `${a}\n${b}`;
}

/** What makes the words into the other text, in order. */
function hunks(words: string[], text: string): Hunk[] {
  const other = split(text);
  let start = 0;
  while (start < words.length && start < other.length && words[start] === other[start]) start++;
  let end = 0;
  while (end < words.length - start && end < other.length - start && words[words.length - 1 - end] === other[other.length - 1 - end]) end++;
  const a = words.slice(start, words.length - end);
  const b = other.slice(start, other.length - end);
  if (a.length === 0 && b.length === 0) return [];
  if (a.length * b.length > MAX_CELLS) return [{ from: start, to: start + a.length, text: b.join("") }];

  // Length of the longest common subsequence from i and j onwards.
  const width = b.length + 1;
  const common = new Int32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = a[i] === b[j] ? common[(i + 1) * width + j + 1]! + 1 : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  const same = () => i < a.length && j < b.length && a[i] === b[j];
  while (i < a.length || j < b.length) {
    if (same()) {
      i++;
      j++;
      continue;
    }
    const [fromA, fromB] = [i, j];
    while ((i < a.length || j < b.length) && !same()) {
      if (j >= b.length || (i < a.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) i++;
      else j++;
    }
    out.push({ from: start + fromA, to: start + i, text: b.slice(fromB, j).join("") });
  }
  return out;
}
