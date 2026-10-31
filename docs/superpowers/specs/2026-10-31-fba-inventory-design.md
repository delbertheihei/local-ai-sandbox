# FBA 库存管理设计

已确认：新增独立 FBA Inventory Tab，按 sellerId 展示 listing 库存，仅允许修改 fulfillableQuantity（非负安全整数）。其他明细保留。父 listing 只读。未初始化库存不伪装为零。

采用现有 Express、LokiJS、原生 JS 和 AWS SDK，不新增依赖。库存统一使用 sellerId、marketplaceId、SKU 复合 key；旧 SKU 数据只有唯一 listing 归属时才能归一化。同步调整 listing 可售判断、订单扣减、库存查询，歧义不猜测。

保存前校验版本及环境变量 AWS_SQS_QUEUE_URL。直接复用 AWS_SQS_ACCESS_KEY_ID / AWS_SQS_SECRET_ACCESS_KEY（或 SDK 默认凭据链），无需额外配置 subscription/destination。通知元数据 SubscriptionId 使用 sandbox-manual-fba-inventory，明确标记手工沙箱事件。库存和待发送快照持久化后才发送 SQS；失败保留库存、通知 ID 和快照，可独立重发。页面刷新可恢复待发送记录。无变化不发送。每次通知包含相同 seller/SKU/FNSKU/ASIN 所属区域已建模的 marketplace 快照，遵循官方 1.0 PascalCase 格式。

方案比较：直接后台 trigger 最少代码但无法向页面准确反馈；同步发送不留记录无法恢复失败；选择持久化通知记录加显式重试。LokiJS 不提供跨 SQS 事务，发送采用至少一次语义，下游按 NotificationId 去重。配置缺失阻止保存。

首版不引入自动重试 worker、批量保存或其他库存编辑。验证 seller 隔离、旧数据歧义、多站点快照、并发版本、持久化失败和 SQS 重试。
