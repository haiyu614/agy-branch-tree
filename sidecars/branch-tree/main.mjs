import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BranchStore, VALID_STATUSES } from "../../lib/store.mjs";
import { ConversationApiClient } from "../../lib/conversation-api.mjs";
import {
  TranscriptScanner,
  buildBranchHandoffPrompt,
} from "../../lib/transcript-parser.mjs";
import {
  mergeConversationSources,
  buildBranchForest,
  wouldCreateCycle,
  compareBranches,
  exportBranchTree,
} from "../../lib/lineage-engine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");

function loadSidecarHtml() {
  const target = path.join(PLUGIN_ROOT, "dist", "sidecar.html");
  if (!fs.existsSync(target)) {
    throw new Error(`Sidecar UI bundle missing at ${target}. Run "npm run build:ui".`);
  }
  return fs.readFileSync(target, "utf8");
}

/**
 * Pure factory creating all Branch Tree HTTP handlers (testable without SidecarApp env).
 */
export function createBranchTreeApi(opts = {}) {
  const store = opts.store || new BranchStore(opts.dataDir);
  const api = opts.api || new ConversationApiClient({ env: opts.env || process.env });
  const scanner = opts.scanner || new TranscriptScanner({ brainDir: opts.brainDir });
  const htmlLoader = opts.htmlLoader || loadSidecarHtml;

  async function collectForest({ focusConversationId = null, forceApi = true } = {}) {
    const state = store.loadState();
    const activityCache = store.loadActivityCache();
    let apiConversations = [];
    const apiAvailable = api.isAvailable();
    let apiLiveSynced = false;

    if (forceApi && apiAvailable) {
      const res = await api.listAllConversations({ includeArchived: true, maxPages: 10 });
      if (res.ok) {
        apiConversations = res.conversations;
        apiLiveSynced = true;
        try {
          store.mergeConversationsCache(apiConversations);
        } catch {
          /* ignore */
        }
      }
    }

    const cachedConversations = store.loadConversationsCache().conversations;
    const transcripts = scanner.scanAll();
    const currentId =
      focusConversationId ||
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
      ok: true,
      forest,
      prefs: state.prefs,
      currentConversationId: currentId,
      capabilities: {
        conversationServiceAvailable: apiAvailable,
        conversationServiceSynced: apiLiveSynced,
        canAutoCreateBranch: apiAvailable,
        canToggleConversation: true,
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

  async function createBranch(body = {}) {
    const parentId = String(body.parentId || "").trim();
    if (!parentId) return { ok: false, error: "parentId is required" };

    if (!api.isAvailable()) {
      return {
        ok: false,
        error: "Antigravity ConversationService is not connected in this process.",
      };
    }

    const snapshot = await collectForest({ focusConversationId: parentId });
    const parentNode = snapshot.forest.nodes[parentId];
    const parsedParent = scanner.readConversation(parentId);
    const totalTurns = parsedParent?.totalTurns || parentNode?.turnCount || 0;

    const forkTurnIndex =
      Number.isInteger(body.forkTurnIndex) && body.forkTurnIndex > 0
        ? Math.min(body.forkTurnIndex, Math.max(totalTurns, 1))
        : totalTurns > 0
          ? totalTurns
          : null;

    const forkTurnObj =
      forkTurnIndex && parsedParent?.turns?.[forkTurnIndex - 1]
        ? parsedParent.turns[forkTurnIndex - 1]
        : null;

    const parentTitle =
      parentNode?.displayTitle || parsedParent?.derivedTitle || parentId.slice(0, 8);

    // Count existing siblings at the same turn for crisp auto-naming
    const existingSiblingCount = (parentNode?.childIds || []).filter((cid) => {
      const c = snapshot.forest.nodes[cid];
      return c && c.forkTurnIndex === forkTurnIndex;
    }).length;

    const suffix = existingSiblingCount > 0 ? ` #${existingSiblingCount + 1}` : "";
    const autoTitle = forkTurnIndex
      ? `${parentTitle} · 分支 @T${forkTurnIndex}${suffix}`
      : `${parentTitle} · 分支${suffix}`;

    const branchTitle =
      (body.branchTitle && String(body.branchTitle).trim()) || autoTitle;

    // contextMode: "summary" (default auto-inherited context), "verbatim", "empty" (idle empty chat, 0 tokens)
    const contextMode = body.contextMode || "summary";
    const userPrompt = String(body.prompt || "").trim();

    let promptItems;
    if (contextMode === "empty" && !userPrompt) {
      // Omit prompt so ConversationService creates an empty, idle child conversation immediately!
      promptItems = undefined;
    } else {
      const handoff = buildBranchHandoffPrompt(parsedParent, {
        parentId,
        parentTitle,
        forkTurnIndex: forkTurnIndex || 1,
        branchTitle,
        newPrompt: userPrompt,
        contextMode: contextMode === "empty" ? "clean" : contextMode,
      });
      promptItems = [{ text: handoff }];
    }

    const createRes = await api.createConversation({
      projectId: parentNode?.projectId,
      environmentId: parentNode?.environmentId,
      title: branchTitle,
      tags: ["branch-tree"],
      model: body.model || undefined,
      prompt: promptItems,
    });

    if (!createRes.ok || !createRes.conversation?.id) {
      return {
        ok: false,
        error: createRes.error || "Failed to create child conversation via ConversationService",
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
      label: body.branchTitle ? String(body.branchTitle).trim() : "",
      status: VALID_STATUSES.has(body.status) ? body.status : "active",
      color: body.color || "",
      note: body.note || "",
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

  async function registerEdge(body = {}) {
    const childId = String(body.childId || "").trim();
    if (!childId) return { ok: false, error: "childId is required" };

    if (body.resetAuto) {
      store.removeEdge(childId);
    } else if (body.detach || !body.parentId) {
      store.setEdge(childId, { detached: true });
    } else {
      const parentId = String(body.parentId).trim();
      const snapshot = await collectForest({ forceApi: false });
      const parentLookup = buildParentLookup(snapshot.forest);
      if (wouldCreateCycle(parentLookup, childId, parentId)) {
        return {
          ok: false,
          error: "无法关联：该操作会在分支树中产生循环引用。",
        };
      }
      store.setEdge(childId, {
        parentId,
        forkTurnIndex:
          Number.isInteger(body.forkTurnIndex) && body.forkTurnIndex > 0
            ? body.forkTurnIndex
            : null,
        origin: body.origin || "manual",
      });
    }

    const metaPatch = {};
    if (typeof body.label === "string") metaPatch.label = body.label;
    if (typeof body.status === "string") metaPatch.status = body.status;
    if (typeof body.color === "string") metaPatch.color = body.color;
    if (typeof body.note === "string") metaPatch.note = body.note;
    if (Object.keys(metaPatch).length > 0) {
      store.setNodeMeta(childId, metaPatch);
    }

    const refreshed = await collectForest({ focusConversationId: childId });
    return { ok: true, childId, ...refreshed };
  }

  async function updateNodeMeta(body = {}) {
    const id = String(body.conversationId || "").trim();
    if (!id) return { ok: false, error: "conversationId is required" };

    store.setNodeMeta(id, {
      label: body.label,
      status: body.status,
      color: body.color,
      note: body.note,
      pinned: body.pinned,
      starred: body.starred,
      archived: body.archived,
    });

    const annotations = {};
    if (typeof body.title === "string" && body.title.trim()) {
      annotations.title = body.title.trim();
    }
    if (typeof body.label === "string" && body.label.trim() && body.syncTitle) {
      annotations.title = body.label.trim();
    }
    if (typeof body.pinned === "boolean") annotations.pinned = body.pinned;
    if (typeof body.starred === "boolean") annotations.starred = body.starred;
    if (typeof body.archived === "boolean") annotations.archived = body.archived;

    let apiSynced = false;
    if (Object.keys(annotations).length > 0 && api.isAvailable()) {
      const upd = await api.updateConversation(id, annotations);
      if (upd.ok && upd.conversation) {
        apiSynced = true;
        store.mergeConversationsCache([upd.conversation]);
      }
    }

    const refreshed = await collectForest({ focusConversationId: id });
    return { ok: true, apiSynced, ...refreshed };
  }

  async function getConversationDetail(body = {}) {
    const id = String(body.conversationId || "").trim();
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
      ok: true,
      conversationId: id,
      found: Boolean(parsed),
      turns,
      totalSteps: parsed?.totalSteps || 0,
      totalToolCalls: parsed?.totalToolCalls || 0,
      totalInputTokens: parsed?.totalInputTokens || 0,
      totalOutputTokens: parsed?.totalOutputTokens || 0,
      totalCacheReadTokens: parsed?.totalCacheReadTokens || 0,
      primaryModel: parsed?.primaryModel || null,
    };
  }

  async function compare(body = {}) {
    const idA = String(body.conversationIdA || "").trim();
    const idB = String(body.conversationIdB || "").trim();
    const payload = await collectForest({ forceApi: false });
    const parsedA = scanner.readConversation(idA);
    const parsedB = scanner.readConversation(idB);
    return compareBranches(payload.forest, idA, idB, parsedA, parsedB);
  }

  async function exportTree(body = {}) {
    const payload = await collectForest({ forceApi: false });
    const format = body.format || "markdown";
    const exported = exportBranchTree(payload.forest, body.rootId || null, format);
    return { ok: true, format, exported };
  }

  async function savePrefs(body = {}) {
    const prefs = store.setPrefs(body);
    return { ok: true, prefs };
  }

  return {
    getHtml: () => htmlLoader(),
    collectForest,
    createBranch,
    registerEdge,
    updateNodeMeta,
    getConversationDetail,
    compare,
    exportTree,
    savePrefs,
    store,
    api,
    scanner,
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename)
) {
  const { SidecarApp, Response } = await import("sidecar_sdk");
  const app = new SidecarApp();
  const handlers = createBranchTreeApi();

  app.page("/", () => {
    const html = handlers.getHtml();
    return new Response(html, {
      contentType: "text/html; charset=utf-8",
      headers: { "Cache-Control": "no-store" },
    });
  });

  app.api(
    "/api/forest",
    (data) =>
      handlers.collectForest({
        focusConversationId: data?.focusConversationId || null,
      }),
    "GET"
  );
  app.api(
    "/api/forest",
    (data) =>
      handlers.collectForest({
        focusConversationId: data?.focusConversationId || null,
      }),
    "POST"
  );
  app.api("/api/detail", (data) => handlers.getConversationDetail(data), "POST");
  app.api("/api/branch/create", (data) => handlers.createBranch(data), "POST");
  app.api("/api/branch/edge", (data) => handlers.registerEdge(data), "POST");
  app.api("/api/branch/meta", (data) => handlers.updateNodeMeta(data), "POST");
  app.api("/api/branch/compare", (data) => handlers.compare(data), "POST");
  app.api("/api/branch/export", (data) => handlers.exportTree(data), "POST");
  app.api("/api/prefs", (data) => handlers.savePrefs(data), "POST");

  app.run().then(() => {
    console.log(
      `[branch-tree sidecar] ready (ConversationService=${handlers.api.isAvailable() ? "connected" : "offline"})`
    );
  });
}
