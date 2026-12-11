import type { AuditEntry } from "./audit.js";
import { evaluate, type Policy, type Rule } from "./policy.js";

// Arguments that decide where data goes. A learned rule pins them to the values the run used,
// so the agent can post to the channel it posted to, and nowhere else.
const SCOPE_ARGS: Record<string, string[]> = {
  slack_post_message: ["channel"],
  slack_read_channel: ["channel"],
};

// Learns a least-privilege policy for `principal` from the calls a run was allowed to make: one
// rule for the tools it used, plus a rule per tool whose scope arguments it pins. The result is
// only as trustworthy as the run: learning from a run that followed an injection makes the
// injected call part of the policy.
export function learnPolicy(principal: string, calls: AuditEntry[]): Policy {
  const slug = principal.split(":").at(-1)!.replace(/[^a-z0-9-]/g, "-");
  const allowed = calls.filter((c) => c.decision === "allow");
  const plain = [...new Set(allowed.filter((c) => !SCOPE_ARGS[c.tool]).map((c) => c.tool))].sort();
  const rules: Rule[] = [];
  if (plain.length) rules.push({ id: `${slug}-learned-tools`, effect: "allow", principal, tools: plain });

  for (const tool of [...new Set(allowed.map((c) => c.tool))].filter((t) => SCOPE_ARGS[t]).sort()) {
    const args: NonNullable<Rule["args"]> = {};
    for (const name of SCOPE_ARGS[tool]!) {
      const values = [...new Set(allowed.filter((c) => c.tool === tool).map((c) => String(c.args[name])))].sort();
      args[name] = values.length === 1 ? { equals: values[0]! } : { in: values };
    }
    rules.push({ id: `${slug}-learned-${tool.replaceAll("_", "-")}`, effect: "allow", principal, tools: [tool], args });
  }
  return { rules };
}

// What the learned policy would have decided for each call in another run, as `principal`.
export function checkRun(policy: Policy, principal: string, calls: AuditEntry[]) {
  return calls.map((c) => ({ tool: c.tool, args: c.args, ...evaluate(policy, principal, c.tool, c.args) }));
}
