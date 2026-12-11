import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

function safeInlineScript(code) {
  return String(code || "").replace(/<\/script>/gi, "<\\/script>");
}

function safeInlineStyle(css) {
  return String(css || "").replace(/<\/style>/gi, "<\\/style>");
}

function renderHtmlShell({ css, js, includeSidecarPreload }) {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Conversation Branch Tree</title>
  ${includeSidecarPreload ? '<script src="/preload.js"></script>' : ""}
  <style>
${safeInlineStyle(css)}
  </style>
</head>
<body>
  <div id="root" class="shell">
    <div class="empty-state">Loading Conversation Branch Tree…</div>
  </div>
  <script>
${safeInlineScript(js)}
  </script>
</body>
</html>
`;
}

async function build() {
  const entry = path.join(rootDir, "ui", "app.js");
  const cssPath = path.join(rootDir, "ui", "styles.css");
  const distDir = path.join(rootDir, "dist");

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    target: ["es2022"],
    minify: true,
    write: false,
    platform: "browser",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
  });

  const bundledJs = result.outputFiles[0].text;
  const css = fs.readFileSync(cssPath, "utf8");
  fs.mkdirSync(distDir, { recursive: true });

  const sidecarHtml = renderHtmlShell({ css, js: bundledJs, includeSidecarPreload: true });
  const sidecarOut = path.join(distDir, "sidecar.html");
  fs.writeFileSync(sidecarOut, sidecarHtml, "utf8");

  const mcpHtml = renderHtmlShell({ css, js: bundledJs, includeSidecarPreload: false });
  const mcpOut = path.join(distDir, "app.html");
  fs.writeFileSync(mcpOut, mcpHtml, "utf8");

  const skb = (Buffer.byteLength(sidecarHtml, "utf8") / 1024).toFixed(1);
  console.log(`Built ${sidecarOut} (${skb} KB) and ${mcpOut}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
