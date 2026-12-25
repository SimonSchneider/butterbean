import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, deviceName, encode } from "../src/passkeys.ts";

test("bytes survive being sent as text", () => {
  for (const bytes of [[], [0], [251, 255, 254], [1, 2, 3, 4]]) {
    const text = encode(Uint8Array.from(bytes).buffer);
    assert.match(text, /^[\w-]*$/);
    assert.deepEqual([...decode(text)], bytes);
  }
});

test("a passkey is named after the device", () => {
  assert.equal(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "iPhone");
  assert.equal(deviceName("Mozilla/5.0 (Linux; Android 15; Pixel 9)"), "Android");
  assert.equal(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "Mac");
  assert.equal(deviceName("something new"), "Passkey");
});
