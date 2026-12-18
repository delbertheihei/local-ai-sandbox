(() => {
  const form = document.getElementById("sqs-test-form");
  const queue = document.getElementById("sqs-queue-url");
  const count = document.getElementById("sqs-message-count");
  const seller = document.getElementById("sqs-seller-id");
  const marketplace = document.getElementById("sqs-marketplace-id");
  const previewButton = document.getElementById("sqs-preview-button");
  const sendButton = document.getElementById("sqs-send-button");
  const stopButton = document.getElementById("sqs-stop-button");
  const configStatus = document.getElementById("sqs-config-status");
  const status = document.getElementById("sqs-send-status");
  const progress = document.getElementById("sqs-send-progress");
  const preview = document.getElementById("sqs-message-preview");
  const results = document.getElementById("sqs-send-results");
  let configured = false;
  let loaded = false;
  let sending = false;
  let stopRequested = false;
  let previousDefaults = {};

  const values = () => ({ sellerId: seller.value.trim(), marketplaceId: marketplace.value.trim() });
  async function post(path, body) {
    const response = await fetch(path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error([data.code, data.error || `HTTP ${response.status}`].filter(Boolean).join(": "));
    return data;
  }
  async function loadConfig() {
    if (loaded || sending) return;
    try {
      const response = await fetch("/manage/sqs-test/config");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!queue.value || queue.value === previousDefaults.queueUrl) queue.value = data.queueUrl || "";
      if (!seller.value || seller.value === previousDefaults.sellerId) seller.value = data.sellerId || "";
      if (!marketplace.value || marketplace.value === previousDefaults.marketplaceId) marketplace.value = data.marketplaceId || "";
      previousDefaults = data;
      configured = data.credentialsConfigured;
      sendButton.disabled = !configured;
      configStatus.textContent = configured ? "Server AWS credentials are configured. Region is detected from the Queue URL." : "Configure AWS_SQS_ACCESS_KEY_ID and AWS_SQS_SECRET_ACCESS_KEY in Settings. Preview is available without credentials.";
      loaded = true;
    } catch (error) {
      configStatus.textContent = `Unable to load SQS configuration: ${error.message}. Reopen this tab to retry.`;
    }
  }

  previewButton.addEventListener("click", async () => {
    previewButton.disabled = true;
    try {
      const data = await post("/manage/sqs-test/preview", values());
      preview.textContent = JSON.stringify(data, null, 2);
      status.textContent = "Preview generated. No message was sent. Sending creates a fresh random message each time.";
    } catch (error) {
      status.textContent = `Preview failed: ${error.message}`;
    } finally {
      previewButton.disabled = sending;
    }
  });

  stopButton.addEventListener("click", () => {
    stopRequested = true;
    stopButton.disabled = true;
    status.textContent = "Stopping after the current message finishes…";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending || !configured) return;
    if (!form.reportValidity()) return;
    const total = Number(count.value);
    if (!Number.isSafeInteger(total) || total < 1 || total > 1000) {
      status.textContent = "Message count must be a whole number from 1 to 1000.";
      return;
    }
    const body = { queueUrl: queue.value.trim(), ...values() };
    sending = true;
    stopRequested = false;
    let sent = 0;
    results.replaceChildren();
    progress.max = total;
    progress.value = 0;
    [queue, count, seller, marketplace, previewButton, sendButton].forEach((control) => { control.disabled = true; });
    stopButton.disabled = false;
    try {
      while (sent < total && !stopRequested) {
        status.textContent = `Sending ${sent + 1} of ${total}… (${sent} confirmed)`;
        const data = await post("/manage/sqs-test/send", body);
        if (!data.messageId) throw new Error("SQS did not return a message ID.");
        sent += 1;
        progress.value = sent;
        const item = document.createElement("li");
        item.textContent = `${data.messageId} · Notification ${data.notificationId}`;
        results.append(item);
        preview.textContent = JSON.stringify(data.payload, null, 2);
      }
      status.textContent = sent === total ? `Completed: ${sent}/${total} messages sent.` : `Stopped: ${sent}/${total} messages sent.`;
    } catch (error) {
      status.textContent = `Stopped after ${sent}/${total} confirmed messages. ${error.message} The current message's delivery may be unknown; check the queue before retrying. No automatic retry was performed.`;
    } finally {
      sending = false;
      [queue, count, seller, marketplace, previewButton].forEach((control) => { control.disabled = false; });
      sendButton.disabled = !configured;
      stopButton.disabled = true;
    }
  });
  document.getElementById("tab-sqs-test").addEventListener("click", loadConfig);
  document.addEventListener("settings-saved", () => { loaded = false; });
})();
