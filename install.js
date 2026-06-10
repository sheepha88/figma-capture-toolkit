const fs = require("fs");
const path = require("path");
const os = require("os");

const SOURCE_DIR = path.join(__dirname, ".claude", "commands");
const TARGET_DIR = path.join(os.homedir(), ".claude", "commands");

const FILES = ["figma-capture.md", "figma-poll.md"];

if (!fs.existsSync(TARGET_DIR)) {
  fs.mkdirSync(TARGET_DIR, { recursive: true });
}

for (const file of FILES) {
  const src = path.join(SOURCE_DIR, file);
  const dst = path.join(TARGET_DIR, file);
  if (fs.existsSync(dst)) {
    console.log(`[skip] ${file} already exists at ${dst}`);
  } else {
    fs.copyFileSync(src, dst);
    console.log(`[installed] ${file} -> ${dst}`);
  }
}

console.log("\nDone. Slash commands /figma-capture and /figma-poll are now available globally in Claude Code.");
