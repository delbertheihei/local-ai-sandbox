import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { Api, Context } from "../../src/database/Context.js";
import { OPERATIONS_REGISTRY } from "../../src/registry/operationRegistry.js";
import type { UnifiedValidationPass } from "../../src/validation/validationTypes.js";
import { validateRequest } from "../../src/service/validationEngine.js";
import { identifyApiName } from "../../src/service/apiSchemaIdentificationService.js";
import { validateRequest as validateLegacyRequest } from "../../src/service/requestValidationService.js";

const prefix = "/fba/outbound/2020-07-01";
const fetchMock = vi.fn<typeof fetch>();
function request(operationId: string, method: string, path: string, body?: Record<string, unknown>, seller = "seller-A") {
  const headers: Record<string, string> = { "x-amz-access-token": "secret-token", "x-amz-seller-id": seller };
  const req = { method, path, originalUrl: path, body, header: (name: string) => headers[name], get: (name: string) => headers[name] } as unknown as Request;
  const validation: UnifiedValidationPass = {
    pass: true, apiName: "Fulfillment Outbound", apiVersion: "2020-07-01", operationId,
    pathParams: { sellerFulfillmentOrderId: "order-1" }, queryParams: {}, body, operation: {}, resolvedEntities: {},
  };
  const handler = OPERATIONS_REGISTRY.get(`Fulfillment Outbound:2020-07-01:${operationId}`);
  expect(handler, `handler for ${operationId}`).toBeTypeOf("function");
  if (!handler) throw new Error(`Missing handler: ${operationId}`);
  return handler(validation, req);
}
function records() {
  return Context.instance.engine.find("fulfillmentOutbound" as Api, {});
}
const details = { fulfillmentOrder: { sellerFulfillmentOrderId: "order-1", fulfillmentOrderStatus: "Received", marketplaceId: "ATVPDKIKX0DER" }, fulfillmentOrderItems: [{ sellerSku: "sku-1", quantity: 2 }], fulfillmentShipments: [] };

describe("Fulfillment Outbound sandbox mirror", () => {
  it.each(["unified", "legacy"])("%s validator preserves absent and explicit cancel bodies", async (entry) => {
    const input = {
      method: "PUT", path: `${prefix}/fulfillmentOrders/order-1/cancel`,
      query: {}, headers: { "content-length": "0" },
    } as unknown as Request;
    const validate = entry === "unified" ? validateRequest : validateLegacyRequest;
    expect(await validate(input)).toMatchObject(entry === "unified"
      ? { pass: true, operationId: "cancelFulfillmentOrder" }
      : { valid: true, operationId: "cancelFulfillmentOrder" });
    expect(await validate({ ...input, headers: { "content-type": "application/json", "content-length": "2" }, body: {} } as Request))
      .toMatchObject(entry === "unified" ? { pass: false, statusCode: 400 } : { valid: false, statusCode: 400 });
  });

  it("dispatches a bodyless cancel after schema validation", async () => {
    const path = `${prefix}/fulfillmentOrders/order-1/cancel`;
    const headers = { "x-amz-access-token": "secret-token" };
    const input = { method: "PUT", path, originalUrl: path, query: {}, headers,
      header: (name: string) => headers[name as keyof typeof headers],
      get: (name: string) => headers[name as keyof typeof headers],
    } as unknown as Request;
    const validation = await validateRequest(input);
    expect(validation.pass).toBe(true);
    if (!validation.pass) throw new Error("Cancel schema validation failed");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ payload: details }));
    const handler = OPERATIONS_REGISTRY.get(`Fulfillment Outbound:2020-07-01:${validation.operationId}`)!;
    expect((await handler(validation, input)).statusCode).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toContain("/cancel");
    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
    expect(records()[0]).toMatchObject({ lastMutation: "cancelFulfillmentOrder", syncStatus: "synced" });
  });

  beforeEach(() => {
    vi.stubEnv("DB_MODE", "memory");
    vi.stubEnv("REQUEST_LOG_ENABLED", "false");
    Context.reset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); Context.reset(); });

  it("proxies create and fetches details into a separate token-free partition", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { headers: { "x-amzn-requestid": "create-id" } }))
      .mockResolvedValueOnce(Response.json({ payload: details }));
    const result = await request("createFulfillmentOrder", "POST", `${prefix}/fulfillmentOrders`, { sellerFulfillmentOrderId: "order-1", items: [{ sellerSku: "sku-1", quantity: 2 }] });
    expect(result.statusCode).toBe(200);
    expect(result.data.body).toEqual({});
    expect(fetchMock.mock.calls[0][0]).toBe("https://sandbox.sellingpartnerapi-na.amazon.com" + prefix + "/fulfillmentOrders");
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ "x-amz-access-token": "secret-token" });
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ sellerId: "seller-A", sellerFulfillmentOrderId: "order-1", syncStatus: "synced", detail: details });
    expect(JSON.stringify(records())).not.toContain("secret-token");
    expect(Context.instance.engine.find(Api.ORDERS, {})).toEqual([]);
  });

  it("retains successful creation when the follow-up read fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 })).mockResolvedValueOnce(Response.json({ errors: [{ code: "NotFound" }] }, { status: 404 }));
    expect((await request("createFulfillmentOrder", "POST", `${prefix}/fulfillmentOrders`, { sellerFulfillmentOrderId: "order-1" })).statusCode).toBe(200);
    expect(records()[0]).toMatchObject({ syncStatus: "pending", createRequest: { sellerFulfillmentOrderId: "order-1" } });
    expect(records()[0].syncError).toBeTruthy();
  });

  it("does not save rejected upstream creates", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ errors: [{ code: "InvalidInput" }] }, { status: 400 }));
    expect((await request("createFulfillmentOrder", "POST", `${prefix}/fulfillmentOrders`, { sellerFulfillmentOrderId: "order-1" })).statusCode).toBe(400);
    expect(records()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("upserts GET results and keeps details when a list provides newer summaries", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ payload: details }));
    await request("getFulfillmentOrder", "GET", `${prefix}/fulfillmentOrders/order-1`);
    fetchMock.mockResolvedValueOnce(Response.json({ payload: { fulfillmentOrders: [{ ...details.fulfillmentOrder, fulfillmentOrderStatus: "Complete" }], nextToken: "next" } }));
    await request("listAllFulfillmentOrders", "GET", `${prefix}/fulfillmentOrders?queryStartDate=2026-10-01T00%3A00%3A00Z`);
    expect(records()).toHaveLength(1);
    expect(records()[0].detail).toEqual(details);
    expect(records()[0].summary).toMatchObject({ fulfillmentOrderStatus: "Complete" });
    expect(fetchMock.mock.calls[1][0]).toContain("?queryStartDate=2026-10-01T00%3A00%3A00Z");
  });

  it.each(["updateFulfillmentOrder", "cancelFulfillmentOrder"])("refreshes after %s without inventing a status", async (operation) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 })).mockResolvedValueOnce(Response.json({ payload: details }));
    const result = await request(operation, "PUT", `${prefix}/fulfillmentOrders/order-1${operation.startsWith("cancel") ? "/cancel" : ""}`, {});
    expect(result.statusCode).toBe(200);
    expect(records()[0]).toMatchObject({ detail: details, syncStatus: "synced" });
    expect(fetchMock.mock.calls[1][0]).toContain("/fulfillmentOrders/order-1");
  });

  it("isolates seller IDs even for the same fulfillment order ID", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({ payload: details })));
    await request("getFulfillmentOrder", "GET", `${prefix}/fulfillmentOrders/order-1`, undefined, "seller-A");
    await request("getFulfillmentOrder", "GET", `${prefix}/fulfillmentOrders/order-1`, undefined, "seller-B");
    expect(records()).toHaveLength(2);
  });

  it("keeps the original success and reports a failed local write in a response header", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.spyOn(Context.instance.engine, "put").mockImplementationOnce(() => { throw new Error("DB unavailable"); });
    const result = await request("createFulfillmentOrder", "POST", `${prefix}/fulfillmentOrders`, { sellerFulfillmentOrderId: "order-1" });
    expect(result.statusCode).toBe(200);
    expect((result.data.headers as Map<string, string>).get("x-local-mirror-status")).toBe("failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("marks failed GET refreshes stale without losing the last details", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ payload: details }));
    await request("getFulfillmentOrder", "GET", `${prefix}/fulfillmentOrders/order-1`);
    fetchMock.mockResolvedValueOnce(Response.json({ errors: [{ code: "Unauthorized" }] }, { status: 403 }));
    expect((await request("getFulfillmentOrder", "GET", `${prefix}/fulfillmentOrders/order-1`)).statusCode).toBe(403);
    expect(records()[0]).toMatchObject({ detail: details, syncStatus: "pending" });
  });

  it("routes and validates real create and get requests against the imported OpenAPI model", async () => {
    const body = {
      sellerFulfillmentOrderId: "order-1", displayableOrderId: "order-1", displayableOrderDate: "2026-10-28T00:00:00Z",
      displayableOrderComment: "Sandbox", shippingSpeedCategory: "Standard",
      destinationAddress: { name: "Test", addressLine1: "123 Main St", city: "Seattle", stateOrRegion: "WA", postalCode: "98101", countryCode: "US" },
      items: [{ sellerSku: "sku-1", sellerFulfillmentOrderItemId: "item-1", quantity: 2 }],
    };
    const input = { method: "POST", path: `${prefix}/fulfillmentOrders`, headers: { "content-type": "application/json" }, query: {}, body } as unknown as Request;
    expect(identifyApiName(input.path)).toBe("Fulfillment Outbound");
    expect(await validateRequest(input)).toMatchObject({ pass: true, operationId: "createFulfillmentOrder" });
    expect(await validateRequest({ ...input, method: "GET", path: `${prefix}/fulfillmentOrders/order-1`, body: undefined } as Request)).toMatchObject({ pass: true, operationId: "getFulfillmentOrder", pathParams: { sellerFulfillmentOrderId: "order-1" } });
    expect(await validateRequest({ ...input, body: {} } as Request)).toMatchObject({ pass: false, statusCode: 400 });
  });
});
