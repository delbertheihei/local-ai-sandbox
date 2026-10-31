import type { OperationHandler } from "./operationTypes.js";
import { Api, Context } from "../database/Context.js";
import { Paginator } from "../service/Paginator.js";

const inventoryPaginator = new Paginator({ defaultPageSize: 50, maxPageSize: 50 });

/**
 * Handler for FBA Inventory v1 getInventorySummaries.
 * Queries the INVENTORY namespace with SKU/date filtering, pagination, and detail toggle.
 */
export const getInventorySummariesHandler: OperationHandler = async (validationResult, request) => {
  const qp = validationResult.queryParams;

  // Extract query params
  const sellerSkus = qp.sellerSkus as string | string[] | undefined;
  const sellerSku = qp.sellerSku as string | undefined;
  const startDateTime = qp.startDateTime as string | undefined;
  const granularityType = qp.granularityType as string;
  const granularityId = qp.granularityId as string;
  const details = qp.details as string | boolean | undefined;
  const nextToken = qp.nextToken as string | undefined;

  // Query all items from the INVENTORY namespace
  const allItems = Context.instance.engine.find(Api.INVENTORY, {});

  // Determine filter strategy by priority: startDateTime > sellerSkus > sellerSku > all
  let filterPredicate: (item: Record<string, unknown>) => boolean;

  if (startDateTime) {
    // Filter by lastUpdatedTime strictly after startDateTime
    const startTime = new Date(startDateTime).getTime();
    filterPredicate = (item) => {
      const lastUpdated = item.lastUpdatedTime as string | undefined;
      if (!lastUpdated) return false;
      return new Date(lastUpdated).getTime() > startTime;
    };
  } else if (sellerSkus) {
    // Parse sellerSkus (may be array or comma-separated string)
    const skuList = Array.isArray(sellerSkus) ? sellerSkus : sellerSkus.split(",").filter((s) => s !== "");
    filterPredicate = (item) => {
      const sku = item.sellerSku as string | undefined;
      return sku !== undefined && skuList.includes(sku);
    };
  } else if (sellerSku) {
    filterPredicate = (item) => item.sellerSku === sellerSku;
  } else {
    // No filter — return all items
    filterPredicate = () => true;
  }

  // Apply filter
  const requestedSeller = request?.header?.("x-sandbox-seller-id");
  const listingOwners = Context.instance.engine.find(Api.LISTINGS, {}).filter(l => l.sku && l.sellerId);
  const owners = [...new Set([...allItems.map(i => i.sellerId), ...listingOwners.map(l => l.sellerId)].filter(Boolean))];
  if (!requestedSeller && owners.length > 1) {
    return { ...validationResult, statusCode: 400, data: { body: { errors: [{ code: "InvalidInput", message: "Multiple sellers exist; provide x-sandbox-seller-id to select inventory." }] } } };
  }
  const selectedSeller = requestedSeller ?? owners[0];
  const filteredItems = allItems.filter(filterPredicate).filter(item => {
    if (item.marketplaceId && item.marketplaceId !== granularityId) return false;
    if (item.sellerId) return !selectedSeller || item.sellerId === selectedSeller;
    // Legacy stock must not bypass the same ownership checks as the editor.
    const listings = Context.instance.engine.find(Api.LISTINGS, { sku: item.sellerSku });
    const matches = listings.filter(l => l.sku === item.sellerSku);
    if (matches.length > 1) return false;
    if (matches.length === 1) return (!selectedSeller || matches[0].sellerId === selectedSeller) && matches[0].marketplaceId === granularityId;
    return !selectedSeller; // historical standalone inventory without listings
  });

  // Apply details toggle: strip inventoryDetails unless details was requested.
  // The OpenAPI schema types `details` as boolean, so schema validation hands us a
  // coerced boolean rather than the raw query string — accept both forms.
  const wantsDetails = details === true || details === "true";
  const items = filteredItems.map((item) => {
    const copy = { ...item };
    delete copy.sellerId; delete copy.marketplaceId; delete copy.sku; delete copy._key;
    if (!wantsDetails) {
      delete copy.inventoryDetails;
    }
    return copy;
  });

  // Apply pagination
  const paginationResult = inventoryPaginator.paginate(items, { pageToken: nextToken });

  // Build response body
  const responseBody: Record<string, unknown> = {
    payload: {
      granularity: {
        granularityType,
        granularityId,
      },
      inventorySummaries: paginationResult.page,
    },
  };

  // Include pagination.nextToken when more pages exist
  if (paginationResult.nextToken) {
    responseBody.pagination = {
      nextToken: paginationResult.nextToken,
    };
  }

  return {
    statusCode: 200,
    operationId: validationResult.operationId,
    apiName: validationResult.apiName,
    apiVersion: validationResult.apiVersion,
    pathParams: validationResult.pathParams,
    queryParams: validationResult.queryParams,
    body: undefined,
    operation: validationResult.operation,
    resolvedEntities: validationResult.resolvedEntities,
    data: { body: responseBody },
  };
};
