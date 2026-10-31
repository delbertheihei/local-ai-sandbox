import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Api, Context } from "../database/Context.js";
import { inventoryForListing, inventoryKey, writeInventory, type InventoryIdentity } from "../service/fbaInventoryStore.js";
import { getAllowedMarketplaceIds } from "../marketplaceIds.js";
import { parseQueue } from "./sqsTestController.js";

interface Stock extends Record<string, unknown>, InventoryIdentity {
  _key: string;
  sellerSku: string;
  fnSku: string;
  asin: string;
  productName?: string;
  fulfillableQuantity: number;
  totalQuantity?: number;
  lastUpdatedTime?: string;
  inventoryDetails?: {
    fulfillableQuantity?: number;
    inboundWorkingQuantity?: number;
    inboundShippedQuantity?: number;
    inboundReceivingQuantity?: number;
    unfulfillableQuantity?: { totalUnfulfillableQuantity?: number };
    researchingQuantity?: { totalResearchingQuantity?: number };
    reservedQuantity?: { fcProcessingQuantity?: number; fcTransshipmentQuantity?: number; pendingCustomerOrderQuantity?: number };
    futureSupplyQuantity?: { futureSupplyBuyableQuantity?: number; reservedFutureSupplyQuantity?: number };
  };
}
interface Listing extends InventoryIdentity {
  asin?: string;
  attributes?: {
    child_parent_sku_relationship?: { relationship_type?: string }[];
    fulfillment_availability?: { fulfillment_channel_code?: string }[];
    item_name?: { value?: string }[];
  };
}
interface NotificationRecord extends Record<string, unknown>, InventoryIdentity {
  _key: string;
  notificationId: string;
  status: string;
  queueUrl: string;
  payload: ReturnType<typeof snapshot>;
  messageId?: string;
  error?: string;
}
const TYPE = "FBA_INVENTORY_AVAILABILITY_CHANGES";
// ponytail: single-process serialization; use per-inventory locks if throughput matters.
let busy = false;
class InputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const quantity = (value: unknown): number => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0);

function destination() {
  const target = parseQueue(process.env.AWS_SQS_QUEUE_URL);
  if (!target) throw new InputError("请在环境变量中配置有效的 AWS_SQS_QUEUE_URL。");
  // Manual sandbox events do not represent an Amazon-managed subscription.
  const subscription = { subscriptionId: "sandbox-manual-fba-inventory" };
  return { subscription, target };
}

function snapshot(id: InventoryIdentity, stock: Stock, subscription: Record<string, unknown>) {
  const now = new Date().toISOString();
  const engine = Context.instance.engine;
  const records = engine.find(Api.INVENTORY, { sellerId: id.sellerId, sellerSku: id.sku }) as Stock[];
  const all = [...records.filter((r) => r.marketplaceId !== id.marketplaceId), { ...stock, ...id }];
  return {
    NotificationVersion: "1.0",
    NotificationType: TYPE,
    PayloadVersion: "1.0",
    EventTime: now,
    Payload: {
      SellerId: id.sellerId,
      FNSKU: stock.fnSku,
      ASIN: stock.asin,
      SKU: id.sku,
      FulfillmentInventoryByMarketplace: all
        .filter((r) => r.fnSku === stock.fnSku && r.asin === stock.asin && getAllowedMarketplaceIds().includes(r.marketplaceId))
        .map((r) => {
          const d = r.inventoryDetails ?? {};
          const reserved = d.reservedQuantity ?? {};
          return {
            MarketplaceId: r.marketplaceId,
            ItemName: r.productName ?? "",
            FulfillmentInventory: {
              Fulfillable: quantity(r.fulfillableQuantity),
              Unfulfillable: quantity(d.unfulfillableQuantity?.totalUnfulfillableQuantity),
              Researching: quantity(d.researchingQuantity?.totalResearchingQuantity),
              InboundQuantityBreakdown: {
                Working: quantity(d.inboundWorkingQuantity),
                Shipped: quantity(d.inboundShippedQuantity),
                Receiving: quantity(d.inboundReceivingQuantity),
              },
              ReservedQuantityBreakdown: {
                WarehouseProcessing: quantity(reserved.fcProcessingQuantity),
                WarehouseTransfer: quantity(reserved.fcTransshipmentQuantity),
                PendingCustomerOrder: quantity(reserved.pendingCustomerOrderQuantity),
              },
              FutureSupplyBuyable: quantity(d.futureSupplyQuantity?.futureSupplyBuyableQuantity),
              PendingCustomerOrderInTransit: quantity(d.futureSupplyQuantity?.reservedFutureSupplyQuantity),
            },
          };
        }),
    },
    NotificationMetadata: {
      ApplicationId: process.env.LWA_MOCK_APPLICATION_ID ?? "sandbox-app",
      SubscriptionId: String(subscription.subscriptionId ?? subscription._key),
      PublishTime: now,
      NotificationId: randomUUID(),
    },
  };
}

async function deliver(record: NotificationRecord): Promise<NotificationRecord> {
  const engine = Context.instance.engine;
  const target = parseQueue(record.queueUrl);
  if (!target) throw new InputError("通知记录中的 Queue URL 无效。");
  const accessKeyId = process.env.AWS_SQS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SQS_SECRET_ACCESS_KEY?.trim();
  const client = new SQSClient({
    region: target.region,
    maxAttempts: 1,
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
  });
  try {
    const result = await client.send(
      new SendMessageCommand({
        QueueUrl: target.queueUrl,
        MessageBody: JSON.stringify(record.payload),
        ...(target.fifo ? { MessageGroupId: record.sellerId, MessageDeduplicationId: record.notificationId } : {}),
      }),
      { abortSignal: AbortSignal.timeout(25000) },
    );
    record.status = "sent";
    record.messageId = result.MessageId;
    delete record.error;
  } catch (error) {
    record.status = "failed";
    record.error = error instanceof Error ? error.message : String(error);
  } finally {
    client.destroy();
  }
  engine.put(Api.NOTIFICATIONS, record._key, record, { silent: true });
  await engine.persist();
  return record;
}

export function getFbaInventory(_req: Request, res: Response): void {
  const sellers = new Map<string, Record<string, unknown>[]>();
  for (const listing of Context.instance.engine.find(Api.LISTINGS, {}) as unknown as Listing[]) {
    if (!listing.sellerId || !listing.marketplaceId || !listing.sku) continue;
    const id = { sellerId: listing.sellerId, marketplaceId: listing.marketplaceId, sku: listing.sku };
    const stock = inventoryForListing(id) as Stock | null;
    const parent = (listing.attributes?.child_parent_sku_relationship ?? []).some((r) => r.relationship_type === "parent");
    const fba = (listing.attributes?.fulfillment_availability ?? []).some((r) => String(r.fulfillment_channel_code).startsWith("AMAZON_"));
    const row = {
      ...id,
      asin: listing.asin,
      fnSku: stock?.fnSku,
      productName: stock?.productName ?? listing.attributes?.item_name?.[0]?.value ?? "",
      fulfillableQuantity: stock?.fulfillableQuantity ?? null,
      lastUpdatedTime: stock?.lastUpdatedTime ?? null,
      editable: !parent && fba && Boolean(stock?.fnSku) && getAllowedMarketplaceIds().includes(id.marketplaceId),
      reason: parent ? "父 listing" : !fba ? "非 FBA listing" : !stock ? "库存未初始化或归属不明确" : !stock.fnSku ? "缺少 FNSKU" : "",
    };
    sellers.set(id.sellerId, [...(sellers.get(id.sellerId) ?? []), row]);
  }
  let configurationError = "";
  try {
    destination();
  } catch (error) {
    configurationError = (error as Error).message;
  }
  res.status(200).json({
    sellers: [...sellers].map(([sellerId, listings]) => ({ sellerId, listings })),
    configurationError,
    notifications: Context.instance.engine.find(Api.NOTIFICATIONS, { _type: "fba-notification" }),
  });
}

export async function saveFbaInventory(req: Request, res: Response): Promise<void> {
  if (busy) {
    res.status(409).json({ error: "库存操作进行中，请稍后刷新重试。" });
    return;
  }
  busy = true;
  try {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || ["sellerId", "marketplaceId", "sku"].some((k) => typeof body[k] !== "string" || !body[k].trim()))
      throw new InputError("sellerId、marketplaceId、SKU 必填。");
    const id: InventoryIdentity = { sellerId: body.sellerId as string, marketplaceId: body.marketplaceId as string, sku: body.sku as string };
    const n = body.fulfillableQuantity;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw new InputError("可售库存必须为非负安全整数。");
    const listing = Context.instance.engine.find(Api.LISTINGS, { ...id })[0] as unknown as Listing | undefined;
    if (!listing || !getAllowedMarketplaceIds().includes(id.marketplaceId)) throw new InputError("找不到当前区域对应 listing。", 404);
    if (
      (listing.attributes?.child_parent_sku_relationship ?? []).some((r) => r.relationship_type === "parent") ||
      !(listing.attributes?.fulfillment_availability ?? []).some((r) => String(r.fulfillment_channel_code).startsWith("AMAZON_"))
    )
      throw new InputError("仅可编辑 FBA 可售子 SKU。");
    const stock = inventoryForListing(id) as Stock | null;
    if (!stock?.fnSku || !stock.asin) throw new InputError("库存未初始化、归属不明确或缺少 ASIN/FNSKU。");
    if (
      body.expectedQuantity !== stock.fulfillableQuantity ||
      (body.expectedUpdatedTime !== undefined && body.expectedUpdatedTime !== (stock.lastUpdatedTime ?? null))
    )
      throw new InputError("库存已变更，请刷新后保存。", 409);
    if (n === stock.fulfillableQuantity) {
      res.status(200).json({ unchanged: true });
      return;
    }
    const { subscription, target } = destination();
    const next = structuredClone(stock);
    next.fulfillableQuantity = n;
    next.inventoryDetails = { ...next.inventoryDetails, fulfillableQuantity: n };
    next.totalQuantity = quantity(stock.totalQuantity) + n - quantity(stock.fulfillableQuantity);
    if (!Number.isSafeInteger(next.totalQuantity) || next.totalQuantity < 0) throw new InputError("库存总量不一致，请修复原始数据。");
    next.lastUpdatedTime = new Date().toISOString();
    const payload = snapshot(id, next, subscription);
    const notificationId = payload.NotificationMetadata.NotificationId;
    const record: NotificationRecord = {
      _key: `fba-notification-${notificationId}`,
      _type: "fba-notification",
      ...id,
      notificationId,
      status: "pending",
      queueUrl: target.queueUrl,
      payload,
    };
    const engine = Context.instance.engine;
    writeInventory(id, next);
    engine.put(Api.NOTIFICATIONS, record._key, record, { silent: true });
    try {
      await engine.persist();
    } catch (error) {
      const current = engine.get(Api.INVENTORY, inventoryKey(id));
      // Order triggers can write during the async disk flush. Never undo their stock deduction.
      if (current?.fulfillableQuantity === next.fulfillableQuantity && current.lastUpdatedTime === next.lastUpdatedTime) {
        void engine.remove(Api.INVENTORY, inventoryKey(id), { silent: true });
        engine.put(Api.INVENTORY, stock._key, stock, { silent: true });
        void engine.remove(Api.NOTIFICATIONS, record._key, { silent: true });
      }
      throw new Error("DB 持久化失败，未发送通知；请刷新核对库存后重试。", { cause: error });
    }
    const result = await deliver(record);
    res
      .status(result.status === "sent" ? 200 : 502)
      .json({ saved: true, notification: result, ...(result.error ? { error: `库存已保存，通知发送失败：${result.error}` } : {}) });
  } catch (error) {
    res.status(error instanceof InputError ? error.status : 500).json({ error: (error as Error).message });
  } finally {
    busy = false;
  }
}

export async function retryFbaNotification(req: Request, res: Response): Promise<void> {
  if (busy) {
    res.status(409).json({ error: "库存操作进行中。" });
    return;
  }
  busy = true;
  try {
    const id: unknown = (req.body as Record<string, unknown> | undefined)?.notificationId;
    if (typeof id !== "string") throw new InputError("notificationId 必填。");
    const record = Context.instance.engine.find(Api.NOTIFICATIONS, { _type: "fba-notification", notificationId: id })[0] as
      | NotificationRecord
      | undefined;
    if (!record) throw new InputError("通知记录不存在。", 404);
    // A prior failed disk write must never be followed by an external send.
    await Context.instance.engine.persist();
    const result = record.status === "sent" ? record : await deliver(record);
    res.status(result.status === "sent" ? 200 : 502).json({ notification: result, ...(result.error ? { error: result.error } : {}) });
  } catch (error) {
    res.status(error instanceof InputError ? error.status : 500).json({ error: (error as Error).message });
  } finally {
    busy = false;
  }
}
