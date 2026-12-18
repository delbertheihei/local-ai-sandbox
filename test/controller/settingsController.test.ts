import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { rmSync } from "node:fs";
import path from "node:path";

vi.mock("../../src/service/settings.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/service/settings.js")>();
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const directory = mkdtempSync(path.join(tmpdir(), "settings-http-"));
  return { ...original, settingsStore: new original.SettingsStore(path.join(directory, "settings.json")) };
});
import { settingsStore } from "../../src/service/settings.js";
import { getSettings, saveSettings } from "../../src/controller/settingsController.js";
import { getSqsTestConfig } from "../../src/controller/sqsTestController.js";

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.get("/manage/settings", getSettings);
  app.put("/manage/settings", saveSettings);
  app.get("/manage/sqs-test/config", getSqsTestConfig);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server.once("listening", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test listener");
  base = `http://127.0.0.1:${String(address.port)}`;
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  rmSync(path.dirname(settingsStore.filePath), { recursive: true, force: true });
});
function put(body: unknown) {
  return fetch(`${base}/manage/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

it("applies saved seller IDs to existing consumers without restarting", async () => {
  vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "original");
  const response = await put({ LWA_MOCK_SELLING_PARTNER_ID: "http-seller" });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const config = await fetch(`${base}/manage/sqs-test/config`);
  expect(await config.json()).toMatchObject({ sellerId: "http-seller" });
});

it("never returns secret contents on GET, PUT, or validation errors", async () => {
  vi.stubEnv("LWA_CLIENT_SECRET", "");
  const response = await put({ LWA_CLIENT_SECRET: "http-private-secret" });
  expect(await response.text()).not.toContain("http-private-secret");
  const read = await fetch(`${base}/manage/settings`);
  expect(read.headers.get("cache-control")).toBe("no-store");
  const data = (await read.json()) as { fields: { key: string; configured: boolean; value?: string }[] };
  expect(data.fields.find((field) => field.key === "LWA_CLIENT_SECRET")).toMatchObject({ configured: true });
  expect(JSON.stringify(data)).not.toContain("http-private-secret");
  const bad = await put({ MODEL_API_KEY: 123 });
  expect(bad.status).toBe(400);
  expect(await bad.text()).not.toContain("123");
  await put({ LWA_CLIENT_SECRET: null });
  expect(process.env.LWA_CLIENT_SECRET).toBe("");
});

it("rejects server settings without partially applying the request", async () => {
  vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "original");
  const response = await put({ LWA_MOCK_SELLING_PARTNER_ID: "partial", PORT: "9010" });
  expect(response.status).toBe(400);
  expect(process.env.LWA_MOCK_SELLING_PARTNER_ID).toBe("original");
});

it("returns a safe error and preserves active configuration on write failure", async () => {
  vi.stubEnv("LWA_CLIENT_SECRET", "original");
  vi.spyOn(settingsStore, "save").mockImplementationOnce(() => {
    throw new Error("secret-file-content");
  });
  const response = await put({ LWA_CLIENT_SECRET: "updated" });
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain("secret-file-content");
  expect(process.env.LWA_CLIENT_SECRET).toBe("original");
});
