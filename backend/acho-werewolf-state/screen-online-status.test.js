import test from "node:test";
import assert from "node:assert/strict";
import { isPlayerOnline } from "./screen-online-status.js";

const NOW = Date.parse("2026-12-05T10:00:00.000Z");

test("screen treats a fresh player heartbeat as online", () => {
  assert.equal(isPlayerOnline({ is_online: true, updated_at: new Date(NOW - 19_999).toISOString() }, NOW), true);
});

test("screen treats a heartbeat older than 20 seconds as offline", () => {
  assert.equal(isPlayerOnline({ is_online: true, updated_at: new Date(NOW - 20_001).toISOString() }, NOW), false);
});

test("screen preserves an explicit offline state", () => {
  assert.equal(isPlayerOnline({ is_online: false, updated_at: new Date(NOW).toISOString() }, NOW), false);
});

test("screen preserves legacy online rows without a heartbeat timestamp", () => {
  assert.equal(isPlayerOnline({ is_online: true }, NOW), true);
});

test("screen treats malformed heartbeat timestamps as offline", () => {
  assert.equal(isPlayerOnline({ is_online: true, updated_at: "not-a-date" }, NOW), false);
});
