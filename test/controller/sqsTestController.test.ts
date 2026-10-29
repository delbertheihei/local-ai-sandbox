import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { readFileSync } from "node:fs";
import type { SendMessageCommandInput } from "@aws-sdk/client-sqs";

interface Notification {
  NotificationType: string;
  EventTime: string;
  Payload: { OrderChangeNotification: { SellerId: string; AmazonOrderId: string; Summary: {
    OrderStatus: string; NumberOfItemsShipped: number; NumberOfItemsUnshipped: number; OrderItems: { Quantity: number }[];
  } } };
  NotificationMetadata: { NotificationId: string; PublishTime: string };
}
interface Schema {
  examples: Notification[];
  properties: { Payload: { properties: { OrderChangeNotification: { properties: { Summary: { properties: { OrderStatus: { enum: string[] } } } } } } } };
}
const mocks = vi.hoisted(() => ({ send: vi.fn<(command: { input: SendMessageCommandInput }, options?: unknown) => Promise<{ MessageId: string }>>(), config: vi.fn(), destroy: vi.fn() }));
vi.mock("@aws-sdk/client-sqs", () => ({
  SQSClient: class {
    constructor(config: unknown) { mocks.config(config); }
    send = mocks.send;
    destroy = mocks.destroy;
  },
  SendMessageCommand: class { constructor(public input: unknown) {} },
}));
import { getSqsTestConfig, previewSqsTestMessage, sendSqsTestMessage } from "../../src/controller/sqsTestController.js";

function response() { return { status: vi.fn().mockReturnThis(), json: vi.fn<(value: unknown) => void>() }; }
async function send(body: unknown) {
  const res = response();
  await sendSqsTestMessage({ body } as Request, res as unknown as Response);
  return res;
}
const queueUrl = "https://sqs.us-east-1.amazonaws.com/123456789012/test-queue";

describe("SQS random notification sender", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AWS_SQS_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("AWS_SQS_SECRET_ACCESS_KEY", "test-secret-key");
    mocks.send.mockResolvedValue({ MessageId: "message-id" });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends a randomized ORDER_CHANGE payload with explicit environment credentials", async () => {
    const res = await send({ queueUrl, sellerId: "seller-1", marketplaceId: "ATVPDKIKX0DER" });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(mocks.config).toHaveBeenCalledWith(expect.objectContaining({ region: "us-east-1", credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" }, maxAttempts: 1 }));
    const input = mocks.send.mock.calls[0][0].input;
    const payload = JSON.parse(input.MessageBody ?? "{}") as Notification;
    expect(input.QueueUrl).toBe(queueUrl);
    expect(input.MessageGroupId).toBeUndefined();
    expect(payload.NotificationType).toBe("ORDER_CHANGE");
    expect(payload.Payload.OrderChangeNotification.SellerId).toBe("seller-1");
    expect(payload.Payload.OrderChangeNotification.AmazonOrderId).toMatch(/^\d{3}-\d{7}-\d{7}$/);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ messageId: "message-id", notificationId: payload.NotificationMetadata.NotificationId }));
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("test-secret-key");
    expect(mocks.destroy).toHaveBeenCalledOnce();
  });

  it("generates schema-shaped distinct previews without sending", () => {
    const samples = Array.from({ length: 20 }, () => {
      const res = response();
      previewSqsTestMessage({ body: {} } as Request, res as unknown as Response);
      return res.json.mock.calls[0][0] as Notification;
    });
    const schema = JSON.parse(readFileSync("res/notification-schemas/OrderChangeNotification.json", "utf8")) as Schema;
    const statusEnum = schema.properties.Payload.properties.OrderChangeNotification.properties.Summary.properties.OrderStatus.enum;
    expect(new Set(samples.map((s) => s.NotificationMetadata.NotificationId)).size).toBe(20);
    for (const sample of samples) {
      expect(Object.keys(sample).sort()).toEqual(Object.keys(schema.examples[0]).sort());
      const summary = sample.Payload.OrderChangeNotification.Summary;
      expect(statusEnum).toContain(summary.OrderStatus);
      expect(summary.NumberOfItemsShipped + summary.NumberOfItemsUnshipped).toBe(summary.OrderItems[0].Quantity);
      expect(sample.EventTime).toBe(sample.NotificationMetadata.PublishTime);
      const cancellationDate = (summary as unknown as Record<string, unknown>).CancelNotifyDate;
      expect(cancellationDate).toBe(summary.OrderStatus === "Canceled" ? sample.EventTime : undefined);
    }
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each(["http://sqs.us-east-1.amazonaws.com/123456789012/queue", "https://example.com/queue", "https://sqs.us-east-1.amazonaws.com.evil.test/123456789012/queue", "https://sqs.us-east-1.amazonaws.com/123456789012/queue?x=1", "https://sqs.us-east-1.amazonaws.com/123/queue", "https://user:pass@sqs.us-east-1.amazonaws.com/123456789012/queue"])("rejects invalid AWS Queue URL %s", async (url) => {
    expect((await send({ queueUrl: url })).status).toHaveBeenCalledWith(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("requires both named credentials without using the default AWS credential chain", async () => {
    vi.stubEnv("AWS_SQS_SECRET_ACCESS_KEY", "");
    expect((await send({ queueUrl })).status).toHaveBeenCalledWith(503);
    expect(mocks.config).not.toHaveBeenCalled();
  });

  it("adds FIFO group and unique deduplication IDs", async () => {
    await send({ queueUrl: queueUrl + ".fifo" });
    await send({ queueUrl: queueUrl + ".fifo" });
    const inputs = mocks.send.mock.calls.map(([command]) => command.input);
    expect(inputs[0].MessageGroupId).toBe("sqs-random-test");
    expect(inputs[0].MessageDeduplicationId).not.toBe(inputs[1].MessageDeduplicationId);
  });

  it("reports uncertain AWS failures without leaking credentials", async () => {
    mocks.send.mockRejectedValueOnce(new Error("network failure test-secret-key"));
    const res = await send({ queueUrl });
    expect(res.status).toHaveBeenCalledWith(502);
    expect((res.json.mock.calls[0][0] as { error: string }).error).toContain("unknown");
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("test-secret-key");
    expect(mocks.destroy).toHaveBeenCalledOnce();
  });

  it("returns only safe defaults and configuration readiness", () => {
    vi.stubEnv("AWS_SQS_QUEUE_URL", queueUrl);
    const res = response();
    getSqsTestConfig({} as Request, res as unknown as Response);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ queueUrl, credentialsConfigured: true, maxCount: 1000 }));
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("test-secret-key");
  });
});
