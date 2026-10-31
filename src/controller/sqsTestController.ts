import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request, Response } from "express";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { getAllowedMarketplaceIds } from "../marketplaceIds.js";

type Data = Record<string, unknown>;
const sample = (JSON.parse(readFileSync("res/notification-schemas/OrderChangeNotification.json", "utf8")) as { examples: Data[] }).examples[0];

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function defaults() {
  return {
    sellerId: text(process.env.LWA_MOCK_SELLING_PARTNER_ID, "A1MOCKSELLER"),
    marketplaceId: getAllowedMarketplaceIds()[0],
  };
}

/** Use the same official example as Notifications' Prefill Sample Data. */
function randomNotification(options: Data): Data {
  const message = structuredClone(sample);
  const notification = (message.Payload as Data).OrderChangeNotification as Data;
  const summary = notification.Summary as Data;
  const metadata = message.NotificationMetadata as Data;
  const trigger = notification.OrderChangeTrigger as Data;
  const items = summary.OrderItems as Data[];
  const now = Date.now();
  const at = (days: number) => new Date(now + days * 86_400_000).toISOString();
  const statuses = ["Pending", "Unshipped", "PartiallyShipped", "Shipped", "Canceled"];
  const status = statuses[randomInt(statuses.length)];
  const quantity = randomInt(2, 11);
  const shipped = status === "Shipped" ? quantity : status === "PartiallyShipped" ? randomInt(1, quantity) : 0;
  const settings = defaults();

  message.EventTime = at(0);
  notification.SellerId = text(options.sellerId, settings.sellerId);
  notification.AmazonOrderId = `${String(randomInt(100, 1000))}-${String(randomInt(10_000_000)).padStart(7, "0")}-${String(randomInt(10_000_000)).padStart(7, "0")}`;
  notification.OrderChangeType = "OrderStatusChange";
  trigger.TimeOfOrderChange = at(0);
  trigger.ChangeReason = `SQS random test: order status changed to ${status}`;
  summary.MarketplaceId = text(options.marketplaceId, settings.marketplaceId);
  summary.OrderStatus = status;
  summary.PurchaseDate = at(-1);
  summary.NumberOfItemsShipped = shipped;
  summary.NumberOfItemsUnshipped = quantity - shipped;
  summary.EarliestShipDate = at(1);
  summary.LatestShipDate = at(2);
  summary.EarliestDeliveryDate = at(3);
  summary.LatestDeliveryDate = at(5);
  if (status === "Canceled") summary.CancelNotifyDate = at(0);
  else delete summary.CancelNotifyDate;
  // The example includes optional EasyShip fields unrelated to generic order status tests.
  delete summary.EasyShipShipmentStatus;
  summary.ShippingPrograms = [];
  const item = items[0];
  item.OrderItemId = String(randomInt(1_000_000_000, 9_999_999_999));
  item.SellerSKU = `SQS-TEST-${randomUUID().slice(0, 8).toUpperCase()}`;
  item.Quantity = quantity;
  item.QuantityShipped = shipped;
  item.OrderItemStatus = shipped === quantity ? "Shipped" : "Unshipped";
  item.IsBuyerRequestedCancel = false;
  item.ItemEarliestDeliveryDate = at(3);
  item.ItemLatestDeliveryDate = at(5);
  metadata.PublishTime = at(0);
  metadata.NotificationId = randomUUID();
  return message;
}

function input(req: Request, res: Response): Data | undefined {
  const body: unknown = req.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ error: "A JSON object is required." });
    return;
  }
  const values = body as Data;
  for (const name of ["sellerId", "marketplaceId"]) {
    const value = values[name];
    if (value !== undefined && (typeof value !== "string" || value.trim().length > 100)) {
      res.status(400).json({ error: `${name} must be a string of at most 100 characters.` });
      return;
    }
  }
  return values;
}

export function getSqsTestConfig(_req: Request, res: Response): void {
  res.status(200).json({
    queueUrl: process.env.AWS_SQS_QUEUE_URL ?? "",
    credentialsConfigured: Boolean(process.env.AWS_SQS_ACCESS_KEY_ID?.trim() && process.env.AWS_SQS_SECRET_ACCESS_KEY?.trim()),
    maxCount: 1000,
    ...defaults(),
  });
}

export function previewSqsTestMessage(req: Request, res: Response): void {
  const values = input(req, res);
  if (values) res.status(200).json(randomNotification(values));
}

export function parseQueue(value: unknown): { queueUrl: string; region: string; fifo: boolean } | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value.trim());
    const host = /^sqs\.([a-z]{2}(?:-[a-z]+)+-\d)\.amazonaws\.com(?:\.cn)?$/.exec(url.hostname);
    if (url.protocol !== "https:" || !host || url.username || url.password || url.port || url.search || url.hash) return;
    if (!/^\/\d{12}\/[A-Za-z0-9_-]{1,80}(?:\.fifo)?$/.test(url.pathname)) return;
    const queueName = url.pathname.split("/")[2];
    if (queueName.length > 80) return;
    return { queueUrl: url.toString(), region: host[1], fifo: queueName.endsWith(".fifo") };
  } catch {
    return;
  }
}

/** One HTTP request sends one random message; the UI owns count, progress and stop. */
export async function sendSqsTestMessage(req: Request, res: Response): Promise<void> {
  const values = input(req, res);
  if (!values) return;
  const target = parseQueue(values.queueUrl);
  if (!target) {
    res.status(400).json({ error: "Enter an AWS SQS HTTPS Queue URL, e.g. https://sqs.us-east-1.amazonaws.com/123456789012/test-queue" });
    return;
  }
  const accessKeyId = process.env.AWS_SQS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SQS_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) {
    res.status(503).json({ error: "Set AWS_SQS_ACCESS_KEY_ID and AWS_SQS_SECRET_ACCESS_KEY on the server, then restart it." });
    return;
  }
  const payload = randomNotification(values);
  const metadata = payload.NotificationMetadata as Data;
  const notificationId = metadata.NotificationId as string;
  const client = new SQSClient({
    region: target.region, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1,
  });
  try {
    const result = await client.send(new SendMessageCommand({
      QueueUrl: target.queueUrl, MessageBody: JSON.stringify(payload),
      ...(target.fifo ? { MessageGroupId: "sqs-random-test", MessageDeduplicationId: notificationId } : {}),
    }), { abortSignal: AbortSignal.timeout(15_000) });
    res.status(200).json({ messageId: result.MessageId, notificationId, payload });
  } catch (error) {
    const code = error instanceof Error ? error.name : "SqsSendError";
    console.error("[SqsTest] Send failed:", code);
    res.status(502).json({ error: "SQS send failed; delivery outcome may be unknown. Check AWS permissions, region and queue configuration before retrying.", code, notificationId });
  } finally {
    client.destroy();
  }
}
