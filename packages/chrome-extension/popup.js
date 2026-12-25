const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");
const reconnectBtn = document.getElementById("reconnect");
const pauseBtn = document.getElementById("pauseBtn");
const privacyToggle = document.getElementById("privacyToggle");
const versionEl = document.getElementById("version");
try {
  const v = chrome.runtime?.getManifest?.()?.version;
  if (v && versionEl) versionEl.textContent = `v${v}`;
} catch {}

let currentPaused = false;

function t(key, fallback) {
  try {
    return (typeof chrome !== "undefined" && chrome.i18n?.getMessage?.(key)) || fallback;
  } catch {
    return fallback;
  }
}

document.querySelectorAll("[data-i18n]").forEach((el) => {
  const key = el.getAttribute("data-i18n");
  if (key) el.textContent = t(key, el.textContent || "");
});

function render(resp) {
  const connected = Boolean(resp?.connected);
  currentPaused = Boolean(resp?.globalPaused);
  const privacy = resp?.privacyEnabled !== false;

  dot.classList.remove("ok", "paused");
  if (!connected) {
    statusEl.textContent = t("statusDisconnected", "Disconnected");
  } else if (currentPaused) {
    dot.classList.add("paused");
    statusEl.textContent = t("statusPaused", "Paused (Manual Control)");
  } else {
    dot.classList.add("ok");
    statusEl.textContent = t("statusConnected", "Connected");
  }

  privacyToggle.checked = privacy;
  pauseBtn.textContent = currentPaused
    ? t("btnResume", "▶ Resume")
    : t("btnPause", "⏸ Pause");
  pauseBtn.className = currentPaused ? "primary" : "warn";
}

let refreshAttempts = 0;
function refresh() {
  chrome.runtime.sendMessage({ type: "get_status" }, (resp) => {
    if (chrome.runtime.lastError || !resp) {
      render({ connected: false });
      return;
    }
    render(resp);
    if (!resp.connected && refreshAttempts < 5) {
      refreshAttempts++;
      setTimeout(refresh, 400);
    }
  });
}

reconnectBtn.addEventListener("click", () => {
  refreshAttempts = 0;
  statusEl.textContent = t("statusReconnecting", "Reconnecting...");
  chrome.runtime.sendMessage({ type: "reconnect" }, () => {
    setTimeout(refresh, 400);
  });
});

pauseBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "set_paused", paused: !currentPaused }, (resp) => {
    render(resp || {});
  });
});

privacyToggle.addEventListener("change", () => {
  chrome.runtime.sendMessage({ type: "set_privacy", enabled: privacyToggle.checked }, (resp) => {
    render(resp || {});
  });
});

refresh();
