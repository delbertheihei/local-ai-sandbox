import { BedrockModel, type Model } from "@strands-agents/sdk";
import { AnthropicModel } from "@strands-agents/sdk/models/anthropic";
import { OpenAIModel } from "@strands-agents/sdk/models/openai";

/**
 * Model behind the Data Generator (`POST /chat`), selected by environment:
 * - MODEL_PROVIDER: "bedrock" (default) | "anthropic" | "openai"
 * - MODEL_ID: overrides the provider's default model
 * - MODEL_API_KEY / MODEL_BASE_URL: credentials and endpoint for the selected
 *   provider; unset falls back to the provider's own env var
 *   (ANTHROPIC_API_KEY / OPENAI_API_KEY) and its default endpoint.
 *
 * Bedrock ignores both: it authenticates through the AWS credential chain.
 */
function credentials() {
  const baseURL = process.env.MODEL_BASE_URL;
  return {
    ...(process.env.MODEL_API_KEY ? { apiKey: process.env.MODEL_API_KEY } : {}),
    ...(baseURL ? { clientConfig: { baseURL } } : {}),
  };
}

const providers = {
  bedrock: (modelId: string) => new BedrockModel({ modelId, temperature: 1.0, stream: false }),
  // No temperature: the current Claude models reject sampling params with a 400.
  anthropic: (modelId: string) => new AnthropicModel({ modelId, maxTokens: 64000, ...credentials() }),
  openai: (modelId: string) =>
    new OpenAIModel({
      modelId,
      temperature: 1.0,
      // A custom endpoint means an OpenAI-compatible server, which in practice
      // only implements chat completions - not the Responses API.
      api: process.env.MODEL_BASE_URL ? "chat" : "responses",
      ...credentials(),
    }),
};

const defaultModelIds: Record<keyof typeof providers, string> = {
  bedrock: "global.anthropic.claude-haiku-4-5-20251001-v1:0",
  anthropic: "claude-opus-5",
  openai: "gpt-5.4",
};

let cached: Model | undefined;

/**
 * Built on first use rather than at import: every provider throws when its API
 * key is missing, and the SP-API endpoints must start without one.
 */
export function getModel(): Model {
  if (cached) return cached;

  const provider = process.env.MODEL_PROVIDER || "bedrock";
  const build = providers[provider as keyof typeof providers];
  if (!build) {
    throw new Error(`Unknown MODEL_PROVIDER "${provider}". Expected one of: ${Object.keys(providers).join(", ")}.`);
  }

  cached = build(process.env.MODEL_ID || defaultModelIds[provider as keyof typeof providers]);
  return cached;
}
