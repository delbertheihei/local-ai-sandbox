import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

class Element {
  value = "";
  disabled = false;
  textContent = "";
  children: Element[] = [];
  listeners: Record<string, (e: { preventDefault(): void }) => Promise<void>> = {};
  addEventListener(name: string, listener: (e: { preventDefault(): void }) => Promise<void>) { this.listeners[name] = listener; }
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  reportValidity() { return true; }
}
function page(responses: { ok: boolean; data: object }[]) {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id)!; };
  get("flow-token").value = "private-token"; get("flow-order-id").value = "order-1"; get("flow-type").value = "fulfill";
  const fetch = vi.fn().mockImplementation(async () => {
    const response = responses.shift(); if (!response) throw new Error("Unexpected request");
    return { ok: response.ok, status: response.ok ? 200 : 502, json: async () => response.data };
  });
  runInNewContext(readFileSync("public/fulfillment-flow.js", "utf8"), {
    document: { getElementById: get, createElement: () => new Element() }, fetch, setTimeout, AbortSignal,
  });
  return { get, fetch, start: () => get("fulfillment-flow-form").listeners.submit({ preventDefault() {} }) };
}
const message = { messageId: "m1", payload: { Payload: { FulfillmentOrderStatusNotification: { EventType: "Order" } } } };
describe("Fulfillment flow page", () => {
  afterEach(() => vi.useRealTimers());
  it("waits 30 seconds between steps, displays each message, and keeps token in headers", async () => {
    vi.useFakeTimers();
    const p = page([
      { ok: true, data: { status: "Received", nextStatus: "Planning" } },
      { ok: true, data: { status: "Planning", nextStatus: "Processing", messages: [message] } },
      { ok: true, data: { status: "Processing", nextStatus: "Complete", messages: [message] } },
      { ok: true, data: { status: "Complete", nextStatus: null, messages: [message, message] } },
    ]);
    const running = p.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.fetch).toHaveBeenCalledTimes(2);
    expect(p.get("flow-start").disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(p.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(p.fetch).toHaveBeenCalledTimes(4);
    expect(p.get("flow-start").disabled).toBe(false);
    expect(p.get("flow-results").children.filter(e => e.children.some(c => c.textContent.includes('"messageId"')))).toHaveLength(4);
    for (const [, options] of p.fetch.mock.calls) {
      expect(options.headers["x-amz-access-token"]).toBe("private-token");
      expect(options.body).not.toContain("private-token");
    }
  });
  it("shows partial messages and errors and never schedules another step", async () => {
    vi.useFakeTimers();
    const p = page([{ ok: true, data: { status: "Processing", nextStatus: "Complete" } },
      { ok: false, data: { error: "SQS failed", stage: "sqs", status: "Complete", dbSaved: true, messages: [message], pendingPayload: { test: "pending" }, deliveryUnknown: true } }]);
    await p.start(); await vi.advanceTimersByTimeAsync(60_000);
    expect(p.fetch).toHaveBeenCalledTimes(2);
    expect(p.get("flow-status").textContent).toContain("SQS failed");
    expect(p.get("flow-results").children.some(e => e.children.some(c => c.textContent.includes('"pendingPayload"')))).toBe(true);
    expect(p.get("flow-start").disabled).toBe(false);
  });
  it("cancels in one step without waiting for more transitions", async () => {
    const p = page([{ ok: true, data: { status: "Received", nextStatus: "Cancelled" } }, { ok: true, data: { status: "Cancelled", nextStatus: null, messages: [message] } }]);
    p.get("flow-type").value = "cancel";
    await p.start();
    expect(p.fetch).toHaveBeenCalledTimes(2);
    expect(p.get("flow-status").textContent).toContain("Cancelled");
  });
});
