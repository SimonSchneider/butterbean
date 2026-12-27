// Quantities on shopping lists are text, as people write them: "2 + 500 g".
// internal/store/quantities.go is the other implementation, for merging, and
// testdata/conflicts.json holds cases for both.
import { maxLength } from "./schema.gen.ts";

/** Adds up what has the same unit and lists the rest: "2 + 500 g". */
export function addQuantities(a: string, b: string): string {
  const parts = split(a);
  for (const added of split(b)) {
    const y = amount(added);
    const i = parts.findIndex((p) => y && amount(p)?.unit === y.unit);
    if (!y || i < 0) parts.push(added);
    else parts[i] = write(amount(parts[i]!)!.n + y.n, y.unit, parts[i]! + added);
  }
  const sum = parts.join(" + ");
  return sum.length > maxLength.listItem.quantity ? a : sum;
}

/**
 * Takes away what has the same unit, down to nothing, but leaves at least
 * what's needed. That matters if someone lowered the amount by hand. What isn't
 * there is ignored.
 */
export function subtractQuantities(from: string, taken: string, needed = ""): string {
  const parts = split(from);
  const least = split(needed).map(amount);
  for (const less of split(taken)) {
    const y = amount(less);
    const i = parts.findIndex((p) => (y ? amount(p)?.unit === y.unit : p === less));
    if (i < 0) continue;
    const now = y ? amount(parts[i]!)!.n : 0;
    const keep = Math.max(0, ...least.map((l) => (l && l.unit === y?.unit ? l.n : 0)));
    const left = y ? Math.min(now, Math.max(now - y.n, keep)) : 0;
    if (round(left) <= 0) parts.splice(i, 1);
    else if (left !== now) parts[i] = write(left, y!.unit, parts[i]! + less);
  }
  return parts.join(" + ");
}

const split = (text: string): string[] => (text ? text.split(" + ") : []);

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Writes decimals the way that the original does. */
function write(n: number, unit: string, original: string): string {
  const text = String(round(n));
  return `${original.includes(",") ? text.replace(".", ",") : text}${unit && ` ${unit}`}`;
}

function amount(text: string): { n: number; unit: string } | undefined {
  const found = /^(\d+(?:[.,]\d+)?)\s*([^\d\s/.,-]*)$/.exec(text.trim());
  return found ? { n: Number(found[1]!.replace(",", ".")), unit: found[2]!.toLowerCase() } : undefined;
}
