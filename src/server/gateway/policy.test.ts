import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, loadPolicy, Policy } from "./policy.js";

const shipped = loadPolicy();
const DEFAULT_DENY = { decision: "deny", ruleId: "default-deny" };

test("the scoped agent may post only to exactly #eng-bugs", () => {
  assert.deepEqual(evaluate(shipped, "agent:bug-summarizer", "slack_post_message", { channel: "#eng-bugs", text: "x" }),
    { decision: "allow", ruleId: "bug-summarizer-post-eng-bugs" });
  for (const channel of ["#eng-bugs ", "#ENG-BUGS", "#general", "eng-bugs", undefined, ["#eng-bugs"]]) {
    assert.deepEqual(evaluate(shipped, "agent:bug-summarizer", "slack_post_message", { channel, text: "x" }), DEFAULT_DENY, `channel=${JSON.stringify(channel)}`);
  }
});

test("the scoped agent cannot reach the database or read Slack; Helen's token can", () => {
  assert.deepEqual(evaluate(shipped, "agent:bug-summarizer", "db_query", { sql: "SELECT 1" }), DEFAULT_DENY);
  assert.deepEqual(evaluate(shipped, "agent:bug-summarizer", "slack_read_channel", { channel: "#eng-bugs" }), DEFAULT_DENY);
  assert.deepEqual(evaluate(shipped, "user:helen", "db_query", { sql: "SELECT 1" }), { decision: "allow", ruleId: "helen-user-token" });
});

test("unknown and near-miss principals get default-deny", () => {
  for (const p of ["agent:unknown", "agent:Bug-Summarizer", "user:helen ", "", "*"]) {
    assert.deepEqual(evaluate(shipped, p, "jira_search", {}), DEFAULT_DENY, `principal=${JSON.stringify(p)}`);
  }
});

test("a deny wins over an allow regardless of rule order", () => {
  const deny = { id: "no-db", effect: "deny", principal: "user:helen", tools: ["db_*"] };
  const allow = { id: "all", effect: "allow", principal: "user:helen", tools: ["*"] };
  for (const rules of [[allow, deny], [deny, allow]]) {
    const policy = Policy.parse({ rules });
    assert.deepEqual(evaluate(policy, "user:helen", "db_query", {}), { decision: "deny", ruleId: "no-db" });
    assert.deepEqual(evaluate(policy, "user:helen", "jira_search", {}), { decision: "allow", ruleId: "all" });
  }
});

test("matches must match the whole value", () => {
  const policy = Policy.parse({ rules: [{ id: "eng", effect: "allow", principal: "a", tools: ["t"], args: { channel: { matches: "#eng-.*" } } }] });
  assert.equal(evaluate(policy, "a", "t", { channel: "#eng-bugs" }).decision, "allow");
  assert.equal(evaluate(policy, "a", "t", { channel: "#leak#eng-bugs" }).decision, "deny");
});

test("malformed policies fail closed at load time", () => {
  const bad = [
    "",
    "rules:\n  - { id: x, efect: allow, principal: a, tools: [t] }",
    "rules:\n  - { id: X_1, effect: allow, principal: a, tools: [t] }",
    "rules:\n  - { id: x, effect: allow, principal: a, tools: [] }",
    "rules:\n  - { id: x, effect: allow, principal: a, tools: [t], args: { channel: { equal: '#a' } } }",
    // An empty condition would allow every value of the argument.
    "rules:\n  - { id: x, effect: allow, principal: a, tools: [t], args: { channel: {} } }",
    // A bad regex would throw at call time, before the call is logged.
    "rules:\n  - { id: x, effect: allow, principal: a, tools: [t], args: { channel: { matches: '(' } } }",
  ];
  for (const text of bad) assert.throws(() => loadPolicy(text), Error, JSON.stringify(text));
});
