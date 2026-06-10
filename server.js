// figma-capture-server.js — captureId queue management server
//
// Flow:
//   1. Claude calls generate_figma_design({ fileKey }) -> gets captureId
//   2. Claude registers via POST /add-capture-ids
//   3. Chrome extension (or bookmarklet) consumes via GET /next-capture-id
//   4. Browser runs capture.js -> captureForDesign() -> sends directly to Figma
//   5. Extension sends overlay/route metadata via POST /capture-metadata
//   6. Claude polls via generate_figma_design({ captureId }) to confirm completion

const http = require("http");

const PORT = process.env.FIGMA_CAPTURE_PORT || 9999;
const CAPTURE_ID_TTL_MS = 25 * 60 * 1000;

// --- captureId queue (in-memory) ---
let captureIdQueue = [];
// --- capture metadata store ---
let captureMetadata = [];

// URL -> route (replace instance IDs with :id)
function toRoute(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.pathname
      .split("/")
      .map((seg) => {
        if (/^\d+$/.test(seg)) return ":id";
        if (
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            seg
          )
        )
          return ":id";
        return seg;
      })
      .join("/");
  } catch {
    return rawUrl;
  }
}

// route + overlay -> matchKey
function toMatchKey(route, overlay) {
  if (overlay && overlay.type) {
    const name = (overlay.name || "").trim();
    return name ? `${route}#${overlay.type}:${name}` : `${route}#${overlay.type}`;
  }
  return route;
}

// Return next non-expired captureId (one-time, shift)
function getNextValidCaptureId() {
  const now = Date.now();
  while (captureIdQueue.length > 0) {
    const item = captureIdQueue[0];
    if (now - item.addedAt < CAPTURE_ID_TTL_MS) return captureIdQueue.shift();
    console.log(`[CaptureID] expired, skipping: ${item.id}`);
    captureIdQueue.shift();
  }
  return null;
}

// Periodic TTL cleanup
setInterval(() => {
  const now = Date.now();
  const before = captureIdQueue.length;
  captureIdQueue = captureIdQueue.filter(
    (item) => now - item.addedAt < CAPTURE_ID_TTL_MS
  );
  const removed = before - captureIdQueue.length;
  if (removed > 0)
    console.log(`[CaptureID] cleaned ${removed} expired (remaining: ${captureIdQueue.length})`);
}, 60 * 1000);

// --- CORS ---
function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(e);
      }
    });
  });
}

// --- HTTP Server ---
const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // Health check
  if (req.method === "GET" && req.url === "/status") {
    const now = Date.now();
    const validCount = captureIdQueue.filter(
      (item) => now - item.addedAt < CAPTURE_ID_TTL_MS
    ).length;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "running",
        captureIdsQueued: validCount,
        metadataCount: captureMetadata.length,
      })
    );
    return;
  }

  // Claude registers captureId batch
  if (req.method === "POST" && req.url === "/add-capture-ids") {
    try {
      const { ids } = await parseBody(req);
      const list = Array.isArray(ids) ? ids : [ids];
      const now = Date.now();
      captureIdQueue.push(
        ...list.map((item) => {
          if (typeof item === "string") return { id: item, addedAt: now };
          return { id: item.id, endpoint: item.endpoint, fileKey: item.fileKey, addedAt: now };
        })
      );
      console.log(
        `[CaptureID] registered ${list.length} (total ${captureIdQueue.length}, valid 25min)`
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, queued: captureIdQueue.length }));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // Extension/bookmarklet consumes a captureId (one-time)
  if (req.method === "GET" && req.url === "/next-capture-id") {
    const item = getNextValidCaptureId();
    if (item) {
      const remainingMins = Math.floor(
        (CAPTURE_ID_TTL_MS - (Date.now() - item.addedAt)) / 60000
      );
      console.log(
        `[CaptureID] dispatched: ${item.id} (~${remainingMins}min left, remaining: ${captureIdQueue.length})`
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          captureId: item.id,
          endpoint:
            item.endpoint ||
            `https://mcp.figma.com/mcp/capture/${item.id}/submit`,
          remaining: captureIdQueue.length,
        })
      );
    } else {
      console.log("[CaptureID] none available");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ captureId: null, remaining: 0 }));
    }
    return;
  }

  // Remaining captureId count
  if (req.method === "GET" && req.url === "/capture-ids-count") {
    const now = Date.now();
    const valid = captureIdQueue.filter(
      (item) => now - item.addedAt < CAPTURE_ID_TTL_MS
    ).length;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ count: valid }));
    return;
  }

  // Extension sends capture metadata
  if (req.method === "POST" && req.url === "/capture-metadata") {
    try {
      const data = await parseBody(req);
      const route = toRoute(data.url || "");
      const matchKey = toMatchKey(route, data.overlay);
      const entry = {
        captureId: data.captureId,
        url: data.url,
        pageTitle: data.pageTitle,
        route,
        matchKey,
        overlay: data.overlay || null,
        viewport: data.viewport || null,
        capturedAt: new Date().toISOString(),
      };
      captureMetadata.push(entry);
      console.log(`[Metadata] ${entry.matchKey} (captureId: ${entry.captureId})`);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, matchKey, route }));
    } catch (e) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // Metadata query (for Claude)
  if (req.method === "GET" && req.url === "/metadata") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ metadata: captureMetadata }));
    return;
  }

  // Clear metadata
  if (req.method === "POST" && req.url === "/metadata/clear") {
    const count = captureMetadata.length;
    captureMetadata = [];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: true, cleared: count }));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(PORT, () => {
  console.log("========================================");
  console.log("  Figma Capture Server");
  console.log(`  http://localhost:${PORT}`);
  console.log("");
  console.log("  Endpoints:");
  console.log("  POST /add-capture-ids  — register captureIds");
  console.log("  GET  /next-capture-id  — consume one captureId");
  console.log("  POST /capture-metadata — submit capture metadata");
  console.log("  GET  /metadata         — query metadata");
  console.log("  GET  /status           — health check");
  console.log("========================================");
});
