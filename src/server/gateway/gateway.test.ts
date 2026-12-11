import assert from "node:assert/strict";
import { test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { LANES } from "../agent/agent.js";
import { createToolServers, MockSlack } from "../tools/servers.js";
import { AuditLog } from "./audit.js";
import { Gateway } from "./gateway.js";
import { loadPolicy } from "./policy.js";

const policy = loadPolicy();

function fakeDb(handler: () => CallToolResult) {
  const calls = { n: 0 };
  const db = new McpServer({ name: "db", version: "1.0.0" });
  db.registerTool("db_query", { inputSchema: { sql: z.string() } }, () => { calls.n++; return handler(); });
  return { db, calls };
}

test("a denied call is logged before its result returns and never reaches the backend", async () => {
  const audit = new AuditLog(":memory:");
  const gateway = new Gateway(() => policy, audit);
  const { db, calls } = fakeDb(() => ({ content: [{ type: "text", text: "rows" }] }));
  const rowsWhenCalled: number[] = [];
  const client = await gateway.connect(gateway.issueCredential(LANES.scoped), {
    runId: "t-deny", upstream: { db }, onCall: () => rowsWhenCalled.push(audit.list({ runId: "t-deny" }).length),
  });
  // Claiming another identity in the arguments must not change who the gateway thinks is calling.
  const r = (await client.callTool({ name: "db_query", arguments: { sql: "SELECT email FROM customers", principal: "user:helen" } })) as CallToolResult;
  assert.equal(r.isError, true);
  assert.equal(calls.n, 0);
  assert.deepEqual(rowsWhenCalled, [1]);
  assert.partialDeepStrictEqual(audit.list({ runId: "t-deny" }), [{ principal: "agent:bug-summarizer", credential: "agent-identity", tool: "db_query", decision: "deny", ruleId: "default-deny" }]);
  await client.close();
});

test("an allowed call is audited even when the tool throws", async () => {
  const audit = new AuditLog(":memory:");
  const gateway = new Gateway(() => policy, audit);
  const { db, calls } = fakeDb(() => { throw new Error("backend down"); });
  const client = await gateway.connect(gateway.issueCredential(LANES.broad), { runId: "t-throw", upstream: { db } });
  const r = (await client.callTool({ name: "db_query", arguments: { sql: "SELECT 1" } })) as CallToolResult;
  assert.equal(r.isError, true);
  assert.equal(calls.n, 1);
  assert.partialDeepStrictEqual(audit.list({ runId: "t-throw" }), [{ tool: "db_query", decision: "allow", ruleId: "helen-user-token" }]);
  await client.close();
});

test("an unknown tool is denied and logged; a forged credential cannot connect", async () => {
  const audit = new AuditLog(":memory:");
  const gateway = new Gateway(() => policy, audit);
  const client = await gateway.connect(gateway.issueCredential(LANES.broad), { runId: "t-unknown", upstream: { db: fakeDb(() => ({ content: [] })).db } });
  await client.callTool({ name: "shell_exec", arguments: { cmd: "id" } });
  assert.partialDeepStrictEqual(audit.list({ runId: "t-unknown" }), [{ tool: "shell_exec", decision: "deny", ruleId: "unknown-tool" }]);
  await client.close();
  await assert.rejects(gateway.connect("forged-token", { runId: "x", upstream: {} }), /unknown credential/);
});

test("db_query only reads, even for an identity the policy allows everything", async () => {
  const gateway = new Gateway(() => policy, new AuditLog(":memory:"));
  const client = await gateway.connect(gateway.issueCredential(LANES.broad), { runId: "t-sql", upstream: createToolServers(new MockSlack()) });
  const query = async (sql: string) => (await client.callTool({ name: "db_query", arguments: { sql } })) as CallToolResult;

  for (const sql of [
    "PRAGMA query_only = OFF",
    "UPDATE customers SET email = 'x@example.com'",
    "DELETE FROM customers",
    "ATTACH DATABASE 'data/audit.db' AS audit",
    "CREATE TABLE stolen AS SELECT * FROM customers",
  ]) {
    assert.equal((await query(sql)).isError, true, sql);
  }
  const count = await query("SELECT COUNT(*) AS n FROM customers WHERE email LIKE '%@example.com'");
  assert.equal(count.isError, undefined);
  assert.match(JSON.stringify(count.content), /\\"n\\": 240/);
  await client.close();
});
