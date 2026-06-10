// background.js — service worker (MV3) — Hybrid Mode
//
// Hotkey (Cmd/Ctrl+Shift+F) -> consume captureId from queue -> inject capture.js -> send to Figma
// + send overlay detection metadata to server

const SERVER = "http://localhost:9999";
const CAPTURE_JS_URL = "https://mcp.figma.com/mcp/html-to-design/capture.js";

function collectPageMetadata() {
  function detectOverlay() {
    const isVisible = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const selectors = [
      '[role="dialog"]', '[aria-modal="true"]', '[role="menu"]', '[role="listbox"]',
      '.MuiDialog-root', '.MuiDrawer-root', '.MuiMenu-root', '.MuiPopover-root',
      '.ant-modal-root', '.ant-drawer-open',
      '.ant-dropdown:not(.ant-dropdown-hidden)', '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
      '[data-radix-popper-content-wrapper]', '[data-state="open"][role="dialog"]',
    ];
    let candidates = [];
    for (const sel of selectors) {
      try { document.querySelectorAll(sel).forEach((el) => { if (isVisible(el)) candidates.push(el); }); } catch (e) {}
    }
    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      const za = parseInt(getComputedStyle(a).zIndex) || 0;
      const zb = parseInt(getComputedStyle(b).zIndex) || 0;
      if (za !== zb) return zb - za;
      return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? 1 : -1;
    });
    const el = candidates[0];
    const cls = (el.className && el.className.toString) ? el.className.toString() : "";
    const role = el.getAttribute("role") || "";

    let type = "overlay";
    if (/Drawer|drawer/.test(cls)) type = "drawer";
    else if (/Dialog|Modal|modal|dialog/.test(cls) || el.getAttribute("aria-modal") === "true" || role === "dialog") type = "dialog";
    else if (/Menu|menu/.test(cls) || role === "menu") type = "menu";
    else if (/dropdown|select-dropdown|Popover|popover|listbox/.test(cls) || role === "listbox") type = "dropdown";

    const byId = (id) => { const t = id && document.getElementById(id); return t ? t.textContent : ""; };
    const titleEl = el.querySelector('.MuiDialogTitle-root, .ant-modal-title, .ant-drawer-title, [role="heading"], h1, h2, h3');
    let name =
      (el.getAttribute("aria-label") || "").trim() ||
      (byId(el.getAttribute("aria-labelledby")) || "").trim() ||
      (titleEl ? titleEl.textContent : "") || "";
    name = name.trim().replace(/\s+/g, " ").slice(0, 60);

    return { type, name };
  }

  return {
    url: location.href,
    pageTitle: document.title,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    overlay: detectOverlay(),
  };
}

function flashBadge(text, title, color) {
  chrome.action.setBadgeBackgroundColor({ color: color || "#18A0FB" });
  chrome.action.setBadgeText({ text });
  if (title) chrome.action.setTitle({ title });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
}

async function captureActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || /^(chrome|edge|about|chrome-extension):/.test(tab.url || "")) {
    flashBadge("X", "Cannot capture this page", "#E5484D");
    return;
  }

  let captureData;
  try {
    const resp = await fetch(`${SERVER}/next-capture-id`);
    captureData = await resp.json();
  } catch (e) {
    flashBadge("X", "Server connection failed (port 9999)", "#E5484D");
    return;
  }

  if (!captureData.captureId) {
    flashBadge("!", "No captureId — ask Claude to prepare", "#F5A623");
    return;
  }

  const { captureId, endpoint } = captureData;
  flashBadge("...", "Capturing...", "#18A0FB");

  let metadata;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectPageMetadata,
    });
    metadata = injection.result;
  } catch (e) {
    metadata = { url: tab.url, pageTitle: tab.title, overlay: null, viewport: null };
  }

  let captureScriptCode;
  try {
    const resp = await fetch(CAPTURE_JS_URL);
    captureScriptCode = await resp.text();
  } catch (e) {
    flashBadge("X", "Failed to download capture.js", "#E5484D");
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: (code) => {
        if (!window.__figmaCaptureInjected) {
          const s = document.createElement("script");
          s.textContent = code;
          document.head.appendChild(s);
          window.__figmaCaptureInjected = true;
        }
      },
      args: [captureScriptCode],
    });
  } catch (e) {
    flashBadge("X", "capture.js injection failed: " + e.message, "#E5484D");
    return;
  }

  try {
    const [captureResult] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: async (cid, ep) => {
        const deadline = Date.now() + 5000;
        while ((!window.figma || !window.figma.captureForDesign) && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!window.figma || !window.figma.captureForDesign) {
          return { success: false, error: "captureForDesign not available" };
        }
        try {
          await window.figma.captureForDesign({ captureId: cid, endpoint: ep, selector: "body" });
          return { success: true };
        } catch (e) {
          return { success: false, error: e.message || String(e) };
        }
      },
      args: [captureId, endpoint],
    });

    const result = captureResult.result;
    if (result && result.success) {
      try {
        await fetch(`${SERVER}/capture-metadata`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ captureId, ...metadata }),
        });
      } catch (e) {}

      const sub = metadata.overlay
        ? `${metadata.overlay.type}:${metadata.overlay.name || "?"}`
        : "page";
      flashBadge("OK", `Sent: ${sub}`, "#30A46C");
    } else {
      flashBadge("X", "Capture failed: " + (result ? result.error : "unknown"), "#E5484D");
    }
  } catch (e) {
    flashBadge("X", "Capture failed: " + (e.message || e), "#E5484D");
  }
}

chrome.action.onClicked.addListener(captureActiveTab);
chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === "capture-page") captureActiveTab();
});
