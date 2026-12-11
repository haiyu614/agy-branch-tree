import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTranscriptContent,
  buildBranchHandoffPrompt,
} from "../lib/transcript-parser.mjs";
import {
  mergeConversationSources,
  buildBranchForest,
  wouldCreateCycle,
  compareBranches,
  exportBranchTree,
} from "../lib/lineage-engine.mjs";
import { computeTreeLayout } from "../ui/tree-layout.js";

function makeTranscriptLines(turns) {
  const lines = [];
  let step = 0;
  for (const t of turns) {
    lines.push(
      JSON.stringify({
        step_index: step++,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: t.at,
        content: `<USER_REQUEST>\n${t.user}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA>`,
      })
    );
    lines.push(
      JSON.stringify({
        step_index: step++,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: t.at,
        model: t.model || "gemini-4-neon",
        input_tokens: 1000,
        output_tokens: 250,
        cache_read_tokens: 400,
        content: t.assistant || "Done.",
        tool_calls: t.tools ? t.tools.map((name) => ({ name, args: {} })) : [],
      })
    );
  }
  return lines.join("\n");
}

test("transcript parser extracts clean USER_REQUEST turns and token totals", () => {
  const raw = makeTranscriptLines([
    {
      at: "2026-12-10T10:00:00Z",
      user: "Design a branch tree plugin for Antigravity",
      assistant: "Here is the modular architecture.",
      tools: ["read_file", "write_file"],
    },
    {
      at: "2026-12-10T10:05:00Z",
      user: "Add side-by-side comparison",
      assistant: "Added LCA diff view.",
    },
  ]);

  const parsed = parseTranscriptContent("conv-1", raw);
  assert.equal(parsed.totalTurns, 2);
  assert.equal(parsed.isSubagent, false);
  assert.equal(parsed.turns[0].userText, "Design a branch tree plugin for Antigravity");
  assert.equal(parsed.turns[0].assistantText, "Here is the modular architecture.");
  assert.equal(parsed.totalToolCalls, 2);
  assert.equal(parsed.totalInputTokens, 2000);
  assert.equal(parsed.totalOutputTokens, 500);
  assert.equal(parsed.primaryModel, "gemini-4-neon");
});

test("multi-level native fork tree is reconstructed accurately with exact fork turns", () => {
  // Root A: T1, T2, T3, T4
  // Fork B (from A @T2): T1, T2, T3_b
  // Fork D (from A @T2, created later than B): T1, T2, T3_d
  // Fork C (from B @T3_b): T1, T2, T3_b, T4_c
  const t1 = { at: "2026-12-10T01:00:00Z", user: "Let us design a distributed cache service" };
  const t2 = { at: "2026-12-10T01:05:00Z", user: "Compare Redis Cluster vs consistent hashing in Go" };
  const t3a = { at: "2026-12-10T01:10:00Z", user: "Proceed with Redis Cluster deployment notes" };
  const t3b = { at: "2026-12-10T01:20:00Z", user: "Branch B: explore pure Go consistent hashing ring" };
  const t3d = { at: "2026-12-10T01:30:00Z", user: "Branch D: evaluate DragonflyDB drop-in replacement" };
  const t4c = { at: "2026-12-10T01:40:00Z", user: "Branch C: add Raft metadata consensus on top of ring" };

  const transcripts = new Map([
    ["root-A", parseTranscriptContent("root-A", makeTranscriptLines([t1, t2, t3a]))],
    ["fork-B", parseTranscriptContent("fork-B", makeTranscriptLines([t1, t2, t3b]))],
    ["fork-D", parseTranscriptContent("fork-D", makeTranscriptLines([t1, t2, t3d]))],
    ["fork-C", parseTranscriptContent("fork-C", makeTranscriptLines([t1, t2, t3b, t4c]))],
  ]);

  const apiConversations = [
    { id: "root-A", metadata: { createTime: "2026-12-10T01:00:00Z" }, annotations: { title: "Cache Root" } },
    { id: "fork-B", metadata: { createTime: "2026-12-10T01:15:00Z" }, annotations: { title: "Go Ring Branch" } },
    { id: "fork-D", metadata: { createTime: "2026-12-10T01:25:00Z" }, annotations: { title: "Dragonfly Branch" } },
    { id: "fork-C", metadata: { createTime: "2026-12-10T01:35:00Z" }, annotations: { title: "Raft Ring Sub-Branch" } },
  ];

  const merged = mergeConversationSources({ apiConversations, transcripts });
  const forest = buildBranchForest(merged, {});

  assert.equal(forest.stats.totalTrees, 1);
  assert.equal(forest.stats.branchedTreeCount, 1);
  assert.equal(forest.stats.totalBranchEdges, 3);

  assert.equal(forest.nodes["root-A"].parentId, null);
  assert.equal(forest.nodes["fork-B"].parentId, "root-A");
  assert.equal(forest.nodes["fork-B"].forkTurnIndex, 2);
  assert.equal(forest.nodes["fork-B"].origin, "transcript_fork");

  assert.equal(forest.nodes["fork-D"].parentId, "root-A");
  assert.equal(forest.nodes["fork-D"].forkTurnIndex, 2);

  // Fork C shares 3 turns with B vs 2 turns with A -> attaches to B!
  assert.equal(forest.nodes["fork-C"].parentId, "fork-B");
  assert.equal(forest.nodes["fork-C"].forkTurnIndex, 3);
  assert.equal(forest.nodes["fork-C"].depth, 2);

  // Sibling order under root-A: B before D (same fork turn, B created earlier)
  assert.deepEqual(forest.nodes["root-A"].childIds, ["fork-B", "fork-D"]);

  // Compare C vs D: LCA is root-A, diverge after Turn 2
  const cmp = compareBranches(
    forest,
    "fork-C",
    "fork-D",
    transcripts.get("fork-C"),
    transcripts.get("fork-D")
  );
  assert.equal(cmp.ok, true);
  assert.equal(cmp.lcaId, "root-A");
  assert.equal(cmp.divergeAfterTurn, 2);
  assert.equal(cmp.branchA.divergingTurns.length, 2);
  assert.equal(cmp.branchB.divergingTurns.length, 1);

  // Export checks
  const md = exportBranchTree(forest, "root-A", "markdown");
  assert.match(md, /\[Cache Root\]\(conversation:\/\/root-A\)/);
  assert.match(md, /from Turn 2/);
  assert.match(md, /from Turn 3/);

  const mmd = exportBranchTree(forest, "root-A", "mermaid");
  assert.match(mmd, /^flowchart LR/);
  assert.match(mmd, /\|"Turn 3"\|/);

  // Layout checks
  const layoutH = computeTreeLayout(forest.nodes, ["root-A"], { orientation: "horizontal" });
  assert.equal(layoutH.nodes.length, 4);
  assert.equal(layoutH.edges.length, 3);
  assert.ok(layoutH.posById.get("fork-C").x > layoutH.posById.get("fork-B").x);

  const layoutV = computeTreeLayout(forest.nodes, ["root-A"], { orientation: "vertical" });
  assert.ok(layoutV.posById.get("fork-C").y > layoutV.posById.get("fork-B").y);
});

test("short identical greeting at different timestamps does not create false-positive fork", () => {
  const transcripts = new Map([
    ["c1", parseTranscriptContent("c1", makeTranscriptLines([{ at: "2026-12-01T10:00:00Z", user: "你好" }]))],
    ["c2", parseTranscriptContent("c2", makeTranscriptLines([{ at: "2026-12-05T14:00:00Z", user: "你好" }]))],
  ]);
  const merged = mergeConversationSources({ transcripts });
  const forest = buildBranchForest(merged, {});
  assert.equal(forest.stats.totalTrees, 2);
  assert.equal(forest.stats.totalBranchEdges, 0);
});

test("handoff marker and manual overrides work cleanly and cycles are prevented", () => {
  const parentParsed = parseTranscriptContent(
    "p1",
    makeTranscriptLines([
      { at: "2026-12-10T01:00:00Z", user: "Build an auth gateway", assistant: "Outline complete." },
    ])
  );
  const handoff = buildBranchHandoffPrompt(parentParsed, {
    parentId: "p1",
    parentTitle: "Auth Gateway",
    forkTurnIndex: 1,
    branchTitle: "PKCE Variant",
    newPrompt: "Use PKCE instead.",
    contextMode: "summary",
  });
  const childParsed = parseTranscriptContent(
    "c1",
    makeTranscriptLines([{ at: "2026-12-10T02:00:00Z", user: handoff }])
  );

  const merged = mergeConversationSources({
    transcripts: new Map([
      ["p1", parentParsed],
      ["c1", childParsed],
    ]),
  });
  const forest = buildBranchForest(merged, {});
  assert.equal(forest.nodes["c1"].parentId, "p1");
  assert.equal(forest.nodes["c1"].origin, "plugin_branch");
  assert.equal(forest.nodes["c1"].forkTurnIndex, 1);

  // Cycle check
  const lookup = new Map([
    ["p1", null],
    ["c1", "p1"],
  ]);
  assert.equal(wouldCreateCycle(lookup, "p1", "c1"), true);
  assert.equal(wouldCreateCycle(lookup, "p1", "p1"), true);
  assert.equal(wouldCreateCycle(lookup, "c1", "p1"), false);

  // Detached override promotes c1 back to root
  const detachedForest = buildBranchForest(merged, {
    edges: { c1: { detached: true } },
  });
  assert.equal(detachedForest.nodes["c1"].parentId, null);
  assert.equal(detachedForest.nodes["c1"].origin, "detached");
});
