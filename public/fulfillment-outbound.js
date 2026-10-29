/* Read-only mirror viewer. Access tokens stay in the input, never browser storage. */
(() => {
  const list = document.getElementById("outbound-list");
  const status = document.getElementById("outbound-status");
  const tokenInput = document.getElementById("outbound-token");
  const reload = document.getElementById("outbound-reload");

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function fields(parent, values) {
    const dl = element("dl", undefined, "outbound-fields");
    for (const [label, value] of Object.entries(values)) {
      dl.append(element("dt", label), element("dd", value ?? "—"));
    }
    parent.append(dl);
  }

  async function refreshOrder(order, button) {
    const token = tokenInput.value.trim();
    if (!token) {
      status.textContent = "Enter an Amazon access token before refreshing from Amazon.";
      tokenInput.focus();
      return;
    }
    button.disabled = true;
    status.textContent = `Refreshing ${order.sellerFulfillmentOrderId} from Amazon…`;
    try {
      // This route uses the server's configured region, so do not refresh old-region snapshots here.
      const healthResponse = await fetch("/health");
      if (!healthResponse.ok) throw new Error("Unable to check server region.");
      const health = await healthResponse.json();
      if (health.region !== order.region) throw new Error(`This order belongs to ${order.region}. Set the server REGION to ${order.region} before refreshing.`);
      const response = await fetch(`/fba/outbound/2020-07-01/fulfillmentOrders/${encodeURIComponent(order.sellerFulfillmentOrderId)}`, {
        headers: { "x-amz-access-token": token, "x-amz-seller-id": order.sellerId },
      });
      const text = await response.text();
      let payload;
      try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
      if (!response.ok || payload.errors?.length) {
        throw new Error(`Amazon refresh failed (HTTP ${response.status}). ${payload.errors?.[0]?.message || "Check token, seller, and order ID."}`);
      }
      if (response.headers.get("x-local-mirror-status") === "failed") throw new Error("Amazon responded, but the local snapshot could not be saved. Check the server log.");
      status.textContent = `Refreshed ${order.sellerFulfillmentOrderId}.`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      await loadOrders();
      button.disabled = false;
    }
  }

  function render(order) {
    const detail = order.detail || {};
    const summary = order.summary || detail.fulfillmentOrder || {};
    const created = order.createRequest || {};
    const card = element("article", undefined, "outbound-card");
    const heading = element("div", undefined, "outbound-heading");
    const refresh = element("button", "Refresh from Amazon", "btn btn-normal");
    refresh.type = "button";
    refresh.addEventListener("click", () => refreshOrder(order, refresh));
    heading.append(element("h3", order.sellerFulfillmentOrderId), refresh);
    card.append(heading);
    fields(card, {
      Status: summary.fulfillmentOrderStatus || "Awaiting Amazon details",
      Seller: order.sellerId,
      Region: order.region,
      Marketplace: summary.marketplaceId || created.marketplaceId,
      "Display order ID": summary.displayableOrderId || created.displayableOrderId,
      Created: summary.receivedDate || order.createdLocallyAt,
      "Shipping speed": summary.shippingSpeedCategory || created.shippingSpeedCategory,
      "Local sync": order.syncStatus === "synced" ? "Order details synced" : order.syncStatus === "summary" ? "Summary synced; refresh to update details" : "Details pending",
      "Details last synced": order.lastSyncedAt,
      "Summary last synced": order.lastSummarySyncedAt,
    });
    if (order.syncError) card.append(element("p", order.syncError, "outbound-error"));
    const items = detail.fulfillmentOrderItems || created.items || [];
    card.append(element("h4", "Items"));
    const itemList = element("ul");
    items.forEach((item) => itemList.append(element("li", `${item.sellerSku || "Unknown SKU"} · Quantity: ${item.quantity ?? "—"} · Item ID: ${item.sellerFulfillmentOrderItemId || "—"}`)));
    card.append(items.length ? itemList : element("p", "No item details saved yet. Refresh from Amazon to retrieve them."));
    const shipments = detail.fulfillmentShipments || [];
    card.append(element("h4", `Shipments (${shipments.length})`));
    shipments.forEach((shipment) => {
      fields(card, { "Shipment ID": shipment.amazonShipmentId, Status: shipment.fulfillmentShipmentStatus });
      for (const pkg of shipment.fulfillmentShipmentPackage || []) {
        card.append(element("p", `${pkg.carrierCode || "Carrier pending"} · Tracking: ${pkg.trackingNumber || "Pending"} · Package: ${pkg.packageNumber ?? "—"}`));
      }
    });
    const raw = element("details");
    raw.append(element("summary", "Saved order data"), element("pre", JSON.stringify(order, null, 2)));
    card.append(raw);
    return card;
  }

  async function loadOrders() {
    reload.disabled = true;
    try {
      const response = await fetch("/data");
      if (!response.ok) throw new Error(`Unable to load local orders (HTTP ${response.status}).`);
      const data = await response.json();
      const orders = Object.values(data.fulfillmentOutbound || {}).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      list.replaceChildren(...orders.map(render));
      if (!orders.length) list.append(element("p", "No fulfillment orders saved. Create or query an order through this app's Fulfillment Outbound API to populate this list."));
    } catch (error) {
      list.replaceChildren(element("p", error.message, "outbound-error"));
    } finally {
      reload.disabled = false;
    }
  }
  document.getElementById("tab-fulfillment-outbound").addEventListener("click", loadOrders);
  reload.addEventListener("click", loadOrders);
})();
