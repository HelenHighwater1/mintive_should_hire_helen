import assert from "node:assert/strict";
import { test } from "node:test";
import { RunLimiter } from "./limits.js";

const HOUR = 3_600_000;
const t0 = Date.UTC(2026, 11, 11, 12);

test("per-client hourly limit is exact at the window edge, and a refusal uses no quota", () => {
  const limiter = new RunLimiter(3, 50, ":memory:", false);
  for (const m of [0, 10, 20]) assert.equal(limiter.acquire("203.0.113.7", t0 + m * 60_000).ok, true);
  assert.deepEqual(limiter.acquire("203.0.113.7", t0 + 30 * 60_000), { ok: false, reason: "Runs are limited to 3 per hour from one address.", retryAfterSec: 1800 });
  assert.equal(limiter.acquire("203.0.113.7", t0 + HOUR - 1).ok, false);
  assert.equal(limiter.acquire("198.51.100.2", t0 + HOUR - 1).ok, true);
  assert.equal(limiter.acquire("203.0.113.7", t0 + HOUR).ok, true);
});

test("the daily cap holds across clients and resets at UTC midnight", () => {
  const limiter = new RunLimiter(3, 2, ":memory:", false);
  assert.equal(limiter.acquire("a", t0).ok, true);
  assert.equal(limiter.acquire("b", t0).ok, true);
  const refused = limiter.acquire("c", t0);
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.retryAfterSec, 12 * 3600);
  assert.equal(limiter.acquire("c", t0 + 12 * HOUR).ok, true);
});

test("live runs are one at a time until released", () => {
  const limiter = new RunLimiter(3, 50);
  assert.equal(limiter.acquire("a", t0).ok, true);
  assert.equal(limiter.acquire("b", t0).ok, false);
  limiter.release();
  assert.equal(limiter.acquire("b", t0).ok, true);
});
