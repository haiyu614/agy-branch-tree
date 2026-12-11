import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createBranchTreeServer,
  APP_RESOURCE_URI,
  APP_MIME_TYPE,
} from "../server.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pluginRoot = path.resolve(__dirname, "..");

function makeTempEnv() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "cbt-test-"));
  const dataDir = path.join(base, "data");
  const brainDir = path.join(base, "brain");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(brainDir, { recursive: true });
  return {
    base,
    dataDir,
    brainDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function writeSampleTranscript(brainDir, id, turns) {
  const dir = path.join(brainDir, id, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  let step = 0;
  const lines = [];
  for (const t of turns) {
    lines.push(
      JSON.stringify({
        step_index: step++,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: t.at,
        content: `<USER_REQUEST>\n${t.user}\n</USER_REQUEST>`,
      })
    );
    lines.push(
      JSON.stringify({
        step_index: step++,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: t.at,
        model: "gemini-4-neon",
        input_tokens: 500,
        output_tokens: 150,
        content: t.assistant || "Ack.",
      })
    );
  }
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), lines.join("\n"), "utf8");
}

test("MCP server handles initialize, tools/list, resources/read, and branch operations with mock ConversationService", async () => {
  const tmp = makeTempEnv();
  const created = [];

  // Mock local ConversationService HTTP server
  const mockLs = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : {};
      res.setHeader("Content-Type", "application/json");
      if (req.url.endsWith("/ListConversations")) {
        res.end(
          JSON.stringify({
            conversations: [
              {
                id: "conv-root",
                metadata: { createTime: "2026-12-10T08:00:00Z", projectId: "proj-1" },
                annotations: { title: "Main Architecture" },
                state: { summary: "Main summary", runState: "RUN_STATE_IDLE", updateTime: "2026-12-10T08:10:00Z" },
              },
              {
                id: "conv-fork",
                metadata: { createTime: "2026-12-10T08:20:00Z", projectId: "proj-1" },
                annotations: { title: "Alternative Spike" },
                state: { summary: "Alt summary", runState: "RUN_STATE_IDLE", updateTime: "2026-12-10T08:25:00Z" },
              },
              ...created,
            ],
          })
        );
        return;
      }
      if (req.url.endsWith("/CreateConversation")) {
        const newConv = {
          id: "conv-child-new",
          metadata: { createTime: "2026-12-10T09:00:00Z", projectId: parsed.projectId || "proj-1" },
          annotations: { title: parsed.title || "New Child" },
          state: { summary: "Created via API", runState: "RUN_STATE_RUNNING", updateTime: "2026-12-10T09:00:00Z" },
        };
        created.push(newConv);
        res.end(JSON.stringify({ conversation: newConv }));
        return;
      }
      if (req.url.endsWith("/UpdateConversation")) {
        res.end(
          JSON.stringify({
            id: parsed.conversationId,
            metadata: { createTime: "2026-12-10T08:00:00Z", projectId: "proj-1" },
            annotations: parsed.annotations || {},
            state: { runState: "RUN_STATE_IDLE" },
          })
        );
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });

  await new Promise((resolve) => mockLs.listen(0, "127.0.0.1", resolve));
  const { port } = mockLs.address();

  try {
    writeSampleTranscript(tmp.brainDir, "conv-root", [
      { at: "2026-12-10T08:00:00Z", user: "Design a tree visualization for Antigravity forks", assistant: "Sure, using SVG." },
      { at: "2026-12-10T08:05:00Z", user: "Add dark mode tokens", assistant: "Done." },
    ]);
    writeSampleTranscript(tmp.brainDir, "conv-fork", [
      { at: "2026-12-10T08:00:00Z", user: "Design a tree visualization for Antigravity forks", assistant: "Sure, using SVG." },
      { at: "2026-12-10T08:20:00Z", user: "Try Canvas 2D instead of SVG", assistant: "Comparing Canvas 2D." },
    ]);

    const server = createBranchTreeServer({
      dataDir: tmp.dataDir,
      brainDir: tmp.brainDir,
      env: {
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${port}`,
        ANTIGRAVITY_CSRF_TOKEN: "test-token",
      },
    });

    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    });
    assert.equal(init.result.protocolVersion, "2025-11-25");
    assert.ok(init.result.capabilities.resources);
    assert.ok(init.result.capabilities.tools);

    const listed = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const openTool = listed.result.tools.find((t) => t.name === "open_branch_tree");
    assert.equal(openTool._meta.ui.resourceUri, APP_RESOURCE_URI);

    const resRead = await server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: APP_RESOURCE_URI },
    });
    assert.equal(resRead.result.contents[0].mimeType, APP_MIME_TYPE);
    assert.ok(resRead.result.contents[0].text.includes("<!DOCTYPE html>"));

    // Open tree -> auto-detects conv-fork as child of conv-root at Turn 1
    const opened = await server.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "open_branch_tree", arguments: {} },
    });
    const forest = opened.result.structuredContent.forest;
    assert.equal(forest.nodes["conv-fork"].parentId, "conv-root");
    assert.equal(forest.nodes["conv-fork"].forkTurnIndex, 1);

    // Create child branch via ConversationService
    const branched = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "app_create_branch",
        arguments: {
          parentId: "conv-root",
          forkTurnIndex: 2,
          branchTitle: "WebGL Spike",
          prompt: "Explore WebGL rendering",
          contextMode: "summary",
          status: "experiment",
        },
      },
    });
    assert.equal(branched.result.structuredContent.ok, true);
    assert.equal(branched.result.structuredContent.childId, "conv-child-new");
    assert.equal(
      branched.result.structuredContent.forest.nodes["conv-child-new"].parentId,
      "conv-root"
    );
    assert.equal(
      branched.result.structuredContent.forest.nodes["conv-child-new"].forkTurnIndex,
      2
    );

    // Cycle rejection check
    const cyclic = await server.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "app_register_branch_edge",
        arguments: { childId: "conv-root", parentId: "conv-child-new" },
      },
    });
    assert.equal(cyclic.result.structuredContent.ok, false);
    assert.match(cyclic.result.structuredContent.error, /cycle/i);
  } finally {
    mockLs.close();
    tmp.cleanup();
  }
});

test("stdio server process responds cleanly over newline JSON-RPC and hook emits valid empty JSON", async () => {
  const tmp = makeTempEnv();
  try {
    // 1. Test real stdio MCP process
    const child = spawn(
      process.execPath,
      [path.join(pluginRoot, "server.mjs"), `--data-dir=${tmp.dataDir}`],
      { stdio: ["pipe", "pipe", "pipe"] }
    );

    const responses = [];
    await new Promise((resolve, reject) => {
      let buf = "";
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          responses.push(JSON.parse(line));
          if (responses.length === 2) {
            child.stdin.end();
            resolve();
          }
        }
      });
      child.on("error", reject);
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n"
      );
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list" }) + "\n"
      );
      setTimeout(() => reject(new Error("stdio timeout")), 5000);
    });

    assert.equal(responses[0].id, 1);
    assert.equal(responses[0].result.serverInfo.name, "conversation-branch-tree");
    assert.equal(responses[1].result.resources[0].uri, APP_RESOURCE_URI);

    // 2. Test real hook script
    const hookOut = await new Promise((resolve, reject) => {
      const h = spawn(process.execPath, [path.join(pluginRoot, "scripts", "branch-hook.mjs")], {
        env: { ...process.env, BRANCH_TREE_DATA_DIR: tmp.dataDir },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      h.stdout.on("data", (c) => (out += c.toString("utf8")));
      h.on("close", () => resolve(out.trim()));
      h.on("error", reject);
      h.stdin.end(
        JSON.stringify({
          hookEventName: "PreInvocation",
          invocationNum: 0,
          conversationId: "hook-test-conv-123",
          modelName: "gemini-4-neon",
          lastUserInput: "Test hook input",
        })
      );
    });

    assert.equal(hookOut, "{}");
    const activity = JSON.parse(
      fs.readFileSync(path.join(tmp.dataDir, "activity-cache.json"), "utf8")
    );
    assert.equal(activity.currentConversationId, "hook-test-conv-123");
  } finally {
    tmp.cleanup();
  }
});
