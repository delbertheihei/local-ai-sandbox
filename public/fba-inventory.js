(() => {
  const list = document.getElementById("fba-inventory-list");
  const history = document.getElementById("fba-notification-list");
  const status = document.getElementById("fba-status");
  const refresh = document.getElementById("fba-refresh");
  let busy = false;
  function element(tag, text, parent) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.append(e);
    return e;
  }
  async function post(action, body) {
    let response;
    try {
      response = await fetch(`/manage/fba-inventory/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("与服务的连接中断，保存结果及通知投递结果尚未确认。请核对下方当前库存与通知记录，勿重复保存；pending 表示投递结果未知。");
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  async function act(action, body) {
    if (busy) return;
    busy = true;
    refresh.disabled = true;
    list.querySelectorAll("button,input").forEach((e) => {
      e.disabled = true;
    });
    history.querySelectorAll("button").forEach((e) => {
      e.disabled = true;
    });
    let message;
    status.textContent = "正在保存并发送…";
    try {
      const data = await post(action, body);
      message = data.unchanged ? "库存未变化，未发送通知。" : `操作成功 · SQS messageId: ${data.notification?.messageId || ""}`;
    } catch (error) {
      message = error.message;
    } finally {
      busy = false;
      refresh.disabled = false;
      await load(message);
    }
  }
  async function load(message) {
    try {
      let response;
      // Recover reads across a brief service restart. Never retry a write automatically.
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          response = await fetch("/manage/fba-inventory", { signal: AbortSignal.timeout(10000) });
          break;
        } catch {
          if (attempt === 3) throw new Error("暂时无法连接本地服务，请确认服务已启动后点击刷新库存。");
          await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 1000));
        }
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      status.textContent = [message, data.configurationError].filter(Boolean).join(" · ");
      list.replaceChildren();
      history.replaceChildren();
      if (!data.sellers.length) element("p", "DB 中暂无 listing。", list);
      for (const seller of data.sellers) {
        const section = element("section", undefined, list);
        section.className = "fba-seller";
        element("h3", `Seller: ${seller.sellerId}`, section);
        const scroll = element("div", undefined, section);
        scroll.className = "fba-table-scroll";
        const table = element("table", undefined, scroll);
        table.className = "fba-table";
        const head = element("tr", undefined, element("thead", undefined, table));
        for (const title of ["Marketplace", "SKU / 商品", "ASIN / FNSKU", "可售库存", "更新时间", "操作"]) element("th", title, head);
        const tbody = element("tbody", undefined, table);
        for (const row of seller.listings) {
          const tr = element("tr", undefined, tbody);
          element("td", row.marketplaceId, tr);
          element("td", `${row.sku}\n${row.productName}`, tr);
          element("td", `${row.asin || "—"}\n${row.fnSku || "—"}`, tr);
          const cell = element("td", undefined, tr);
          const form = element("form", undefined, cell);
          const input = element("input", undefined, form);
          input.type = "number";
          input.min = "0";
          input.step = "1";
          input.max = String(Number.MAX_SAFE_INTEGER);
          input.required = true;
          input.setAttribute("aria-label", `${seller.sellerId} ${row.marketplaceId} ${row.sku} 可售库存`);
          input.value = row.fulfillableQuantity ?? "";
          input.placeholder = "未初始化";
          input.disabled = !row.editable || Boolean(data.configurationError);
          element("td", row.lastUpdatedTime || "—", tr);
          const actions = element("td", undefined, tr);
          const button = element("button", "保存并发送通知", actions);
          button.type = "button";
          button.className = "btn btn-primary";
          button.disabled = input.disabled;
          element("small", row.reason, actions);
          const save = () => {
            if (form.reportValidity())
              void act("save", {
                sellerId: row.sellerId,
                marketplaceId: row.marketplaceId,
                sku: row.sku,
                fulfillableQuantity: Number(input.value),
                expectedQuantity: row.fulfillableQuantity,
                expectedUpdatedTime: row.lastUpdatedTime,
              });
          };
          button.addEventListener("click", save);
          form.addEventListener("submit", (e) => {
            e.preventDefault();
            save();
          });
        }
      }
      for (const record of [...data.notifications].reverse()) {
        const card = element("details", undefined, history);
        card.className = "fba-notification";
        element("summary", `${record.sellerId} / ${record.sku} · ${record.status} · ${record.notificationId}`, card);
        element("p", record.messageId ? `SQS messageId: ${record.messageId}` : record.error || "通知已记录，投递结果未知；请先核对 SQS / 下游处理情况，再决定是否重发。", card);
        if (record.status !== "sent") {
          const retry = element("button", "重发此通知", card);
          retry.className = "btn btn-normal";
          retry.addEventListener("click", () => void act("retry", { notificationId: record.notificationId }));
        }
        element("pre", JSON.stringify(record.payload, null, 2), card);
      }
    } catch (error) {
      status.textContent = `${message || ""} 加载失败：${error.message}`;
    }
  }
  refresh.addEventListener("click", () => {
    if (!busy) void load();
  });
  document.getElementById("tab-fba-inventory").addEventListener("click", () => {
    if (!busy) void load();
  });
})();
