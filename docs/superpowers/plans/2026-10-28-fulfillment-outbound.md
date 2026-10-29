# Fulfillment Outbound Implementation Plan

> Execute inline using superpowers:executing-plans; user requested implementation of the analyzed approach.

**Goal:** Proxy Amazon Fulfillment Outbound sandbox and display persistent local snapshots.
**Architecture:** Existing schema validation/registry and sandbox pass-through, wrapped with domain mirroring; dedicated read-only UI.
**Tech Stack:** TypeScript, Express, LokiJS, vanilla JS, Vitest.
**Spec:** ../specs/2026-10-28-fulfillment-outbound-design.md

## Constraints and review focus

- Only 2020-07-01; no new dependencies; keep API responses intact.
- Creation success followed by get failure retains a pending snapshot and original success.
- Failed upstream mutations never alter snapshots; list summaries never erase details.
- Account/region scopes do not collide; tokens never enter DB; no local order triggers.
- Empty/non-JSON/error responses and request timeouts retain proxy semantics.
- Refresh targets the snapshot's configured region and stable seller identity.

## Tasks

- [x] 1. Add behavior tests using the runtime registry: forwarding, create/get/list/update/cancel mirroring, failure handling, account isolation, schema routing. Run RED before implementation.
- [x] 2. Import and sanitize the official model, update allowlist/metadata/Api enum, regenerate registry; add dedicated mirror handler reusing sandboxPassThroughHandler. Run targeted tests GREEN.
- [x] 3. Add Fulfillment Outbound tab, local list/details and token-based manual refresh. Add Data Viewer label, document usage and limitations. Verify JS syntax and UI.
- [x] 4. Run targeted tests, typecheck/build, registry check and full suite. Review changes and record actual evidence.

## Execution record

Ruling: keep changes in the current directory for the current app, on new branch `codex/fulfillment-outbound-sandbox` (the original branch was main); preserve pre-existing untracked files. No commits or remote writes requested.

Task 1: complete. Seven tests failed because handlers were absent, then all seven passed with the implementation.
Task 2: complete. Official upstream model sanitized with existing helper; registry generated with the exported build function (Windows direct-entry script guard does not execute reliably).

Task 3: complete. Separate read-only list and details, Data Viewer label, password-only transient refresh token input, region mismatch protection, README usage. Browser verified real saved record and missing-token validation.

Task 4: complete. All 74 test files / 789 tests pass, including 10 new integration/mirror checks. Production build passes. New TS files pass ESLint; browser JS syntax and git diff whitespace checks pass. Generated registry compared byte-for-byte to a fresh build. Independent reviewer reported no important actionable findings.

Ruling: corrected the existing FBA inventory `details` cast to include boolean, matching its existing runtime handling and unblocking the production build. No runtime behavior change.

Full-project type-check still reports pre-existing missing Vitest global types in `test/modelProvider.test.ts` and `test/operation/listingsSellerIsolation.prop.test.ts`; no new-file type errors. These unrelated test files remain unchanged.

Live acceptance: existing LWA credentials exchanged successfully via local `/auth/o2/token` (200). Created `codex-sandbox-1793177310170` in Amazon NA sandbox via this app (200); subsequent GET 200, state Received, snapshot synced and verified persisted in `data/sandbox.db`. Snapshot contains no access token. Browser displays SKU `codex-sandbox-sku`, quantity 1, status and timestamps. This clearly marked test order is retained for user inspection. App is running on port 9001.
