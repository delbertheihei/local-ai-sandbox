import { expect, it, vi } from "vitest";

const ENV_KEYS = [
  "MODEL_PROVIDER",
  "MODEL_ID",
  "MODEL_API_KEY",
  "MODEL_BASE_URL",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "AWS_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
] as const;

/** Fake AWS credentials: without them the Bedrock client blocks on IMDS lookup. */
const FAKE_AWS = {
  AWS_REGION: "us-east-1",
  AWS_ACCESS_KEY_ID: "test",
  AWS_SECRET_ACCESS_KEY: "test",
};

/** getModel() caches, so each case needs a fresh module instance. */
async function loadModel(env: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  vi.resetModules();
  for (const key of ENV_KEYS) Reflect.deleteProperty(process.env, key);
  Object.assign(process.env, env);
  const { getModel } = await import("../src/modelProvider.js");
  return getModel();
}

it("defaults to Bedrock", async () => {
  const model = await loadModel(FAKE_AWS);
  expect(model.getConfig().modelId).toBe("global.anthropic.claude-haiku-4-5-20251001-v1:0");
});

it("rebuilds Bedrock when its AWS credentials change", async () => {
  const first = await loadModel(FAKE_AWS);
  const { getModel } = await import("../src/modelProvider.js");
  process.env.AWS_ACCESS_KEY_ID = "updated-test-key";
  expect(getModel()).not.toBe(first);
});

it("selects the Anthropic and OpenAI providers", async () => {
  const anthropic = await loadModel({ MODEL_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test" });
  expect(anthropic.getConfig().modelId).toBe("claude-opus-5");

  const openai = await loadModel({ MODEL_PROVIDER: "openai", OPENAI_API_KEY: "test" });
  expect(openai.getConfig().modelId).toBe("gpt-5.4");
});

it("honours MODEL_ID", async () => {
  const model = await loadModel({
    MODEL_PROVIDER: "anthropic",
    MODEL_ID: "claude-haiku-4-5",
    ANTHROPIC_API_KEY: "test",
  });
  expect(model.getConfig().modelId).toBe("claude-haiku-4-5");
});

it("rejects an unknown provider", async () => {
  await expect(loadModel({ MODEL_PROVIDER: "gemini" })).rejects.toThrow(/Unknown MODEL_PROVIDER/);
});

it("rebuilds the cached model when runtime configuration changes", async () => {
  const first = await loadModel({ MODEL_PROVIDER: "openai", MODEL_API_KEY: "before" });
  const { getModel } = await import("../src/modelProvider.js");
  expect(getModel()).toBe(first);
  process.env.MODEL_ID = "updated-model";
  process.env.MODEL_API_KEY = "after";
  const next = getModel();
  expect(next).not.toBe(first);
  expect(next.getConfig().modelId).toBe("updated-model");
  expect((next as unknown as { _client: { apiKey: string } })._client.apiKey).toBe("after");
});

it("passes MODEL_API_KEY and MODEL_BASE_URL to the provider's client", async () => {
  const model = await loadModel({
    MODEL_PROVIDER: "openai",
    MODEL_API_KEY: "test-key",
    MODEL_BASE_URL: "http://localhost:11434/v1",
  });

  const client = (model as unknown as { _client: { apiKey?: string; baseURL?: string } })._client;
  expect(client.apiKey).toBe("test-key");
  expect(client.baseURL).toBe("http://localhost:11434/v1");
});
