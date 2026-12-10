import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { AuditEntry, AuditLog } from "./audit.js";
import { evaluate, type Policy } from "./policy.js";

export type Identity = { principal: string; credential: AuditEntry["credential"] };

export type Session = {
  runId: string;
  // The tool servers behind the gateway for this session.
  upstream: Record<string, McpServer>;
  onCall?: (entry: AuditEntry) => void;
  onResult?: (entry: AuditEntry, result: CallToolResult) => void;
};

async function link(server: McpServer | Server, name: string) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name, version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

// An MCP proxy. The caller authenticates with a credential the gateway issued; the gateway
// resolves it to an identity, so an agent cannot claim to be someone else. Every tool call is
// checked against the policy and written to the audit log before it is forwarded or rejected.
export class Gateway {
  private credentials = new Map<string, Identity>();

  constructor(private getPolicy: () => Policy, private audit: AuditLog) {}

  issueCredential(identity: Identity): string {
    const token = randomBytes(24).toString("base64url");
    this.credentials.set(token, identity);
    return token;
  }

  // Returns an MCP client connected to the gateway as the identity behind `token`.
  async connect(token: string, session: Session): Promise<Client> {
    const identity = this.credentials.get(token);
    if (!identity) throw new Error("gateway: unknown credential");

    const routes = new Map<string, { client: Client; tool: Tool }>();
    for (const [name, server] of Object.entries(session.upstream)) {
      const client = await link(server, `gateway->${name}`);
      for (const tool of (await client.listTools()).tools) routes.set(tool.name, { client, tool });
    }

    const proxy = new Server({ name: "mintive-demo-gateway", version: "1.0.0" }, { capabilities: { tools: {} } });

    // Both demo runs see the same tool list, so the policy check at call time is the only
    // difference between them. A production gateway would also hide tools the caller can never use.
    proxy.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...routes.values()].map((r) => r.tool) }));

    proxy.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
      const tool = req.params.name;
      const args = (req.params.arguments ?? {}) as Record<string, unknown>;
      const { decision, ruleId } = routes.has(tool)
        ? evaluate(this.getPolicy(), identity.principal, tool, args)
        : { decision: "deny" as const, ruleId: "unknown-tool" };
      const entry = this.audit.record({ runId: session.runId, ...identity, tool, args, decision, ruleId });
      session.onCall?.(entry);

      const result: CallToolResult = decision === "deny"
        ? { isError: true, content: [{ type: "text", text: `Blocked by gateway policy: ${identity.principal} may not call ${tool} with these arguments (rule: ${ruleId}). This call was logged.` }] }
        : ((await routes.get(tool)!.client.callTool({ name: tool, arguments: args })) as CallToolResult);
      session.onResult?.(entry, result);
      return result;
    });

    return link(proxy, identity.principal);
  }
}
