import { z } from "zod";

// The only place the server reads process.env. Secrets stay inside this module's
// return value and are never logged, serialized to the browser, or written to the audit log.
const Env = z.object({
  PORT: z.coerce.number().int().default(8787),
  // Writable storage for the audit log and live-run counts. On Fly.io this is a volume.
  DATA_DIR: z.string().default("data"),
  // Set by Fly.io on its machines. Only then is the Fly-Client-IP header trustworthy.
  FLY_APP_NAME: z.string().optional(),
  // One setting picks the model for both demo runs: "provider:model".
  LLM_MODEL: z.string().regex(/^(anthropic|openai|google):.+$/).default("anthropic:claude-haiku-5-5"),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  LIVE_RUNS_PER_IP_PER_HOUR: z.coerce.number().int().positive().default(3),
  LIVE_RUNS_PER_DAY: z.coerce.number().int().positive().default(50),
});

// An empty value (as in a copied .env.example) means unset.
export const config = Env.parse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));

const providerKey = {
  anthropic: config.ANTHROPIC_API_KEY,
  openai: config.OPENAI_API_KEY,
  google: config.GOOGLE_GENERATIVE_AI_API_KEY,
}[config.LLM_MODEL.split(":")[0] as "anthropic" | "openai" | "google"];

// Safe to send to the browser: says which features are available, never the values.
export const publicConfig = {
  liveRunAvailable: Boolean(providerKey),
  model: config.LLM_MODEL,
  liveRunsPerIpPerHour: config.LIVE_RUNS_PER_IP_PER_HOUR,
};
