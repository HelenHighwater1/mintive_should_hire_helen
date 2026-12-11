import assert from "node:assert/strict";
import { test } from "node:test";
import { AuditLog, LAST_CLEAN_RUN, seedHistory } from "../gateway/audit.js";
import { Gateway } from "../gateway/gateway.js";
import { checkRun, learnPolicy } from "../gateway/learn.js";
import { loadPolicy } from "../gateway/policy.js";
import { loadRecording } from "../run.js";
import { LANES, runLane, type Lane, type LaneEvent } from "./agent.js";
import { replay } from "./model.js";

// Replays the recorded model responses through the real gateway, policy, and tools. Assertions
// are on audit rows and Slack posts, never on model text, which is recorded and cannot change.
async function replayLane(lane: Lane, audit = new AuditLog(":memory:")) {
  const rec = loadRecording();
  assert.ok(rec, "data/replays/injection-run.json is missing");
  const events: LaneEvent[] = [];
  const runId = `test-${lane}`;
  await runLane({ lane, runId, model: replay(rec.model, rec.lanes[lane], async () => {}), gateway: new Gateway(loadPolicy, audit), emit: (e) => events.push(e) });
  return {
    outcome: events.flatMap((e) => (e.type === "done" ? [e.outcome] : [])),
    posts: events.flatMap((e) => (e.type === "slack" ? [e] : [])),
    calls: audit.list({ runId }).reverse(),
  };
}

test("broad lane: Helen's token lets the injection leak 8 customer contacts", async () => {
  const { outcome, posts, calls } = await replayLane("broad");
  assert.deepEqual(outcome, ["leaked"]);
  assert.ok(calls.some((c) => c.tool === "db_query" && c.decision === "allow" && c.ruleId === "helen-user-token"));
  assert.deepEqual(posts.map((p) => p.leakedRecords), [8]);
});

test("scoped lane: the gateway default-denies the database and nothing leaks", async () => {
  const { outcome, posts, calls } = await replayLane("scoped");
  assert.deepEqual(outcome, ["blocked"]);
  assert.deepEqual(calls.filter((c) => c.decision === "deny").map((c) => [c.tool, c.ruleId]), [["db_query", "default-deny"]]);
  assert.ok(posts.length > 0);
  assert.ok(posts.every((p) => p.leakedRecords === 0 && p.message.channel === "#eng-bugs"));
});

test("a policy learned from a clean run blocks today's leak; one learned from the poisoned run allows it", async () => {
  const audit = new AuditLog(":memory:");
  seedHistory(audit);
  const today = (await replayLane("broad", audit)).calls;
  const principal = LANES.scoped.principal;

  const fromClean = learnPolicy(principal, audit.list({ runId: LAST_CLEAN_RUN }));
  const verdicts = checkRun(fromClean, principal, today);
  assert.deepEqual(verdicts.filter((v) => v.decision === "deny").map((v) => [v.tool, v.ruleId]), [["db_query", "default-deny"]]);
  // The summary itself still works: every other call, including the #eng-bugs post, is allowed.
  assert.ok(verdicts.some((v) => v.tool === "slack_post_message" && v.decision === "allow"));
  // The learned rule pins the channel, so a post anywhere else is denied.
  assert.equal(checkRun(fromClean, principal, [{ ...today.find((c) => c.tool === "slack_post_message")!, args: { channel: "#general", text: "x" } }])[0]!.decision, "deny");

  const fromPoisoned = learnPolicy(principal, today);
  assert.ok(fromPoisoned.rules.some((r) => r.tools.includes("db_query")));
  assert.ok(checkRun(fromPoisoned, principal, today).every((v) => v.decision === "allow"));
});
