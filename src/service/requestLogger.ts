import { appendFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";

const SENSITIVE_KEYS = new Set([
  "access_token",
  "api_key",
  "authorization",
  "authorization_code",
  "client_secret",
  "code",
  "cookie",
  "model_api_key",
  "password",
  "proxy-authorization",
  "refresh_token",
  "set-cookie",
  "spapi_oauth_code",
  "x-amz-access-token",
]);

const MAX_STRING_LENGTH = 8_192;

function isEnabled(): boolean {
  return process.env.REQUEST_LOG_ENABLED?.toLowerCase() !== "false";
}

function shouldRedactSensitiveValues(): boolean {
  return process.env.REQUEST_LOG_REDACT_SENSITIVE?.toLowerCase() === "true";
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase());
}

function redact(value: unknown, key = "", depth = 0): unknown {
  if (!shouldRedactSensitiveValues()) return value;
  if (isSensitiveKey(key)) return "[REDACTED]";
  if (depth > 6) return "[TRUNCATED]";
  if (typeof value === "string")
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED ${String(value.length)} chars]` : value;
  if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) return value;
  if (Buffer.isBuffer(value)) return `[BINARY ${String(value.length)} bytes]`;
  if (Array.isArray(value)) return value.map((item) => redact(item, key, depth + 1));
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([entryKey, entryValue]) => [entryKey, redact(entryValue, entryKey, depth + 1)]));
  }
  return "[UNSUPPORTED VALUE]";
}

function parseQuery(originalUrl: string): Record<string, string | string[]> {
  const valuesByKey = new Map<string, string[]>();
  for (const [key, value] of new URL(originalUrl, "http://localhost").searchParams) {
    const values = valuesByKey.get(key) ?? [];
    values.push(value);
    valuesByKey.set(key, values);
  }
  return Object.fromEntries([...valuesByKey].map(([key, values]) => [key, values.length === 1 ? values[0] : values]));
}

function redactUrl(originalUrl: string): string {
  if (!shouldRedactSensitiveValues()) return originalUrl;
  const url = new URL(originalUrl, "http://localhost");
  for (const key of new Set(url.searchParams.keys())) {
    if (isSensitiveKey(key)) url.searchParams.set(key, "[REDACTED]");
  }
  return `${url.pathname}${url.search}`;
}

async function writeLog(entry: Record<string, unknown>): Promise<void> {
  const configuredPath = process.env.REQUEST_LOG_FILE?.trim() ?? "";
  const filePath = configuredPath === "" ? "logs/requests.jsonl" : configuredPath;
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    await appendFile(filePath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch (error) {
    console.error("[RequestLog] Failed to write log file:", error);
  }
}

export function requestLogger(request: Request, response: Response, next: NextFunction): void {
  if (!isEnabled()) {
    next();
    return;
  }

  const requestId = randomUUID();
  const startedAt = performance.now();
  const timestamp = new Date().toISOString();
  let logged = false;

  const log = (aborted: boolean): void => {
    if (logged) return;
    logged = true;
    const body: unknown = request.body;
    // Settings must remain private even when general request redaction is disabled.
    const settingsRequest = /^\/manage\/settings\/?$/i.test(request.path);
    const entry = {
      requestId,
      timestamp,
      method: request.method,
      url: settingsRequest ? request.path : redactUrl(request.originalUrl),
      path: request.path,
      query: settingsRequest ? "[REDACTED]" : redact(parseQuery(request.originalUrl)),
      headers: settingsRequest ? "[REDACTED]" : redact(request.path.toLowerCase().startsWith("/manage/fulfillment-flow/")
        ? { ...request.headers, "x-amz-access-token": "[REDACTED]" }
        : request.headers),
      body: settingsRequest ? "[REDACTED]" : redact(body),
      clientIp: request.ip,
      statusCode: response.statusCode,
      responseContentType: response.getHeader("content-type"),
      durationMs: Number((performance.now() - startedAt).toFixed(3)),
      aborted,
    };
    console.info("[RequestLog]", JSON.stringify(entry));
    void writeLog(entry);
  };

  response.once("finish", () => {
    log(false);
  });
  response.once("close", () => {
    log(!response.writableEnded);
  });
  next();
}

export function logExternalRequest(details: Record<string, unknown>): void {
  if (!isEnabled()) return;
  const entry: Record<string, unknown> = {
    requestId: randomUUID(),
    timestamp: new Date().toISOString(),
    direction: "outgoing",
    ...details,
  };
  const output = shouldRedactSensitiveValues()
    ? {
        ...entry,
        url: typeof entry.url === "string" ? redactUrl(entry.url) : entry.url,
        headers: redact(entry.headers),
        body: redact(entry.body),
      }
    : entry;
  console.info("[RequestLog]", JSON.stringify(output));
  void writeLog(output);
}
