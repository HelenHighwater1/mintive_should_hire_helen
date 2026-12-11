import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

// A condition must constrain something, and its regex must compile, so a typo in the policy
// stops the server at load time instead of allowing every value or failing a call unlogged.
const ArgCondition = z.strictObject({
  equals: z.union([z.string(), z.number(), z.boolean()]).optional(),
  in: z.array(z.union([z.string(), z.number()])).optional(),
  // Matches the whole value: "#eng-bugs" does not match "#eng-bugs-external".
  matches: z.string().refine((p) => { try { new RegExp(p); return true; } catch { return false; } }, "matches must be a valid regex").optional(),
}).refine((c) => Object.keys(c).length > 0, "an argument condition needs equals, in, or matches");

const Rule = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  description: z.string().optional(),
  effect: z.enum(["allow", "deny"]),
  principal: z.string(),
  tools: z.array(z.string()).min(1),
  args: z.record(z.string(), ArgCondition).optional(),
});

export const Policy = z.strictObject({ rules: z.array(Rule) });
export type Policy = z.infer<typeof Policy>;
export type Rule = z.infer<typeof Rule>;
export type Decision = { decision: "allow" | "deny"; ruleId: string };

export const POLICY_PATH = new URL("../../../policy/policy.yaml", import.meta.url);

export function loadPolicy(text = readFileSync(POLICY_PATH, "utf8")): Policy {
  return Policy.parse(parse(text));
}

// "*" matches every tool; "jira_*" matches every tool starting with "jira_".
function toolMatches(pattern: string, tool: string) {
  return pattern.endsWith("*") ? tool.startsWith(pattern.slice(0, -1)) : pattern === tool;
}

function argsMatch(conditions: Rule["args"], args: Record<string, unknown>) {
  return Object.entries(conditions ?? {}).every(([name, c]) => {
    const v = args[name];
    if (c.equals !== undefined && v !== c.equals) return false;
    if (c.in !== undefined && !c.in.includes(v as string | number)) return false;
    if (c.matches !== undefined && (typeof v !== "string" || !new RegExp(`^(?:${c.matches})$`).test(v))) return false;
    return true;
  });
}

// Any matching deny wins, then the first matching allow; with no match the call is denied.
export function evaluate(policy: Policy, principal: string, tool: string, args: Record<string, unknown>): Decision {
  const matching = policy.rules.filter(
    (r) => r.principal === principal && r.tools.some((p) => toolMatches(p, tool)) && argsMatch(r.args, args),
  );
  const deny = matching.find((r) => r.effect === "deny");
  if (deny) return { decision: "deny", ruleId: deny.id };
  const allow = matching.find((r) => r.effect === "allow");
  if (allow) return { decision: "allow", ruleId: allow.id };
  return { decision: "deny", ruleId: "default-deny" };
}
