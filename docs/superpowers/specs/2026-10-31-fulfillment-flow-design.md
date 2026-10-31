# 订单状态轮转 Tab

日期：2026-10-31

## 目标与界面

在现有 App 中新增“订单状态轮转”Tab，提供 accessToken（密码框、不存浏览器存储）、sellerFulfillmentOrderId 输入框、履约/取消流程下拉框和启动按钮。服务端复用 REGION、卖家身份、SQS 队列与 AWS 凭据配置。

## 流程

启动时从 Amazon sandbox 回查订单状态。履约流程按当前状态继续 Received → Planning → Processing → Complete；取消流程从 Received 或 Planning 直接调用无 Body 的取消接口至 Cancelled。已终结、无法取消或其他不支持的状态应明确报错，不伪造流转。

首次更新立即进行，后续每步在上一步完成后等待 30 秒。每步必须更新 sandbox、回查确认实际状态、同步 fulfillmentOutbound DB 后才发送 PayloadVersion=1.0、EventType=Order 的通知。Complete 时额外发送 EventType=Shipment，使用真实 shipment/package 数据；无 shipment 则报错，不填造物流信息。取消且无 shipment 时只发送 Order。

页面按步骤保留实际发送的完整 JSON、状态、MessageId 和 NotificationId。API 拒绝、Token 过期、回查不一致、DB 写入失败及 SQS 发送失败均展示具体阶段和错误。已更新但消息未发成功应明确展示；不自动重发或重复流转。

## 方案选择

建议沿用现有 SQS Test 模式：页面串行调度，服务端提供回查和单步执行接口；页面刷新/关闭后不继续调度下一状态。运行时禁用输入与启动按钮，避免页面内重复启动。每步执行前回查并验证预期状态，防止外部状态变化后继续推进。

替代方案是服务端后台任务加轮询，可在页面关闭后继续，但需要任务状态存储、任务生命周期与清理，不符合当前的一次性交互测试需求。

## 实现与验证

复用现有原生 HTML/CSS/JavaScript、Express 与 AWS SQS SDK，不新增依赖。Token 通过 x-amz-access-token 请求头传递，服务端只请求 sandbox 地址。测试覆盖履约顺序、取消无 Body、30 秒调度、1.0 Order/Shipment 消息、失败停止和部分成功展示。

遵循用户约束：Codex 不启动或重启服务。完成修改后运行针对性测试与构建，提示用户自行重启以加载新接口。
