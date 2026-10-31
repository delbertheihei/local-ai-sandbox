import { Api, Context } from "../database/Context.js";
import { buildEntityKey } from "../database/types.js";

export interface InventoryIdentity {
  sellerId: string;
  marketplaceId: string;
  sku: string;
}
export function inventoryKey(id: InventoryIdentity): string {
  return buildEntityKey([id.sellerId, id.marketplaceId, id.sku]);
}

/** Legacy SKU-only stock is usable only when its owner is unambiguous. */
export function inventoryForListing(id: InventoryIdentity): Record<string, unknown> | null {
  const engine = Context.instance.engine;
  const scoped = engine.get(Api.INVENTORY, inventoryKey(id));
  if (scoped) return scoped;
  const legacy = engine.get(Api.INVENTORY, id.sku);
  if (!legacy || (legacy.sellerId && legacy.sellerId !== id.sellerId) || (legacy.marketplaceId && legacy.marketplaceId !== id.marketplaceId))
    return null;
  const owners = engine.find(Api.LISTINGS, { sku: id.sku });
  if (owners.length !== 1 || owners[0].sellerId !== id.sellerId || owners[0].marketplaceId !== id.marketplaceId) return null;
  return { ...legacy, sellerId: id.sellerId, marketplaceId: id.marketplaceId };
}

export function writeInventory(id: InventoryIdentity, value: Record<string, unknown>): void {
  const engine = Context.instance.engine;
  engine.put(Api.INVENTORY, inventoryKey(id), { ...value, ...id, sellerSku: id.sku }, { silent: true });
  // Remove legacy only when this exact record has been resolved to this owner.
  if (value._key === id.sku) void engine.remove(Api.INVENTORY, id.sku, { silent: true });
}
