import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { Request, Response } from "express";

const files = vi.hoisted(() => ({ appendFile: vi.fn().mockResolvedValue(undefined), mkdir: vi.fn().mockResolvedValue(undefined) }));
vi.mock("node:fs/promises", () => files);
import { requestLogger } from "../../src/service/requestLogger.js";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it.each(["/manage/fulfillment-flow/step", "/MANAGE/FULFILLMENT-FLOW/step"])("never logs the flow token for %s even with redaction disabled", async (path) => {
  vi.stubEnv("REQUEST_LOG_ENABLED", "true"); vi.stubEnv("REQUEST_LOG_REDACT_SENSITIVE", "false");
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  const req = { method: "POST", originalUrl: path, path, headers: { "x-amz-access-token": "private-flow-token" }, body: { flow: "fulfill" } } as unknown as Request;
  const response = Object.assign(new EventEmitter(), { statusCode: 200, getHeader: () => "application/json" });
  requestLogger(req, response as unknown as Response, () => undefined);
  response.emit("finish");
  await Promise.resolve(); await Promise.resolve();
  expect(JSON.stringify(log.mock.calls)).not.toContain("private-flow-token");
  expect(JSON.stringify(files.appendFile.mock.calls)).not.toContain("private-flow-token");
  expect(JSON.stringify(log.mock.calls)).toContain("[REDACTED]");
});
