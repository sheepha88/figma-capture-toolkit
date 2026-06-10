# Figma Capture Completion Check (Polling)

Check whether browser captures have been reflected in Figma.

Argument parsing rules:
- No arguments -> automatically fetch captureId and fileKey from server metadata
- captureId passed directly -> poll only that ID
- Figma URL -> extract fileKey from URL

## Execution Steps

### Step 1: Query metadata from server

GET http://localhost:9999/metadata to fetch captured metadata list.

- Server connection failure -> "Server is not running. Run /figma-capture first."
- No metadata -> "No pages captured yet. Use Ctrl+Shift+F to capture."
- Metadata exists -> proceed to Step 2 for each captureId.

### Step 2: Poll per captureId

If metadata has no fileKey, ask the user for a Figma file URL or fileKey.

For each metadata captureId:

1. Call `mcp__figma__generate_figma_design({ fileKey, captureId })`
2. Check response status:
   - `completed` -> "captureId capture complete!"
   - `pending` or `processing` -> wait 5 seconds and retry (max 10 times)
   - Failed/expired -> "captureId capture failed"

### Step 3: Summary

After all polling is complete, summarize results in a table:

| Page | Status |
|------|--------|
| ... | OK/FAIL |

If any captures succeeded, provide the Figma file link:
`https://www.figma.com/design/<fileKey>`

### Step 4: Clean up metadata

If all captures are completed/failed, clear metadata via POST http://localhost:9999/metadata/clear.

$ARGUMENTS
