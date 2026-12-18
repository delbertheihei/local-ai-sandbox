import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

function setup(send: () => Promise<unknown>) {
  const controls = new Map<string, ReturnType<typeof control>>();
  function control() {
    return { value: "", disabled: false, textContent: "", max: 0, children: [] as unknown[],
      events: {} as Record<string, (event?: { preventDefault: () => void }) => Promise<void> | void>,
      addEventListener(name: string, fn: (event?: { preventDefault: () => void }) => Promise<void> | void) { this.events[name] = fn; },
      reportValidity: () => true,
      replaceChildren() { this.children = []; },
      append(child: unknown) { this.children.push(child); },
    };
  }
  const get = (id: string) => {
    let found = controls.get(id);
    if (!found) { found = control(); controls.set(id, found); }
    return found;
  };
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("config")) return Response.json({ credentialsConfigured: true, queueUrl: "https://sqs.us-east-1.amazonaws.com/123456789012/test", sellerId: "seller", marketplaceId: "marketplace" });
    return Response.json(await send());
  });
  const events: Record<string, () => void> = {};
  runInNewContext(readFileSync("public/sqs-test.js", "utf8"), {
    document: { getElementById: get, createElement: control, addEventListener: (name: string, fn: () => void) => { events[name] = fn; } }, fetch: fetchMock, AbortSignal,
  });
  return { get, fetchMock, events };
}

describe("SQS Test page send loop", () => {
  it("reloads defaults and credential status after Settings changes", async () => {
    const { get, fetchMock, events } = setup(() => Promise.resolve({}));
    await get("tab-sqs-test").events.click();
    fetchMock.mockResolvedValueOnce(Response.json({ credentialsConfigured: false, queueUrl: "", sellerId: "updated-seller", marketplaceId: "marketplace" }));
    events["settings-saved"]();
    await get("tab-sqs-test").events.click();
    expect(get("sqs-seller-id").value).toBe("updated-seller");
    expect(get("sqs-send-button").disabled).toBe(true);
  });
  it("sends exactly the requested count with visible successful progress", async () => {
    let number = 0;
    const { get, fetchMock } = setup(() => Promise.resolve({ messageId: `id-${String(++number)}`, notificationId: `notification-${String(number)}`, payload: {} }));
    await get("tab-sqs-test").events.click();
    get("sqs-message-count").value = "3";
    await get("sqs-test-form").events.submit({ preventDefault: () => undefined });
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("send"))).toHaveLength(3);
    expect(get("sqs-send-status").textContent).toBe("Completed: 3/3 messages sent.");
    expect(get("sqs-send-progress").value).toBe(3);
    expect(get("sqs-send-results").children).toHaveLength(3);
    expect(get("sqs-send-button").disabled).toBe(false);
  });

  it("stops after the in-flight message and never starts a second one", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { get, fetchMock } = setup(() => new Promise((resolve) => { finish = resolve; }));
    await get("tab-sqs-test").events.click();
    get("sqs-message-count").value = "5";
    const sending = get("sqs-test-form").events.submit({ preventDefault: () => undefined });
    await get("sqs-stop-button").events.click();
    finish({ messageId: "id-1", notificationId: "notice-1", payload: {} });
    await sending;
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("send"))).toHaveLength(1);
    expect(get("sqs-send-status").textContent).toBe("Stopped: 1/5 messages sent.");
  });

  it("stops on an ambiguous failure without retrying or counting a success", async () => {
    const { get, fetchMock } = setup(() => Promise.reject(new Error("Network failure")));
    await get("tab-sqs-test").events.click();
    get("sqs-message-count").value = "3";
    await get("sqs-test-form").events.submit({ preventDefault: () => undefined });
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("send"))).toHaveLength(1);
    expect(get("sqs-send-status").textContent).toContain("0/3 confirmed");
    expect(get("sqs-send-status").textContent).toContain("unknown");
  });

  it.each(["0", "1001", "1.5", "NaN"])("rejects count %s without sending", async (value) => {
    const { get, fetchMock } = setup(() => Promise.resolve({}));
    await get("tab-sqs-test").events.click();
    get("sqs-message-count").value = value;
    await get("sqs-test-form").events.submit({ preventDefault: () => undefined });
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("send"))).toHaveLength(0);
    expect(get("sqs-send-status").textContent).toContain("whole number");
  });
});
