import assert from "node:assert/strict";
import { test } from "node:test";
import { formatEth4, shorten, shortStringSlot } from "../lib/rpc.ts";

test("balances are formatted the way the app shows them", () => {
  assert.equal(formatEth4(0n), "0.0000");
  assert.equal(formatEth4(1_500_000_000_000_000_000n), "1.5000");
  assert.equal(formatEth4(1_499_812_345_678_901_234n), "1.4998");
  assert.equal(formatEth4(999_950_000_000_000_000n), "1.0000");
  assert.equal(formatEth4(9_998_999_400_000_000_000_000n), "9998.9994");
});

test("addresses and hashes are shortened the way the app shows them", () => {
  assert.equal(shorten("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"), "0xf39F...2266");
});

test("a short string's storage slot holds its bytes and twice its length", () => {
  // "Building Unstoppable Apps!!!" is 28 bytes, so the last byte is 56 = 0x38.
  assert.equal(
    shortStringSlot("Building Unstoppable Apps!!!"),
    "0x4275696c64696e6720556e73746f707061626c65204170707321212100000038",
  );
  assert.equal(shortStringSlot(""), `0x${"0".repeat(64)}`);
  assert.throws(() => shortStringSlot("x".repeat(32)), /31 bytes/);
});
