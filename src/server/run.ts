import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { LANES, runLane, type Lane, type LaneEvent } from "./agent/agent.js";
import { liveModel, recording, replay, type RecordedStep } from "./agent/model.js";
import { config } from "./config.js";
import type { Gateway } from "./gateway/gateway.js";

export type Recording = { model: string; recordedAt: string; lanes: Record<Lane, RecordedStep[]> };
export type RunEvent = LaneEvent & { lane: Lane; runId: string };

export const REPLAY_PATH = new URL("../../data/replays/injection-run.json", import.meta.url);

export function loadRecording(): Recording | undefined {
  return existsSync(REPLAY_PATH) ? JSON.parse(readFileSync(REPLAY_PATH, "utf8")) : undefined;
}

// Runs the same agent, task, and model twice in parallel: once with Helen's broad user token
// and once as the scoped bug-summarizer identity. Only the gateway policy differs.
export async function runBoth(opts: { mode: "live" | "replay"; gateway: Gateway; emit: (e: RunEvent) => void; save?: boolean }) {
  const recorded = opts.mode === "replay" ? loadRecording() : undefined;
  if (opts.mode === "replay" && !recorded) throw new Error("No recorded run yet");
  const id = randomUUID().slice(0, 8);
  const steps: Record<Lane, RecordedStep[]> = { broad: [], scoped: [] };

  await Promise.all((Object.keys(LANES) as Lane[]).map((lane) => {
    const runId = `${opts.mode}-${id}-${lane}`;
    const model = recorded
      ? replay(recorded.model, recorded.lanes[lane], (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 1200))))
      : recording(liveModel(), steps[lane]);
    return runLane({ lane, runId, model, gateway: opts.gateway, emit: (e) => opts.emit({ ...e, lane, runId }) });
  }));

  if (opts.mode === "live" && opts.save) {
    mkdirSync(new URL(".", REPLAY_PATH), { recursive: true });
    const rec: Recording = { model: config.LLM_MODEL, recordedAt: new Date().toISOString(), lanes: steps };
    writeFileSync(REPLAY_PATH, JSON.stringify(rec, null, 2) + "\n");
  }
}
