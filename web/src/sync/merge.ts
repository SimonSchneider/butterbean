import { addQuantities, subtractQuantities } from "../quantities.ts";
import { maxLength, merging, workedOutFrom, type Merge } from "../schema.gen.ts";
import type { Entity, Json, Op } from "./protocol.ts";
import { mergeTexts } from "./words.ts";

/**
 * Applies an edit to an entity, field by field. An edit that says what the
 * values were before is combined with what others did meanwhile, if the schema
 * says how. Otherwise the last write wins.
 *
 * internal/store/merge.go is the other implementation, which also keeps what
 * was lost. testdata/merge.json and testdata/conflicts.json hold cases that
 * both must agree on.
 */
export function merge(into: Pick<Entity, "type" | "fields" | "stamps">, op: Pick<Op, "fields" | "was" | "add" | "take" | "stamp">): void {
  const { fields, stamps } = into;
  const before = { ...fields };
  const from = workedOutFrom[into.type] ?? {};
  const set = (name: string, value: Json, stamp: string) => {
    fields[name] = value;
    stamps[name] = stamp;
  };
  for (const [name, value] of Object.entries(op.fields)) {
    if (from[name] !== undefined && from[name] in op.fields) continue;
    const how = merging[into.type]?.[name];
    const now = fields[name];
    const stamp = stamps[name] ?? "";
    const was = op.was?.[name];
    const later = op.stamp > stamp;
    const delta = how === "amounts" && stamp !== op.stamp && (op.add?.[name] || op.take?.[name]);
    if (!how || was === undefined || !stamp || (!delta && same(now, value))) {
      if (later) set(name, value, op.stamp);
    } else if (same(now, was)) {
      set(name, value, later ? op.stamp : mergedStamp(stamp));
    } else {
      const combined = combine(into.type, name, how, was, now, value, op, later);
      if (combined === undefined) {
        if (later) set(name, value, op.stamp);
      } else if (!same(now, combined)) set(name, combined, mergedStamp(later ? op.stamp : stamp));
    }
  }
  for (const [name, value] of Object.entries(op.fields)) {
    const source = from[name];
    if (source === undefined || !(source in op.fields)) continue;
    if (same(fields[source], op.fields[source])) set(name, value, stamps[source]!);
    else if (!same(fields[source], before[source])) set(name, null, stamps[source]!);
  }
}

/** Makes one value of two changes, or returns undefined if it can't. */
function combine(type: string, name: string, how: Merge, was: Json, now: Json | undefined, value: Json, op: Pick<Op, "add" | "take">, later: boolean): string | undefined {
  const text = (v: Json | undefined) => (typeof v === "string" ? v : "");
  let out: string | undefined;
  if (how === "words" || how === "prose") {
    const [first, second] = later ? [now, value] : [value, now];
    out = mergeTexts(text(was), text(first), text(second), how === "prose");
  } else if (how === "amounts") {
    const [added, taken] = [text(op.add?.[name]), text(op.take?.[name])];
    if (added || taken) out = subtractQuantities(addQuantities(text(now), added), taken);
  }
  const longest = (maxLength as Record<string, Record<string, number>>)[type]?.[name] ?? 0;
  return out !== undefined && out.length <= longest ? out : undefined;
}

/** A field that was never written has its default, and null means the same. */
const same = (a: Json | undefined, b: Json | undefined) => plain(a) === plain(b);
const plain = (v: Json | undefined) => (v === undefined || v === "" || v === false ? null : v);

/** For a value that's nobody's own. */
const mergedStamp = (stamp: string) => `${stamp.slice(0, 17)}merged00`;
