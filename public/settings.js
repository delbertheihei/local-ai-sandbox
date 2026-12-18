(() => {
  const form = document.getElementById("settings-form");
  const container = document.getElementById("settings-fields");
  const status = document.getElementById("settings-status");
  const save = document.getElementById("settings-save");
  const reload = document.getElementById("settings-reload");
  let fields = [];
  let loaded = false;
  let busy = false;

  function render() {
    container.replaceChildren();
    const groups = new Map();
    for (const field of fields) {
      let group = groups.get(field.group);
      if (!group) {
        group = document.createElement("fieldset");
        group.className = "settings-group";
        const legend = document.createElement("legend");
        legend.textContent = field.group;
        group.append(legend);
        groups.set(field.group, group);
        container.append(group);
      }
      const wrapper = document.createElement("div");
      wrapper.className = "order-form-field settings-field";
      const label = document.createElement("label");
      label.htmlFor = `setting-${field.key}`;
      label.textContent = field.key;
      const input = document.createElement(["provider", "boolean"].includes(field.kind) ? "select" : "input");
      input.id = label.htmlFor;
      if (input.tagName === "SELECT") {
        for (const value of field.kind === "provider" ? ["", "bedrock", "openai", "anthropic"] : ["", "true", "false"]) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = value || "默认";
          input.append(option);
        }
      } else {
        input.type = field.secret ? "password" : field.kind === "url" ? "url" : field.kind === "integer" ? "number" : "text";
        input.autocomplete = "off";
        input.spellcheck = false;
        if (field.kind === "integer") {
          input.min = "1";
          input.max = "2147483647";
          input.step = "1";
        }
      }
      input.value = field.secret ? "" : field.value;
      wrapper.append(label, input);
      if (field.secret) {
        input.placeholder = field.configured ? "已配置 · 留空保持原值" : "未配置";
        const clearLabel = document.createElement("label");
        clearLabel.className = "settings-clear";
        const clear = document.createElement("input");
        clear.type = "checkbox";
        clear.id = `clear-${field.key}`;
        clear.addEventListener("change", () => {
          input.disabled = clear.checked;
          if (clear.checked) input.value = "";
        });
        clearLabel.append(clear, document.createTextNode(" 清空"));
        wrapper.append(clearLabel);
      }
      group.append(wrapper);
    }
  }

  function setBusy(value) {
    busy = value;
    save.disabled = value || !loaded;
    reload.disabled = value;
    container.querySelectorAll("fieldset").forEach((group) => {
      group.disabled = value;
    });
  }
  async function request(options) {
    const response = await fetch("/manage/settings", { cache: "no-store", ...options });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data.fields;
  }
  async function load() {
    if (busy) return;
    setBusy(true);
    status.textContent = "正在加载设置…";
    try {
      fields = await request();
      loaded = true;
      render();
      status.textContent = "设置已加载。";
    } catch (error) {
      status.textContent = `加载失败：${error.message}`;
    } finally {
      setBusy(false);
    }
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !loaded) return;
    const updates = {};
    for (const field of fields) {
      const input = document.getElementById(`setting-${field.key}`);
      if (field.secret) {
        if (document.getElementById(`clear-${field.key}`).checked) updates[field.key] = null;
        else if (input.value) updates[field.key] = input.value;
      } else if (input.value !== field.value) updates[field.key] = input.value;
    }
    setBusy(true);
    status.textContent = "正在保存…";
    try {
      fields = await request({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(updates) });
      render();
      status.textContent = "设置已保存并生效。";
      document.dispatchEvent(new Event("settings-saved"));
    } catch (error) {
      status.textContent = `保存失败：${error.message}`;
    } finally {
      setBusy(false);
    }
  });
  reload.addEventListener("click", load);
  document.getElementById("tab-settings").addEventListener("click", () => {
    if (!loaded) void load();
  });
})();
