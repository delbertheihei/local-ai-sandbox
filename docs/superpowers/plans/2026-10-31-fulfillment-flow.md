# 订单状态轮转 Implementation Plan

**Goal:** 实现已确认的订单状态轮转 Tab。
**Architecture:** 原生页面串行调度，Express 提供 inspect/step 接口，服务端回查真实 sandbox、写入并持久化 DB 后发送 SQS。无需后台任务。
**Tech Stack:** TypeScript、Express、原生 HTML/JS、现有 AWS SDK、Vitest。
**Spec:** ../specs/2026-10-31-fulfillment-flow-design.md

## 约束

不启动或重启服务，不新增依赖，不存储 Token。消息固定为 payload 1.0。首次立即更新，后续步骤相隔 30 秒。任何错误停止并展示部分成功结果，不自动重试。

## 实现步骤

- [x] 为新 controller 编写并运行失败测试：状态选择、真实回查、取消无 Body、状态冲突、上游失败、DB 失败、SQS 部分成功、FIFO、消息格式。
- [x] 实现 src/controller/fulfillmentFlowController.ts，复用 SQS Queue URL 校验，在 DatabaseEngine 添加显式持久化方法，在 src/index.ts 接入路由。
- [x] 添加 public/fulfillment-flow.js 与 HTML Tab，逐条渲染消息、回执与错误，禁用重复操作并计时 30 秒。
- [x] 用 fake timers 和轻量 DOM 替身测试页面调度及失败停止；运行针对性测试、构建、类型检查和 diff 检查。

## 重点检查

不支持/终结状态、并发状态改变、SQS 不确定发送结果、DB 部分成功、Complete 时没有物流信息。测试不得实际调用 Amazon 或 SQS。

## 验证记录

- 190 项 controller/database/相关服务回归测试通过；额外 1 项真实临时文件 DB 落盘测试通过。
- npm run build 通过；npx tsc --noEmit --types vitest/globals 通过。原始 type-check 的旧测试全局类型错误未修改。
- 浏览器已核对新 Tab 布局；未启动/重启服务，未执行真实订单或 SQS 测试。
- 独立代码复查发现并修复：新接口 Token 强制日志脱敏（含大小写路由）、inspect 改为只读防止覆盖较新快照。

