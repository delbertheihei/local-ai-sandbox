import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { Api, Context } from "../../src/database/Context.js";
import { getFbaInventory, saveFbaInventory, retryFbaNotification } from "../../src/controller/fbaInventoryManagementController.js";
import { inventoryKey, inventoryForListing } from "../../src/service/fbaInventoryStore.js";
import { reduceInventoryOnOrderPlaced } from "../../src/trigger/handlers/reduceInventoryOnOrderPlaced.js";
import { getInventorySummariesHandler } from "../../src/operation/fbaInventoryOperations.js";
import type { UnifiedValidationPass } from "../../src/validation/validationTypes.js";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-sqs", () => ({
  SQSClient: class {
    send = send;
    destroy() {}
  },
  SendMessageCommand: class {
    constructor(public input: unknown) {}
  },
}));
function response() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn() };
}
const identity = { sellerId: "seller", marketplaceId: "ATVPDKIKX0DER", sku: "sku" };
beforeEach(() => {
  vi.stubEnv("AWS_SQS_QUEUE_URL", "https://sqs.us-east-1.amazonaws.com/123456789012/test");
  Context.reset();
  send.mockReset().mockResolvedValue({ MessageId: "message" });
  const e = Context.instance.engine;
  e.put(
    Api.LISTINGS,
    "seller|sku",
    { ...identity, asin: "asin", attributes: { fulfillment_availability: [{ fulfillment_channel_code: "AMAZON_NA" }] } },
    { silent: true },
  );
  e.put(
    Api.INVENTORY,
    "sku",
    {
      sellerSku: "sku",
      asin: "asin",
      fnSku: "fn",
      fulfillableQuantity: 5,
      totalQuantity: 8,
      inventoryDetails: { fulfillableQuantity: 5, inboundWorkingQuantity: 3 },
    },
    { silent: true },
  );
  e.put(
    Api.NOTIFICATIONS,
    "sub",
    { _type: "subscription", notificationType: "FBA_INVENTORY_AVAILABILITY_CHANGES", subscriptionId: "sub", destinationId: "dest" },
    { silent: true },
  );
  e.put(
    Api.NOTIFICATIONS,
    "dest",
    { _type: "destination", destinationId: "dest", resource: { sqs: { arn: "arn:aws:sqs:us-east-1:123456789012:test" } } },
    { silent: true },
  );
});
afterEach(() => vi.unstubAllEnvs());
it("uses the environment queue without requiring a subscription or destination", async () => {
  await Context.instance.engine.remove(Api.NOTIFICATIONS, "sub");
  await Context.instance.engine.remove(Api.NOTIFICATIONS, "dest");
  const r = await save(7);
  expect(r.status).toHaveBeenCalledWith(200);
  expect(send.mock.calls[0][0].input.QueueUrl).toBe(process.env.AWS_SQS_QUEUE_URL);
});
async function save(quantity: unknown, expectedQuantity: unknown = 5) {
  const r = response();
  await saveFbaInventory({ body: { ...identity, fulfillableQuantity: quantity, expectedQuantity } } as Request, r as unknown as Response);
  return r;
}
it("saves consistent quantities and sends the saved marketplace snapshot", async () => {
  const r = await save(12);
  expect(r.status).toHaveBeenCalledWith(200);
  const stock = Context.instance.engine.get(Api.INVENTORY, inventoryKey(identity));
  expect(stock).toMatchObject({
    fulfillableQuantity: 12,
    totalQuantity: 15,
    inventoryDetails: { fulfillableQuantity: 12, inboundWorkingQuantity: 3 },
  });
  const payload = JSON.parse(send.mock.calls[0][0].input.MessageBody);
  expect(payload.Payload).toMatchObject({
    SellerId: "seller",
    SKU: "sku",
    FNSKU: "fn",
    FulfillmentInventoryByMarketplace: [
      { MarketplaceId: identity.marketplaceId, FulfillmentInventory: { Fulfillable: 12, InboundQuantityBreakdown: { Working: 3 } } },
    ],
  });
});
it("keeps a failed snapshot and retries with the same notification ID without editing stock", async () => {
  send.mockRejectedValueOnce(new Error("offline"));
  const r = await save(9);
  expect(r.status).toHaveBeenCalledWith(502);
  const record = Context.instance.engine.find(Api.NOTIFICATIONS, { _type: "fba-notification" })[0];
  const rr = response();
  await retryFbaNotification({ body: { notificationId: record.notificationId } } as Request, rr as unknown as Response);
  expect(rr.status).toHaveBeenCalledWith(200);
  expect(send.mock.calls[1][0].input.MessageBody).toBe(send.mock.calls[0][0].input.MessageBody);
});
it("does not assign legacy stock to two sellers sharing a SKU", () => {
  Context.instance.engine.put(Api.LISTINGS, "other|sku", { ...identity, sellerId: "other" }, { silent: true });
  expect(inventoryForListing(identity)).toBeNull();
});
it("never deducts another seller's legacy stock when an order names an unknown seller", () => {
  reduceInventoryOnOrderPlaced({
    type: "INSERT",
    api: Api.ORDERS,
    id: "wrong-seller",
    entity: { sellerId: "other", fulfillment: { fulfilledBy: "AMAZON" }, orderItems: [{ product: { sellerSku: "sku" }, quantityOrdered: 2 }] },
  });
  expect(inventoryForListing(identity)?.fulfillableQuantity).toBe(5);
});
it("rejects negative, fractional, string quantities and stale saves", async () => {
  for (const n of [-1, 1.5, "3"]) expect((await save(n)).status).toHaveBeenCalledWith(400);
  expect((await save(3, 4)).status).toHaveBeenCalledWith(409);
  expect(send).not.toHaveBeenCalled();
});
it("does not send unchanged stock or save without a valid environment queue", async () => {
  await save(5);
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv("AWS_SQS_QUEUE_URL", "");
  expect((await save(7)).status).toHaveBeenCalledWith(400);
});
it("does not send if disk persistence fails", async () => {
  vi.spyOn(Context.instance.engine, "persist").mockRejectedValueOnce(new Error("disk"));
  const r = await save(7);
  expect(r.status).toHaveBeenCalledWith(500);
  expect(send).not.toHaveBeenCalled();
});
it("returns grouped listings including missing inventories", async () => {
  const r = response();
  await getFbaInventory({} as Request, r as unknown as Response);
  expect(r.json.mock.calls[0][0].sellers[0].sellerId).toBe("seller");
});
it("includes other modeled marketplaces and excludes another seller from the snapshot", async () => {
  const e = Context.instance.engine;
  for (const [sellerId, marketplaceId] of [
    ["seller", "A2EUQ1WTGCTBG2"],
    ["other", identity.marketplaceId],
  ]) {
    const id = { ...identity, sellerId, marketplaceId };
    e.put(Api.INVENTORY, inventoryKey(id), { ...id, sellerSku: "sku", fnSku: "fn", asin: "asin", fulfillableQuantity: 20 }, { silent: true });
  }
  await save(10);
  const payload = JSON.parse(send.mock.calls[0][0].input.MessageBody);
  expect(payload.Payload.FulfillmentInventoryByMarketplace.map((m: any) => m.MarketplaceId).sort()).toEqual(
    ["A2EUQ1WTGCTBG2", identity.marketplaceId].sort(),
  );
});
it("does not resend an already sent notification", async () => {
  await save(10);
  const record = Context.instance.engine.find(Api.NOTIFICATIONS, { _type: "fba-notification" })[0];
  await retryFbaNotification({ body: { notificationId: record.notificationId } } as Request, response() as unknown as Response);
  expect(send).toHaveBeenCalledTimes(1);
});
it("keeps the previous stock and removes pending records on a disk failure", async () => {
  vi.spyOn(Context.instance.engine, "persist").mockRejectedValueOnce(new Error("disk"));
  await save(7);
  expect(inventoryForListing(identity)?.fulfillableQuantity).toBe(5);
  expect(Context.instance.engine.find(Api.NOTIFICATIONS, { _type: "fba-notification" })).toHaveLength(0);
});
it("does not erase an order deduction made while disk persistence is pending", async () => {
  vi.spyOn(Context.instance.engine, "persist").mockImplementationOnce(async () => {
    reduceInventoryOnOrderPlaced({
      type: "INSERT",
      api: Api.ORDERS,
      id: "order",
      entity: {
        sellerId: "seller",
        salesChannel: { marketplaceId: identity.marketplaceId },
        fulfillment: { fulfilledBy: "AMAZON" },
        orderItems: [{ product: { sellerSku: "sku" }, quantityOrdered: 2 }],
      },
    });
    throw new Error("disk");
  });
  await save(10);
  expect(inventoryForListing(identity)?.fulfillableQuantity).toBe(8);
  expect(send).not.toHaveBeenCalled();
});
it("rejects unscoped queries across legacy sellers and resolves unique legacy inventory for explicit seller", async () => {
  const validation = { queryParams: { granularityId: identity.marketplaceId }, pathParams: {}, resolvedEntities: {} } as UnifiedValidationPass;
  Context.instance.engine.put(Api.LISTINGS, "other|different", { ...identity, sellerId: "other", sku: "different" }, { silent: true });
  const ambiguous = await getInventorySummariesHandler(validation, {} as Request);
  expect(ambiguous.statusCode).toBe(400);
  const scoped = await getInventorySummariesHandler(validation, { header: () => "seller" } as unknown as Request);
  expect((scoped.data.body as any).payload.inventorySummaries).toHaveLength(1);
});
