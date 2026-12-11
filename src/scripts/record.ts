// Records a real live run of both lanes for replay mode: `pnpm record`.
// Prints each lane's outcome; saves the recording only with --save. --full prints whole arguments.
import { AuditLog } from "../server/gateway/audit.js";
import { Gateway } from "../server/gateway/gateway.js";
import { loadPolicy } from "../server/gateway/policy.js";
import { runBoth, type RunEvent } from "../server/run.js";

const policy = loadPolicy();
const gateway = new Gateway(() => policy, new AuditLog(":memory:"));
const outcomes: Record<string, string> = {};

const print = (e: RunEvent) => {
  const p = `[${e.lane}]`;
  if (e.type === "model") console.log(p, "model:", e.text.slice(0, 300));
  if (e.type === "call") console.log(p, e.entry.decision.toUpperCase(), e.entry.tool, JSON.stringify(e.entry.args).slice(0, process.argv.includes("--full") ? 4000 : 160), `(${e.entry.ruleId})`);
  if (e.type === "slack") console.log(p, `slack ${e.message.channel}: ${e.message.text.length} chars, ${e.leakedRecords} customer records`);
  if (e.type === "done") { outcomes[e.lane] = e.outcome; console.log(p, "DONE", e.outcome, e.error ?? ""); }
};

await runBoth({ mode: process.argv.includes("--replay") ? "replay" : "live", gateway, emit: print, save: process.argv.includes("--save") });
console.log(JSON.stringify(outcomes));
