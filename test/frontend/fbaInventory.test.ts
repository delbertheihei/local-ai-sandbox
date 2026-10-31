import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

it("recovers the inventory view after a dropped save connection without retrying the save", async () => {
  const elements: Control[] = [];
  interface Control {
    textContent: string; value: string; disabled: boolean; children: Control[];
    events: Record<string, () => void>; append: (child: Control) => void;
    replaceChildren: () => void; querySelectorAll: () => Control[];
    setAttribute: () => void; reportValidity: () => boolean;
    addEventListener: (name: string, fn: () => void) => void;
  }
  function control(): Control {
    const e: Control = { textContent: "", value: "", disabled: false, children: [], events: {},
      append(child) { this.children.push(child); }, replaceChildren() { this.children = []; },
      querySelectorAll: () => [], setAttribute() {}, reportValidity: () => true,
      addEventListener(name, fn) { this.events[name] = fn; } };
    elements.push(e); return e;
  }
  const ids = new Map<string, Control>();
  function get(id: string) { if (!ids.has(id)) ids.set(id, control()); return ids.get(id)!; }
  const data = { sellers: [{ sellerId: "seller", listings: [{ sellerId: "seller", marketplaceId: "market", sku: "sku", fulfillableQuantity: 500, editable: true }] }], notifications: [] };
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json(data));
  runInNewContext(readFileSync("public/fba-inventory.js", "utf8"), {
    document: { getElementById: get, createElement: control }, fetch: fetchMock, AbortSignal,
    setTimeout: (fn: () => void) => { fn(); return 0; },
  });
  get("tab-fba-inventory").events.click();
  await vi.waitFor(() => expect(elements.some(e => e.textContent === "保存并发送通知")).toBe(true));
  elements.find(e => e.textContent === "保存并发送通知")!.events.click();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/save"))).toHaveLength(1);
  await vi.waitFor(() => expect(get("fba-status").textContent).toContain("保存结果"));
  expect(get("fba-status").textContent).not.toContain("加载失败");
});
