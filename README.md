# Figma Capture Toolkit

Capture any browser page into Figma with a single hotkey. Works with Claude Code's Figma MCP integration to automate the full pipeline: captureId provisioning, page capture, and completion polling.

```
[Chrome Extension]  Ctrl+Shift+F
    -> localhost:9999/next-capture-id (consume captureId)
    -> Figma capture.js inject -> captureForDesign()
    -> DOM sent directly to Figma MCP endpoint
    -> overlay metadata sent to server

[Claude Code session]
    -> /figma-capture (provision captureIds)
    -> /figma-poll (confirm capture completion)
```

## Prerequisites

- **Node.js** (v16+)
- **Claude Code** with Figma MCP server connected (`claude mcp list` should show `figma`)
- **Chrome/Edge** browser

## Setup

### 1. Clone and start the server

```bash
git clone <this-repo>
cd figma-capture-toolkit
npm start
# or: node server.js
```

Health check: `http://localhost:9999/status`

### 2. Install Claude Code slash commands

```bash
npm run install-commands
# or: node install.js
```

This copies `/figma-capture` and `/figma-poll` to `~/.claude/commands/` (global).

Alternatively, copy `.claude/commands/` into any project's `.claude/commands/` for project-scoped commands.

### 3. Install Chrome extension

1. Go to `chrome://extensions` -> Enable **Developer mode**
2. Click **Load unpacked** -> select the `extension/` folder
3. Verify hotkey at `chrome://extensions/shortcuts` (default: Ctrl+Shift+F)

### 4. (Optional) Bookmarklet fallback

For sites where CSP blocks capture.js injection:

1. Copy the `javascript:...` code from `bookmarklet.js`
2. Create a new bookmark -> paste as URL
3. Click the bookmark on the target page -> click "Send to Figma"

## Usage

### Prepare captures (in Claude Code)

```
/figma-capture https://figma.com/design/YOUR_FILE_KEY/FileName
```

Or with a custom count:

```
/figma-capture 10 https://figma.com/design/YOUR_FILE_KEY/FileName
```

Claude will:
1. Call `generate_figma_design({ fileKey })` N times to get captureIds
2. Register them with the local server
3. Report readiness

### Capture pages (in browser)

Press **Ctrl+Shift+F** on each page you want to capture.

- Badge `...` = capturing
- Badge `OK` = sent successfully
- Badge `!` = no captureId left (run `/figma-capture` again)
- Badge `X` = error

### Confirm completion (in Claude Code)

```
/figma-poll
```

Claude will poll each captureId and report which pages were successfully created in Figma.

## Server API

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/status` | GET | Health check + queue stats |
| `/add-capture-ids` | POST | Register captureId batch (`{ ids: [...] }`) |
| `/next-capture-id` | GET | Consume one captureId |
| `/capture-ids-count` | GET | Remaining captureId count |
| `/capture-metadata` | POST | Submit capture metadata |
| `/metadata` | GET | Query all metadata |
| `/metadata/clear` | POST | Clear metadata |

## Configuration

| Env Variable | Default | Description |
|-------------|---------|-------------|
| `FIGMA_CAPTURE_PORT` | `9999` | Server port |

## How it works

1. **captureId provisioning**: Claude calls Figma's `generate_figma_design` MCP tool, which returns a captureId — a one-time token that authorizes a DOM capture submission.

2. **Queue server**: The Node.js server holds captureIds in memory with a 25-minute TTL. The Chrome extension consumes them one at a time via `/next-capture-id`.

3. **DOM capture**: The Chrome extension injects Figma's `capture.js` into the target page and calls `captureForDesign()`, which serializes the DOM and sends it directly to Figma's MCP endpoint.

4. **Metadata tracking**: After each capture, the extension sends page URL, title, viewport info, and overlay detection data (modals, drawers, dropdowns) to the server. Claude reads this via `/metadata` to match captures with design specs.

5. **Completion polling**: Claude calls `generate_figma_design({ captureId })` to check whether Figma has finished processing each capture.

## License

MIT
