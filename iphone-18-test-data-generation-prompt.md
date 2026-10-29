请使用当前 Sandbox 提供的工具，在本地数据库中实际创建一组互相关联的测试商品数据。不要只返回示例 JSON 或操作建议。所有商品、ASIN、FNSKU、价格和库存均为合成测试数据，不代表 Amazon 上真实存在的商品或库存。

本次使用黑色、白色、蓝色与 256 GB、512 GB、1 TB 存储容量（不是 RAM）的全部 9 种组合。共创建 10 条 Listing、10 条 Catalog、9 条 Inventory。名称用于测试，规格和价格为人为设定，不代表 Apple 官方配置。

## 本次数据配置

- 产品系列/父体名称：iPhone 18
- 品牌：Apple
- 制造商：Apple
- 型号：iPhone 18
- Listings productType：CELLULAR_PHONE
- 固定 sellerId：A1MOCKSELLER
- 父 SKU：IPHONE18-PARENT
- 变体主题：COLOR/STORAGE
- 变体属性：color, storage
- Listing/Catalog 主要 marketplaceId：ATVPDKIKX0DER
- 报价市场及币种：US: marketplaceId=ATVPDKIKX0DER, currency=USD；CA: marketplaceId=A2EUQ1WTGCTBG2, currency=CAD
- FBA fulfillment channel code：AMAZON_NA
- 子体清单（包含每项的 SKU、规格属性、各市场价格、FBA fulfillable quantity 和 FNSKU）：
- SKU: IP18-BLACK-256; 显示规格: 黑色 / 256 GB; variant attributes: color=黑色, storage=256 GB; US price=899.00 USD; CA price=1199.00 CAD; FBA fulfillable quantity=13; FNSKU=X018TEST01
- SKU: IP18-BLACK-512; 显示规格: 黑色 / 512 GB; variant attributes: color=黑色, storage=512 GB; US price=1099.00 USD; CA price=1499.00 CAD; FBA fulfillable quantity=16; FNSKU=X018TEST02
- SKU: IP18-BLACK-1TB; 显示规格: 黑色 / 1 TB; variant attributes: color=黑色, storage=1 TB; US price=1299.00 USD; CA price=1799.00 CAD; FBA fulfillable quantity=19; FNSKU=X018TEST03
- SKU: IP18-WHITE-256; 显示规格: 白色 / 256 GB; variant attributes: color=白色, storage=256 GB; US price=899.00 USD; CA price=1199.00 CAD; FBA fulfillable quantity=22; FNSKU=X018TEST04
- SKU: IP18-WHITE-512; 显示规格: 白色 / 512 GB; variant attributes: color=白色, storage=512 GB; US price=1099.00 USD; CA price=1499.00 CAD; FBA fulfillable quantity=25; FNSKU=X018TEST05
- SKU: IP18-WHITE-1TB; 显示规格: 白色 / 1 TB; variant attributes: color=白色, storage=1 TB; US price=1299.00 USD; CA price=1799.00 CAD; FBA fulfillable quantity=28; FNSKU=X018TEST06
- SKU: IP18-BLUE-256; 显示规格: 蓝色 / 256 GB; variant attributes: color=蓝色, storage=256 GB; US price=899.00 USD; CA price=1199.00 CAD; FBA fulfillable quantity=31; FNSKU=X018TEST07
- SKU: IP18-BLUE-512; 显示规格: 蓝色 / 512 GB; variant attributes: color=蓝色, storage=512 GB; US price=1099.00 USD; CA price=1499.00 CAD; FBA fulfillable quantity=34; FNSKU=X018TEST08
- SKU: IP18-BLUE-1TB; 显示规格: 蓝色 / 1 TB; variant attributes: color=蓝色, storage=1 TB; US price=1299.00 USD; CA price=1799.00 CAD; FBA fulfillable quantity=37; FNSKU=X018TEST09
- createdDate 范围：2026-09-01 至 2026-10-20（含首尾）
- lastUpdatedDate 与 lastUpdatedTime 范围：2026-10-21 至 2026-10-26（含首尾）
- 数据截止日期：2026-10-26；不得生成晚于该日期的时间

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

- 所有 Listing 的 sellerId 必须严格使用 A1MOCKSELLER。
- 父体 SKU 使用 IPHONE18-PARENT；每个子体使用清单中给定的唯一 SKU。
- 为父体和每个子体分别生成唯一 ASIN：以 B0 开头、总长度为 10 个字符，并且不重复。
- 每个子体使用清单中给定的唯一 FNSKU。
- 父体和所有子体使用相同的品牌、制造商、型号、productType、主要 marketplaceId 和 variation theme。
- 每个子体的商品名应包含产品系列名称及其变体规格；规格属性必须单独写入数据，不能只写在商品名中。
- 不要生成或声称真实 UPC、EAN、GTIN、图片 URL、评论、销量或真实 Amazon 目录信息；没有可靠合成需求的可选字段应省略。

## Listing 记录

通过 database_insertion 写入父体和全部子体的 listings 记录。每条 entity 至少包含：

{
  "sellerId": "A1MOCKSELLER",
  "sku": "唯一 SKU",
  "productType": "CELLULAR_PHONE",
  "requirements": "LISTING",
  "marketplaceId": "ATVPDKIKX0DER",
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
- 父子 Listing 的 variation_theme 保持一致，使用 COLOR/STORAGE；具体变体值按 color, storage 和子体清单填写。
- 不要给父体设置子体关系字段；父体的 childSkus 由 Sandbox 根据子体引用父 SKU 推导。

## 子体 Offers

每个可购买子体都必须设置 purchasable_offer，且为 US: marketplaceId=ATVPDKIKX0DER, currency=USD；CA: marketplaceId=A2EUQ1WTGCTBG2, currency=CAD 中的每个市场各提供一条报价。每条报价使用其对应的 marketplaceId 和 currency、audience=ALL，以及与清单一致的价格。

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

所有可购买子体的 attributes.fulfillment_availability 必须声明 FBA 渠道，渠道代码固定使用 AMAZON_NA；不得用 DEFAULT 替代：

"fulfillment_availability": [
  {
    "fulfillment_channel_code": "AMAZON_NA"
  }
]

FBA 数量以子体清单中的 fulfillable quantity 为准，写入对应 Inventory 记录。不要把 FBA 数量误填为 MFN/merchant 自配送库存。

## Catalog 记录

对父体和每个子体分别调用 database_insertion 写入 catalog 记录，id 使用对应 ASIN。每条 entity 至少包含 asin、summaries、productTypes、attributes 和 relationships。summaries 和 productTypes 使用 ATVPDKIKX0DER。

- 父 Catalog 的 summaries.itemClassification 设为 VARIATION_PARENT。
- 子 Catalog 的 summaries.itemClassification 设为 BASE_PRODUCT。
- 父 Catalog 的 VARIATION relationship 显式列出所有子 ASIN，字段为 childAsins。
- 每个子 Catalog 的 VARIATION relationship 显式列出父 ASIN，字段为 parentAsins。
- 父子 Catalog 的 variationTheme 保持一致，并表达 color, storage。
- 每个 Catalog item 的 ASIN、名称、品牌、型号和规格必须与其 Listing 完全一致。
- Catalog 关系必须独立写入，不能依赖 Listing 自动同步。

Catalog relationship 的结构示例：

"relationships": [
  {
    "marketplaceId": "ATVPDKIKX0DER",
    "relationships": [
      {
        "type": "VARIATION",
        "childAsins": ["父体的全部子 ASIN"],
        "variationTheme": {
          "theme": "COLOR/STORAGE",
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

- 每条 Listing 的 createdDate 在 2026-09-01 至 2026-10-20 之间，含首尾。
- 每条 Listing 的 lastUpdatedDate 在 2026-10-21 至 2026-10-26 之间，含首尾，且不得早于该条 Listing 的 createdDate。
- 每条 Inventory 的 lastUpdatedTime 在 2026-10-21 至 2026-10-26 之间，含首尾。
- 时间使用 ISO 8601 格式，统一使用 UTC 的 Z 后缀。
- 所有日期不得晚于 2026-10-26。
- 生成后逐条检查时间先后关系；不符合时先修正再报告。

## 完成后核对

实际写入后核对并简要报告：
1. Listing 数量为 1 个父体加全部子体，所有 Listing 的 sellerId 均为 A1MOCKSELLER。
2. 父子 Listing 通过 variation 关系关联；父 Catalog 包含全部子 ASIN，每个子 Catalog 都指向该父 ASIN。
3. 每个子体的 purchasable_offer 都包含配置市场中的全部 B2C 报价，marketplaceId、currency、价格和 audience=ALL 正确。
4. 每个子体的 fulfillment_availability 都声明 AMAZON_NA，且有对应 Inventory 记录。
5. 每个子体的 SKU、ASIN、FNSKU、变体属性、各市场价格和 FBA 数量在对应记录之间一致。
6. 父体没有可购买 offer 或 FBA 库存。
7. 所有时间满足给定范围和先后关系。

若任一记录写入失败，不要静默跳过或声称全部成功；列出失败实体、原因，以及已成功写入的部分。最终简要列出父 SKU、全部子 SKU、对应 ASIN、每个子体各市场的 B2C 价格、FBA 可售数量和核对结果。
