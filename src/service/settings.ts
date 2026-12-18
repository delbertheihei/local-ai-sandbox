import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

type Kind = "text" | "secret" | "url" | "integer" | "boolean" | "provider";
// Only application settings are editable. Never accept arbitrary environment keys.
const definitions: [string, string, Kind, string][] = [
  ["SQS", "AWS_SQS_ACCESS_KEY_ID", "secret", ""],
  ["SQS", "AWS_SQS_SECRET_ACCESS_KEY", "secret", ""],
  ["SQS", "AWS_SQS_QUEUE_URL", "url", ""],
  ["AI", "MODEL_PROVIDER", "provider", "bedrock"],
  ["AI", "MODEL_ID", "text", ""],
  ["AI", "MODEL_API_KEY", "secret", ""],
  ["AI", "MODEL_BASE_URL", "url", ""],
  ["AI", "OPENAI_API_KEY", "secret", ""],
  ["AI", "ANTHROPIC_API_KEY", "secret", ""],
  ["Bedrock AWS", "AWS_REGION", "text", ""],
  ["Bedrock AWS", "AWS_ACCESS_KEY_ID", "secret", ""],
  ["Bedrock AWS", "AWS_SECRET_ACCESS_KEY", "secret", ""],
  ["Bedrock AWS", "AWS_SESSION_TOKEN", "secret", ""],
  ["LWA", "LWA_MOCK_APPLICATION_ID", "text", ""],
  ["LWA", "LWA_MOCK_LOGIN_URI", "url", ""],
  ["LWA", "LWA_MOCK_SELLING_PARTNER_ID", "text", "A1MOCKSELLER"],
  ["LWA", "LWA_MOCK_AUTHORIZATION_CODE", "secret", ""],
  ["LWA", "LWA_MOCK_AUTHORIZATION_CODE_TTL", "integer", "300"],
  ["LWA", "LWA_MOCK_REDIRECT_URI", "url", ""],
  ["LWA", "LWA_MOCK_APPSTORE_CALLBACK_BASE_URL", "url", ""],
  ["LWA", "LWA_CLIENT_ID", "text", ""],
  ["LWA", "LWA_CLIENT_SECRET", "secret", ""],
  ["LWA", "LWA_MOCK_REFRESH_TOKEN", "secret", ""],
  ["LWA", "AMAZON_LWA_TOKEN_ENDPOINT", "url", "https://api.amazon.com/auth/o2/token"],
  ["LWA", "AMAZON_LWA_TIMEOUT_SECONDS", "integer", "10"],
  ["Request logging", "REQUEST_LOG_ENABLED", "boolean", "true"],
  ["Request logging", "REQUEST_LOG_FILE", "text", "logs/requests.jsonl"],
  ["Request logging", "REQUEST_LOG_REDACT_SENSITIVE", "boolean", "false"],
  ["SP-API", "PREVIEW_TIMEOUT_MS", "integer", "10000"],
];

export class SettingsValidationError extends Error {}

function validate(input: unknown, preserveBlankSecrets = false): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new SettingsValidationError("Settings must be an object.");
  const result: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input)) {
    const definition = definitions.find((entry) => entry[1] === key);
    if (!definition) throw new SettingsValidationError("Unknown or environment-only setting.");
    const kind = definition[2];
    if (preserveBlankSecrets && kind === "secret" && raw === "") continue;
    if (raw !== null && typeof raw !== "string") throw new SettingsValidationError(`${key}: expected text.`);
    const value = raw === null ? "" : (raw as string);
    if (value.length > 16384 || /[\r\n\0]/.test(value)) throw new SettingsValidationError(`${key}: invalid text.`);
    if (
      value &&
      kind === "integer" &&
      (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 2147483647)
    )
      throw new SettingsValidationError(`${key}: expected a positive integer up to 2147483647.`);
    if (value && kind === "boolean" && !["true", "false"].includes(value)) throw new SettingsValidationError(`${key}: expected true or false.`);
    if (key === "AMAZON_LWA_TIMEOUT_SECONDS" && Number(value) > 2147483) throw new SettingsValidationError(`${key}: maximum is 2147483 seconds.`);
    if (value && kind === "provider" && !["bedrock", "openai", "anthropic"].includes(value))
      throw new SettingsValidationError(`${key}: unknown provider.`);
    if (value && kind === "url") {
      try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error();
      } catch {
        throw new SettingsValidationError(`${key}: expected an HTTP(S) URL without embedded credentials.`);
      }
    }
    result[key] = value;
  }
  return result;
}

export class SettingsStore {
  private overrides: Record<string, string> = {};
  constructor(public readonly filePath = path.resolve("data/settings.json")) {}

  load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const settings = validate(JSON.parse(readFileSync(this.filePath, "utf8")) as unknown);
      this.overrides = settings;
      Object.assign(process.env, settings);
    } catch {
      throw new Error("Unable to load Settings. Check data/settings.json format and permissions.");
    }
  }

  describe() {
    return definitions.map(([group, key, kind, fallback]) => {
      const value = process.env[key] ?? fallback;
      return { group, key, kind, secret: kind === "secret", configured: Boolean(value), ...(kind === "secret" ? {} : { value }) };
    });
  }

  save(input: unknown): void {
    const updates = validate(input, true);
    const next = { ...this.overrides, ...updates };
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    // Synchronous write + rename serializes saves and publishes only complete files.
    const temporary = `${this.filePath}.tmp`;
    writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    renameSync(temporary, this.filePath);
    this.overrides = next;
    Object.assign(process.env, updates);
  }
}

export const settingsStore = new SettingsStore();
