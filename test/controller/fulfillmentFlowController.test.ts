import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { Api, Context } from "../../src/database/Context.js";

const aws = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn() }));
vi.mock("@aws-sdk/client-sqs", () => ({
  SQSClient: class { send = aws.send; destroy = aws.destroy; },
  SendMessageCommand: class { constructor(public input: { MessageBody: string; MessageGroupId?: string }) {} },
}));
import { inspectFulfillmentFlow, stepFulfillmentFlow } from "../../src/controller/fulfillmentFlowController.js";

const upstream = vi.fn<typeof fetch>();
const orderId = "TTS-test";
const at = "2026-10-31T00:00:00Z";
function detail(status: string, shipment = false) {
  return { payload: { fulfillmentOrder: { sellerFulfillmentOrderId: orderId, fulfillmentOrderStatus: status, statusUpdatedDate: at },
    fulfillmentShipments: shipment ? [{ amazonShipmentId: "shipment-1", fulfillmentShipmentStatus: "SHIPPED", estimatedArrivalDate: at,
      fulfillmentShipmentPackage: [{ packageNumber: 1, carrierCode: "UPS", trackingNumber: "tracking-1" }] }] : [] } };
}
function req(body: object) { return { body: { sellerFulfillmentOrderId: orderId, flow: "fulfill", ...body }, header: () => "test-token" } as unknown as Request; }
function res() { return { status: vi.fn().mockReturnThis(), json: vi.fn() }; }
async function step(expectedStatus = "Received", flow = "fulfill") {
  const response = res();
  await stepFulfillmentFlow(req({ expectedStatus, flow }), response as unknown as Response);
  return response;
}
function jsonReply(status: string, shipment = false) { return Response.json(detail(status, shipment)); }

describe("Fulfillment flow", () => {
  beforeEach(() => {
    vi.stubEnv("DB_MODE", "memory"); vi.stubEnv("LWA_MOCK_SELLING_PARTNER_ID", "seller-1");
    vi.stubEnv("AWS_SQS_QUEUE_URL", "https://sqs.us-west-2.amazonaws.com/123456789012/test");
    vi.stubEnv("AWS_SQS_ACCESS_KEY_ID", "key"); vi.stubEnv("AWS_SQS_SECRET_ACCESS_KEY", "secret");
    Context.reset(); vi.clearAllMocks(); upstream.mockReset(); vi.stubGlobal("fetch", upstream);
    aws.send.mockResolvedValue({ MessageId: "message-1" });
  });
  afterEach(() => { Context.reset(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("inspects the real status and chooses the remaining workflow", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Processing"));
    const response = res();
    await inspectFulfillmentFlow(req({}), response as unknown as Response);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ status: "Processing", nextStatus: "Complete" }));
    expect(aws.send).not.toHaveBeenCalled();
  });

  it.each([["Received", "Planning"], ["Planning", "Processing"]])("advances %s to %s, persists before sending Order", async (from, to) => {
    upstream.mockResolvedValueOnce(jsonReply(from)).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply(to));
    const persist = vi.spyOn(Context.instance.engine, "persist");
    const response = await step(from);
    expect(response.status).toHaveBeenCalledWith(200);
    expect(JSON.parse(String(upstream.mock.calls[1][1]?.body))).toEqual({ fulfillmentOrderStatus: to });
    expect(persist).toHaveBeenCalledOnce();
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(aws.send.mock.invocationCallOrder[0]);
    expect(Context.instance.engine.find(Api.FULFILLMENT_OUTBOUND, {})[0]).toMatchObject({ summary: { fulfillmentOrderStatus: to } });
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ status: to, messages: [expect.objectContaining({ messageId: "message-1", payload: expect.objectContaining({ PayloadVersion: "1.0" }) })] }));
  });

  it("sends Complete Order then Shipment with PascalCase shipment status", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Processing")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Complete", true));
    expect((await step("Processing")).status).toHaveBeenCalledWith(200);
    const messages = aws.send.mock.calls.map(([command]) => JSON.parse(command.input.MessageBody));
    expect(messages.map(m => m.Payload.FulfillmentOrderStatusNotification.EventType)).toEqual(["Order", "Shipment"]);
    expect(messages[1].Payload.FulfillmentOrderStatusNotification.FulfillmentShipment).toMatchObject({ FulfillmentShipmentStatus: "Shipped", FulfillmentShipmentPackages: [{ TrackingNumber: "tracking-1" }] });
    expect(messages[0].NotificationMetadata.NotificationId).not.toBe(messages[1].NotificationMetadata.NotificationId);
  });

  it("cancels with no body and emits only Cancelled Order when no shipment exists", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Received")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Cancelled"));
    expect((await step("Received", "cancel")).status).toHaveBeenCalledWith(200);
    expect(upstream.mock.calls[1][0]).toContain("/cancel");
    expect(upstream.mock.calls[1][1]).not.toHaveProperty("body");
    expect(aws.send).toHaveBeenCalledOnce();
    const message = JSON.parse(aws.send.mock.calls[0][0].input.MessageBody);
    expect(message.Payload.FulfillmentOrderStatusNotification).toMatchObject({ EventType: "Order", FulfillmentOrderStatus: "Cancelled" });
    expect(message.Payload.FulfillmentOrderStatusNotification).not.toHaveProperty("FulfillmentShipment");
  });

  it.each(["Cancelled", "Complete", "Invalid", "Unfulfillable", "New"])("rejects terminal or unsupported status %s", async status => {
    upstream.mockResolvedValueOnce(jsonReply(status));
    expect((await step(status)).status).toHaveBeenCalledWith(409);
    expect(upstream).toHaveBeenCalledOnce(); expect(aws.send).not.toHaveBeenCalled();
  });
  it("does not cancel Processing", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Processing"));
    expect((await step("Processing", "cancel")).status).toHaveBeenCalledWith(409);
    expect(upstream).toHaveBeenCalledOnce();
  });
  it("detects state changes before mutation", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Planning"));
    expect((await step()).status).toHaveBeenCalledWith(409);
    expect(upstream).toHaveBeenCalledOnce();
  });
  it("shows upstream expired-token errors without sending or mutating", async () => {
    upstream.mockResolvedValueOnce(Response.json({ errors: [{ code: "Unauthorized", message: "Token expired" }] }, { status: 403 }));
    const response = await step();
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ stage: "read", error: expect.stringContaining("Token expired"), messages: [] }));
    expect(upstream).toHaveBeenCalledOnce(); expect(aws.send).not.toHaveBeenCalled();
  });
  it("does not send when the readback status differs", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Received")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Received"));
    const response = await step();
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ stage: "readback", mutationAccepted: true }));
    expect(aws.send).not.toHaveBeenCalled();
  });
  it("does not send when persistence fails", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Received")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Planning"));
    vi.spyOn(Context.instance.engine, "persist").mockRejectedValueOnce(new Error("Disk full"));
    const response = await step();
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ stage: "database", mutationAccepted: true, error: expect.stringContaining("Disk full") }));
    expect(aws.send).not.toHaveBeenCalled();
  });
  it("returns the already-sent Order and failed Shipment payload on partial SQS failure", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Processing")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Complete", true));
    aws.send.mockResolvedValueOnce({ MessageId: "order-message" }).mockRejectedValueOnce(new Error("Network error"));
    const response = await step("Processing");
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ stage: "sqs", status: "Complete", dbSaved: true,
      messages: [expect.objectContaining({ messageId: "order-message" })], pendingPayload: expect.objectContaining({ Payload: { FulfillmentOrderStatusNotification: expect.objectContaining({ EventType: "Shipment" }) } }) }));
  });
  it("reports missing shipment without fabricating data", async () => {
    upstream.mockResolvedValueOnce(jsonReply("Processing")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Complete"));
    const response = await step("Processing");
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ stage: "notification", messages: [expect.objectContaining({ messageId: "message-1" })], error: expect.stringContaining("shipment") }));
  });
  it("rejects invalid input and missing SQS config before contacting Amazon", async () => {
    expect((await step("Received", "bad")).status).toHaveBeenCalledWith(400);
    vi.stubEnv("AWS_SQS_SECRET_ACCESS_KEY", "");
    expect((await step()).status).toHaveBeenCalledWith(503);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("adds FIFO group and deduplication IDs", async () => {
    vi.stubEnv("AWS_SQS_QUEUE_URL", "https://sqs.us-west-2.amazonaws.com/123456789012/test.fifo");
    upstream.mockResolvedValueOnce(jsonReply("Received")).mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(jsonReply("Planning"));
    await step();
    expect(aws.send.mock.calls[0][0].input).toMatchObject({ MessageGroupId: orderId, MessageDeduplicationId: expect.any(String) });
  });
});
