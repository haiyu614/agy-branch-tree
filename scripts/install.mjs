import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

const targetDir = path.join(
  os.homedir(),
  ".gemini",
  "config",
  "plugins",
  "conversation-branch-tree"
);

const EXCLUDE = new Set([".git", "node_modules", ".DS_Store", "Thumbs.db"]);

function copyRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (EXCLUDE.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

if (path.resolve(repoRoot) === path.resolve(targetDir)) {
  console.log(`Already running inside installed plugin directory: ${targetDir}`);
  process.exit(0);
}

copyRecursive(repoRoot, targetDir);
console.log(`Installed conversation-branch-tree plugin to ${targetDir}`);
console.log("Antigravity will automatically discover and start the Branch Tree sidecar.");
