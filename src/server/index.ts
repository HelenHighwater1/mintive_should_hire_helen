import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { config, publicConfig } from "./config.js";

const app = new Hono();

app.use(secureHeaders());

app.get("/api/health", (c) => c.json({ ok: true, ...publicConfig }));

serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
  console.log(`gateway demo listening on :${port}`);
});
