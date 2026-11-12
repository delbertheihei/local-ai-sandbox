# Sample AI Sandbox for SP-API

Sample AI Sandbox for SP-API is a local development tool for testing SP-API integrations before deploying to production. It validates requests against SP-API OpenAPI schemas and serves responses from deterministic, local operation handlers backed by an in-process database — helping catch integration issues early in the development cycle. An AI agent backed by your choice of model provider (Anthropic, OpenAI, or Amazon Bedrock) powers the Data Generator, which turns natural-language prompts into test data stored in the local database.

Watch the following video for a brief introduction to Sample AI Sandbox for SP-API on YouTube:
[![Video Thumbnail](docs/demo-thumbnail.png)](https://www.youtube.com/watch?v=DzuGgYYLuEM)

## Prerequisites

- **Node.js 22+** (the project extends `@tsconfig/node22`)
- **npm** (ships with Node.js)
- **Model credentials** for the Data Generator — an Anthropic API key, an OpenAI API key, or AWS credentials with access to Amazon Bedrock, depending on `MODEL_PROVIDER` (see [Configuration](#configuration)). SP-API endpoints are served locally and need no credentials.

## Installation

```bash
npm install
```

## Configuration

Create a `.env` file in the project root (or edit the existing one):

```dotenv
PORT=9001
REGION=NA
MODE=Seller
DB_MODE=memory
MODEL_PROVIDER=anthropic
MODEL_API_KEY=sk-ant-...
# MODEL_BASE_URL=https://my-gateway.example.com/v1
```

| Variable                                                          | Description                                                                                                                                                      | Default                                |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `PORT`                                                            | Port the server listens on                                                                                                                                       | `9001`                                 |
| `REGION`                                                          | SP-API region (`NA`, `EU`, or `FE`)                                                                                                                              | `NA`                                   |
| `MODE`                                                            | Operating mode (`Seller` or `Vendor`). Mode-restricted operations return `403` when accessed in the wrong mode.                                                  | `Seller`                               |
| `DB_MODE`                                                         | Database persistence mode (`memory` or `persistent`)                                                                                                             | `memory`                               |
| `DB_FILE_PATH`                                                    | File path used when `DB_MODE=persistent` (required in that mode)                                                                                                 | —                                      |
| `MODEL_PROVIDER`                                                  | Model backing the Data Generator (`POST /chat`): `bedrock`, `anthropic`, or `openai`. Ignored by every other endpoint.                                           | `bedrock`                              |
| `MODEL_ID`                                                        | Overrides the selected provider's default model                                                                                                                  | —                                      |
| `MODEL_API_KEY`                                                   | API key for the selected provider. Falls back to that provider's own env var, or the AWS credential chain for Bedrock.                                           | —                                      |
| `MODEL_BASE_URL`                                                  | Endpoint for the selected provider — an OpenAI-compatible server (Ollama, vLLM, a gateway) or an Anthropic proxy. Falls back to the provider's default endpoint. | —                                      |
| `LWA_MOCK_AUTHORIZATION_CODE_TTL`                                 | Lifetime in seconds of a local authorization code issued by the LWA mock.                                                                                        | `300`                                  |
| `LWA_MOCK_SELLING_PARTNER_ID`                                     | Default seller ID used by the local LWA mock.                                                                                                                    | `A1MOCKSELLER`                         |
| `LWA_MOCK_APPLICATION_ID`                                         | Default Application ID shown in the local Appstore install form.                                                                                                 | —                                      |
| `LWA_MOCK_LOGIN_URI`                                              | Default Log-in URI shown in the local Appstore install form.                                                                                                     | —                                      |
| `LWA_MOCK_REDIRECT_URI`                                           | Default callback URL for the local LWA mock consent flow.                                                                                                        | —                                      |
| `LWA_CLIENT_ID` / `LWA_CLIENT_SECRET`                             | Required sandbox app credentials for incoming token requests and outbound Amazon LWA exchanges.                                                                                        | —                                      |
| `LWA_MOCK_AUTHORIZATION_CODE`           | Optional fixed value for deterministic local authorization codes.                                                                     | —                                      |
| `LWA_MOCK_REFRESH_TOKEN`                                          | Required sandbox app refresh token, exchanged server-side for both authorization and refresh requests.                                    | —                                      |
| `LWA_MOCK_APPSTORE_CALLBACK_BASE_URL`                             | Public base URL used to build the Appstore callback URI.                                                                                                         | Request origin                         |
| `AMAZON_LWA_TOKEN_ENDPOINT`                                       | Amazon LWA token endpoint used for every token exchange.                                                                                                                           | `https://api.amazon.com/auth/o2/token` |
| `AMAZON_LWA_TIMEOUT_SECONDS`                                      | Timeout in seconds for the outbound LWA token request.                                                                                                           | `10`                                   |
| `REQUEST_LOG_ENABLED`                                             | Enables console and JSONL request logging. Set to `false` to disable both.                                                                                       | `true`                                 |
| `REQUEST_LOG_FILE`                                                | JSONL file that receives completed request records.                                                                                                              | `logs/requests.jsonl`                  |
| `REQUEST_LOG_REDACT_SENSITIVE`                                    | Redacts credentials and tokens only when set to `true`; local testing defaults to recording exact values.                                                        | `false`                                |

The Data Generator is the only feature that calls a model. Defaults per provider:

| `MODEL_PROVIDER` | Default `MODEL_ID`                                | Credentials                                                                                     |
| ---------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `bedrock`        | `global.anthropic.claude-haiku-4-5-20251001-v1:0` | Standard AWS SDK credential chain (environment variables, `~/.aws/credentials`, IAM role, etc.) |
| `anthropic`      | `claude-opus-5`                                   | `ANTHROPIC_API_KEY` or `MODEL_API_KEY`                                                          |
| `openai`         | `gpt-5.4`                                         | `OPENAI_API_KEY` or `MODEL_API_KEY`                                                             |

`MODEL_BASE_URL` is ignored by Bedrock, which authenticates through the AWS credential chain. Pointing it at an OpenAI-compatible server also switches the OpenAI provider to the Chat Completions API, since those servers don't implement the Responses API.

## Running

### Development (with hot-reload)

```bash
npm run dev
```

### Production

```bash
npm run build
npm run start
```

The server starts on `http://localhost:9001` by default.

## Supported SP-API Endpoints

All SP-API endpoints are validated against their bundled OpenAPI model and served by deterministic local handlers, except where noted as pass-through. The **Modes** column indicates which operating modes (`MODE` env var) expose the operation.

| Method   | Path                                                                          | API                            | Behavior                                               | Modes          |
| -------- | ----------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------ | -------------- |
| `GET`    | `/catalog/2022-04-01/items`                                                   | Catalog Items                  | Local                                                  | Seller, Vendor |
| `GET`    | `/catalog/2022-04-01/items/{asin}`                                            | Catalog Items                  | Local                                                  | Seller, Vendor |
| `GET`    | `/sellers/v1/marketplaceParticipations`                                       | Sellers                        | Local custom controller (fixed US and CA marketplaces) | Seller, Vendor |
| `POST`   | `/dataKiosk/2023-11-15/queries`                                               | Data Kiosk                     | Local                                                  | Seller, Vendor |
| `GET`    | `/dataKiosk/2023-11-15/queries`                                               | Data Kiosk                     | Local                                                  | Seller, Vendor |
| `GET`    | `/dataKiosk/2023-11-15/queries/{queryId}`                                     | Data Kiosk                     | Local                                                  | Seller, Vendor |
| `DELETE` | `/dataKiosk/2023-11-15/queries/{queryId}`                                     | Data Kiosk                     | Local                                                  | Seller, Vendor |
| `GET`    | `/dataKiosk/2023-11-15/documents/{documentId}`                                | Data Kiosk                     | Local                                                  | Seller, Vendor |
| `GET`    | `/listings/2021-08-01/items/{sellerId}`                                       | Listings Items                 | Local                                                  | Seller, Vendor |
| `GET`    | `/listings/2021-08-01/items/{sellerId}/{sku}`                                 | Listings Items                 | Local                                                  | Seller, Vendor |
| `PUT`    | `/listings/2021-08-01/items/{sellerId}/{sku}`                                 | Listings Items                 | Local (validation delegated to Production)             | Seller, Vendor |
| `PATCH`  | `/listings/2021-08-01/items/{sellerId}/{sku}`                                 | Listings Items                 | Local                                                  | Seller, Vendor |
| `DELETE` | `/listings/2021-08-01/items/{sellerId}/{sku}`                                 | Listings Items                 | Local                                                  | Seller, Vendor |
| `GET`    | `/listings/2021-08-01/restrictions`                                           | Listings Restrictions          | Local                                                  | Seller         |
| `GET`    | `/orders/2026-01-01/orders`                                                   | Orders                         | Local                                                  | Seller         |
| `GET`    | `/orders/2026-01-01/orders/{orderId}`                                         | Orders                         | Local                                                  | Seller         |
| `POST`   | `/orders/v0/orders/{orderId}/shipmentConfirmation`                            | Orders                         | Local                                                  | Seller         |
| `POST`   | `/externalFulfillment/inventory/2024-09-11/inventories`                       | External Fulfillment Inventory | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/returns`                                     | External Fulfillment Returns   | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/returns/{returnId}`                          | External Fulfillment Returns   | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/shipments`                                   | External Fulfillment Shipments | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/shipments/{shipmentId}`                      | External Fulfillment Shipments | Local                                                  | Seller         |
| `POST`   | `/externalFulfillment/2024-09-11/shipments/{shipmentId}`                      | External Fulfillment Shipments | Local                                                  | Seller         |
| `POST`   | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/packages`             | External Fulfillment Shipments | Local                                                  | Seller         |
| `PUT`    | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/packages/{packageId}` | External Fulfillment Shipments | Local                                                  | Seller         |
| `PATCH`  | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/packages/{packageId}` | External Fulfillment Shipments | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/shippingOptions`      | External Fulfillment Shipments | Local                                                  | Seller         |
| `POST`   | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/invoice`              | External Fulfillment Shipments | Local                                                  | Seller         |
| `GET`    | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/invoice`              | External Fulfillment Shipments | Local                                                  | Seller         |
| `PUT`    | `/externalFulfillment/2024-09-11/shipments/{shipmentId}/shipLabels`           | External Fulfillment Shipments | Local                                                  | Seller         |
| `POST`   | `/batches/products/pricing/2022-05-01/offer/featuredOfferExpectedPrice`       | Product Pricing                | Local                                                  | Seller         |
| `POST`   | `/batches/products/pricing/2022-05-01/items/competitiveSummary`               | Product Pricing                | Pass-through (Production)                              | Seller         |
| `GET`    | `/definitions/2020-09-01/productTypes`                                        | Product Type Definitions       | Pass-through (Production)                              | Seller, Vendor |
| `GET`    | `/definitions/2020-09-01/productTypes/{productType}`                          | Product Type Definitions       | Pass-through (Production)                              | Seller, Vendor |
| `GET`    | `/fba/inventory/v1/summaries`                                                 | FBA Inventory                  | Local                                                  | Seller         |
| `GET`    | `/notifications/v1/destinations`                                              | Notifications                  | Local                                                  | Seller, Vendor |
| `POST`   | `/notifications/v1/destinations`                                              | Notifications                  | Local                                                  | Seller, Vendor |
| `GET`    | `/notifications/v1/destinations/{destinationId}`                              | Notifications                  | Local                                                  | Seller, Vendor |
| `DELETE` | `/notifications/v1/destinations/{destinationId}`                              | Notifications                  | Local                                                  | Seller, Vendor |
| `GET`    | `/notifications/v1/subscriptions`                                             | Notifications                  | Local                                                  | Seller, Vendor |
| `GET`    | `/notifications/v1/subscriptions/{notificationType}`                          | Notifications                  | Local                                                  | Seller, Vendor |
| `POST`   | `/notifications/v1/subscriptions/{notificationType}`                          | Notifications                  | Local                                                  | Seller, Vendor |
| `GET`    | `/notifications/v1/subscriptions/{notificationType}/{subscriptionId}`         | Notifications                  | Local                                                  | Seller, Vendor |
| `DELETE` | `/notifications/v1/subscriptions/{notificationType}/{subscriptionId}`         | Notifications                  | Local                                                  | Seller, Vendor |
| `POST`   | `/reports/2021-06-30/reports`                                                 | Reports                        | Local                                                  | Seller, Vendor |
| `GET`    | `/reports/2021-06-30/reports`                                                 | Reports                        | Local                                                  | Seller, Vendor |
| `GET`    | `/reports/2021-06-30/reports/:reportId`                                       | Reports                        | Local                                                  | Seller, Vendor |
| `DELETE` | `/reports/2021-06-30/reports/:reportId`                                       | Reports                        | Local                                                  | Seller, Vendor |
| `GET`    | `/reports/2021-06-30/documents/:reportDocumentId`                             | Reports                        | Local                                                  | Seller, Vendor |
| `POST`   | `/reports/2021-06-30/schedules`                                               | Reports                        | Local                                                  | Seller, Vendor |
| `GET`    | `/reports/2021-06-30/schedules`                                               | Reports                        | Local                                                  | Seller, Vendor |
| `GET`    | `/reports/2021-06-30/schedules/:reportScheduleId`                             | Reports                        | Local                                                  | Seller, Vendor |
| `DELETE` | `/reports/2021-06-30/schedules/:reportScheduleId`                             | Reports                        | Local                                                  | Seller, Vendor |

**Behavior legend:**

- **Local** — Request is validated against the OpenAPI schema and handled entirely locally with deterministic logic against the in-memory database (no AI, no external calls).
- **Local (validation delegated to Production)** — Handled locally, but the write is first validated against the real production SP-API before being stored.
- **Pass-through (Production)** — Request is proxied to the SP-API production endpoint (requires a valid `x-amz-access-token` header).

Report and Data Kiosk documents are downloaded from the generated URLs at `GET /reports/download/:documentId` and `GET /dataKiosk/download/:documentId`.

## Sandbox-Specific Endpoints

### SQS Test tab

Use **SQS Test** to send 1–1000 randomized `ORDER_CHANGE` messages directly to your AWS SQS queue, without creating local notification subscriptions or orders. Messages use the same official example as Notifications' **Prefill Sample Data**, with fresh notification IDs, timestamps, Amazon order IDs, item IDs, SKUs, quantities and status values. Seller ID and Marketplace ID can be set on the page.

Configure the sending credentials on the server (restart after changes):

```dotenv
AWS_SQS_ACCESS_KEY_ID=YOUR_ACCESS_KEY_ID
AWS_SQS_SECRET_ACCESS_KEY=YOUR_SECRET_ACCESS_KEY
# Optional default; otherwise paste the queue URL into the page.
AWS_SQS_QUEUE_URL=https://sqs.us-east-1.amazonaws.com/123456789012/test-queue
```

The sender uses these explicit credentials, not the default AWS credential chain. The IAM principal needs `sqs:SendMessage` permission on the target queue (and applicable KMS permissions for encrypted queues). Region is detected from the Queue URL. Standard and FIFO queues are supported; FIFO sends use group `sqs-random-test` and a unique deduplication ID for each notification. Credentials are never returned to the browser.

Choose the count and Queue URL, optionally preview a message, then click **Start sending**. Preview generates JSON without sending. Actual sends generate fresh messages and run sequentially; the page shows confirmed count, progress, AWS message IDs, and the last payload. **Stop after current message** lets the current request finish, then stops. Failures stop the loop with no automatic retries; an interrupted request may already have delivered, so inspect the queue before retrying. The page must stay open while sending. A successful send means SQS accepted the message, not that a consumer processed it.

Endpoints: `GET /manage/sqs-test/config` returns safe defaults and credential readiness; `POST /manage/sqs-test/preview` generates one message; `POST /manage/sqs-test/send` sends one fresh message using `{ queueUrl, sellerId?, marketplaceId? }`. The page drives the requested count.

### Fulfillment Outbound (Amazon hosted sandbox)

Fulfillment Outbound **2020-07-01** operations at `/fba/outbound/2020-07-01/*` are validated against the bundled official model and forwarded to `https://sandbox.sellingpartnerapi-{region}.amazon.com`, using the server's `REGION` (`NA`, `EU`, or `FE`). They are available in Seller mode. They never call the production fulfillment backend. The upstream model is sourced from [Amazon's SP-API models](https://github.com/amzn/selling-partner-api-models/blob/main/models/fulfillment-outbound-api-model/fulfillmentOutbound_2020-07-01.json).

Keep the normal SP-API method, path and JSON body, replace the host with this app, and supply `x-amz-access-token` from the existing LWA token flow. For example:

```http
GET /fba/outbound/2020-07-01/fulfillmentOrders/my-test-order
x-amz-access-token: YOUR_AMAZON_ACCESS_TOKEN
x-amz-seller-id: YOUR_STABLE_SELLER_ID
```

`x-amz-seller-id` is an optional **local scoping header**, not an Amazon authentication credential. Without it, records use `LWA_MOCK_SELLING_PARTNER_ID` (default `A1MOCKSELLER`); this fallback is for a single sandbox account. Multi-account callers must supply their stable seller ID on every request. The app does not verify seller identity or isolate authenticated users. Snapshot keys include region, seller ID and `sellerFulfillmentOrderId`.

Successful create operations store the submitted request in the `fulfillmentOutbound` DB partition, then fetch full Amazon order details. Successful get/list calls also update snapshots; update, cancel and return calls refresh order details. Lists preserve previously stored details and mark them as a detail snapshot rather than claiming the full record was refreshed. If a follow-up read fails, the original mutation response stays successful and the snapshot shows `pending` with the error. A DB/mirror failure adds `x-local-mirror-status: failed` without changing Amazon's response status or body. Reconcile these cases with a GET; do not blindly retry order creation. Sandbox upstream requests time out after 15 seconds. Network failures return 502; the remote outcome may be unknown and should also be reconciled with a GET.

Open the **Fulfillment Outbound** tab to see saved order IDs, states, items, quantities, shipments/tracking, sync timestamps and full JSON. **Reload local data** reads the DB; **Refresh from Amazon** requires a token pasted into the password field and uses the record's seller scope. Tokens are never stored in snapshots or browser storage. Refresh is blocked if the server's current region differs from the saved order. **Data Viewer** also shows the new partition. Existing request-log settings still apply to credentials in API request headers; use `REQUEST_LOG_REDACT_SENSITIVE=true` when redaction is desired.

`DB_MODE=persistent` and `DB_FILE_PATH=./data/sandbox.db` retain snapshots across restarts (LokiJS autosaves every four seconds). Local orders and inventory are separate from these Amazon snapshots. Clearing local data does not cancel/delete Amazon orders. Changes made directly against Amazon appear after the next query/refresh; no background sync is performed. Some operations return static sandbox data according to [Amazon's sandbox guide](https://developer-docs.amazon/sp-api/docs/fulfillment-outbound-dynamic-sandbox-guide). FBA Inventory sandbox forwarding and the 2026 API's status simulation endpoints are not part of this integration.

These endpoints are not part of SP-API; they help you generate, seed, inspect, and manage sandbox data.

| Method   | Path                                     | Description                                                                                                                                                       |
| -------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/chat`                                  | Creates test data based on the request prompt using the AI Data Generator. Request format:</br>`{ "prompt": "Create an order with fulfillment status unshipped"}` |
| `GET`    | `/data`                                  | Returns all data currently stored in the in-memory database                                                                                                       |
| `DELETE` | `/data`                                  | Clears the in-memory database                                                                                                                                     |
| `GET`    | `/scenarios`                             | Lists the available guided scenarios (pre-seeded, runnable SP-API journeys) defined in `res/scenarios/`                                                           |
| `POST`   | `/scenarios/:scenarioId/seed`            | Seeds a scenario's fixture data into the database                                                                                                                 |
| `POST`   | `/manage/orders`                         | Creates an order directly in the database (requires `orderId` in the body)                                                                                        |
| `PUT`    | `/manage/orders`                         | Updates an order directly in the database (requires `orderId` in the body)                                                                                        |
| `DELETE` | `/manage/orders/:orderId`                | Deletes an order directly from the database                                                                                                                       |
| `GET`    | `/manage/notifications/schemas`          | Lists the available notification schemas from `res/notification-schemas/`                                                                                         |
| `POST`   | `/manage/notifications/send`             | Sends a notification to the SQS destination for a subscription (requires `NotificationType` in the body)                                                          |
| `GET`    | `/appstore/authorize`                    | Renders a local Selling Partner Appstore installation simulator                                                                                                   |
| `GET`    | `/appstore/install`                      | Redirects to an app Log-in URI with Appstore authorization parameters                                                                                             |
| `GET`    | `/apps/authorize/consent`                | Starts a local public-app consent flow                                                                                                                            |
| `GET`    | `/apps/authorize/confirm/:applicationId` | Issues a one-time `spapi_oauth_code` and redirects to the supplied callback URL                                                                                   |
| `GET`    | `/apps/authorize/deny/:applicationId`    | Cancels authorization and redirects with `error=access_denied`                                                                                                    |
| `POST`   | `/auth/o2/token`                         | Exchanges a local authorization code or issued refresh token; accepts form-encoded requests                                                                       |
| `GET`    | `/health`                                | Returns the sandbox readiness status                                                                                                                              |

The local LWA mock does not enforce its issued access tokens on local SP-API endpoints. It is intended to exercise an application's Appstore callback and token-exchange code. Both local authorization-code exchanges and refresh requests call the real Amazon `POST /auth/o2/token` endpoint with the sandbox app credentials (`LWA_CLIENT_ID`, `LWA_CLIENT_SECRET`) and `LWA_MOCK_REFRESH_TOKEN`. Access tokens and their lifetimes come from the Amazon response; no access tokens are generated locally. Missing configuration or an upstream failure returns a token-exchange error.

Every request is logged to the console and `REQUEST_LOG_FILE` after it completes. Local testing records exact headers, query values, and request bodies by default. Set `REQUEST_LOG_REDACT_SENSITIVE=true` to redact credentials, tokens, cookies, authorization codes, passwords, and API keys.

## How It Works

1. **Schema validation** — Incoming requests are validated against the bundled OpenAPI models in `res/models/`, and the matching operation is identified via the generated operation registry.
2. **Mode check** — Operations restricted to a specific mode (`Seller`/`Vendor`) return `403` when accessed in the wrong `MODE`.
3. **Local operation handlers** — Most endpoints are served by deterministic local handlers that read from and write to the in-process database. No AI or external calls are involved.
4. **Pass-through proxying** — A few endpoints (Product Type Definitions, Pricing `competitiveSummary`) are proxied directly to the real SP-API production backend, forwarding authentication headers.
5. **AI Data Generator** — `POST /chat` uses an AI agent (Claude on Bedrock by default; see `MODEL_PROVIDER`) to turn natural-language prompts into test data, which it writes to the local database via tools.
6. **Local database** — Data is persisted in an in-process document database (LokiJS), partitioned by API domain. View it at `GET /data` or clear it with `DELETE /data`. Set `DB_MODE=persistent` with `DB_FILE_PATH` to persist across restarts.
7. **Event-driven triggers** — Database writes fire declarative triggers defined in `res/triggers.yaml` (e.g., deducting inventory when an order is placed).

## Onboarding a New API

Adding a new SP-API endpoint (or a whole new API domain) is mostly registration, not plumbing:

1. **Add the model & generate the registry** — allowlist the upstream model folder in
   `scripts/config/apiRegistrationConfig.ts`, run `npm run models:fetch` to copy and sanitize it
   into `res/models/`, then `npm run registry:generate` to regenerate
   `res/generated/operationRegistry.json`.
2. **Match the `Api` enum** — add the new `dbNamespace` to the `Api` enum in
   `src/database/Context.ts` (the app asserts enum ↔ registry parity at boot).
3. **Choose a behavior template** — per operation, pick either **Pass-through** or **Local (deterministic)**, and register a handler in `src/registry/operationRegistry.ts`.
4. **Add validations & side-effects** — register a validation pipeline in
   `src/validation/validationRegistry.ts` (required for every operation; `[]` if there are no
   business rules) and declare triggers in `res/triggers.yaml`.
5. **Add deterministic business logic** — implement the operation handler in `src/operation/`.

See the full, step-by-step guide with code examples in
**[docs/onboarding-new-api.md](docs/onboarding-new-api.md)**.

## Deployment

### Docker Compose + Nginx + Certbot

单机线上部署请参阅 **[Docker Compose 中文部署指南](deployment/docker/README.md)**，包含 Docker 安装、配置、镜像构建、免费证书首次签发及自动续期、发布回滚、备份恢复和验收命令。部署配置位于 `deployment/docker/`，与现有本地 `.env` 分离。

### AWS Elastic Beanstalk

A CloudFormation template is provided in `deployment/cloudformation-template.yml` for deploying to AWS Elastic Beanstalk on Node.js 24 / Amazon Linux 2023.

Watch the following video on YouTube for step-by-step instructions on how to install Sample AI Sandbox for SP-API on AWS:
[![Video Thumbnail](docs/instructions-thumbnail.png)](https://www.youtube.com/watch?v=XkAeyRcWB1A)

### CloudFormation instructions

1. Install and build
   ```bash
   npm install
   npm run build
   ```
2. Zip the application
   ```bash
   zip -r app.zip .
   ```
3. Upload to AWS S3: Create a new bucket in S3 and upload the zip file.
4. Deploy CloudFormation template: Use [CloudFormation template](/deployment/cloudformation-template.yml) and deploy it in AWS. You need the name of the S3 bucket and the name of the zip file (template parameters).
5. Call Sandbox: After the deployment has finished, a new Elastic Beanstalk environment has been created. Use the domain name to call the sandbox.

## Replace AI Model Provider

`MODEL_PROVIDER` selects between `bedrock` (the default), `anthropic`, and `openai`; `MODEL_ID` overrides the selected provider's default model, and `MODEL_API_KEY` / `MODEL_BASE_URL` supply its credentials and endpoint. See [Configuration](#configuration) for the default model and the credentials each provider needs. All four are read in [modelProvider.ts](src/modelProvider.ts).

To use a provider that isn't built in, add a case to the `providers` map there returning any `Model` from the [Strands Agents SDK (TypeScript)](https://strandsagents.com/docs/user-guide/concepts/model-providers/#supported-providers) — the model is only instantiated on the first `POST /chat`, so the SP-API endpoints keep working without model credentials.

## Extend Data Generator for Listings Items API

By default, Data Generator (UI and endpoint) doesn't support Listings Items API out of the box. Product Type Definitions are necessary to generate the respective mock data, which are not publicly available and therefore can't be added to this repository. If you want to add listings generation capabilities, manually download product type definitions via SP-API (e.g. for product type PRODUCT) and add it to the [resource folder](res/pt-definitions). Additionally, set **resourcePath** to **./res/pt-definitions/PRODUCT.json** in the [operationRegistry](res/generated/operationRegistry.json).
