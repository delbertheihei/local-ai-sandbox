import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Api, Context } from "../database/Context.js";
import { SANDBOX_REGION } from "../operation/passThroughOperations.js";
import { parseQueue } from "./sqsTestController.js";

interface Shipment {
  amazonShipmentId: string;
  fulfillmentShipmentStatus: string;
  estimatedArrivalDate?: string;
  fulfillmentShipmentPackage?: { packageNumber: number; carrierCode?: string; trackingNumber?: string }[];
}
interface Detail {
  fulfillmentOrder: { sellerFulfillmentOrderId: string; fulfillmentOrderStatus: string; statusUpdatedDate: string };
  fulfillmentShipments?: Shipment[];
}
interface SentMessage { messageId: string; payload: ReturnType<typeof notification>; }

const activeOrders = new Set<string>();
const states = ["Received", "Planning", "Processing", "Complete"];

class FlowError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

function nextStatus(status: string, flow: string): string {
  if (flow === "cancel") {
    if (["Received", "Planning"].includes(status)) return "Cancelled";
  } else {
    const index = states.indexOf(status);
    if (index >= 0 && index < states.length - 1) return states[index + 1];
  }
  throw new FlowError(`订单当前状态为 ${status}，无法继续${flow === "cancel" ? "取消" : "履约"}流程。`, 409);
}

function settings(req: Request) {
  const body = req.body as Record<string, unknown> | undefined;
  const id = typeof body?.sellerFulfillmentOrderId === "string" ? body.sellerFulfillmentOrderId.trim() : "";
  const flow = body?.flow;
  const token = req.header("x-amz-access-token")?.trim();
  if (!id || id.length > 40 || !["fulfill", "cancel"].includes(String(flow)) || !token) {
    throw new FlowError("请提供 accessToken、有效订单号（最多 40 字符）及履约/取消流程。", 400);
  }
  const target = parseQueue(process.env.AWS_SQS_QUEUE_URL);
  const accessKeyId = process.env.AWS_SQS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SQS_SECRET_ACCESS_KEY?.trim();
  if (!target || !accessKeyId || !secretAccessKey) throw new FlowError("服务未配置有效的 SQS Queue URL 或 AWS SQS 凭据。", 503);
  const sellerId = process.env.LWA_MOCK_SELLING_PARTNER_ID?.trim() ?? "A1MOCKSELLER";
  return { id, flow: String(flow), token, sellerId, target, credentials: { accessKeyId, secretAccessKey },
    url: `https://sandbox.sellingpartnerapi-${SANDBOX_REGION.toLowerCase()}.amazon.com/fba/outbound/2020-07-01/fulfillmentOrders/${encodeURIComponent(id)}` };
}

async function amazon(config: ReturnType<typeof settings>, suffix = "", method = "GET", body?: object): Promise<{ payload?: Detail }> {
  const response = await fetch(config.url + suffix, {
    method, headers: { "x-amz-access-token": config.token, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(25_000), redirect: "error",
  });
  const text = await response.text();
  let result: { payload?: Detail; errors?: { code?: string; message?: string; details?: string }[] };
  try { result = text ? JSON.parse(text) as typeof result : {}; }
  catch { throw new FlowError(`Amazon HTTP ${String(response.status)}：返回非 JSON 响应。`); }
  if (!response.ok || result.errors?.length) {
    throw new FlowError(`Amazon HTTP ${String(response.status)}：${result.errors?.map(e => [e.code, e.message, e.details].filter(Boolean).join(": ")).join("; ") ?? text}`);
  }
  return result;
}

async function readOrder(config: ReturnType<typeof settings>): Promise<Detail> {
  const detail = (await amazon(config)).payload;
  if (detail?.fulfillmentOrder.sellerFulfillmentOrderId !== config.id || !detail.fulfillmentOrder.fulfillmentOrderStatus || !detail.fulfillmentOrder.statusUpdatedDate) {
    throw new FlowError("Amazon 返回的订单信息缺失或订单号不匹配。");
  }
  return detail;
}

function notification(detail: Detail, sellerId: string, eventType: "Order" | "Shipment") {
  const order = detail.fulfillmentOrder;
  const shipment = detail.fulfillmentShipments?.[0];
  if (eventType === "Shipment" && !shipment) throw new FlowError("订单已完成，但 Amazon 未返回 shipment，未构造虚假物流通知。");
  const shipmentStatus: Record<string, string> = { PENDING: "Pending", SHIPPED: "Shipped", CANCELLED: "Cancelled", CANCELED: "Cancelled" };
  return {
    NotificationVersion: "1.0", NotificationType: "FULFILLMENT_ORDER_STATUS", PayloadVersion: "1.0", EventTime: order.statusUpdatedDate,
    Payload: { FulfillmentOrderStatusNotification: {
      SellerId: sellerId, EventType: eventType, StatusUpdatedDateTime: order.statusUpdatedDate,
      SellerFulfillmentOrderId: order.sellerFulfillmentOrderId, FulfillmentOrderStatus: order.fulfillmentOrderStatus,
      ...(shipment ? { FulfillmentShipment: {
        FulfillmentShipmentStatus: shipmentStatus[shipment.fulfillmentShipmentStatus] ?? shipment.fulfillmentShipmentStatus,
        AmazonShipmentId: shipment.amazonShipmentId, EstimatedArrivalDateTime: shipment.estimatedArrivalDate,
        FulfillmentShipmentPackages: (shipment.fulfillmentShipmentPackage ?? []).map(p => ({ PackageNumber: p.packageNumber, CarrierCode: p.carrierCode, TrackingNumber: p.trackingNumber })),
      } } : {}),
    } },
    NotificationMetadata: { ApplicationId: process.env.LWA_MOCK_APPLICATION_ID ?? "sandbox-manual-test",
      SubscriptionId: "sandbox-manual-fulfillment-test", PublishTime: new Date().toISOString(), NotificationId: randomUUID() },
  };
}

async function saveOrder(config: ReturnType<typeof settings>, detail: Detail) {
  const engine = Context.instance.engine;
  const key = JSON.stringify([SANDBOX_REGION, config.sellerId, config.id]);
  const now = new Date().toISOString();
  engine.put(Api.FULFILLMENT_OUTBOUND, key, {
    ...engine.get(Api.FULFILLMENT_OUTBOUND, key), sellerFulfillmentOrderId: config.id, sellerId: config.sellerId,
    region: SANDBOX_REGION, source: "amazon-sandbox", detail, summary: detail.fulfillmentOrder,
    syncStatus: "synced", syncError: null, updatedAt: now, lastSyncedAt: now,
  }, { silent: true });
  await engine.persist();
}

export async function inspectFulfillmentFlow(req: Request, res: Response): Promise<void> {
  try {
    const config = settings(req);
    const detail = await readOrder(config);
    const status = detail.fulfillmentOrder.fulfillmentOrderStatus;
    const next = nextStatus(status, config.flow);
    res.status(200).json({ status, nextStatus: next, sellerId: config.sellerId, queueUrl: config.target.queueUrl });
  } catch (error) { respondError(res, error, req, { stage: "inspect", messages: [] }); }
}

export async function stepFulfillmentFlow(req: Request, res: Response): Promise<void> {
  let key: string | undefined;
  let client: SQSClient | undefined;
  let stage = "input";
  let status: string | undefined;
  let mutationAccepted = false;
  let dbSaved = false;
  const messages: SentMessage[] = [];
  let pendingPayload: ReturnType<typeof notification> | undefined;
  try {
    const config = settings(req);
    const expectedStatus: unknown = (req.body as Record<string, unknown>).expectedStatus;
    if (typeof expectedStatus !== "string") throw new FlowError("缺少预期订单状态，请重新启动流程。", 400);
    const lockKey = JSON.stringify([SANDBOX_REGION, config.sellerId, config.id]);
    if (activeOrders.has(lockKey)) throw new FlowError("该订单已有一步操作正在执行。", 409);
    activeOrders.add(lockKey); key = lockKey;
    stage = "read";
    const before = await readOrder(config);
    status = before.fulfillmentOrder.fulfillmentOrderStatus;
    if (status !== expectedStatus) throw new FlowError(`订单状态已变化：预期 ${expectedStatus}，实际 ${status}。流程已停止。`, 409);
    const target = nextStatus(status, config.flow);
    stage = "update";
    await amazon(config, config.flow === "cancel" ? "/cancel" : "/status", "PUT", config.flow === "cancel" ? undefined : { fulfillmentOrderStatus: target });
    mutationAccepted = true;
    stage = "readback";
    const detail = await readOrder(config);
    status = detail.fulfillmentOrder.fulfillmentOrderStatus;
    if (status !== target) throw new FlowError(`Amazon 已接受更新，但回查状态为 ${status}，预期 ${target}，尚未发送通知。`);
    stage = "database";
    await saveOrder(config, detail); dbSaved = true;
    client = new SQSClient({ region: config.target.region, credentials: config.credentials, maxAttempts: 1 });
    const eventTypes: ("Order" | "Shipment")[] = target === "Complete" ? ["Order", "Shipment"] : ["Order"];
    for (const eventType of eventTypes) {
      stage = "notification";
      pendingPayload = notification(detail, config.sellerId, eventType);
      stage = "sqs";
      const sent = await client.send(new SendMessageCommand({ QueueUrl: config.target.queueUrl, MessageBody: JSON.stringify(pendingPayload),
        ...(config.target.fifo ? { MessageGroupId: config.id, MessageDeduplicationId: pendingPayload.NotificationMetadata.NotificationId } : {}),
      }), { abortSignal: AbortSignal.timeout(15_000) });
      if (!sent.MessageId) throw new FlowError("SQS 未返回 MessageId，发送结果未知。");
      messages.push({ messageId: sent.MessageId, payload: pendingPayload }); pendingPayload = undefined;
    }
    res.status(200).json({ status, nextStatus: ["Complete", "Cancelled"].includes(status) ? null : nextStatus(status, config.flow), mutationAccepted, dbSaved, messages });
  } catch (error) {
    respondError(res, error, req, { stage, status, mutationAccepted, dbSaved, messages, pendingPayload,
      deliveryUnknown: stage === "sqs", updateUnknown: stage === "update" });
  } finally {
    client?.destroy();
    if (key) activeOrders.delete(key);
  }
}

function respondError(res: Response, error: unknown, req: Request, details: object) {
  const token = req.header("x-amz-access-token");
  const raw = error instanceof Error ? error.message : String(error);
  const message = token ? raw.split(token).join("[REDACTED]") : raw;
  res.status(error instanceof FlowError ? error.statusCode : 502).json({ ...details, error: message });
}
