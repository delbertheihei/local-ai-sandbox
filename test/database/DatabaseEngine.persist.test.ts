import { expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type Loki from "lokijs";
import { DatabaseEngine } from "../../src/database/DatabaseEngine.js";
import { Api } from "../../src/database/Context.js";

it("persist resolves only after the fulfillment snapshot is readable on disk", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "sandbox-flow-db-"));
  const file = path.join(dir, "sandbox.db");
  const engine = new DatabaseEngine({ mode: "persistent", filePath: file });
  try {
    await vi.waitFor(() => expect(engine.getCollection(Api.FULFILLMENT_OUTBOUND)).not.toBeNull());
    engine.put(Api.FULFILLMENT_OUTBOUND, "order-1", { sellerFulfillmentOrderId: "order-1", summary: { fulfillmentOrderStatus: "Planning" } }, { silent: true });
    await engine.persist();
    const stored = JSON.parse(await readFile(file, "utf8")) as { collections: { name: string; data: unknown[] }[] };
    expect(stored.collections.find(c => c.name === Api.FULFILLMENT_OUTBOUND)?.data).toEqual([
      expect.objectContaining({ sellerFulfillmentOrderId: "order-1", summary: { fulfillmentOrderStatus: "Planning" } }),
    ]);
  } finally {
    // Close Loki's autosave timer before deleting this test's temporary files.
    (engine as unknown as { db: Loki }).db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
