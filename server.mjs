import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BranchStore, VALID_STATUSES } from "./lib/store.mjs";
import { ConversationApiClient } from "./lib/conversation-api.mjs";
import {
  TranscriptScanner,
  buildBranchHandoffPrompt,
} from "./lib/transcript-parser.mjs";
import {
  mergeConversationSources,
  buildBranchForest,
  wouldCreateCycle,
  compareBranches,
  exportBranchTree,
} from "./lib/lineage-engine.mjs";
import {
  negotiateProtocolVersion,
  startStdioTransport,
} from "./lib/mcp-protocol.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APP_RESOURCE_URI = "ui://conversation-branch-tree/app.html";
export const APP_MIME_TYPE = "text/html;profile=mcp-app";
const MAX_HTML_BYTES = 10 * 1024 * 1024;

function readPluginVersion() {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(__dirname, "plugin.json"), "utf8")
    );
    return String(manifest.version || "1.0.0");
  } catch {
    return "1.0.0";
  }
}

export function loadAppHtml(opts = {}) {
  const customPath = opts.htmlPath || process.env.BRANCH_TREE_APP_HTML;
  const target = customPath
    ? path.resolve(customPath)
    : path.join(__dirname, "dist", "app.html");
  if (!fs.existsSync(target)) {
    throw new Error(
      `MCP App HTML bundle not found at ${target}. Run "npm run build:ui" first.`
    );
  }
  const html = fs.readFileSync(target, "utf8");
  const size = Buffer.byteLength(html, "utf8");
  if (size === 0 || size > MAX_HTML_BYTES) {
    throw new Error(`MCP App HTML size out of bounds (${size} bytes)`);
  }
  return html;
}

export function createBranchTreeServer(opts = {}) {
  const version = String(opts.version || readPluginVersion());
  const store = opts.store || new BranchStore(opts.dataDir);
  const api = opts.api || new ConversationApiClient({ env: opts.env || process.env });
  const scanner = opts.scanner || new TranscriptScanner({ brainDir: opts.brainDir });
  const htmlLoader = opts.htmlLoader || (() => loadAppHtml({ htmlPath: opts.htmlPath }));

  async function collectForest({ focusConversationId = null, forceApi = true } = {}) {
    const state = store.loadState();
    const activityCache = store.loadActivityCache();
    let apiConversations = [];
    let apiAvailable = api.isAvailable();
    let apiLiveSynced = false;

    if (forceApi && apiAvailable) {
      const res = await api.listAllConversations({ includeArchived: true, maxPages: 10 });
      if (res.ok) {
        apiConversations = res.conversations;
        apiLiveSynced = true;
        try {
          store.mergeConversationsCache(apiConversations);
        } catch {
          /* ignore cache write failure */
        }
      }
    }

    const cachedConversations = store.loadConversationsCache().conversations;
    const transcripts = scanner.scanAll();
    const currentId =
      focusConversationId ||
      process.env.ANTIGRAVITY_CONVERSATION_ID ||
      activityCache.currentConversationId ||
      null;

    const merged = mergeConversationSources({
      apiConversations,
      cachedConversations,
      transcripts,
      activityCache,
      storeState: state,
      explicitCurrentId: currentId,
    });

    const forest = buildBranchForest(merged, state);
    return {
      forest,
      prefs: state.prefs,
      currentConversationId: currentId,
      capabilities: {
        conversationServiceAvailable: apiAvailable,
        conversationServiceSynced: apiLiveSynced,
      },
    };
  }

  function buildParentLookup(forest) {
    const map = new Map();
    for (const n of Object.values(forest.nodes)) {
      map.set(n.id, n.parentId || null);
    }
    return map;
  }

  function formatForestSummaryText(payload, focusId = null) {
    const { forest, currentConversationId } = payload;
    const { stats, trees } = forest;
    const lines = [
      `Conversation Branch Tree — ${stats.totalConversations} conversation(s), ${stats.branchedTreeCount} branched tree(s), ${stats.totalBranchEdges} parent-child branch link(s).`,
    ];

    const targetId = focusId || currentConversationId;
    if (targetId && forest.nodes[targetId]) {
      const node = forest.nodes[targetId];
      const rootId = node.rootId || node.id;
      lines.push("", `Focused Tree (root: ${forest.nodes[rootId]?.displayTitle || rootId}):`);
      lines.push(exportBranchTree(forest, rootId, "markdown"));
    } else {
      const branched = trees.filter((t) => t.nodeCount > 1).slice(0, 8);
      if (branched.length > 0) {
        lines.push("", "Branched Conversation Trees:");
        for (const t of branched) {
          lines.push(exportBranchTree(forest, t.rootId, "markdown"));
          lines.push("");
        }
      } else {
        lines.push(
          "",
          "No multi-node branch trees detected yet. Recent conversations:"
        );
        for (const t of trees.slice(0, 8)) {
          const n = forest.nodes[t.rootId];
          lines.push(
            `- [${n.displayTitle}](conversation://${n.id}) (${n.turnCount} turns)`
          );
        }
      }
    }
    return lines.join("\n").trim();
  }

  const tools = [
    {
      name: "open_branch_tree",
      title: "Branch Tree",
      description:
        "Open the interactive visual Conversation Branch Tree UI in the side pane or global sidebar view. Shows parent-child fork trees, lets users branch from any turn, reparent/organize conversations, and compare sibling branches. All arguments are optional.",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: {
            type: "string",
            description: "Optional conversation ID to focus and highlight in the branch tree.",
          },
          rootId: {
            type: "string",
            description: "Optional root conversation ID of the tree to focus.",
          },
          viewMode: {
            type: "string",
            enum: ["graph", "outline"],
            description: "Optional initial view mode ('graph' or 'outline').",
          },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: { resourceUri: APP_RESOURCE_URI },
      },
    },
    {
      name: "branch_list_trees",
      title: "List Conversation Branch Trees",
      description:
        "Return a structured list and clickable Markdown overview of conversation branch trees (including auto-detected native forks, plugin-created branches, and manual links).",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: {
            type: "string",
            description: "Optional conversation ID to filter/focus its containing tree.",
          },
          onlyBranched: {
            type: "boolean",
            description: "If true, return only trees with 2 or more conversations.",
          },
          format: {
            type: "string",
            enum: ["markdown", "mermaid", "json"],
            description: "Output tree format (default: markdown).",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "branch_create",
      title: "Create Child Branch Conversation",
      description:
        "Create a new child conversation branched from a parent conversation at a specific turn (carrying structured context handoff) and link it in the branch tree.",
      inputSchema: {
        type: "object",
        properties: {
          parentId: {
            type: "string",
            description: "Parent conversation ID to branch from.",
          },
          forkTurnIndex: {
            type: "integer",
            minimum: 1,
            description: "1-based turn index to branch from (defaults to the parent's latest turn).",
          },
          branchTitle: {
            type: "string",
            description: "Title / label for the new child branch conversation.",
          },
          prompt: {
            type: "string",
            description: "New direction or question to explore in the child branch.",
          },
          contextMode: {
            type: "string",
            enum: ["summary", "verbatim", "clean"],
            description: "How much parent context up to forkTurnIndex to include (default: summary).",
          },
          model: {
            type: "string",
            description: "Optional model tier alias ('flash_lite', 'flash', 'pro') or model ID.",
          },
          status: {
            type: "string",
            enum: ["active", "experiment", "merged", "archived", "abandoned"],
          },
          color: {
            type: "string",
            description: "Optional hex branch color like #34D399.",
          },
          note: {
            type: "string",
            description: "Optional short note describing the purpose of this branch.",
          },
        },
        required: ["parentId"],
        additionalProperties: false,
      },
    },
    {
      name: "branch_link",
      title: "Link or Reparent Conversation Branch",
      description:
        "Manually attach a conversation as a child branch of a parent conversation (optionally at a specific fork turn), detach it to root, or update its branch label/status/note.",
      inputSchema: {
        type: "object",
        properties: {
          childId: { type: "string", description: "Conversation ID to update/reparent." },
          parentId: {
            type: "string",
            description: "Parent conversation ID. Pass empty string '' with detach=true to promote to root.",
          },
          detach: {
            type: "boolean",
            description: "If true, explicitly detach this conversation to become a root node.",
          },
          forkTurnIndex: {
            type: "integer",
            minimum: 1,
            description: "Optional 1-based turn number of the parent where this branch splits.",
          },
          label: { type: "string", description: "Optional custom short branch label." },
          status: {
            type: "string",
            enum: ["active", "experiment", "merged", "archived", "abandoned"],
          },
          color: { type: "string", description: "Optional hex color (#RRGGBB)." },
          note: { type: "string", description: "Optional branch note." },
        },
        required: ["childId"],
        additionalProperties: false,
      },
    },
    // --- App-only tools (called directly by the interactive MCP App UI) ---
    {
      name: "app_get_forest",
      title: "Get Branch Forest Snapshot",
      description: "App-only tool returning the complete conversation branch forest and preferences.",
      inputSchema: {
        type: "object",
        properties: {
          focusConversationId: { type: "string" },
        },
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_get_conversation_detail",
      title: "Get Conversation Turns Detail",
      description: "App-only tool returning parsed turns, tool calls, and token usage for a conversation.",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: { type: "string" },
        },
        required: ["conversationId"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_compare_branches",
      title: "Compare Two Conversation Branches",
      description: "App-only tool computing LCA, shared prefix turns, and diverging turns between two conversations.",
      inputSchema: {
        type: "object",
        properties: {
          conversationIdA: { type: "string" },
          conversationIdB: { type: "string" },
        },
        required: ["conversationIdA", "conversationIdB"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_prepare_branch_handoff",
      title: "Prepare Branch Handoff Prompt",
      description: "App-only tool building a structured handoff prompt from a parent conversation up to a chosen turn.",
      inputSchema: {
        type: "object",
        properties: {
          parentId: { type: "string" },
          forkTurnIndex: { type: "integer", minimum: 1 },
          branchTitle: { type: "string" },
          prompt: { type: "string" },
          contextMode: { type: "string", enum: ["summary", "verbatim", "clean"] },
        },
        required: ["parentId"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_create_branch",
      title: "Create Child Branch from UI",
      description: "App-only tool creating a child conversation via ConversationService and recording its parent-child edge.",
      inputSchema: {
        type: "object",
        properties: {
          parentId: { type: "string" },
          forkTurnIndex: { type: "integer", minimum: 1 },
          branchTitle: { type: "string" },
          prompt: { type: "string" },
          contextMode: { type: "string", enum: ["summary", "verbatim", "clean"] },
          model: { type: "string" },
          status: { type: "string", enum: ["active", "experiment", "merged", "archived", "abandoned"] },
          color: { type: "string" },
          note: { type: "string" },
        },
        required: ["parentId"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_register_branch_edge",
      title: "Register or Reparent Branch Edge",
      description: "App-only tool to link/reparent/detach a conversation node with cycle protection.",
      inputSchema: {
        type: "object",
        properties: {
          childId: { type: "string" },
          parentId: { type: "string" },
          detach: { type: "boolean" },
          resetAuto: { type: "boolean" },
          forkTurnIndex: { type: "integer", minimum: 1 },
          origin: { type: "string" },
          label: { type: "string" },
          status: { type: "string" },
          color: { type: "string" },
          note: { type: "string" },
        },
        required: ["childId"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_update_node_meta",
      title: "Update Branch Metadata",
      description: "App-only tool updating branch label, title, status, color, note, star, pin, or archive state.",
      inputSchema: {
        type: "object",
        properties: {
          conversationId: { type: "string" },
          title: { type: "string" },
          label: { type: "string" },
          status: { type: "string" },
          color: { type: "string" },
          note: { type: "string" },
          pinned: { type: "boolean" },
          starred: { type: "boolean" },
          archived: { type: "boolean" },
        },
        required: ["conversationId"],
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_save_prefs",
      title: "Save UI Preferences",
      description: "App-only tool persisting UI preferences such as language, view mode, orientation, and filters.",
      inputSchema: {
        type: "object",
        properties: {
          lang: { type: "string" },
          orientation: { type: "string", enum: ["horizontal", "vertical"] },
          viewMode: { type: "string", enum: ["graph", "outline"] },
          showStandalone: { type: "boolean" },
          showArchived: { type: "boolean" },
          showSubagents: { type: "boolean" },
        },
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    {
      name: "app_export_tree",
      title: "Export Branch Tree",
      description: "App-only tool exporting a branch tree as Markdown, Mermaid, or JSON.",
      inputSchema: {
        type: "object",
        properties: {
          rootId: { type: "string" },
          format: { type: "string", enum: ["markdown", "mermaid", "json"] },
        },
        additionalProperties: false,
      },
      _meta: { ui: { visibility: ["app"] } },
    },
  ];

  const resources = [
    {
      uri: APP_RESOURCE_URI,
      name: "Conversation Branch Tree App",
      description: "Interactive visual conversation branch tree MCP App UI",
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ];

  async function handleCreateBranch(args) {
    const parentId = String(args.parentId || "").trim();
    if (!parentId) {
      return { ok: false, error: "parentId is required" };
    }
    const snapshot = await collectForest({ focusConversationId: parentId });
    const parentNode = snapshot.forest.nodes[parentId];
    const parsedParent = scanner.readConversation(parentId);
    const totalTurns = parsedParent?.totalTurns || parentNode?.turnCount || 0;
    const forkTurnIndex =
      Number.isInteger(args.forkTurnIndex) && args.forkTurnIndex > 0
        ? Math.min(args.forkTurnIndex, Math.max(totalTurns, 1))
        : totalTurns > 0
          ? totalTurns
          : null;
    const forkTurnObj =
      forkTurnIndex && parsedParent?.turns?.[forkTurnIndex - 1]
        ? parsedParent.turns[forkTurnIndex - 1]
        : null;

    const parentTitle = parentNode?.displayTitle || parsedParent?.derivedTitle || parentId.slice(0, 8);
    const branchTitle =
      (args.branchTitle && String(args.branchTitle).trim()) ||
      `${parentTitle} · Branch${forkTurnIndex ? ` @T${forkTurnIndex}` : ""}`;

    const handoffPrompt = buildBranchHandoffPrompt(parsedParent, {
      parentId,
      parentTitle,
      forkTurnIndex: forkTurnIndex || 1,
      branchTitle,
      newPrompt: args.prompt || "",
      contextMode: args.contextMode || "summary",
    });

    if (!api.isAvailable()) {
      return {
        ok: false,
        needsHostFallback: true,
        error:
          "ConversationService is not directly exposed in this MCP server process; use host fallback or agent tool.",
        handoffPrompt,
        branchTitle,
        forkTurnIndex,
        forkStepIndex: forkTurnObj?.stepIndexEnd ?? null,
      };
    }

    const createRes = await api.createConversation({
      projectId: parentNode?.projectId,
      environmentId: parentNode?.environmentId,
      title: branchTitle,
      tags: ["branch-tree"],
      model: args.model || undefined,
      prompt: [{ text: handoffPrompt }],
    });

    if (!createRes.ok || !createRes.conversation?.id) {
      return {
        ok: false,
        needsHostFallback: Boolean(createRes.unavailable),
        error: createRes.error || "Failed to create child conversation",
        handoffPrompt,
        branchTitle,
        forkTurnIndex,
      };
    }

    const childConv = createRes.conversation;
    const childId = childConv.id;

    store.mergeConversationsCache([childConv]);
    store.setEdge(childId, {
      parentId,
      forkTurnIndex,
      forkStepIndex: forkTurnObj?.stepIndexEnd ?? null,
      origin: "plugin_branch",
    });
    store.setNodeMeta(childId, {
      label: args.branchTitle ? String(args.branchTitle).trim() : "",
      status: VALID_STATUSES.has(args.status) ? args.status : "active",
      color: args.color || "",
      note: args.note || "",
    });

    const refreshed = await collectForest({ focusConversationId: childId });
    return {
      ok: true,
      childId,
      parentId,
      forkTurnIndex,
      branchTitle,
      conversation: childConv,
      ...refreshed,
    };
  }

  async function handleRegisterEdge(args) {
    const childId = String(args.childId || "").trim();
    if (!childId) return { ok: false, error: "childId is required" };

    if (args.resetAuto) {
      store.removeEdge(childId);
    } else if (args.detach || !args.parentId) {
      store.setEdge(childId, { detached: true });
    } else {
      const parentId = String(args.parentId).trim();
      const snapshot = await collectForest();
      const parentLookup = buildParentLookup(snapshot.forest);
      if (wouldCreateCycle(parentLookup, childId, parentId)) {
        return {
          ok: false,
          error: "Cannot link: this relationship would create a cycle in the branch tree.",
        };
      }
      store.setEdge(childId, {
        parentId,
        forkTurnIndex:
          Number.isInteger(args.forkTurnIndex) && args.forkTurnIndex > 0
            ? args.forkTurnIndex
            : null,
        origin: args.origin || "manual",
      });
    }

    const metaPatch = {};
    if (typeof args.label === "string") metaPatch.label = args.label;
    if (typeof args.status === "string") metaPatch.status = args.status;
    if (typeof args.color === "string") metaPatch.color = args.color;
    if (typeof args.note === "string") metaPatch.note = args.note;
    if (Object.keys(metaPatch).length > 0) {
      store.setNodeMeta(childId, metaPatch);
    }

    const refreshed = await collectForest({ focusConversationId: childId });
    return { ok: true, childId, ...refreshed };
  }

  async function handleToolCall(name, rawArgs) {
    const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};

    if (name === "open_branch_tree") {
      const focusId = args.conversationId || args.rootId || null;
      const payload = await collectForest({ focusConversationId: focusId });
      if (args.viewMode === "graph" || args.viewMode === "outline") {
        payload.initialViewMode = args.viewMode;
      }
      if (args.rootId) payload.focusRootId = args.rootId;
      if (args.conversationId) payload.focusConversationId = args.conversationId;
      return {
        content: [{ type: "text", text: formatForestSummaryText(payload, focusId) }],
        structuredContent: payload,
      };
    }

    if (name === "branch_list_trees") {
      const payload = await collectForest({
        focusConversationId: args.conversationId || null,
      });
      const fmt = args.format || "markdown";
      const rootId = args.conversationId
        ? payload.forest.nodes[args.conversationId]?.rootId || args.conversationId
        : null;
      const exported = exportBranchTree(payload.forest, rootId, fmt);
      const filteredTrees = args.onlyBranched
        ? payload.forest.trees.filter((t) => t.nodeCount > 1)
        : payload.forest.trees;
      return {
        content: [
          {
            type: "text",
            text: exported || formatForestSummaryText(payload, args.conversationId),
          },
        ],
        structuredContent: {
          stats: payload.forest.stats,
          trees: filteredTrees,
          exported,
          format: fmt,
        },
      };
    }

    if (name === "branch_create") {
      const res = await handleCreateBranch(args);
      if (!res.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to create branch: ${res.error}` }],
          structuredContent: res,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Created child branch [${res.branchTitle}](conversation://${res.childId}) from parent [conversation](conversation://${res.parentId})${res.forkTurnIndex ? ` at Turn ${res.forkTurnIndex}` : ""}.`,
          },
        ],
        structuredContent: res,
      };
    }

    if (name === "branch_link") {
      const res = await handleRegisterEdge(args);
      if (!res.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: `Failed to update branch link: ${res.error}` }],
          structuredContent: res,
        };
      }
      const node = res.forest.nodes[res.childId];
      const msg = node?.parentId
        ? `Linked [${node.displayTitle}](conversation://${node.id}) under parent [${res.forest.nodes[node.parentId]?.displayTitle || node.parentId}](conversation://${node.parentId})${node.forkTurnIndex ? ` at Turn ${node.forkTurnIndex}` : ""}.`
        : `Detached [${node?.displayTitle || res.childId}](conversation://${res.childId}) as a root conversation.`;
      return {
        content: [{ type: "text", text: msg }],
        structuredContent: res,
      };
    }

    if (name === "app_get_forest") {
      const payload = await collectForest({
        focusConversationId: args.focusConversationId || null,
      });
      return {
        content: [{ type: "text", text: `Loaded ${payload.forest.stats.totalConversations} conversations.` }],
        structuredContent: payload,
      };
    }

    if (name === "app_get_conversation_detail") {
      const id = String(args.conversationId || "").trim();
      const parsed = scanner.readConversation(id);
      const turns = parsed
        ? parsed.turns.map((t) => ({
            turnIndex: t.turnIndex,
            stepIndex: t.stepIndex,
            stepIndexEnd: t.stepIndexEnd,
            createdAt: t.createdAt,
            userText: t.userText.slice(0, 4000),
            userPreview: t.userPreview,
            assistantText: t.assistantText.slice(0, 4000),
            assistantPreview: t.assistantPreview,
            models: t.models,
            toolCalls: t.toolCalls,
            toolCallCount: t.toolCallCount,
            inputTokens: t.inputTokens,
            outputTokens: t.outputTokens,
            cacheReadTokens: t.cacheReadTokens,
          }))
        : [];
      return {
        content: [{ type: "text", text: `Loaded ${turns.length} turn(s) for ${id}.` }],
        structuredContent: {
          conversationId: id,
          found: Boolean(parsed),
          turns,
          totalSteps: parsed?.totalSteps || 0,
          totalToolCalls: parsed?.totalToolCalls || 0,
          totalInputTokens: parsed?.totalInputTokens || 0,
          totalOutputTokens: parsed?.totalOutputTokens || 0,
          totalCacheReadTokens: parsed?.totalCacheReadTokens || 0,
          primaryModel: parsed?.primaryModel || null,
        },
      };
    }

    if (name === "app_compare_branches") {
      const idA = String(args.conversationIdA || "").trim();
      const idB = String(args.conversationIdB || "").trim();
      const payload = await collectForest();
      const parsedA = scanner.readConversation(idA);
      const parsedB = scanner.readConversation(idB);
      const comparison = compareBranches(payload.forest, idA, idB, parsedA, parsedB);
      return {
        content: [
          {
            type: "text",
            text: comparison.ok
              ? `Compared ${comparison.branchA.title} vs ${comparison.branchB.title} (diverged after Turn ${comparison.divergeAfterTurn}).`
              : comparison.error,
          },
        ],
        structuredContent: comparison,
      };
    }

    if (name === "app_prepare_branch_handoff") {
      const parentId = String(args.parentId || "").trim();
      const payload = await collectForest({ focusConversationId: parentId, forceApi: false });
      const parentNode = payload.forest.nodes[parentId];
      const parsedParent = scanner.readConversation(parentId);
      const totalTurns = parsedParent?.totalTurns || parentNode?.turnCount || 0;
      const forkTurnIndex =
        Number.isInteger(args.forkTurnIndex) && args.forkTurnIndex > 0
          ? Math.min(args.forkTurnIndex, Math.max(totalTurns, 1))
          : totalTurns || 1;
      const parentTitle =
        parentNode?.displayTitle || parsedParent?.derivedTitle || parentId.slice(0, 8);
      const branchTitle =
        (args.branchTitle && String(args.branchTitle).trim()) ||
        `${parentTitle} · Branch @T${forkTurnIndex}`;
      const handoffPrompt = buildBranchHandoffPrompt(parsedParent, {
        parentId,
        parentTitle,
        forkTurnIndex,
        branchTitle,
        newPrompt: args.prompt || "",
        contextMode: args.contextMode || "summary",
      });
      return {
        content: [{ type: "text", text: "Prepared branch handoff prompt." }],
        structuredContent: {
          ok: true,
          parentId,
          parentTitle,
          branchTitle,
          forkTurnIndex,
          handoffPrompt,
        },
      };
    }

    if (name === "app_create_branch") {
      const res = await handleCreateBranch(args);
      return {
        content: [{ type: "text", text: res.ok ? `Created branch ${res.childId}` : res.error }],
        structuredContent: res,
      };
    }

    if (name === "app_register_branch_edge") {
      const res = await handleRegisterEdge(args);
      return {
        content: [{ type: "text", text: res.ok ? "Updated branch edge." : res.error }],
        structuredContent: res,
      };
    }

    if (name === "app_update_node_meta") {
      const id = String(args.conversationId || "").trim();
      if (!id) {
        return {
          isError: true,
          content: [{ type: "text", text: "conversationId is required" }],
          structuredContent: { ok: false, error: "conversationId is required" },
        };
      }
      store.setNodeMeta(id, {
        label: args.label,
        status: args.status,
        color: args.color,
        note: args.note,
        pinned: args.pinned,
        starred: args.starred,
        archived: args.archived,
      });

      // Best-effort sync of native annotations to ConversationService
      const annotations = {};
      if (typeof args.title === "string" && args.title.trim()) {
        annotations.title = args.title.trim();
      }
      if (typeof args.pinned === "boolean") annotations.pinned = args.pinned;
      if (typeof args.starred === "boolean") annotations.starred = args.starred;
      if (typeof args.archived === "boolean") annotations.archived = args.archived;

      let apiSynced = false;
      if (Object.keys(annotations).length > 0 && api.isAvailable()) {
        const upd = await api.updateConversation(id, annotations);
        if (upd.ok && upd.conversation) {
          apiSynced = true;
          store.mergeConversationsCache([upd.conversation]);
        }
      }

      const refreshed = await collectForest({ focusConversationId: id });
      return {
        content: [{ type: "text", text: "Updated branch metadata." }],
        structuredContent: { ok: true, apiSynced, ...refreshed },
      };
    }

    if (name === "app_save_prefs") {
      const prefs = store.setPrefs(args);
      return {
        content: [{ type: "text", text: "Saved preferences." }],
        structuredContent: { ok: true, prefs },
      };
    }

    if (name === "app_export_tree") {
      const payload = await collectForest({ forceApi: false });
      const format = args.format || "markdown";
      const exported = exportBranchTree(payload.forest, args.rootId || null, format);
      return {
        content: [{ type: "text", text: exported }],
        structuredContent: { ok: true, format, exported },
      };
    }

    return null;
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return null;
    const { id, method, params } = msg;

    // Notifications (no id) require no response
    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    if (method === "initialize") {
      const protocolVersion = negotiateProtocolVersion(params?.protocolVersion);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: "conversation-branch-tree",
            version,
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools } };
    }

    if (method === "resources/list") {
      return { jsonrpc: "2.0", id, result: { resources } };
    }

    if (method === "resources/read") {
      const uri = params?.uri;
      if (uri !== APP_RESOURCE_URI) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: `Unknown resource URI: ${uri}` },
        };
      }
      try {
        const html = htmlLoader();
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri: APP_RESOURCE_URI,
                mimeType: APP_MIME_TYPE,
                text: html,
                _meta: {
                  ui: {
                    prefersBorder: false,
                  },
                },
              },
            ],
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      const result = await handleToolCall(toolName, toolArgs);
      if (!result) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }
      return { jsonrpc: "2.0", id, result };
    }

    if (id !== undefined) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    }
    return null;
  }

  return {
    handleMessage,
    collectForest,
    tools,
    resources,
    store,
    api,
    scanner,
  };
}

function parseCliDataDir(argv) {
  for (const arg of argv) {
    if (arg.startsWith("--data-dir=")) {
      return arg.slice("--data-dir=".length).trim();
    }
  }
  return undefined;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  const dataDir = parseCliDataDir(process.argv.slice(2));
  const server = createBranchTreeServer({ dataDir });
  process.once("SIGTERM", () => process.exit(0));
  process.once("SIGINT", () => process.exit(0));
  startStdioTransport((msg) => server.handleMessage(msg));
}
