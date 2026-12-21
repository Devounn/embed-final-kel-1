const STORAGE_KEYS = {
  server: "smart_lamp_blynk_server",
  token: "smart_lamp_blynk_token",
};

const DEFAULT_SERVER = "https://blynk.cloud";
const BULB_WATTAGE = 40;
const POLL_INTERVAL_MS = 1500;

const els = {
  body: document.body,
  connectionStatus: document.getElementById("connectionStatus"),
  demoToggle: document.getElementById("demoToggle"),
  settingsBtn: document.getElementById("settingsBtn"),
  bulbAriaTitle: document.getElementById("bulbAriaTitle"),
  lampStateText: document.getElementById("lampStateText"),
  lampReason: document.getElementById("lampReason"),
  occupancyText: document.getElementById("occupancyText"),
  occupancySub: document.getElementById("occupancySub"),
  savedKwh: document.getElementById("savedKwh"),
  savedSub: document.getElementById("savedSub"),
  lightPercent: document.getElementById("lightPercent"),
  lightRaw: document.getElementById("lightRaw"),
  lightFill: document.getElementById("lightFill"),
  thresholdMarker: document.getElementById("thresholdMarker"),
  thresholdMarkerLabel: document.getElementById("thresholdMarkerLabel"),
  thresholdSlider: document.getElementById("thresholdSlider"),
  thresholdValue: document.getElementById("thresholdValue"),
  saveStatus: document.getElementById("saveStatus"),
  applyThresholdBtn: document.getElementById("applyThresholdBtn"),
  lastUpdated: document.getElementById("lastUpdated"),
  errorBanner: document.getElementById("errorBanner"),
  settingsModal: document.getElementById("settingsModal"),
  settingsForm: document.getElementById("settingsForm"),
  closeSettingsBtn: document.getElementById("closeSettingsBtn"),
  serverInput: document.getElementById("serverInput"),
  tokenInput: document.getElementById("tokenInput"),
  clearTokenBtn: document.getElementById("clearTokenBtn"),
};

let config = {
  server: localStorage.getItem(STORAGE_KEYS.server) || DEFAULT_SERVER,
  token: localStorage.getItem(STORAGE_KEYS.token) || "",
};

let pollTimer = null;
let demoTimer = null;
let demoMode = false;
let isThresholdDirty = false;
let isUpdatingThreshold = false;

let demoState = {
  occupied: true,
  light: 32,
  threshold: 40,
  savedKwh: 0.01245,
};

function normalizeServerUrl(url) {
  return (url || DEFAULT_SERVER).trim().replace(/\/+$/, "");
}

function setStatus(state, label) {
  els.connectionStatus.className = `conn-text is-${state}`;
  els.connectionStatus.textContent = label;
}

function setError(message) {
  if (!message) {
    els.errorBanner.hidden = true;
    els.errorBanner.textContent = "";
    return;
  }
  els.errorBanner.hidden = false;
  els.errorBanner.textContent = message;
}

function setSaveStatus(text, tone = "") {
  els.saveStatus.textContent = text;
  els.saveStatus.className = tone ? `hint is-${tone}` : "hint";
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function updateThresholdVisual(value) {
  const pct = clamp(Math.round(value), 0, 100);
  els.thresholdSlider.value = String(pct);
  els.thresholdValue.textContent = String(pct);
  els.thresholdMarker.style.left = `${pct}%`;
  els.thresholdMarkerLabel.textContent = `${pct}%`;
}

function renderTelemetry({ occupied, light, lampOn, savedKwh, threshold, rawAdc }) {
  const lightPct = clamp(Math.round(light), 0, 100);
  const threshPct = clamp(Math.round(threshold), 0, 100);

  els.body.dataset.lamp = lampOn ? "on" : "off";
  els.lampStateText.textContent = lampOn ? "ON" : "OFF";
  els.bulbAriaTitle.textContent = lampOn ? "Lightbulb is on" : "Lightbulb is off";

  if (lampOn) {
    els.lampReason.textContent = `Room is occupied and light (${lightPct}%) is below threshold (${threshPct}%).`;
  } else if (!occupied) {
    els.lampReason.textContent = "Room is empty.";
  } else {
    els.lampReason.textContent = `Light (${lightPct}%) is at or above threshold (${threshPct}%).`;
  }

  els.occupancyText.textContent = occupied ? "Occupied" : "Empty";
  els.occupancySub.textContent = occupied
    ? "Motion detected (V0 = 1)"
    : "No motion detected (V0 = 0)";

  els.lightPercent.textContent = String(lightPct);
  els.lightFill.style.width = `${lightPct}%`;
  els.lightRaw.textContent = Number.isFinite(rawAdc)
    ? `Raw ADC: ${Math.round(rawAdc)} (V5)`
    : "Raw ADC: no data";

  const kwh = Math.max(0, Number(savedKwh) || 0);
  const wh = kwh * 1000;
  const minutesOff = (wh / BULB_WATTAGE) * 60;
  els.savedKwh.textContent = kwh.toFixed(5);
  els.savedSub.textContent = `${BULB_WATTAGE}W bulb, ${wh.toFixed(2)} Wh avoided (~${minutesOff.toFixed(1)} min off)`;

  if (!isThresholdDirty && !isUpdatingThreshold) {
    updateThresholdVisual(threshPct);
  }

  els.lastUpdated.textContent = `Last updated: ${new Date().toLocaleTimeString()}`;
}

async function pollBlynk() {
  if (demoMode) return;

  if (!config.token) {
    setStatus("offline", "Not configured");
    els.lampReason.textContent = "Add your Blynk auth token in Settings, or turn on Demo mode.";
    return;
  }

  const base = normalizeServerUrl(config.server);
  const token = encodeURIComponent(config.token);

  try {
    const [dataRes, onlineRes] = await Promise.all([
      fetch(`${base}/external/api/get?token=${token}&V0&V1&V2&V3&V4&V5`),
      fetch(`${base}/external/api/isHardwareConnected?token=${token}`),
    ]);

    if (!dataRes.ok) {
      throw new Error(`Blynk API error (${dataRes.status}): check token and server URL.`);
    }

    const data = await dataRes.json();
    const isOnline = onlineRes.ok ? (await onlineRes.text()).trim() === "true" : false;

    setStatus(isOnline ? "online" : "offline", isOnline ? "Device online" : "Device offline");
    setError("");

    renderTelemetry({
      occupied: Number(data.V0) === 1,
      light: Number(data.V1) || 0,
      lampOn: Number(data.V2) === 1,
      savedKwh: Number(data.V3) || 0,
      threshold: data.V4 !== undefined ? Number(data.V4) : Number(els.thresholdSlider.value),
      rawAdc: data.V5 !== undefined ? Number(data.V5) : NaN,
    });
  } catch (err) {
    setStatus("error", "Connection error");
    setError(err.message || "Unable to reach Blynk Cloud.");
  }
}

async function updateThresholdOnDevice(newValue) {
  const pct = clamp(Math.round(newValue), 0, 100);

  if (demoMode) {
    demoState.threshold = pct;
    isThresholdDirty = false;
    setSaveStatus(`Demo threshold set to ${pct}%`, "ok");
    renderDemoTick(false);
    return;
  }

  if (!config.token) {
    setSaveStatus("Add your Blynk auth token first", "error");
    els.settingsModal.showModal();
    return;
  }

  isUpdatingThreshold = true;
  els.applyThresholdBtn.disabled = true;
  setSaveStatus("Updating device...");

  const base = normalizeServerUrl(config.server);
  const token = encodeURIComponent(config.token);

  try {
    const res = await fetch(`${base}/external/api/update?token=${token}&V4=${pct}`);
    if (!res.ok) {
      throw new Error(`Update failed (${res.status})`);
    }
    isThresholdDirty = false;
    updateThresholdVisual(pct);
    setSaveStatus(`Threshold updated to ${pct}%`, "ok");
  } catch (err) {
    setSaveStatus(err.message || "Failed to update threshold", "error");
  } finally {
    isUpdatingThreshold = false;
    els.applyThresholdBtn.disabled = false;
  }
}

function renderDemoTick(advance = true) {
  if (advance) {
    const delta = Math.round((Math.random() - 0.48) * 14);
    demoState.light = clamp(demoState.light + delta, 5, 95);
    if (Math.random() < 0.25) {
      demoState.occupied = !demoState.occupied;
    }
  }

  const lampOn = demoState.occupied && demoState.light < demoState.threshold;
  if (!lampOn && advance) {
    demoState.savedKwh += (BULB_WATTAGE * (POLL_INTERVAL_MS / 3600000)) / 1000;
  }

  const rawAdc = Math.round(4095 - (demoState.light / 100) * 4095);
  renderTelemetry({
    occupied: demoState.occupied,
    light: demoState.light,
    lampOn,
    savedKwh: demoState.savedKwh,
    threshold: demoState.threshold,
    rawAdc,
  });
}

function setDemoMode(enabled) {
  demoMode = enabled;
  els.demoToggle.classList.toggle("is-active", enabled);
  els.demoToggle.textContent = enabled ? "Exit demo" : "Demo mode";

  if (demoTimer) {
    clearInterval(demoTimer);
    demoTimer = null;
  }

  if (enabled) {
    setError("");
    setStatus("demo", "Demo mode (simulated data)");
    isThresholdDirty = false;
    updateThresholdVisual(demoState.threshold);
    setSaveStatus("Adjust slider to test bulb logic");
    renderDemoTick(false);
    demoTimer = setInterval(() => renderDemoTick(true), POLL_INTERVAL_MS);
  } else {
    setSaveStatus("Synced with device");
    pollBlynk();
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollBlynk();
  pollTimer = setInterval(pollBlynk, POLL_INTERVAL_MS);
}

els.thresholdSlider.addEventListener("input", (e) => {
  const val = Number(e.target.value);
  isThresholdDirty = true;
  updateThresholdVisual(val);
  setSaveStatus("Unsaved change. Click Update threshold.", "dirty");

  if (demoMode) {
    demoState.threshold = val;
    renderDemoTick(false);
  }
});

els.applyThresholdBtn.addEventListener("click", () => {
  updateThresholdOnDevice(Number(els.thresholdSlider.value));
});

els.demoToggle.addEventListener("click", () => {
  setDemoMode(!demoMode);
});

els.settingsBtn.addEventListener("click", () => {
  els.serverInput.value = config.server;
  els.tokenInput.value = config.token;
  els.settingsModal.showModal();
});

els.closeSettingsBtn.addEventListener("click", () => {
  els.settingsModal.close();
});

els.settingsForm.addEventListener("submit", (e) => {
  e.preventDefault();
  config.server = normalizeServerUrl(els.serverInput.value);
  config.token = els.tokenInput.value.trim();

  localStorage.setItem(STORAGE_KEYS.server, config.server);
  localStorage.setItem(STORAGE_KEYS.token, config.token);

  els.settingsModal.close();
  if (demoMode) {
    setDemoMode(false);
  }
  pollBlynk();
});

els.clearTokenBtn.addEventListener("click", () => {
  config.token = "";
  localStorage.removeItem(STORAGE_KEYS.token);
  els.tokenInput.value = "";
  setStatus("offline", "Not configured");
  els.settingsModal.close();
});

startPolling();
