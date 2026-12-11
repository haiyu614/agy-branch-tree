import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_PREFS = Object.freeze({
  lang: "zh-CN",
  orientation: "horizontal",
  viewMode: "graph",
  showStandalone: true,
  showArchived: false,
  showSubagents: false,
});

export const VALID_STATUSES = new Set([
  "active",
  "experiment",
  "merged",
  "archived",
  "abandoned",
]);

export const BRANCH_PALETTE = Object.freeze([
  "#38BDF8", // sky
  "#818CF8", // indigo
  "#34D399", // emerald
  "#F472B6", // pink
  "#FBBF24", // amber
  "#A78BFA", // violet
  "#FB7185", // rose
  "#2DD4BF", // teal
]);

export function resolveDataDir(explicitDir) {
  if (explicitDir && typeof explicitDir === "string" && explicitDir.trim()) {
    return path.resolve(explicitDir.trim());
  }
  const appData =
    process.env.ANTIGRAVITY_APP_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity");
  return path.join(appData, "plugin-data", "conversation-branch-tree");
}

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  const text = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, text, "utf8");
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    // Windows fallback when destination is briefly locked by AV / reader
    fs.copyFileSync(tmp, filePath);
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }
}

function defaultState() {
  return {
    version: 1,
    edges: {},
    nodes: {},
    prefs: { ...DEFAULT_PREFS },
  };
}

export class BranchStore {
  constructor(dataDir) {
    this.dataDir = resolveDataDir(dataDir);
    this.stateFile = path.join(this.dataDir, "branch-tree.json");
    this.activityFile = path.join(this.dataDir, "activity-cache.json");
    this.conversationsFile = path.join(this.dataDir, "conversations-cache.json");
  }

  loadState() {
    const raw = safeReadJson(this.stateFile, null);
    if (!raw || typeof raw !== "object") return defaultState();
    return {
      version: 1,
      edges: raw.edges && typeof raw.edges === "object" ? { ...raw.edges } : {},
      nodes: raw.nodes && typeof raw.nodes === "object" ? { ...raw.nodes } : {},
      prefs: {
        ...DEFAULT_PREFS,
        ...(raw.prefs && typeof raw.prefs === "object" ? raw.prefs : {}),
      },
    };
  }

  saveState(state) {
    const clean = {
      version: 1,
      edges: state.edges || {},
      nodes: state.nodes || {},
      prefs: { ...DEFAULT_PREFS, ...(state.prefs || {}) },
    };
    atomicWriteJson(this.stateFile, clean);
    return clean;
  }

  setEdge(childId, edge) {
    const state = this.loadState();
    const now = new Date().toISOString();
    const prev = state.edges[childId];
    state.edges[childId] = {
      parentId: edge.detached ? null : edge.parentId || null,
      forkTurnIndex:
        Number.isInteger(edge.forkTurnIndex) && edge.forkTurnIndex > 0
          ? edge.forkTurnIndex
          : null,
      forkStepIndex:
        Number.isInteger(edge.forkStepIndex) && edge.forkStepIndex >= 0
          ? edge.forkStepIndex
          : null,
      origin: edge.detached
        ? "detached"
        : edge.origin || "manual",
      detached: Boolean(edge.detached),
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };
    this.saveState(state);
    return state.edges[childId];
  }

  removeEdge(childId) {
    const state = this.loadState();
    delete state.edges[childId];
    this.saveState(state);
    return state;
  }

  setNodeMeta(conversationId, patch) {
    const state = this.loadState();
    const prev = state.nodes[conversationId] || {};
    const next = { ...prev };
    if (typeof patch.label === "string") {
      const trimmed = patch.label.trim().slice(0, 120);
      if (trimmed) next.label = trimmed;
      else delete next.label;
    }
    if (typeof patch.status === "string" && VALID_STATUSES.has(patch.status)) {
      next.status = patch.status;
    } else if (patch.status === "" || patch.status === null) {
      delete next.status;
    }
    if (typeof patch.color === "string") {
      const c = patch.color.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(c)) next.color = c;
      else if (c === "") delete next.color;
    }
    if (typeof patch.note === "string") {
      const trimmed = patch.note.trim().slice(0, 2000);
      if (trimmed) next.note = trimmed;
      else delete next.note;
    }
    if (typeof patch.pinned === "boolean") {
      next.pinned = patch.pinned;
    }
    if (typeof patch.starred === "boolean") {
      next.starred = patch.starred;
    }
    if (typeof patch.archived === "boolean") {
      next.archived = patch.archived;
    }
    next.updatedAt = new Date().toISOString();
    state.nodes[conversationId] = next;
    this.saveState(state);
    return next;
  }

  setPrefs(patch) {
    const state = this.loadState();
    const allowed = [
      "lang",
      "orientation",
      "viewMode",
      "showStandalone",
      "showArchived",
      "showSubagents",
    ];
    for (const k of allowed) {
      if (k in patch) state.prefs[k] = patch[k];
    }
    this.saveState(state);
    return state.prefs;
  }

  loadActivityCache() {
    const raw = safeReadJson(this.activityFile, null);
    if (!raw || typeof raw !== "object") {
      return { currentConversationId: null, updatedAt: null, recent: {} };
    }
    return {
      currentConversationId: raw.currentConversationId || null,
      updatedAt: raw.updatedAt || null,
      recent: raw.recent && typeof raw.recent === "object" ? raw.recent : {},
    };
  }

  recordActivity(entry) {
    if (!entry || !entry.conversationId) return null;
    const cache = this.loadActivityCache();
    const now = new Date().toISOString();
    const id = String(entry.conversationId);
    const prev = cache.recent[id] || {};
    cache.currentConversationId = id;
    cache.updatedAt = now;
    cache.recent[id] = {
      conversationId: id,
      lastSeenAt: now,
      modelName: entry.modelName || prev.modelName || null,
      workspacePaths: Array.isArray(entry.workspacePaths) && entry.workspacePaths.length > 0
        ? entry.workspacePaths
        : prev.workspacePaths || [],
      cwd: entry.cwd || prev.cwd || null,
      transcriptPath: entry.transcriptPath || prev.transcriptPath || null,
      lastUserInput: entry.lastUserInput
        ? String(entry.lastUserInput).slice(0, 300)
        : prev.lastUserInput || null,
      hookEventName: entry.hookEventName || prev.hookEventName || null,
    };
    // Trim recent map to at most 200 entries
    const keys = Object.keys(cache.recent);
    if (keys.length > 200) {
      keys
        .sort((a, b) =>
          String(cache.recent[b]?.lastSeenAt || "").localeCompare(
            String(cache.recent[a]?.lastSeenAt || "")
          )
        )
        .slice(200)
        .forEach((k) => delete cache.recent[k]);
    }
    atomicWriteJson(this.activityFile, cache);
    return cache;
  }

  loadConversationsCache() {
    const raw = safeReadJson(this.conversationsFile, null);
    if (!raw || typeof raw !== "object") {
      return { updatedAt: null, conversations: {} };
    }
    return {
      updatedAt: raw.updatedAt || null,
      conversations:
        raw.conversations && typeof raw.conversations === "object"
          ? raw.conversations
          : {},
    };
  }

  mergeConversationsCache(list) {
    if (!Array.isArray(list)) return this.loadConversationsCache();
    const cache = this.loadConversationsCache();
    const now = new Date().toISOString();
    const nextMap = { ...cache.conversations };
    for (const conv of list) {
      if (!conv || !conv.id) continue;
      nextMap[conv.id] = {
        id: conv.id,
        metadata: conv.metadata || {},
        annotations: conv.annotations || {},
        state: conv.state || {},
      };
    }
    const next = { updatedAt: now, conversations: nextMap };
    atomicWriteJson(this.conversationsFile, next);
    return next;
  }
}
