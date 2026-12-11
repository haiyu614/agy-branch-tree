import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createBranchTreeApi } from "../sidecars/branch-tree/main.mjs";

function makeTempEnv() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "cbt-sidecar-"));
  const dataDir = path.join(base, "data");
  const brainDir = path.join(base, "brain");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(brainDir, { recursive: true });
  return {
    dataDir,
    brainDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function writeTranscript(brainDir, id, turns) {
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
        input_tokens: 400,
        output_tokens: 120,
        content: t.assistant || "Done.",
      })
    );
  }
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), lines.join("\n"), "utf8");
}

test("sidecar API auto-creates child branches in 1 click without requiring user prompt (both summary & empty modes)", async () => {
  const tmp = makeTempEnv();
  const createdRequests = [];
  const createdConvs = [];
  let seq = 1;

  const mockLs = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : {};
      res.setHeader("Content-Type", "application/json");
      if (req.url.endsWith("/ListConversations")) {
        res.end(
          JSON.stringify({
            conversations: [
              {
                id: "parent-root",
                metadata: { createTime: "2026-12-10T08:00:00Z", projectId: "proj-abc" },
                annotations: { title: "Auth Redesign" },
                state: { summary: "Auth summary", runState: "RUN_STATE_IDLE", updateTime: "2026-12-10T08:10:00Z" },
              },
              ...createdConvs,
            ],
          })
        );
        return;
      }
      if (req.url.endsWith("/CreateConversation")) {
        createdRequests.push(parsed);
        const conv = {
          id: `child-auto-${seq++}`,
          metadata: { createTime: new Date().toISOString(), projectId: parsed.projectId || "proj-abc" },
          annotations: { title: parsed.title || "Child" },
          state: { summary: "", runState: "RUN_STATE_IDLE", updateTime: new Date().toISOString() },
        };
        createdConvs.push(conv);
        res.end(JSON.stringify({ conversation: conv }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });

  await new Promise((resolve) => mockLs.listen(0, "127.0.0.1", resolve));
  const { port } = mockLs.address();

  try {
    writeTranscript(tmp.brainDir, "parent-root", [
      { at: "2026-12-10T08:00:00Z", user: "Outline auth options", assistant: "Option A vs Option B" },
      { at: "2026-12-10T08:05:00Z", user: "Deep dive into PKCE", assistant: "PKCE flow detailed." },
    ]);

    const handlers = createBranchTreeApi({
      dataDir: tmp.dataDir,
      brainDir: tmp.brainDir,
      env: {
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${port}`,
        ANTIGRAVITY_CSRF_TOKEN: "live-csrf",
      },
    });

    // Verify sidecar HTML bundle loads and includes /preload.js
    const html = handlers.getHtml();
    assert.ok(html.includes('<script src="/preload.js"></script>'));

    // 1. 1-click instant branch with ZERO user prompt (auto-inherits Turn 1..2 summary)
    const first = await handlers.createBranch({ parentId: "parent-root", forkTurnIndex: 2 });
    assert.equal(first.ok, true);
    assert.equal(first.childId, "child-auto-1");
    assert.equal(first.branchTitle, "Auth Redesign · 分支 @T2");
    assert.equal(first.forest.nodes["child-auto-1"].parentId, "parent-root");
    assert.equal(first.forest.nodes["child-auto-1"].forkTurnIndex, 2);
    assert.equal(createdRequests[0].projectId, "proj-abc");
    assert.ok(createdRequests[0].prompt[0].text.includes("PKCE"));

    // 2. Second sibling branch at same turn auto-numbers #2 and supports empty 0-token idle mode
    const second = await handlers.createBranch({
      parentId: "parent-root",
      forkTurnIndex: 2,
      contextMode: "empty",
    });
    assert.equal(second.ok, true);
    assert.equal(second.childId, "child-auto-2");
    assert.equal(second.branchTitle, "Auth Redesign · 分支 @T2 #2");
    assert.equal(createdRequests[1].prompt, undefined);
    assert.deepEqual(second.forest.nodes["parent-root"].childIds, [
      "child-auto-1",
      "child-auto-2",
    ]);
  } finally {
    mockLs.close();
    tmp.cleanup();
  }
});
