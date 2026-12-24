import type { Fields } from "./protocol.ts";

/**
 * Applies written fields, keeping whichever value is newer field by field.
 * internal/store/merge.go is the other implementation, and testdata/merge.json
 * holds the cases both must agree on.
 */
export function merge(into: { fields: Fields; stamps: Record<string, string> }, written: Fields, stamp: string): void {
  for (const [name, value] of Object.entries(written)) {
    if (stamp > (into.stamps[name] ?? "")) {
      into.fields[name] = value;
      into.stamps[name] = stamp;
    }
  }
}
