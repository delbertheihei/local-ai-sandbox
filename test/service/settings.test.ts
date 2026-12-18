import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SettingsStore } from "../../src/service/settings.js";

const dirs: string[] = [];
function store() {
  const dir = mkdtempSync(path.join(tmpdir(), "sandbox-settings-"));
  dirs.push(dir);
  return new SettingsStore(path.join(dir, "settings.json"));
}
afterEach(() => {
  vi.unstubAllEnvs();
  dirs.forEach((dir) => {
    rmSync(dir, { recursive: true, force: true });
  });
  dirs.length = 0;
});

it("persists overrides and reloads them without depending on DB mode", () => {
  vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "env-seller");
  const settings = store();
  settings.save({ LWA_MOCK_SELLING_PARTNER_ID: "saved-seller" });
  expect(process.env.LWA_MOCK_SELLING_PARTNER_ID).toBe("saved-seller");
  process.env.LWA_MOCK_SELLING_PARTNER_ID = "env-seller";
  new SettingsStore(settings.filePath).load();
  expect(process.env.LWA_MOCK_SELLING_PARTNER_ID).toBe("saved-seller");
});

it("returns secret status only and supports explicit clearing", () => {
  vi.stubEnv("MODEL_API_KEY", "env-private-key");
  const settings = store();
  const field = () => settings.describe().find((f) => f.key === "MODEL_API_KEY");
  expect(field()).toMatchObject({ secret: true, configured: true });
  expect(JSON.stringify(settings.describe())).not.toContain("env-private-key");
  settings.save({ MODEL_API_KEY: "replacement-private-key" });
  settings.save({ MODEL_API_KEY: "" });
  expect(process.env.MODEL_API_KEY).toBe("replacement-private-key");
  expect(JSON.stringify(settings.describe())).not.toContain("replacement-private-key");
  settings.save({ MODEL_API_KEY: null });
  expect(process.env.MODEL_API_KEY).toBe("");
  expect(field()).toMatchObject({ configured: false });
  expect((JSON.parse(readFileSync(settings.filePath, "utf8")) as Record<string, string>).MODEL_API_KEY).toBe("");
});

it("supports provider fallback and Bedrock credentials without exposing secrets", () => {
  const values = {
    OPENAI_API_KEY: "private-openai",
    ANTHROPIC_API_KEY: "private-anthropic",
    AWS_ACCESS_KEY_ID: "private-aws-id",
    AWS_SECRET_ACCESS_KEY: "private-aws-secret",
    AWS_SESSION_TOKEN: "private-aws-session",
    AWS_REGION: "us-east-1",
  };
  for (const key of Object.keys(values)) vi.stubEnv(key, "");
  const settings = store();
  settings.save(values);
  expect(process.env.AWS_REGION).toBe("us-east-1");
  expect(JSON.stringify(settings.describe())).not.toContain("private-");
  expect(settings.describe().find((field) => field.key === "OPENAI_API_KEY")).toMatchObject({ configured: true, secret: true });
});

it.each([
  { PORT: "8000" },
  { NODE_OPTIONS: "--inspect" },
  { MODEL_PROVIDER: "invalid" },
  { AMAZON_LWA_TIMEOUT_SECONDS: "-1" },
  { AMAZON_LWA_TIMEOUT_SECONDS: "2147483647" },
  { REQUEST_LOG_ENABLED: "maybe" },
  { LWA_MOCK_REDIRECT_URI: "javascript:alert(1)" },
  { MODEL_API_KEY: 123 },
  null,
  [],
])("rejects invalid updates atomically: %j", (input) => {
  vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "original");
  const settings = store();
  expect(() => {
    settings.save(input);
  }).toThrow();
  expect(process.env.LWA_MOCK_SELLING_PARTNER_ID).toBe("original");
});

it("does not change active values when the file cannot be saved", () => {
  vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "original");
  const settings = store();
  writeFileSync(settings.filePath, "block child path");
  const blocked = new SettingsStore(path.join(settings.filePath, "child.json"));
  expect(() => {
    blocked.save({ LWA_MOCK_SELLING_PARTNER_ID: "lost" });
  }).toThrow();
  expect(process.env.LWA_MOCK_SELLING_PARTNER_ID).toBe("original");
});

it("fails visibly on corrupt persisted settings", () => {
  const settings = store();
  writeFileSync(settings.filePath, "{broken-private-content");
  expect(() => {
    settings.load();
  }).toThrow("Unable to load Settings");
});
