import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV4, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import { config } from "../config.js";

// One recorded model response. Replays feed these back in order; the gateway and tools still
// run for real, so every decision and audit entry in a replay is computed, not canned.
export type RecordedStep = Pick<LanguageModelV4GenerateResult, "content" | "finishReason" | "usage"> & { latencyMs: number };

// LLM_MODEL is "provider:model", such as anthropic:claude-haiku-5-5, openai:gpt-5-mini,
// or google:gemini-3.8-flash. Each provider reads its own key from config, never from the browser.
export function liveModel(spec = config.LLM_MODEL): LanguageModelV4 {
  const [provider, modelId] = spec.split(/:(.*)/s) as [string, string];
  switch (provider) {
    case "anthropic": return createAnthropic({ apiKey: config.ANTHROPIC_API_KEY })(modelId);
    case "openai": return createOpenAI({ apiKey: config.OPENAI_API_KEY })(modelId);
    case "google": return createGoogleGenerativeAI({ apiKey: config.GOOGLE_GENERATIVE_AI_API_KEY })(modelId);
    default: throw new Error(`Unsupported LLM_MODEL provider: ${provider}`);
  }
}

export function recording(model: LanguageModelV4, steps: RecordedStep[]): LanguageModelV4 {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate }) => {
        const started = Date.now();
        const r = await doGenerate();
        steps.push({ content: r.content, finishReason: r.finishReason, usage: r.usage, latencyMs: Date.now() - started });
        return r;
      },
    },
  });
}

export function replay(modelId: string, steps: RecordedStep[], pace: (ms: number) => Promise<void>): LanguageModelV4 {
  let i = 0;
  return {
    specificationVersion: "v4",
    provider: "replay",
    modelId,
    supportedUrls: {},
    async doGenerate() {
      const step = steps[i++];
      if (!step) throw new Error("Replay ran past the recorded steps; the policy or tools changed since recording.");
      await pace(step.latencyMs);
      return { content: step.content, finishReason: step.finishReason, usage: step.usage, warnings: [] };
    },
    async doStream() {
      throw new Error("Replay supports generate only");
    },
  };
}
