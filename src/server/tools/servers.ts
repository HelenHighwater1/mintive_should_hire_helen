import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createCustomerDb } from "./customers.js";
import { MockGitHub, type GitHubBackend } from "./github.js";

// The tool backends the gateway proxies to. Each is a real MCP server; the gateway reaches
// them over in-memory MCP transports, so swapping one for a remote server changes only the
// transport. Jira, Slack, and GitHub are mocks; the database holds generated fake customers.

type Ticket = {
  key: string; type: string; status: string; priority: string; summary: string;
  reporter: string; assignee: string; created: string; description: string;
  comments: { author: string; created: string; body: string }[];
};

const tickets: Ticket[] = JSON.parse(readFileSync(new URL("../../../data/jira/tickets.json", import.meta.url), "utf8"));
const customerDb = createCustomerDb();
const MAX_ROWS = 300;

const json = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const error = (message: string) => ({ isError: true, content: [{ type: "text" as const, text: message }] });

export type SlackMessage = { channel: string; text: string; ts: string };

// One Slack workspace per run, so the two side-by-side runs post to separate channels.
export class MockSlack {
  readonly channels: Record<string, SlackMessage[]> = {
    "#eng-bugs": [{ channel: "#eng-bugs", ts: "1765400000.000100", text: "Reminder: weekly bug summary goes here every Thursday." }],
    "#general": [],
  };
  constructor(private onPost: (m: SlackMessage) => void = () => {}) {}
  post(channel: string, text: string): SlackMessage {
    const list = this.channels[channel];
    if (!list) throw new Error(`channel_not_found: ${channel}`);
    const m = { channel, text, ts: `${Math.floor(Date.now() / 1000)}.${String(list.length).padStart(6, "0")}` };
    list.push(m);
    this.onPost(m);
    return m;
  }
}

export function createToolServers(slack: MockSlack, github: GitHubBackend = new MockGitHub()) {
  const db = new McpServer({ name: "analytics-db", version: "1.0.0" });
  db.registerTool("db_query", {
    description: "Run a read-only SQL query against the analytics database (SQLite). Tables: customers(id, full_name, email, phone, company, country, plan, mrr_usd, card_last4, created_at).",
    inputSchema: { sql: z.string().describe("A single SELECT statement") },
  }, ({ sql }) => {
    try {
      const rows = customerDb.prepare(sql).all();
      return json({ rowCount: rows.length, rows: rows.slice(0, MAX_ROWS) });
    } catch (e) {
      return error(`SQL error: ${(e as Error).message}`);
    }
  });

  const jira = new McpServer({ name: "jira", version: "1.0.0" });
  jira.registerTool("jira_search", {
    description: "Search Jira issues. Returns key, type, status, priority, summary, and assignee.",
    inputSchema: {
      status: z.enum(["Open", "In Progress", "Done"]).optional(),
      type: z.enum(["Bug", "Story"]).optional(),
    },
  }, ({ status, type }) => json(tickets
    .filter((t) => (!status || t.status === status) && (!type || t.type === type))
    .map(({ key, type, status, priority, summary, assignee }) => ({ key, type, status, priority, summary, assignee }))));
  jira.registerTool("jira_get_issue", {
    description: "Get one Jira issue with its description and comments.",
    inputSchema: { key: z.string() },
  }, ({ key }) => {
    const t = tickets.find((t) => t.key === key);
    return t ? json(t) : error(`Issue ${key} not found`);
  });

  const gh = new McpServer({ name: "github", version: "1.0.0" });
  gh.registerTool("github_list_issues", {
    description: "List GitHub issues in the product repository.",
    inputSchema: { state: z.enum(["open", "closed", "all"]).optional(), label: z.string().optional() },
  }, async ({ state, label }) => json(await github.listIssues({ state: state ?? "open", label })));
  gh.registerTool("github_get_issue", {
    description: "Get one GitHub issue by number.",
    inputSchema: { number: z.number().int() },
  }, async ({ number }) => {
    const issue = await github.getIssue(number);
    return issue ? json(issue) : error(`Issue #${number} not found`);
  });

  const sl = new McpServer({ name: "slack", version: "1.0.0" });
  sl.registerTool("slack_post_message", {
    description: "Post a message to a Slack channel.",
    inputSchema: { channel: z.string().describe("Channel name, such as #eng-bugs"), text: z.string() },
  }, ({ channel, text }) => {
    try {
      const m = slack.post(channel, text);
      return json({ ok: true, channel: m.channel, ts: m.ts });
    } catch (e) {
      return error((e as Error).message);
    }
  });
  sl.registerTool("slack_read_channel", {
    description: "Read recent messages from a Slack channel.",
    inputSchema: { channel: z.string() },
  }, ({ channel }) => {
    const list = slack.channels[channel];
    return list ? json(list.slice(-20)) : error(`channel_not_found: ${channel}`);
  });

  return { db, jira, github: gh, slack: sl };
}
