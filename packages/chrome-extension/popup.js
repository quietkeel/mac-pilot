const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");
const reconnectBtn = document.getElementById("reconnect");
const pauseBtn = document.getElementById("pauseBtn");
const privacyToggle = document.getElementById("privacyToggle");

function render(resp) {
  const connected = Boolean(resp?.connected);
  const paused = Boolean(resp?.globalPaused);
  const privacy = resp?.privacyEnabled !== false;

  dot.classList.remove("ok", "paused");
  if (!connected) {
    statusEl.textContent = "未连接";
  } else if (paused) {
    dot.classList.add("paused");
    statusEl.textContent = "已暂停 (人工接管)";
  } else {
    dot.classList.add("ok");
    statusEl.textContent = "Bridge 已连接";
  }

  privacyToggle.checked = privacy;
  pauseBtn.textContent = paused ? "▶ 恢复 AI" : "⏸ 暂停接管";
  pauseBtn.className = paused ? "primary" : "warn";
}

function refresh() {
  chrome.runtime.sendMessage({ type: "get_status" }, (resp) => {
    if (chrome.runtime.lastError || !resp) {
      render({ connected: false });
      return;
    }
    render(resp);
  });
}

reconnectBtn.addEventListener("click", () => {
  statusEl.textContent = "正在重连...";
  chrome.runtime.sendMessage({ type: "reconnect" }, () => {
    setTimeout(refresh, 400);
  });
});

pauseBtn.addEventListener("click", () => {
  const nextPaused = pauseBtn.textContent.includes("暂停");
  chrome.runtime.sendMessage({ type: "set_paused", paused: nextPaused }, (resp) => {
    render(resp || {});
  });
});

privacyToggle.addEventListener("change", () => {
  chrome.runtime.sendMessage({ type: "set_privacy", enabled: privacyToggle.checked }, (resp) => {
    render(resp || {});
  });
});

refresh();
