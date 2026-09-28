# Test Data Generation Prompt Template

用于在当前 AI Sandbox 的 **Generate Test Data** 输入框中生成通用的父子变体商品数据。先填写下方参数，再将“可复制提示词”中的占位符替换为实际值后提交。无需上传 JSON 文件。

## 参数

提交前填写这些值；只使用一个市场时，Markets 只保留一项。价格和规格应为合成测试数据，不代表真实 Amazon 商品信息。

| 参数 | 含义 | 示例 |
| --- | --- | --- |
| `{{PRODUCT_FAMILY}}` | 产品系列/父体名称 | `Example Phone X` |
| `{{BRAND}}` | 品牌 | `Example Brand` |
| `{{MANUFACTURER}}` | 制造商 | `Example Brand` |
| `{{MODEL}}` | 型号 | `Example Phone X` |
| `{{PRODUCT_TYPE}}` | Listings productType | `CELLULAR_PHONE` |
| `{{SELLER_ID}}` | 所有 Listing 共用的 sellerId | `A1MOCKSELLER` |
| `{{PARENT_SKU}}` | 父体唯一 SKU | `EXAMPLE-PARENT` |
| `{{VARIATION_THEME}}` | 父子变体主题 | `MEMORY/STORAGE` |
| `{{VARIATION_ATTRIBUTES}}` | 用于区分子体的属性名 | `memory, storage` |
| `{{CHILD_VARIANTS}}` | 子体列表；每项提供 SKU、显示规格、属性值、各市场价格、FBA 数量和 FNSKU | 见下方说明 |
| `{{MARKETS}}` | 报价市场列表；每项提供 marketplaceId 与 currency | US: `ATVPDKIKX0DER` / `USD`；CA: `A2EUQ1WTGCTBG2` / `CAD` |
| `{{LISTING_MARKETPLACE_ID}}` | Listing 与 Catalog 主要关联的 marketplaceId | `ATVPDKIKX0DER` |
| `{{FBA_CHANNEL_CODE}}` | FBA 配送渠道；默认使用 | `AMAZON_NA` |
| `{{CREATED_DATE_START}}` / `{{CREATED_DATE_END}}` | Listing 创建时间范围 | `2025-01-01` / `2026-09-24` |
| `{{UPDATED_DATE_START}}` / `{{UPDATED_DATE_END}}` | Listing 更新及库存更新时间范围 | `2026-09-01` / `2026-09-24` |
| `{{AS_OF_DATE}}` | 当前数据的截止日期，禁止生成晚于该日期的时间 | `2026-09-24` |

`{{CHILD_VARIANTS}}` 可在提交的提示词中展开成类似如下的纯文本清单（不是要求上传 JSON）：

```text
- SKU: EXAMPLE-16-128; variant attributes: memory=16 GB, storage=128 GB; US price=899.00 USD; CA price=1199.00 CAD; FBA fulfillable quantity=12; FNSKU=synthetic unique value
- SKU: EXAMPLE-16-256; variant attributes: memory=16 GB, storage=256 GB; US price=999.00 USD; CA price=1299.00 CAD; FBA fulfillable quantity=9; FNSKU=synthetic unique value
```

每个子体都要有每个配置市场的价格、唯一 SKU、唯一合成 ASIN、唯一 FNSKU 和非负整数 FBA 数量。

## 可复制提示词

```text
请使用当前 Sandbox 提供的工具，在本地数据库中实际创建一组互相关联的测试商品数据。不要只返回示例 JSON 或操作建议。所有商品、ASIN、FNSKU、价格和库存均为合成测试数据，不代表 Amazon 上真实存在的商品或库存。

## 本次数据配置

- 产品系列/父体名称：{{PRODUCT_FAMILY}}
- 品牌：{{BRAND}}
- 制造商：{{MANUFACTURER}}
- 型号：{{MODEL}}
- Listings productType：{{PRODUCT_TYPE}}
- 固定 sellerId：{{SELLER_ID}}
- 父 SKU：{{PARENT_SKU}}
- 变体主题：{{VARIATION_THEME}}
- 变体属性：{{VARIATION_ATTRIBUTES}}
- Listing/Catalog 主要 marketplaceId：{{LISTING_MARKETPLACE_ID}}
- 报价市场及币种：{{MARKETS}}
- FBA fulfillment channel code：{{FBA_CHANNEL_CODE}}
- 子体清单（包含每项的 SKU、规格属性、各市场价格、FBA fulfillable quantity 和 FNSKU）：
{{CHILD_VARIANTS}}
- createdDate 范围：{{CREATED_DATE_START}} 至 {{CREATED_DATE_END}}（含首尾）
- lastUpdatedDate 与 lastUpdatedTime 范围：{{UPDATED_DATE_START}} 至 {{UPDATED_DATE_END}}（含首尾）
- 数据截止日期：{{AS_OF_DATE}}；不得生成晚于该日期的时间

## 工具调用

先调用 resource_retrieval，分别读取 api 为 listings、catalog、inventory 的模型。工具参数中的 api 名称必须使用小写。

使用 database_insertion 写入本地数据，参数格式为：
{
  "api": "listings、catalog 或 inventory",
  "id": "实体标识",
  "entity": {}
}

- Listing：api 使用 listings，id 使用该 Listing 的 SKU。
- Catalog：api 使用 catalog，id 使用该 Catalog item 的 ASIN。
- FBA Inventory：api 使用 inventory，id 使用对应子体的 sellerSku。
- Listings、Catalog 和 Inventory 必须分别写入；不要假设写入其中一种会自动创建或同步其他记录。
- 写入前根据 resource_retrieval 返回的模型确认字段；不得只在最终文字中声称创建成功。

## 商品数量与标识符

创建 1 个不可单独购买的父体和清单中列出的全部子体。总 Listing 和 Catalog 数量应为 1 加上子体数量；Inventory 只为可购买子体创建。

- 所有 Listing 的 sellerId 必须严格使用 {{SELLER_ID}}。
- 父体 SKU 使用 {{PARENT_SKU}}；每个子体使用清单中给定的唯一 SKU。
- 为父体和每个子体分别生成唯一 ASIN：以 B0 开头、总长度为 10 个字符，并且不重复。
- 每个子体使用清单中给定的唯一 FNSKU。
- 父体和所有子体使用相同的品牌、制造商、型号、productType、主要 marketplaceId 和 variation theme。
- 每个子体的商品名应包含产品系列名称及其变体规格；规格属性必须单独写入数据，不能只写在商品名中。
- 不要生成或声称真实 UPC、EAN、GTIN、图片 URL、评论、销量或真实 Amazon 目录信息；没有可靠合成需求的可选字段应省略。

## Listing 记录

通过 database_insertion 写入父体和全部子体的 listings 记录。每条 entity 至少包含：

{
  "sellerId": "{{SELLER_ID}}",
  "sku": "唯一 SKU",
  "productType": "{{PRODUCT_TYPE}}",
  "requirements": "LISTING",
  "marketplaceId": "{{LISTING_MARKETPLACE_ID}}",
  "asin": "对应的唯一合成 ASIN",
  "attributes": {},
  "issues": [],
  "mfnAvailability": [],
  "createdDate": "范围内的 ISO 8601 时间",
  "lastUpdatedDate": "范围内且不早于 createdDate 的 ISO 8601 时间"
}

attributes 应采用 Listings Items 常见的按属性名组织的数组/对象结构。至少包含适用的 item_name、brand、model_number、condition_type、变体属性、父子关系、子体报价和 FBA 配送渠道。

父子关系：
- 父 Listing 标记为 parent，不设置可购买 offer 或库存。
- 每个子 Listing 标记为 child，并在 child_parent_sku_relationship 中引用完全一致的父 SKU；关系类型为 variation。
- 父子 Listing 的 variation_theme 保持一致，使用 {{VARIATION_THEME}}；具体变体值按 {{VARIATION_ATTRIBUTES}} 和子体清单填写。
- 不要给父体设置子体关系字段；父体的 childSkus 由 Sandbox 根据子体引用父 SKU 推导。

## 子体 Offers

每个可购买子体都必须设置 purchasable_offer，且为 {{MARKETS}} 中的每个市场各提供一条报价。每条报价使用其对应的 marketplaceId 和 currency、audience=ALL，以及与清单一致的价格。

属性结构示例（应按配置市场和子体价格展开，不要原样使用示例金额）：

"purchasable_offer": [
  {
    "marketplace_id": "ATVPDKIKX0DER",
    "currency": "USD",
    "audience": "ALL",
    "our_price": [
      {
        "schedule": [
          { "value_with_tax": "899.00" }
        ]
      }
    ]
  },
  {
    "marketplace_id": "A2EUQ1WTGCTBG2",
    "currency": "CAD",
    "audience": "ALL",
    "our_price": [
      {
        "schedule": [
          { "value_with_tax": "1199.00" }
        ]
      }
    ]
  }
]

使用清单中每个子体、每个市场对应的金额，不要把 offer 只写进 Catalog 或只写入最终报告。价格均为合成测试价格。

## 子体 FBA 配送配置

所有可购买子体的 attributes.fulfillment_availability 必须声明 FBA 渠道，渠道代码固定使用 {{FBA_CHANNEL_CODE}}；不得用 DEFAULT 替代：

"fulfillment_availability": [
  {
    "fulfillment_channel_code": "{{FBA_CHANNEL_CODE}}"
  }
]

FBA 数量以子体清单中的 fulfillable quantity 为准，写入对应 Inventory 记录。不要把 FBA 数量误填为 MFN/merchant 自配送库存。

## Catalog 记录

对父体和每个子体分别调用 database_insertion 写入 catalog 记录，id 使用对应 ASIN。每条 entity 至少包含 asin、summaries、productTypes、attributes 和 relationships。summaries 和 productTypes 使用 {{LISTING_MARKETPLACE_ID}}。

- 父 Catalog 的 summaries.itemClassification 设为 VARIATION_PARENT。
- 子 Catalog 的 summaries.itemClassification 设为 BASE_PRODUCT。
- 父 Catalog 的 VARIATION relationship 显式列出所有子 ASIN，字段为 childAsins。
- 每个子 Catalog 的 VARIATION relationship 显式列出父 ASIN，字段为 parentAsins。
- 父子 Catalog 的 variationTheme 保持一致，并表达 {{VARIATION_ATTRIBUTES}}。
- 每个 Catalog item 的 ASIN、名称、品牌、型号和规格必须与其 Listing 完全一致。
- Catalog 关系必须独立写入，不能依赖 Listing 自动同步。

Catalog relationship 的结构示例：

"relationships": [
  {
    "marketplaceId": "{{LISTING_MARKETPLACE_ID}}",
    "relationships": [
      {
        "type": "VARIATION",
        "childAsins": ["父体的全部子 ASIN"],
        "variationTheme": {
          "theme": "{{VARIATION_THEME}}",
          "attributes": ["按模型支持的变体属性填写"]
        }
      }
    ]
  }
]

父 Catalog 使用 childAsins；每个子 Catalog 使用 parentAsins。不得把两种方向写反。

## FBA Inventory 记录

只为每个可购买子体创建一条 inventory 记录，不为父体创建库存。每条 entity 至少包含：

{
  "sellerSku": "对应子 Listing 的 SKU",
  "fnSku": "清单中给定的唯一 FNSKU",
  "asin": "对应子体 ASIN",
  "condition": "NewItem",
  "productName": "对应子体名称",
  "totalQuantity": "等于 fulfillableQuantity 的非负整数",
  "fulfillableQuantity": "清单中给定的 FBA 可售库存数量",
  "lastUpdatedTime": "范围内的 ISO 8601 时间",
  "inventoryDetails": {
    "fulfillableQuantity": "与顶层 fulfillableQuantity 相同",
    "inboundWorkingQuantity": 0,
    "inboundShippedQuantity": 0,
    "inboundReceivingQuantity": 0
  }
}

顶层 fulfillableQuantity 和 inventoryDetails.fulfillableQuantity 必须相同，并且与子体清单中的 FBA 数量完全一致。没有入库库存时，totalQuantity 等于 fulfillableQuantity，所有入库数量为 0。FBA 数量是本地合成库存，不代表 Amazon 实际库存。

## 时间规则

- 每条 Listing 的 createdDate 在 {{CREATED_DATE_START}} 至 {{CREATED_DATE_END}} 之间，含首尾。
- 每条 Listing 的 lastUpdatedDate 在 {{UPDATED_DATE_START}} 至 {{UPDATED_DATE_END}} 之间，含首尾，且不得早于该条 Listing 的 createdDate。
- 每条 Inventory 的 lastUpdatedTime 在 {{UPDATED_DATE_START}} 至 {{UPDATED_DATE_END}} 之间，含首尾。
- 时间使用 ISO 8601 格式，统一使用 UTC 的 Z 后缀。
- 所有日期不得晚于 {{AS_OF_DATE}}。
- 生成后逐条检查时间先后关系；不符合时先修正再报告。

## 完成后核对

实际写入后核对并简要报告：
1. Listing 数量为 1 个父体加全部子体，所有 Listing 的 sellerId 均为 {{SELLER_ID}}。
2. 父子 Listing 通过 variation 关系关联；父 Catalog 包含全部子 ASIN，每个子 Catalog 都指向该父 ASIN。
3. 每个子体的 purchasable_offer 都包含配置市场中的全部 B2C 报价，marketplaceId、currency、价格和 audience=ALL 正确。
4. 每个子体的 fulfillment_availability 都声明 {{FBA_CHANNEL_CODE}}，且有对应 Inventory 记录。
5. 每个子体的 SKU、ASIN、FNSKU、变体属性、各市场价格和 FBA 数量在对应记录之间一致。
6. 父体没有可购买 offer 或 FBA 库存。
7. 所有时间满足给定范围和先后关系。

若任一记录写入失败，不要静默跳过或声称全部成功；列出失败实体、原因，以及已成功写入的部分。最终简要列出父 SKU、全部子 SKU、对应 ASIN、每个子体各市场的 B2C 价格、FBA 可售数量和核对结果。
```

## 当前 Sandbox 的响应限制

此模板要求生成正确的底层 Listing 属性和 FBA Inventory 数据。当前 Sandbox 会从这些属性派生 Listings Items 响应：

- `offers` 可由 `purchasable_offer` 的 `marketplace_id`、`currency`、`our_price` 和 `audience` 派生。
- 当前实现对 `audience: "ALL"` 的 B2C offer 不返回 `audience` 对象。
- 当前实现的 FBA `fulfillmentAvailability` 返回渠道，但不返回 `quantity`；数量从独立的 Inventory 记录读取。

因此，若调用 Listings Items 查询时必须精确返回 `audience: { value: "ALL", displayName: "Sell on Amazon" }` 和带数量的 FBA `fulfillmentAvailability`，仅调整生成提示词不足以实现，需要修改 Sandbox 对响应字段的派生逻辑。