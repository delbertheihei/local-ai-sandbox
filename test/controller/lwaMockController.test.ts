import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { __resetLwaMockForTests, confirmAuthorization, exchangeToken } from "../../src/controller/lwaMockController.js";

function response() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn(), set: vi.fn().mockReturnThis(), redirect: vi.fn() };
}

function request(body: Record<string, string>): Request {
  return { body: { client_id: "sandbox-client", client_secret: "sandbox-secret", ...body } } as Request;
}

describe("LWA token exchange", () => {
  beforeEach(() => {
    __resetLwaMockForTests();
    vi.stubEnv("LWA_CLIENT_ID", "sandbox-client");
    vi.stubEnv("LWA_CLIENT_SECRET", "sandbox-secret");
    vi.stubEnv("LWA_MOCK_REFRESH_TOKEN", "sandbox-refresh");
    vi.stubEnv("LWA_MOCK_AUTHORIZATION_CODE", "local-code");
    vi.stubEnv("REQUEST_LOG_ENABLED", "false");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns Amazon access tokens and lifetimes for authorization and subsequent refreshes", async () => {
    const outbound = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new globalThis.Response(JSON.stringify({ access_token: "amazon-access-1", expires_in: 1200, token_type: "bearer" })))
      .mockResolvedValueOnce(new globalThis.Response(JSON.stringify({ access_token: "amazon-access-2", expires_in: 2400, token_type: "bearer" })));
    vi.stubGlobal("fetch", outbound);
    confirmAuthorization(
      { query: { redirect_uri: "http://localhost/callback", selling_partner_id: "seller-1" } } as unknown as Request,
      response() as unknown as Response,
    );
    const authorized = response();
    await exchangeToken(request({ grant_type: "authorization_code", code: "local-code" }), authorized as unknown as Response);
    expect(authorized.json).toHaveBeenCalledWith({
      access_token: "amazon-access-1",
      expires_in: 1200,
      token_type: "bearer",
      refresh_token: "sandbox-refresh",
      selling_partner_id: "seller-1",
    });
    const refreshed = response();
    await exchangeToken(request({ grant_type: "refresh_token", refresh_token: "sandbox-refresh" }), refreshed as unknown as Response);
    expect(refreshed.json).toHaveBeenCalledWith({
      access_token: "amazon-access-2",
      expires_in: 2400,
      token_type: "bearer",
      refresh_token: "sandbox-refresh",
      selling_partner_id: "seller-1",
    });
    expect(outbound).toHaveBeenCalledTimes(2);
    for (const [, options] of outbound.mock.calls) {
      expect(options?.method).toBe("POST");
      expect(Object.fromEntries(new URLSearchParams(options?.body as string))).toEqual({
        grant_type: "refresh_token",
        refresh_token: "sandbox-refresh",
        client_id: "sandbox-client",
        client_secret: "sandbox-secret",
      });
    }
  });

  it("fails instead of generating local tokens when the sandbox refresh token is missing", async () => {
    vi.stubEnv("LWA_MOCK_REFRESH_TOKEN", "");
    confirmAuthorization({ query: { redirect_uri: "http://localhost/callback" } } as unknown as Request, response() as unknown as Response);
    const result = response();
    await exchangeToken(request({ grant_type: "authorization_code", code: "local-code" }), result as unknown as Response);
    expect(result.status).toHaveBeenCalledWith(502);
    expect(result.json).toHaveBeenCalledWith({ error: "lwa_token_exchange_failed" });
  });

  it("reports upstream failure instead of issuing a local token", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new globalThis.Response("{}", { status: 400 })));
    const result = response();
    await exchangeToken(request({ grant_type: "refresh_token", refresh_token: "sandbox-refresh" }), result as unknown as Response);
    expect(result.status).toHaveBeenCalledWith(502);
    expect(result.json).toHaveBeenCalledWith({ error: "lwa_token_exchange_failed" });
  });
});
