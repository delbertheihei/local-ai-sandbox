import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { renderAppstorePage, renderConsentPage } from "./lwaMockPages.js";
import { logExternalRequest } from "../service/requestLogger.js";

interface AuthorizationCode {
  sellerId: string;
  expiresAt: number;
  used: boolean;
}

const authorizationCodes = new Map<string, AuthorizationCode>();
const refreshTokens = new Map<string, string>();

function setting(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

function positiveIntegerSetting(name: string, fallback: number): number {
  const value = Number.parseInt(setting(name), 10);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function newValue(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

function formValue(body: unknown, key: string): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const value = (body as Record<string, unknown>)[key];
  if (Array.isArray(value)) {
    const lastValue: unknown = value.at(-1);
    return typeof lastValue === "string" ? lastValue : undefined;
  }
  return typeof value === "string" ? value : undefined;
}

function sendOAuthError(response: Response, statusCode: number, error: string): void {
  response.status(statusCode).json({ error });
}

function validateRedirectUri(redirectUri: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(redirectUri).protocol);
  } catch {
    return false;
  }
}

function appendQuery(redirectUri: string, values: Record<string, string>): string {
  const target = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) target.searchParams.append(key, value);
  return target.toString();
}

function callbackUri(request: Request, applicationId: string): string {
  const baseUrl = setting("LWA_MOCK_APPSTORE_CALLBACK_BASE_URL") || `${request.protocol}://${request.get("host") ?? "localhost"}`;
  return `${baseUrl.replace(/\/$/, "")}/apps/authorize/confirm/${encodeURIComponent(applicationId)}`;
}

type TokenResponse = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function proxyAmazonToken(sellerId: string, refreshToken: string): Promise<TokenResponse> {
  const clientId = setting("AMAZON_LWA_CLIENT_ID");
  const clientSecret = setting("AMAZON_LWA_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Amazon token proxy requires AMAZON_LWA_CLIENT_ID and AMAZON_LWA_CLIENT_SECRET");

  const endpoint = setting("AMAZON_LWA_TOKEN_ENDPOINT", "https://api.amazon.com/auth/o2/token");
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  }).toString();
  const startedAt = performance.now();
  let response: globalThis.Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body,
      signal: AbortSignal.timeout(positiveIntegerSetting("AMAZON_LWA_TIMEOUT_SECONDS", 10) * 1_000),
    });
  } catch (error) {
    logExternalRequest({
      method: "POST",
      url: endpoint,
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body,
      target: "Amazon LWA token endpoint",
      durationMs: Number((performance.now() - startedAt).toFixed(3)),
      error: error instanceof Error ? error.message : String(error),
    });
    throw new Error("Amazon token exchange could not be reached");
  }

  const text = await response.text();
  let payload: unknown = text;
  try {
    payload = text ? (JSON.parse(text) as unknown) : {};
  } catch {
    // Preserve non-JSON upstream response in the request log and report a gateway error below.
  }
  logExternalRequest({
    method: "POST",
    url: endpoint,
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body,
    target: "Amazon LWA token endpoint",
    statusCode: response.status,
    durationMs: Number((performance.now() - startedAt).toFixed(3)),
    responseBody: payload,
  });

  if (!response.ok) throw new Error(`Amazon token exchange failed: HTTP ${String(response.status)}`);
  if (!isRecord(payload)) throw new Error("Amazon token exchange returned an invalid response");
  return { ...payload, refresh_token: payload.refresh_token ?? refreshToken, selling_partner_id: sellerId };
}

async function issueTokens(sellerId: string): Promise<TokenResponse> {
  const configuredRefreshToken = setting("LWA_MOCK_REFRESH_TOKEN");
  if (configuredRefreshToken) return proxyAmazonToken(sellerId, configuredRefreshToken);

  const refreshToken = newValue("Atzr");
  refreshTokens.set(refreshToken, sellerId);
  return {
    access_token: setting("LWA_MOCK_ACCESS_TOKEN") || newValue("Atza"),
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: positiveIntegerSetting("LWA_MOCK_ACCESS_TOKEN_EXPIRES_IN", 3600),
    selling_partner_id: sellerId,
  };
}
function hasValidClientCredentials(request: Request): boolean {
  const expectedClientId = setting("LWA_MOCK_EXPECTED_CLIENT_ID");
  const expectedClientSecret = setting("LWA_MOCK_EXPECTED_CLIENT_SECRET");
  return (
    (!expectedClientId || formValue(request.body, "client_id") === expectedClientId) &&
    (!expectedClientSecret || formValue(request.body, "client_secret") === expectedClientSecret)
  );
}

export const renderAppstoreAuthorize = (_request: Request, response: Response): void => {
  response
    .set("Referrer-Policy", "no-referrer")
    .type("html")
    .send(
      renderAppstorePage({
        applicationId: setting("LWA_MOCK_APPLICATION_ID"),
        authUrl: setting("LWA_MOCK_LOGIN_URI"),
        sellerId: setting("LWA_MOCK_SELLING_PARTNER_ID", "A1MOCKSELLER"),
      }),
    );
};

export const appstoreInstall = (request: Request, response: Response): void => {
  const applicationId = typeof request.query.application_id === "string" ? request.query.application_id : "";
  const authUrl = typeof request.query.auth_url === "string" ? request.query.auth_url : "";
  const sellerId =
    typeof request.query.selling_partner_id === "string" ? request.query.selling_partner_id : setting("LWA_MOCK_SELLING_PARTNER_ID", "A1MOCKSELLER");
  if (!applicationId || !validateRedirectUri(authUrl)) {
    sendOAuthError(response, 400, "invalid_request");
    return;
  }
  const values: Record<string, string> = {
    amazon_callback_uri: callbackUri(request, applicationId),
    amazon_state: newValue("amazon_state"),
    selling_partner_id: sellerId,
  };
  if (request.query.version === "beta") values.version = "beta";
  response.set("Referrer-Policy", "no-referrer").redirect(302, appendQuery(authUrl, values));
};

export const appstoreAuthorize = (request: Request, response: Response): void => {
  const applicationId = typeof request.query.application_id === "string" ? request.query.application_id : "";
  const redirectUri = typeof request.query.redirect_uri === "string" ? request.query.redirect_uri : setting("LWA_MOCK_REDIRECT_URI");
  const state = typeof request.query.state === "string" ? request.query.state : "";
  const sellerId =
    typeof request.query.selling_partner_id === "string" ? request.query.selling_partner_id : setting("LWA_MOCK_SELLING_PARTNER_ID", "A1MOCKSELLER");
  if (!applicationId || !validateRedirectUri(redirectUri)) {
    sendOAuthError(response, 400, "invalid_request");
    return;
  }
  const confirmUri = callbackUri(request, applicationId);
  response
    .set("Referrer-Policy", "no-referrer")
    .type("html")
    .send(
      renderConsentPage({ applicationId, action: confirmUri, denyAction: confirmUri.replace("/confirm/", "/deny/"), redirectUri, state, sellerId }),
    );
};

export const denyAuthorization = (request: Request, response: Response): void => {
  const redirectUri = typeof request.query.redirect_uri === "string" ? request.query.redirect_uri : "";
  const state = typeof request.query.state === "string" ? request.query.state : "";
  if (!validateRedirectUri(redirectUri)) {
    sendOAuthError(response, 400, "invalid_request");
    return;
  }
  response.set("Referrer-Policy", "no-referrer").redirect(302, appendQuery(redirectUri, { state, error: "access_denied" }));
};
export const confirmAuthorization = (request: Request, response: Response): void => {
  const redirectUri = typeof request.query.redirect_uri === "string" ? request.query.redirect_uri : "";
  const state = typeof request.query.state === "string" ? request.query.state : "";
  const sellerId =
    typeof request.query.selling_partner_id === "string" ? request.query.selling_partner_id : setting("LWA_MOCK_SELLING_PARTNER_ID", "A1MOCKSELLER");
  if (!validateRedirectUri(redirectUri)) {
    sendOAuthError(response, 400, "invalid_request");
    return;
  }
  const code = setting("LWA_MOCK_AUTHORIZATION_CODE") || newValue("SPAPI");
  authorizationCodes.set(code, {
    sellerId,
    expiresAt: Date.now() + positiveIntegerSetting("LWA_MOCK_AUTHORIZATION_CODE_TTL", 300) * 1000,
    used: false,
  });
  response
    .set("Referrer-Policy", "no-referrer")
    .redirect(302, appendQuery(redirectUri, { state, selling_partner_id: sellerId, spapi_oauth_code: code }));
};

export const exchangeToken = async (request: Request, response: Response): Promise<void> => {
  if (!hasValidClientCredentials(request)) {
    sendOAuthError(response, 401, "invalid_client");
    return;
  }

  try {
    const grantType = formValue(request.body, "grant_type");
    if (grantType === "authorization_code") {
      const record = authorizationCodes.get(formValue(request.body, "code") ?? "");
      if (!record || record.used || record.expiresAt < Date.now()) {
        sendOAuthError(response, 400, "invalid_grant");
        return;
      }
      record.used = true;
      response.status(200).json(await issueTokens(record.sellerId));
      return;
    }

    if (grantType === "refresh_token") {
      const refreshToken = formValue(request.body, "refresh_token") ?? "";
      const configuredRefreshToken = setting("LWA_MOCK_REFRESH_TOKEN");
      if (configuredRefreshToken) {
        if (refreshToken !== configuredRefreshToken) {
          sendOAuthError(response, 400, "invalid_grant");
          return;
        }
        response.status(200).json(await issueTokens(setting("LWA_MOCK_SELLING_PARTNER_ID", "A1MOCKSELLER")));
        return;
      }

      const sellerId = refreshTokens.get(refreshToken);
      if (!sellerId) {
        sendOAuthError(response, 400, "invalid_grant");
        return;
      }
      response.status(200).json(await issueTokens(sellerId));
      return;
    }

    sendOAuthError(response, 400, "unsupported_grant_type");
  } catch (error) {
    console.error("[LwaMock] Token exchange failed:", error);
    sendOAuthError(response, 502, "lwa_token_exchange_failed");
  }
};
export const health = (_request: Request, response: Response): void => {
  response.status(200).json({ status: "ok" });
};

export function __resetLwaMockForTests(): void {
  authorizationCodes.clear();
  refreshTokens.clear();
}
