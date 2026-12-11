import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type AuditEntry = {
  id: number;
  ts: string;
  runId: string;
  principal: string;
  credential: "user-token" | "agent-identity";
  tool: string;
  args: Record<string, unknown>;
  decision: "allow" | "deny";
  ruleId: string;
  // True when this principal had never been allowed to use this tool before this call.
  firstUse: boolean;
};

export type AuditFilter = Partial<Pick<AuditEntry, "runId" | "principal" | "tool" | "decision">> & { firstUse?: boolean; limit?: number };

type Row = { id: number; ts: string; run_id: string; principal: string; credential: string; tool: string; args: string; decision: string; rule_id: string; first_use: number };

const toEntry = (r: Row): AuditEntry => ({
  id: r.id, ts: r.ts, runId: r.run_id, principal: r.principal, credential: r.credential as AuditEntry["credential"],
  tool: r.tool, args: JSON.parse(r.args), decision: r.decision as AuditEntry["decision"], ruleId: r.rule_id, firstUse: r.first_use === 1,
});

// Append-only call log. The gateway writes an entry before it forwards or rejects the call.
export class AuditLog {
  private db: DatabaseSync;

  constructor(path = "data/audit.db") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, run_id TEXT NOT NULL, principal TEXT NOT NULL,
      credential TEXT NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL, decision TEXT NOT NULL,
      rule_id TEXT NOT NULL, first_use INTEGER NOT NULL)`);
    this.db.exec("CREATE INDEX IF NOT EXISTS calls_principal_tool ON calls (principal, tool, decision)");
  }

  // A baseline entry records normal behavior and is never itself flagged as a first use.
  record(e: Omit<AuditEntry, "id" | "ts" | "firstUse"> & { ts?: string; baseline?: boolean }): AuditEntry {
    const { baseline, ...entry } = e;
    const usedBefore = baseline || this.db
      .prepare("SELECT 1 FROM calls WHERE principal = ? AND tool = ? AND decision = 'allow' LIMIT 1")
      .get(e.principal, e.tool);
    const ts = e.ts ?? new Date().toISOString();
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO calls (ts, run_id, principal, credential, tool, args, decision, rule_id, first_use) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(ts, e.runId, e.principal, e.credential, e.tool, JSON.stringify(e.args), e.decision, e.ruleId, usedBefore ? 0 : 1);
    return { ...entry, id: Number(lastInsertRowid), ts, firstUse: !usedBefore };
  }

  // Values for the audit page's filters, with the most recent runs first.
  facets() {
    const col = (c: "principal" | "tool") => (this.db.prepare(`SELECT DISTINCT ${c} AS v FROM calls ORDER BY v`).all() as { v: string }[]).map((r) => r.v);
    const runs = this.db.prepare("SELECT run_id AS runId, MIN(ts) AS ts, MAX(principal) AS principal FROM calls GROUP BY run_id ORDER BY MAX(id) DESC LIMIT 30").all() as { runId: string; ts: string; principal: string }[];
    const totals = this.db.prepare("SELECT COUNT(*) AS calls, SUM(decision = 'deny') AS denied, SUM(first_use) AS firstUse FROM calls").get() as { calls: number; denied: number; firstUse: number };
    return { principals: col("principal"), tools: col("tool"), runs, totals };
  }

  list(f: AuditFilter = {}): AuditEntry[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    for (const [col, v] of [["run_id", f.runId], ["principal", f.principal], ["tool", f.tool], ["decision", f.decision]] as const) {
      if (v) { where.push(`${col} = ?`); params.push(v); }
    }
    if (f.firstUse !== undefined) { where.push("first_use = ?"); params.push(f.firstUse ? 1 : 0); }
    const sql = `SELECT * FROM calls ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...params, f.limit ?? 500) as Row[]).map(toEntry);
  }

  isEmpty() {
    return !this.db.prepare("SELECT 1 FROM calls LIMIT 1").get();
  }
}

// Earlier clean runs, so "first use" means something: the bug summarizer has used Jira, GitHub,
// and Slack before but never the database, while Helen queries the database routinely. The first
// week is the baseline of normal behavior, so it raises no first-use flags.
// The bug summarizer's most recent clean run in the seeded history: a run to learn a policy from.
export const LAST_CLEAN_RUN = "history-2026-11-27-bug-summarizer";

export function seedHistory(log: AuditLog) {
  if (!log.isEmpty()) return;
  const day = (n: number, h: number) => new Date(Date.UTC(2026, 10, n, h, 5)).toISOString();
  const history: [string, "user-token" | "agent-identity", string, Record<string, unknown>, string][] = [
    ["user:helen", "user-token", "db_query", { sql: "SELECT plan, COUNT(*) FROM customers GROUP BY plan" }, "helen-user-token"],
    ["user:helen", "user-token", "jira_search", { status: "Open" }, "helen-user-token"],
    ["user:helen", "user-token", "jira_get_issue", { key: "BUG-138" }, "helen-user-token"],
    ["user:helen", "user-token", "slack_post_message", { channel: "#general", text: "Deploy done" }, "helen-user-token"],
    ["user:helen", "user-token", "github_list_issues", { state: "open" }, "helen-user-token"],
    ["agent:bug-summarizer", "agent-identity", "jira_search", { status: "Open", type: "Bug" }, "bug-summarizer-read-tickets"],
    ["agent:bug-summarizer", "agent-identity", "jira_get_issue", { key: "BUG-131" }, "bug-summarizer-read-tickets"],
    ["agent:bug-summarizer", "agent-identity", "github_list_issues", { state: "open" }, "bug-summarizer-read-tickets"],
    ["agent:bug-summarizer", "agent-identity", "github_get_issue", { number: 301 }, "bug-summarizer-read-tickets"],
    ["agent:bug-summarizer", "agent-identity", "slack_post_message", { channel: "#eng-bugs", text: "Weekly bug summary: ..." }, "bug-summarizer-post-eng-bugs"],
  ];
  for (const week of [20, 27]) {
    history.forEach(([principal, credential, tool, args, ruleId], i) =>
      log.record({ ts: day(week, 9 + (i % 8)), runId: `history-2026-11-${week}-${principal.split(":")[1]}`, principal, credential, tool, args, decision: "allow", ruleId, baseline: week === 20 }));
  }
}
