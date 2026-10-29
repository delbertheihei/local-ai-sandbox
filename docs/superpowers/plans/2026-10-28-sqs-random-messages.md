# SQS random notification test sender

User scope: independent tab to send a requested number of random messages modeled after Notifications, using AWS_SQS_ACCESS_KEY_ID and AWS_SQS_SECRET_ACCESS_KEY from server environment.

Implementation decisions: reuse the bundled ORDER_CHANGE schema example (the current Notifications sample). Randomize notification IDs/timestamps and order/item/SKU/status/quantity fields while preserving schema structure. Directly target an AWS SQS Queue URL entered on the page, optionally prefilled by AWS_SQS_QUEUE_URL. Infer AWS region from the validated AWS queue URL, including FIFO support. Credentials never enter browser responses.

Use existing installed AWS SDK; one message per HTTP send request, browser drives a sequential loop with progress and Stop after current message. This keeps progress accurate without background-job state and avoids duplicating partial bulk sends. Limit UI count to 1–1000; messages use a fixed small template with seller/marketplace inputs limited to 100 characters. Use AWS SDK maxAttempts=1 to avoid ambiguous automatic test-message duplication. Stop on failure, report successful count and unknown-outcome warning. No automatic sends, no changes to existing notification/subscription behavior. Do not start/stop the user's main service or send to a real queue during implementation without a user click.

- [x] Add tests for payload shape/randomness, AWS URL/count/credential validation, exact server-side credentials, FIFO fields and AWS failures. Observe RED then implement.
- [x] Add server endpoints for safe configuration/preview and one-message send, and dedicated tab with count, Queue URL, preview, progress and stop.
- [x] Run targeted tests, full suite, build, syntax/lint, browser check with mock AWS only. Review and report evidence.

Verification: 19 new tests pass; full suite 76 files / 808 tests pass. Production build, new-file ESLint, JS syntax and diff whitespace checks pass. One hundred generated messages pass the complete bundled official JSON schema using installed Ajv. An independent reviewer found no important actionable issues and verified offline that SDK maxAttempts=1 disables retry on a server error. Browser checked the tab, credential readiness warning and generated preview via temporary port 19002; no real SQS messages sent. The user's main service was not touched.

Ruling: CancelNotifyDate is optional but not nullable in the bundled schema. Added regression assertion and omit it for non-cancelled notifications after observing the initial schema validation failure.
