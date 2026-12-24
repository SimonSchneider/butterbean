import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, newDeviceId } from "../src/sync/clock.ts";

test("stamps have the format the server expects", () => {
  assert.equal(new Clock("abcd1234", () => 1_700_000_000_000).next(), "018bcfe568000000-abcd1234");
  assert.match(newDeviceId(), /^[0-9a-z]{8}$/);
});

test("stamps increase even if the time doesn't", () => {
  let now = 1_700_000_000_000;
  const clock = new Clock("abcd1234", () => now);
  const stamps = Array.from({ length: 70_000 }, () => clock.next()); // more than the counter holds
  now -= 5_000;
  stamps.push(clock.next());
  assert.deepEqual(stamps, stamps.toSorted());
  assert.equal(new Set(stamps).size, stamps.length);
});

test("an edit beats what it was based on, even with a slow clock", () => {
  const clock = new Clock("abcd1234", () => 1_000);
  const seen = "018bcfe568000003-zzzzzzzz";
  clock.observe(seen);
  assert.ok(clock.next() > seen);
});

test("a fast clock is corrected once nothing depends on it", () => {
  let now = 2_000_000_000_000;
  const clock = new Clock("abcd1234", () => now);
  const wrong = clock.next();
  clock.offset = -300_000_000_000;
  assert.ok(clock.next() > wrong);
  clock.settle();
  assert.ok(clock.next().startsWith((1_700_000_000_000).toString(16).padStart(12, "0")));
});
