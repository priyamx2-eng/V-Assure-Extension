chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== 'BADGE') return;
  const text = msg.count > 0 ? String(msg.count) : '';
  const color = msg.recording ? '#22d3ee' : '#64748b';
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
});

// Robust keep-alive mechanism for MV3 Service Worker & Backend
const KEEP_ALIVE_INTERVAL = 20000;
const DEFAULT_BACKEND = 'http://172.27.222.7:8000';
const BACKEND_URL_STORAGE_KEY = 'backendUrl';
let keepAliveIntervalId;

function pingBackend() {
  chrome.storage.local.get([BACKEND_URL_STORAGE_KEY], (result) => {
    let url = result[BACKEND_URL_STORAGE_KEY] || DEFAULT_BACKEND;
    // Ping the backend's /health endpoint silently
    fetch(`${url}/health`).catch(() => {});
  });
}

function keepAlive() {
  if (keepAliveIntervalId) clearInterval(keepAliveIntervalId);
  keepAliveIntervalId = setInterval(() => {
    // Calling a Chrome API keeps the service worker alive
    if (chrome.runtime) {
      chrome.runtime.getPlatformInfo();
    }
    // Keep the backend connected/awake
    pingBackend();
  }, KEEP_ALIVE_INTERVAL);
}

chrome.runtime.onStartup.addListener(keepAlive);
chrome.runtime.onInstalled.addListener(keepAlive);
keepAlive();
