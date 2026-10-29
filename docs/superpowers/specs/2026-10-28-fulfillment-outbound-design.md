# Fulfillment Outbound sandbox integration

Approved scope: proxy the 2020-07-01 API to Amazon's regional sandbox, mirror successful order operations in LokiJS, and show a separate read-only fulfillment order list/details with manual upstream refresh. Reuse incoming LWA access tokens. Do not mix MCF records into Orders API data or fire local inventory/notification triggers.

Approaches: a bare proxy cannot display locally stored orders; a local emulator cannot return Amazon sandbox state. Use the existing sandbox proxy plus a domain-specific mirror. Amazon remains authoritative.

Create success stores the submitted request immediately, then fetches order details. Failed detail synchronization keeps the original upstream success and a pending/error snapshot. Successful get/list operations update snapshots; successful update/cancel operations re-fetch details. Preserve full details when a list returns summaries. Never persist access tokens in snapshots.

Store in `fulfillmentOutbound`, keyed by region, seller identity, and sellerFulfillmentOrderId. Seller identity comes from optional `x-amz-seller-id`, falling back to the configured local sandbox seller ID (single-account mode). Multi-account callers must supply a stable seller ID. Tokens are forwarded, not treated as verified identity claims.

UI shows ID, marketplace, status, items/quantities, shipments, last sync and errors, with expandable original data. Refresh uses a user-supplied token held only in the password input, targeting the existing SP-API get route with the record's seller scope. No background polling, token storage, new dependencies, or production routing. Existing persistent DB settings apply.

Limitations: snapshots update only through this app; clearing local data does not delete remote orders. Sandbox status simulation and FBA Inventory proxying are outside this version's scope. Local mirror failures must not turn a successful Amazon mutation into a retryable creation failure.
