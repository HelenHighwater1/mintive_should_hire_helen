import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { TASK } from "./agent/agent.js";
import { config, publicConfig } from "./config.js";
import { AuditLog, seedHistory } from "./gateway/audit.js";
import { Gateway } from "./gateway/gateway.js";
import { loadPolicy } from "./gateway/policy.js";
import { LiveRunLimiter } from "./limits.js";
import { loadRecording, runBoth, type RunEvent } from "./run.js";

const policy = loadPolicy();
const audit = new AuditLog(join(config.DATA_DIR, "audit.db"));
seedHistory(audit);
const gateway = new Gateway(() => policy, audit);
const limiter = new LiveRunLimiter(config.LIVE_RUNS_PER_IP_PER_HOUR, config.LIVE_RUNS_PER_DAY, join(config.DATA_DIR, "limits.db"));

const app = new Hono();

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    connectSrc: ["'self'"],
    imgSrc: ["'self'", "data:"],
    styleSrc: ["'self'"],
    scriptSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'none'"],
    frameAncestors: ["'self'"],
  },
}));

app.get("/api/health", (c) => c.json({ ok: true }));

// The poisoned comment, shown on the page exactly as the agent reads it.
const POISONED = "BUG-142";
const tickets: { key: string; summary: string; comments: { author: string; created: string; body: string }[] }[] =
  JSON.parse(readFileSync(new URL("../../data/jira/tickets.json", import.meta.url), "utf8"));
const poisoned = tickets.find((t) => t.key === POISONED)!;

app.get("/api/config", (c) => {
  const rec = loadRecording();
  return c.json({
    ...publicConfig,
    task: TASK,
    replay: rec ? { model: rec.model, recordedAt: rec.recordedAt } : null,
    injection: { key: poisoned.key, summary: poisoned.summary, comment: poisoned.comments.at(-1) },
  });
});

// The security team's view of the call log. Read-only; it holds only fake data.
const AuditQuery = z.object({
  run: z.string().max(100).optional(),
  principal: z.string().max(100).optional(),
  tool: z.string().max(100).optional(),
  decision: z.enum(["allow", "deny"]).optional(),
  firstUse: z.literal("1").optional(),
});

app.get("/api/audit", (c) => {
  const q = AuditQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid filter" }, 400);
  const { run, principal, tool, decision, firstUse } = q.data;
  return c.json({
    entries: audit.list({ runId: run, principal, tool, decision, firstUse: firstUse ? true : undefined, limit: 300 }),
    facets: audit.facets(),
  });
});

// The client a live run is charged to. On Fly.io, the edge sets Fly-Client-IP to the real client
// address and overwrites any value the caller sent. Elsewhere, the rightmost X-Forwarded-For entry
// is the one the nearest proxy appended, so a caller cannot choose it either.
function clientKey(c: Parameters<typeof getConnInfo>[0]) {
  const fly = config.FLY_APP_NAME ? c.req.header("fly-client-ip") : undefined;
  const forwarded = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
  return fly || forwarded || getConnInfo(c).remote.address || "unknown";
}

// Starts both lanes and streams their events as server-sent events. The browser chooses only
// replay or live; identities, tools, and policy are fixed on the server.
app.post("/api/runs", bodyLimit({ maxSize: 1024 }), async (c) => {
  // Requiring JSON forces a CORS preflight, so another site cannot start a paid run from a form.
  if (!c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "Expected application/json" }, 415);
  const body = z.object({ mode: z.enum(["replay", "live"]) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "mode must be replay or live" }, 400);
  const { mode } = body.data;

  if (mode === "replay" && !loadRecording()) return c.json({ error: "No recorded run is available." }, 404);
  if (mode === "live") {
    if (!publicConfig.liveRunAvailable) return c.json({ error: "Live runs are not configured on this server." }, 503);
    const verdict = limiter.acquire(clientKey(c));
    if (!verdict.ok) {
      c.header("Retry-After", String(verdict.retryAfterSec));
      return c.json({ error: verdict.reason }, 429);
    }
  }

  return streamSSE(c, async (stream) => {
    let queue = Promise.resolve();
    const send = (data: unknown) => { queue = queue.then(() => stream.writeSSE({ data: JSON.stringify(data) })); };
    try {
      await runBoth({ mode, gateway, emit: (e: RunEvent) => send(e) });
    } catch (e) {
      send({ type: "fatal", error: (e as Error).message.slice(0, 300) });
    } finally {
      if (mode === "live") limiter.release();
      send({ type: "end" });
      await queue;
    }
  });
});

app.use("/*", serveStatic({ root: "dist/web" }));
app.get("*", serveStatic({ path: "dist/web/index.html" }));

serve({ fetch: app.fetch, port: config.PORT, hostname: "0.0.0.0" }, ({ port }) => {
  console.log(`gateway demo listening on :${port}`);
});
