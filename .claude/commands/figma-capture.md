# Figma Capture Preparation

Start the full pipeline for capturing browser pages into Figma.

Argument parsing rules:
- No arguments -> 5 captureIds, ask user for fileKey
- Number only -> issue that many captureIds, ask user for fileKey
- Figma URL -> extract fileKey from URL, 5 captureIds
- Number + Figma URL (any order) -> apply both
- fileKey string only -> use that key, 5 captureIds

Figma URL fileKey extraction:
`https://figma.com/design/:fileKey/:fileName` -> extract the fileKey part.

## Execution Steps

### Step 1: Check and start server

Send GET /status to localhost:9999 to check if the server is running.

- If response received -> server is running. Report remaining captureId count.
- If connection fails -> search for `server.js` (or `figma-capture-server.js`) in the current working directory, then in common locations (parent directories, `figma-capture-toolkit` folders).
  - If found -> run `node <path>/server.js` in **background**. Wait 2 seconds then re-check /status.
  - If not found -> ask user for the server file path.

### Step 2: Check remaining captureIds

GET http://localhost:9999/capture-ids-count to check remaining captureId count.

- If 1 or more remain -> "N remaining. Issue more?" Ask user. If declined, skip to Step 4.
- If 0 -> proceed to Step 3.

### Step 3: Issue and register captureIds

1. Call `mcp__figma__generate_figma_design({ fileKey })` the requested number of times **in parallel**.
2. Extract captureId from each response.
3. Register the captureId array via POST http://localhost:9999/add-capture-ids.
   Request body: `{ "ids": [{ "id": "...", "endpoint": "https://mcp.figma.com/mcp/capture/{id}/submit", "fileKey": "<fileKey>" }, ...] }`
4. Confirm registration result.

### Step 4: User instructions

Show the user:

```
Figma Capture Ready!

Server: localhost:9999 running
captureIds: N registered (valid 25 min)
Figma file: <fileKey>

Usage:
1. Press Ctrl+Shift+F on the page to capture
2. Badge shows checkmark on success
3. After first successful capture, use the browser toolbar for more (captureId is automatic)
4. Confirm completion: /figma-poll

Note: Run /figma-capture again when captureIds are exhausted
```

$ARGUMENTS
