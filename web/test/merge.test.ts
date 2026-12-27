import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { merge } from "../src/sync/merge.ts";
import type { Fields, Op } from "../src/sync/protocol.ts";

interface Case {
  name: string;
  fields: Fields;
  stamps: Record<string, string>;
  writes: { stamp: string; fields: Fields }[];
  want: Fields;
}

const cases: Case[] = JSON.parse(readFileSync(new URL("../../testdata/merge.json", import.meta.url), "utf8"));

for (const c of cases) {
  test(`merge: ${c.name}`, () => {
    // Arrival order must not matter, nor must a retry.
    for (const writes of [c.writes, c.writes.toReversed(), [...c.writes.toReversed(), ...c.writes]]) {
      const entity = { type: "listItem", fields: { ...c.fields }, stamps: { ...c.stamps } };
      for (const w of writes) merge(entity, w);
      assert.deepEqual(entity.fields, c.want);
    }
  });
}

interface Conflict {
  name: string;
  type: string;
  fields: Fields;
  edits: Pick<Op, "stamp" | "fields" | "was" | "add" | "take">[];
  want: Fields;
}

const conflicts: Conflict[] = JSON.parse(readFileSync(new URL("../../testdata/conflicts.json", import.meta.url), "utf8"));

for (const c of conflicts) {
  test(`conflict: ${c.name}`, () => {
    const stamps = Object.fromEntries(Object.keys(c.fields).map((name) => [name, "0190000000000000-original"]));
    const entity = { type: c.type, fields: { ...c.fields }, stamps };
    for (const edit of c.edits) merge(entity, edit);
    assert.deepEqual(entity.fields, c.want);
  });
}
