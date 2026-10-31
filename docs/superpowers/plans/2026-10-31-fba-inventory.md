# FBA Inventory Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task.

**Goal:** 独立 Tab 修改可售库存并发送可重试的 FBA 通知。
**Architecture:** 共享库存归属服务，Express 管理接口，持久化通知快照，原生 JS 界面。
**Tech Stack:** TypeScript, Express, LokiJS, AWS SDK, Vitest.
**Spec:** docs/superpowers/specs/2026-10-31-fba-inventory-design.md

## Global Constraints
- 仅 fulfillableQuantity 可编辑；库存必须 seller/marketplace 隔离；不新增依赖。

## Review Focus
- 同名 SKU、旧记录歧义、缺少订阅、保存失败、重复重试分别必须隔离或明确返回错误。

### Task 1: 库存身份和通知管理
- [x] 添加 test/controller/fbaInventoryManagement.test.ts，验证归属、通知字段、失败重试、输入和版本校验。
- [x] 运行测试确认新增模块缺失；创建 src/service/fbaInventoryStore.ts 和 src/controller/fbaInventoryManagementController.ts。
- [x] 修改通知 allowlist、listing 库存读取、订单扣减、库存 API，保持现有单 seller 旧数据兼容且不跨 seller 回退。
- [x] 运行新增及相关回归测试。

### Task 2: 界面与验证
- [x] public/index.html 注册 Tab；public/fba-inventory.js 加载 seller 列表、逐行保存、展示通知、失败重试。
- [x] src/index.ts 注册管理路由；补充样式。
- [x] 运行 build、type-check 和相关回归测试，检查 diff。

验证：相关 44 个测试文件通过；生产 build 通过；新增生产模块及订单扣减 ESLint 通过。全仓 type-check 存量失败位于 test/modelProvider.test.ts、test/operation/listingsSellerIsolation.prop.test.ts（缺失 Vitest 全局类型）。浏览器确认实际 DB 列表、只读父商品、缺少订阅时禁用保存。未发送真实 SQS。
