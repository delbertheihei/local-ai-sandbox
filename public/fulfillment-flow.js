(() => {
  const form = document.getElementById("fulfillment-flow-form");
  const token = document.getElementById("flow-token");
  const order = document.getElementById("flow-order-id");
  const flow = document.getElementById("flow-type");
  const start = document.getElementById("flow-start");
  const status = document.getElementById("flow-status");
  const results = document.getElementById("flow-results");
  let running = false;

  function entry(title, data) {
    const card = document.createElement("article");
    card.className = "outbound-card";
    const heading = document.createElement("h3");
    heading.textContent = title;
    card.append(heading);
    if (data !== undefined) {
      const pre = document.createElement("pre");
      pre.textContent = JSON.stringify(data, null, 2);
      card.append(pre);
    }
    results.append(card);
  }

  async function post(action, values, accessToken) {
    const response = await fetch(`/manage/fulfillment-flow/${action}`, {
      method: "POST", headers: { "content-type": "application/json", "x-amz-access-token": accessToken },
      body: JSON.stringify(values), signal: AbortSignal.timeout(150_000),
    });
    const data = await response.json();
    for (const message of data.messages || []) {
      const eventType = message.payload?.Payload?.FulfillmentOrderStatusNotification?.EventType || "通知";
      entry(`${data.status} · ${eventType} · SQS 已确认发送`, message);
    }
    if (!response.ok || data.error) {
      entry("操作失败 · 已停止", data);
      throw new Error(`${data.stage ? `${data.stage}: ` : ""}${data.error || `HTTP ${response.status}`}${data.deliveryUnknown ? "；本条消息发送结果未知，请检查 SQS 后再操作。" : ""}`);
    }
    return data;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (running || !form.reportValidity()) return;
    const accessToken = token.value.trim();
    const values = { sellerFulfillmentOrderId: order.value.trim(), flow: flow.value };
    if (!accessToken || !values.sellerFulfillmentOrderId) return;
    running = true;
    [token, order, flow, start].forEach(control => { control.disabled = true; });
    results.replaceChildren();
    try {
      status.textContent = "正在回查订单和服务配置…";
      let state = await post("inspect", values, accessToken);
      entry(`当前状态：${state.status}`, { sellerId: state.sellerId, queueUrl: state.queueUrl, nextStatus: state.nextStatus });
      let first = true;
      while (state.nextStatus) {
        if (!first) {
          for (let seconds = 30; seconds > 0; seconds--) {
            status.textContent = `当前 ${state.status}，${seconds} 秒后推进到 ${state.nextStatus}…`;
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        }
        first = false;
        status.textContent = `正在推进到 ${state.nextStatus}，回查入库并发送通知…`;
        state = await post("step", { ...values, expectedStatus: state.status }, accessToken);
        entry(`状态已确认：${state.status} · DB 已保存`);
      }
      status.textContent = `流程完成：${values.sellerFulfillmentOrderId} → ${state.status}。消息已提交 SQS，消费结果需在下游确认。`;
    } catch (error) {
      status.textContent = `流程已停止：${error.message} 未自动重试；若请求中断，请先核对订单状态和消息投递结果。`;
    } finally {
      running = false;
      [token, order, flow, start].forEach(control => { control.disabled = false; });
    }
  });
})();
