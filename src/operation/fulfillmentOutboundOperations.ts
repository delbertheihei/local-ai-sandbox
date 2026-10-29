import type { Request } from "express";
import { Api, Context } from "../database/Context.js";
import type { OperationContext, OperationHandler } from "./operationTypes.js";
import { SANDBOX_REGION, sandboxPassThroughHandler } from "./passThroughOperations.js";

type RecordData = Record<string, unknown>;
const PREFIX = "/fba/outbound/2020-07-01";

function record(value: unknown): RecordData | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordData : undefined;
}

function succeeded(result: OperationContext): boolean {
  const errors = record(result.data.body)?.errors;
  return result.statusCode >= 200 && result.statusCode < 300 && !(Array.isArray(errors) && errors.length);
}

/** Amazon owns fulfillment state; this partition is a read-only local mirror. */
export const fulfillmentOutboundHandler: OperationHandler = async (validation, request) => {
  const result = await sandboxPassThroughHandler(validation, request);
  const sellerId = [request.header("x-amz-seller-id"), process.env.LWA_MOCK_SELLING_PARTNER_ID]
    .map((value) => value?.trim()).find((value) => value !== undefined && value.length > 0) ?? "A1MOCKSELLER";
  const engine = () => Context.instance.engine;
  const keyFor = (id: string) => JSON.stringify([SANDBOX_REGION, sellerId, id]);
  const read = (id: string) => engine().get(Api.FULFILLMENT_OUTBOUND, keyFor(id)) ?? {};
  const save = (id: string, fields: RecordData) => {
    engine().put(Api.FULFILLMENT_OUTBOUND, keyFor(id), {
      ...read(id), ...fields, sellerFulfillmentOrderId: id, sellerId, region: SANDBOX_REGION,
      source: "amazon-sandbox", updatedAt: new Date().toISOString(),
    }, { silent: true });
  };
  const saveDetail = (payload: RecordData) => {
    const order = record(payload.fulfillmentOrder);
    if (typeof order?.sellerFulfillmentOrderId !== "string") throw new Error("Amazon response is missing fulfillmentOrder.sellerFulfillmentOrderId");
    const id = order.sellerFulfillmentOrderId;
    save(id, { detail: payload, summary: order, syncStatus: "synced", syncError: null, lastSyncedAt: new Date().toISOString() });
  };
  const refresh = async (id: string) => {
    const path = `${PREFIX}/fulfillmentOrders/${encodeURIComponent(id)}`;
    const readRequest = {
      method: "GET", path, originalUrl: path,
      header: (name: string) => request.header(name), get: (name: string) => request.get(name),
    } as Request;
    const fetched = await sandboxPassThroughHandler({ ...validation, operationId: "getFulfillmentOrder", pathParams: { sellerFulfillmentOrderId: id }, queryParams: {}, body: undefined }, readRequest);
    const payload = record(record(fetched.data.body)?.payload);
    if (!succeeded(fetched) || !payload || record(payload.fulfillmentOrder)?.sellerFulfillmentOrderId !== id) {
      save(id, { syncStatus: "pending", syncError: `Order detail refresh failed (HTTP ${String(fetched.statusCode)}). Retry using Refresh from Amazon.` });
      return;
    }
    saveDetail(payload);
  };

  try {
    const operation = validation.operationId;
    if (!succeeded(result)) {
      // A failed read leaves old data visible, explicitly marked as stale.
      const id = validation.pathParams.sellerFulfillmentOrderId;
      if (operation === "getFulfillmentOrder" && id && Object.keys(read(id)).length) {
        save(id, { syncStatus: "pending", syncError: `Order detail refresh failed (HTTP ${String(result.statusCode)}).` });
      }
      return result;
    }
    const payload = record(record(result.data.body)?.payload);
    if (operation === "getFulfillmentOrder") {
      if (!payload || record(payload.fulfillmentOrder)?.sellerFulfillmentOrderId !== validation.pathParams.sellerFulfillmentOrderId) {
        throw new Error("Amazon returned invalid or mismatched order details");
      }
      saveDetail(payload);
    } else if (operation === "listAllFulfillmentOrders" && Array.isArray(payload?.fulfillmentOrders)) {
      for (const value of payload.fulfillmentOrders) {
        const order = record(value);
        if (typeof order?.sellerFulfillmentOrderId !== "string") continue;
        const id = order.sellerFulfillmentOrderId;
        // Lists contain summaries only; retain detail snapshots and their sync timestamps.
        save(id, { summary: order, lastSummarySyncedAt: new Date().toISOString(), syncStatus: "summary", syncError: null });
      }
    } else if (operation === "createFulfillmentOrder") {
      const body = record(request.body);
      const id = body?.sellerFulfillmentOrderId;
      if (typeof id !== "string") throw new Error("Missing sellerFulfillmentOrderId");
      save(id, { createRequest: body, syncStatus: "pending", syncError: null, createdLocallyAt: new Date().toISOString() });
      await refresh(id);
    } else if (["updateFulfillmentOrder", "cancelFulfillmentOrder", "createFulfillmentReturn"].includes(operation)) {
      const id = validation.pathParams.sellerFulfillmentOrderId;
      if (id) {
        save(id, { syncStatus: "pending", syncError: null, lastMutation: operation });
        await refresh(id);
      }
    }
  } catch (error) {
    // Never report Amazon's successful mutation as failed: callers may retry creation.
    console.error("[FulfillmentOutbound] Local mirror failed:", error);
    const headers = result.data.headers instanceof Map ? result.data.headers as Map<string, string> : new Map<string, string>();
    headers.set("x-local-mirror-status", "failed");
    result.data.headers = headers;
  }
  return result;
};
