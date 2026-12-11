import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps/app-with-deps";
import { createTranslator } from "./i18n.js";
import { computeTreeLayout, CARD_W, CARD_H } from "./tree-layout.js";
import { buildDemoPayload } from "./demo-data.js";

const PALETTE = [
  "#38BDF8",
  "#818CF8",
  "#34D399",
  "#F472B6",
  "#FBBF24",
  "#A78BFA",
  "#FB7185",
  "#2DD4BF",
];

const STATUSES = ["active", "experiment", "merged", "archived", "abandoned"];

const IS_SIDECAR = typeof window !== "undefined" && Boolean(window.sidecar);

const state = {
  mode: IS_SIDECAR ? "sidecar" : "mcp",
  connected: false,
  hostCaps: {},
  loading: true,
  creatingBranch: false,
  demoMode: false,
  realData: null,
  demoData: null,
  prefs: {
    lang: "zh-CN",
    orientation: "horizontal",
    viewMode: "graph",
    showStandalone: true,
    showArchived: false,
    showSubagents: false,
  },
  filterMode: "all",
  projectFilter: "all",
  searchQuery: "",
  sidebarOpen: window.innerWidth >= 780,
  activeRootId: null,
  selectedNodeId: null,
  collapsedIds: new Set(),
  detailsCache: new Map(),
  loadingDetailId: null,
  transform: { x: 40, y: 40, scale: 1 },
  lastLayout: null,
  modal: null,
  toast: null,
  toastTimer: null,
};

const mcpApp = IS_SIDECAR
  ? null
  : new App({ name: "Conversation Branch Tree", version: "1.0.0" }, {});

function t(key, vars) {
  return createTranslator(state.prefs.lang)(key, vars);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function activeData() {
  if (state.demoMode) {
    if (!state.demoData) state.demoData = buildDemoPayload(state.prefs.lang);
    return state.demoData;
  }
  return state.realData;
}

function activeForest() {
  return activeData()?.forest || {
    nodes: {},
    trees: [],
    projects: [],
    stats: {
      totalConversations: 0,
      totalTrees: 0,
      branchedTreeCount: 0,
      totalBranchEdges: 0,
    },
  };
}

function canOpenConversation() {
  return Boolean(window.sidecar?.ui?.toggleConversation);
}

function openConversationInHost(conversationId) {
  if (!conversationId) return false;
  if (window.sidecar?.ui?.toggleConversation) {
    window.sidecar.ui.toggleConversation(conversationId);
    return true;
  }
  return false;
}

function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatRelTime(iso) {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const zh = state.prefs.lang === "zh-CN";
  if (diffSec < 60) return zh ? "刚刚" : "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return zh ? `${mins}分钟前` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return zh ? `${hrs}小时前` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return zh ? `${days}天前` : `${days}d ago`;
  return new Date(ms).toISOString().slice(0, 10);
}

function showToast(msg) {
  state.toast = msg;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  renderToastOnly();
  state.toastTimer = setTimeout(() => {
    state.toast = null;
    renderToastOnly();
  }, 2800);
}

function renderToastOnly() {
  const existing = document.getElementById("toast-el");
  if (!state.toast) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    existing.textContent = state.toast;
    return;
  }
  const el = document.createElement("div");
  el.id = "toast-el";
  el.className = "toast";
  el.textContent = state.toast;
  document.body.appendChild(el);
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(t("copied"));
      return true;
    }
  } catch {
    /* fallback below */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(t("copied"));
    return true;
  } catch {
    return false;
  }
}

// ============================================================
// Unified Backend Transport (Sidecar HTTP API <-> MCP App Tool)
// ============================================================

const SIDECAR_ROUTES = {
  app_get_forest: "/api/forest",
  app_get_conversation_detail: "/api/detail",
  app_create_branch: "/api/branch/create",
  app_register_branch_edge: "/api/branch/edge",
  app_update_node_meta: "/api/branch/meta",
  app_compare_branches: "/api/branch/compare",
  app_export_tree: "/api/branch/export",
  app_save_prefs: "/api/prefs",
};

async function callBackend(actionName, args = {}) {
  if (IS_SIDECAR) {
    const route = SIDECAR_ROUTES[actionName];
    if (!route) throw new Error(`Unknown route for ${actionName}`);
    const res = await window.sidecar.fetch(route, {
      method: "POST",
      body: JSON.stringify(args || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data;
  }
  if (!state.connected || !mcpApp) return null;
  const res = await mcpApp.callServerTool({ name: actionName, arguments: args });
  return res?.structuredContent || null;
}

function applyPayload(payload, opts = {}) {
  if (!payload || !payload.forest) return;
  state.realData = payload;
  state.loading = false;
  if (payload.prefs) {
    state.prefs = { ...state.prefs, ...payload.prefs };
  }
  if (payload.initialViewMode) {
    state.prefs.viewMode = payload.initialViewMode;
  }
  if (state.demoMode && opts.exitDemo) {
    state.demoMode = false;
  }

  const forest = activeForest();
  const focusId =
    opts.focusId ||
    payload.focusConversationId ||
    payload.focusRootId ||
    (IS_SIDECAR ? window.sidecar.conversationId : null) ||
    null;

  if (focusId && forest.nodes[focusId]) {
    if (!state.selectedNodeId || opts.focusId) {
      state.selectedNodeId = focusId;
    }
    if (!state.activeRootId || opts.focusId || !forest.nodes[state.activeRootId]) {
      state.activeRootId = forest.nodes[focusId].rootId || focusId;
    }
  } else if (!state.activeRootId || !forest.nodes[state.activeRootId]) {
    const firstBranched = forest.trees.find((tr) => tr.nodeCount > 1 && isTreeVisible(tr));
    const firstAny = forest.trees.find((tr) => isTreeVisible(tr));
    const chosen = firstBranched || firstAny || null;
    state.activeRootId = chosen ? chosen.rootId : null;
  }

  render();
  if (state.prefs.viewMode === "graph" && opts.fit !== false) {
    requestAnimationFrame(() => fitToView());
  }
  if (state.selectedNodeId) {
    ensureNodeDetail(state.selectedNodeId);
  }
}

function isNodeVisible(node) {
  if (!node) return false;
  if (!state.prefs.showArchived && node.archived) return false;
  if (!state.prefs.showSubagents && node.isSubagent) return false;
  if (state.projectFilter !== "all" && node.projectId !== state.projectFilter) {
    return false;
  }
  return true;
}

function isTreeVisible(tree) {
  const forest = activeForest();
  if (!tree) return false;
  if (!state.prefs.showArchived && tree.archived) return false;
  if (!state.prefs.showSubagents && tree.isSubagent) return false;
  if (state.projectFilter !== "all" && tree.projectId !== state.projectFilter) {
    return false;
  }
  if (state.filterMode === "branched" && tree.nodeCount <= 1) return false;
  if (state.filterMode === "starred") {
    const anyStar = (tree.memberIds || []).some((id) => forest.nodes[id]?.starred);
    if (!anyStar) return false;
  }
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    const hit = (tree.memberIds || []).some((id) => {
      const n = forest.nodes[id];
      if (!n) return false;
      return (
        n.displayTitle.toLowerCase().includes(q) ||
        n.title.toLowerCase().includes(q) ||
        (n.note || "").toLowerCase().includes(q) ||
        (n.summary || "").toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q)
      );
    });
    if (!hit) return false;
  }
  return true;
}

function getVisibleRootIdsForStage() {
  const forest = activeForest();
  if (state.activeRootId && forest.nodes[state.activeRootId]) {
    return [state.activeRootId];
  }
  const visibleTrees = forest.trees.filter(isTreeVisible);
  const branched = visibleTrees.filter((tr) => tr.nodeCount > 1);
  if (branched.length > 0) return branched.map((tr) => tr.rootId);
  return visibleTrees.slice(0, 12).map((tr) => tr.rootId);
}

function getAncestorSet(nodeId) {
  const forest = activeForest();
  const set = new Set();
  let cur = nodeId;
  while (cur && !set.has(cur)) {
    set.add(cur);
    cur = forest.nodes[cur]?.parentId || null;
  }
  return set;
}

function getDescendantSet(nodeId) {
  const forest = activeForest();
  const set = new Set();
  const stack = [nodeId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || set.has(id)) continue;
    set.add(id);
    const kids = forest.nodes[id]?.childIds || [];
    for (const cid of kids) stack.push(cid);
  }
  return set;
}

async function ensureNodeDetail(conversationId) {
  if (!conversationId) return;
  if (state.demoMode) return;
  if (state.detailsCache.has(conversationId)) return;
  state.loadingDetailId = conversationId;
  renderInspectorOnly();
  try {
    const res = await callBackend("app_get_conversation_detail", { conversationId });
    if (res) {
      state.detailsCache.set(conversationId, res);
    }
  } catch {
    /* ignore */
  } finally {
    if (state.loadingDetailId === conversationId) {
      state.loadingDetailId = null;
    }
    renderInspectorOnly();
  }
}

function getTurnsForNode(id) {
  if (state.demoMode) {
    return activeData()?.detailsById?.[id] || [];
  }
  return state.detailsCache.get(id)?.turns || [];
}

async function refreshForest(showFeedback = true, opts = {}) {
  if (state.demoMode) {
    state.demoData = buildDemoPayload(state.prefs.lang);
    render();
    if (showFeedback) showToast(t("toastRefreshed"));
    return;
  }
  state.detailsCache.clear();
  try {
    const res = await callBackend("app_get_forest", {
      focusConversationId:
        (IS_SIDECAR ? window.sidecar.conversationId : null) ||
        state.selectedNodeId ||
        undefined,
    });
    if (res && res.forest) {
      applyPayload(res, { fit: opts.fit });
      if (showFeedback) showToast(t("toastRefreshed"));
    }
  } catch (err) {
    showToast(String(err?.message || err));
  }
}

async function persistPrefs(patch) {
  state.prefs = { ...state.prefs, ...patch };
  if (state.demoMode && patch.lang) {
    state.demoData = buildDemoPayload(state.prefs.lang);
  }
  if (!state.demoMode && state.connected) {
    try {
      await callBackend("app_save_prefs", patch);
    } catch {
      /* ignore */
    }
  }
}

/**
 * 1-Click Automatic Branch Creation (NO prompt typing, NO manual copy-paste).
 * Automatically inherits parent context up to `forkTurnIndex`, creates a real
 * Antigravity conversation via ConversationService, links it in the tree, and
 * immediately opens it via window.sidecar.ui.toggleConversation(childId).
 */
async function executeAutoCreateBranch({
  parentId,
  forkTurnIndex = null,
  branchTitle = "",
  prompt = "",
  contextMode = "summary",
  status = "active",
  note = "",
}) {
  if (state.demoMode) {
    showToast(t("toastDemoReadonly"));
    return false;
  }
  if (state.creatingBranch) return false;
  state.creatingBranch = true;
  showToast(t("creatingBranch"));

  try {
    const res = await callBackend("app_create_branch", {
      parentId,
      forkTurnIndex:
        Number.isInteger(forkTurnIndex) && forkTurnIndex > 0 ? forkTurnIndex : undefined,
      branchTitle: branchTitle || undefined,
      prompt: prompt || undefined,
      contextMode,
      status,
      note: note || undefined,
    });

    if (res && res.ok && res.forest) {
      state.modal = null;
      applyPayload(res, { focusId: res.childId });
      showToast(t("toastBranchCreatedAndOpened"));
      if (res.childId) {
        openConversationInHost(res.childId);
      }
      return true;
    }

    // Secondary path when running in MCP App aux_pane with message capability
    if (
      !IS_SIDECAR &&
      mcpApp &&
      res?.needsHostFallback &&
      state.hostCaps?.message &&
      res.handoffPrompt
    ) {
      const msgRes = await mcpApp.sendMessage({
        role: "user",
        content: [{ type: "text", text: res.handoffPrompt }],
        _meta: { "com.google.antigravity/message": { target: "new" } },
      });
      const newId =
        msgRes?._meta?.["com.google.antigravity/message"]?.conversationId;
      if (newId && !msgRes.isError) {
        const linked = await callBackend("app_register_branch_edge", {
          childId: newId,
          parentId,
          forkTurnIndex: forkTurnIndex || undefined,
          origin: "plugin_branch",
          label: branchTitle || res.branchTitle,
          status,
          note,
        });
        state.modal = null;
        if (linked?.forest) applyPayload(linked, { focusId: newId });
        else await refreshForest(false);
        showToast(t("toastBranchCreatedAndOpened"));
        return true;
      }
    }

    showToast(res?.error || "Failed to create child branch");
    return false;
  } catch (err) {
    showToast(String(err?.message || err));
    return false;
  } finally {
    state.creatingBranch = false;
  }
}

// ============================================================
// SVG Pan / Zoom / Fit Helpers
// ============================================================

function applyViewportTransform() {
  const g = document.getElementById("viewport-transform");
  if (g) {
    g.setAttribute(
      "transform",
      `translate(${state.transform.x.toFixed(1)}, ${state.transform.y.toFixed(1)}) scale(${state.transform.scale.toFixed(3)})`
    );
  }
  const readout = document.getElementById("zoom-readout");
  if (readout) {
    readout.textContent = `${Math.round(state.transform.scale * 100)}%`;
  }
}

function fitToView() {
  const stage = document.getElementById("stage-el");
  const layout = state.lastLayout;
  if (!stage || !layout || layout.nodes.length === 0) return;
  const vw = Math.max(260, stage.clientWidth);
  const vh = Math.max(240, stage.clientHeight);
  const pad = 48;
  const bw = Math.max(CARD_W, layout.bounds.width);
  const bh = Math.max(CARD_H, layout.bounds.height);
  const scale = Math.min(
    1.12,
    Math.max(0.35, Math.min((vw - pad * 2) / bw, (vh - pad * 2) / bh))
  );
  const cx = layout.bounds.minX + bw / 2;
  const cy = layout.bounds.minY + bh / 2;
  state.transform = {
    scale,
    x: vw / 2 - cx * scale,
    y: vh / 2 - cy * scale,
  };
  applyViewportTransform();
}

function focusNodeInView(nodeId) {
  const stage = document.getElementById("stage-el");
  const layout = state.lastLayout;
  if (!stage || !layout) return;
  const pos = layout.posById.get(nodeId);
  if (!pos) return;
  const vw = Math.max(260, stage.clientWidth);
  const vh = Math.max(240, stage.clientHeight);
  const scale = Math.max(0.85, Math.min(1.05, state.transform.scale));
  state.transform = {
    scale,
    x: vw / 2 - (pos.x + pos.w / 2) * scale,
    y: vh / 2 - (pos.y + pos.h / 2) * scale,
  };
  applyViewportTransform();
}

function zoomBy(factor, pivotX = null, pivotY = null) {
  const stage = document.getElementById("stage-el");
  if (!stage) return;
  const px = pivotX ?? stage.clientWidth / 2;
  const py = pivotY ?? stage.clientHeight / 2;
  const oldScale = state.transform.scale;
  const newScale = Math.min(2.0, Math.max(0.28, oldScale * factor));
  const ratio = newScale / oldScale;
  state.transform = {
    scale: newScale,
    x: px - (px - state.transform.x) * ratio,
    y: py - (py - state.transform.y) * ratio,
  };
  applyViewportTransform();
}

function setHoverHighlight(nodeId) {
  const svg = document.getElementById("graph-svg");
  if (!svg) return;
  const cards = svg.querySelectorAll("[data-node-card]");
  const edges = svg.querySelectorAll("[data-edge-child]");
  if (!nodeId) {
    cards.forEach((el) => el.classList.remove("dimmed"));
    edges.forEach((el) => {
      el.classList.remove("dimmed");
      el.classList.remove("highlighted");
    });
    return;
  }
  const ancestors = getAncestorSet(nodeId);
  cards.forEach((el) => {
    const id = el.getAttribute("data-node-card");
    el.classList.toggle("dimmed", !ancestors.has(id));
  });
  edges.forEach((el) => {
    const cid = el.getAttribute("data-edge-child");
    const onPath = ancestors.has(cid);
    el.classList.toggle("highlighted", onPath);
    el.classList.toggle("dimmed", !onPath);
  });
}

// ============================================================
// Render Functions
// ============================================================

function renderBrandSvg() {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="6" cy="18" r="2.5"></circle>
    <circle cx="6" cy="6" r="2.5"></circle>
    <circle cx="18" cy="8" r="2.5"></circle>
    <path d="M6 15.5V8.5"></path>
    <path d="M6 13c0-3 4-5 9.5-5" stroke="#34D399"></path>
  </svg>`;
}

function renderTopbar() {
  const forest = activeForest();
  const data = activeData();
  const apiLive = Boolean(data?.capabilities?.conversationServiceSynced);
  const langLabel = state.prefs.lang === "zh-CN" ? "EN" : "中文";

  return `<header class="topbar">
    <div class="brand">
      <button class="btn btn-ghost btn-icon" data-action="toggle-sidebar" title="Toggle sidebar">☰</button>
      <div class="brand-icon">${renderBrandSvg()}</div>
      <span class="brand-title">${esc(t("appTitle"))}</span>
      <span class="sync-pill" title="${esc(t("statsSummary", {
        convs: forest.stats.totalConversations,
        trees: forest.stats.branchedTreeCount,
        edges: forest.stats.totalBranchEdges,
      }))}">
        <span class="sync-dot ${apiLive ? "" : "local"}"></span>
        ${state.demoMode ? esc(t("demoPreview")) : esc(apiLive ? t("apiLive") : t("apiLocal"))}
      </span>
    </div>

    <div class="toolbar-group">
      <div class="segmented" role="group">
        <button class="${state.prefs.viewMode === "graph" ? "active" : ""}" data-action="set-view" data-val="graph">${esc(t("viewGraph"))}</button>
        <button class="${state.prefs.viewMode === "outline" ? "active" : ""}" data-action="set-view" data-val="outline">${esc(t("viewOutline"))}</button>
      </div>

      ${state.prefs.viewMode === "graph" ? `
      <div class="segmented" role="group">
        <button class="${state.prefs.orientation === "horizontal" ? "active" : ""}" data-action="set-orient" data-val="horizontal">${esc(t("orientH"))}</button>
        <button class="${state.prefs.orientation === "vertical" ? "active" : ""}" data-action="set-orient" data-val="vertical">${esc(t("orientV"))}</button>
      </div>` : ""}

      <button class="btn btn-sm" data-action="open-export" title="${esc(t("exportTree"))}">↗ ${esc(t("exportTree"))}</button>
      <button class="btn btn-sm" data-action="toggle-demo">${esc(state.demoMode ? t("exitDemo") : t("demoPreview"))}</button>
      <button class="btn btn-sm" data-action="refresh" title="${esc(t("refresh"))}">↻ ${esc(t("refresh"))}</button>
      <button class="btn btn-ghost btn-sm" data-action="toggle-lang">${langLabel}</button>
    </div>
  </header>`;
}

function renderBanner() {
  if (state.demoMode) {
    return `<div class="banner banner-demo">
      <span>✦ ${esc(t("demoBanner"))}</span>
      <button class="btn btn-sm btn-primary" data-action="toggle-demo">${esc(t("exitDemo"))}</button>
    </div>`;
  }
  const forest = activeForest();
  if (!state.loading && forest.stats.branchedTreeCount === 0 && forest.stats.totalConversations > 0) {
    return `<div class="banner banner-hint">
      <span>${esc(t("quickBranchHint"))}</span>
      <button class="btn btn-sm" data-action="toggle-demo">${esc(t("tryDemoBtn"))}</button>
    </div>`;
  }
  return "";
}

function renderSidebar() {
  const forest = activeForest();
  const visibleTrees = forest.trees.filter(isTreeVisible);
  const branched = visibleTrees.filter((tr) => tr.nodeCount > 1);
  const standalone = visibleTrees.filter((tr) => tr.nodeCount <= 1);

  const renderItem = (tr) => {
    const isActive = state.activeRootId === tr.rootId;
    return `<div class="tree-item ${isActive ? "active" : ""}" data-action="select-tree" data-root-id="${esc(tr.rootId)}">
      <div class="tree-item-top">
        <span class="tree-item-title">${tr.pinned ? "📌 " : ""}${tr.starred ? "★ " : ""}${esc(tr.rootTitle)}</span>
        ${tr.nodeCount > 1
          ? `<span class="badge badge-accent">${esc(t("nodesCount", { n: tr.nodeCount }))}</span>`
          : `<span class="badge">${esc(t("turnsCount", { n: forest.nodes[tr.rootId]?.turnCount || 0 }))}</span>`}
      </div>
      <div class="tree-item-meta">
        ${tr.hasCurrent ? `<span class="badge badge-current">${esc(t("currentBadge"))}</span>` : ""}
        ${tr.branchCount > 0 ? `<span>⎇ ${esc(t("branchesCount", { n: tr.branchCount }))}</span>` : ""}
        <span>${esc(formatRelTime(tr.latestUpdatedAt))}</span>
      </div>
    </div>`;
  };

  return `<aside class="sidebar ${state.sidebarOpen ? "" : "collapsed"}">
    <div class="sidebar-controls">
      <input
        type="search"
        id="search-input"
        class="search-input"
        placeholder="${esc(t("searchPlaceholder"))}"
        value="${esc(state.searchQuery)}"
      />
      <div class="filter-row">
        <button class="chip ${state.filterMode === "all" ? "active" : ""}" data-action="set-filter" data-val="all">${esc(t("allTrees"))}</button>
        <button class="chip ${state.filterMode === "branched" ? "active" : ""}" data-action="set-filter" data-val="branched">${esc(t("branchedOnly"))} (${forest.stats.branchedTreeCount})</button>
        <button class="chip ${state.filterMode === "starred" ? "active" : ""}" data-action="set-filter" data-val="starred">${esc(t("starredOnly"))}</button>
        <button class="chip ${state.prefs.showArchived ? "active" : ""}" data-action="toggle-archived">${esc(t("showArchived"))}</button>
        <button class="chip ${state.prefs.showSubagents ? "active" : ""}" data-action="toggle-subagents">${esc(t("showSubagents"))}</button>
      </div>
      ${forest.projects.length > 1 ? `
      <select id="project-select" class="search-input">
        <option value="all">${esc(t("projectAll"))}</option>
        ${forest.projects.map((p) => `<option value="${esc(p)}" ${state.projectFilter === p ? "selected" : ""}>${esc(p)}</option>`).join("")}
      </select>` : ""}
    </div>

    <div class="tree-list">
      ${branched.length > 0 ? `
        <div class="list-section-title">${esc(t("treesHeader"))} (${branched.length})</div>
        ${branched.map(renderItem).join("")}
      ` : ""}
      ${standalone.length > 0 ? `
        <div class="list-section-title">${esc(t("standaloneHeader"))} (${standalone.length})</div>
        ${standalone.map(renderItem).join("")}
      ` : ""}
      ${visibleTrees.length === 0 ? `
        <div class="empty-state">
          <div style="font-weight:600;margin-bottom:4px;">${esc(t("emptyStateTitle"))}</div>
          <div style="font-size:11.5px;">${esc(t("emptyStateDesc"))}</div>
        </div>` : ""}
    </div>

    <div class="sidebar-footer">
      <span>${esc(t("statsSummary", {
        convs: forest.stats.totalConversations,
        trees: forest.stats.branchedTreeCount,
        edges: forest.stats.totalBranchEdges,
      }))}</span>
    </div>
  </aside>`;
}

function renderGraphStage() {
  const forest = activeForest();
  const roots = getVisibleRootIdsForStage();
  if (roots.length === 0) {
    state.lastLayout = null;
    return `<main id="stage-el" class="stage">
      <div class="empty-state">
        <div style="font-weight:650;font-size:14px;margin-bottom:6px;">${esc(t("emptyStateTitle"))}</div>
        <div>${esc(t("emptyStateDesc"))}</div>
      </div>
    </main>`;
  }

  const layout = computeTreeLayout(forest.nodes, roots, {
    orientation: state.prefs.orientation,
    collapsedIds: state.collapsedIds,
    visibleFilter: isNodeVisible,
  });
  state.lastLayout = layout;

  const edgesSvg = layout.edges
    .map((e) => {
      const pill = e.forkTurnIndex
        ? `<g class="edge-pill" data-edge-child="${esc(e.childId)}">
             <rect class="edge-pill-bg" x="${(e.labelX - 19).toFixed(1)}" y="${(e.labelY - 10).toFixed(1)}" width="38" height="20" rx="10" stroke="${esc(e.color)}"></rect>
             <text class="edge-pill-text" x="${e.labelX.toFixed(1)}" y="${e.labelY.toFixed(1)}">@T${e.forkTurnIndex}</text>
           </g>`
        : "";
      return `<g>
        <path
          class="edge-path ${e.dashed ? "dashed" : ""}"
          data-edge-child="${esc(e.childId)}"
          d="${e.path}"
          stroke="${esc(e.color)}"
        ></path>
        ${pill}
      </g>`;
    })
    .join("");

  const nodesSvg = layout.nodes
    .map(({ id, node, x, y, w, h, hasChildren, collapsed, hiddenCount }) => {
      const isSelected = state.selectedNodeId === id;
      const statusKey = `status_${node.status || "active"}`;
      const originKey = `origin_${node.origin || "root"}`;
      return `<foreignObject x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w}" height="${h}" style="overflow:visible;">
        <div
          xmlns="http://www.w3.org/1999/xhtml"
          class="node-card ${isSelected ? "selected" : ""} ${node.isCurrent ? "current" : ""}"
          data-node-card="${esc(id)}"
          data-action="select-node"
          data-node-id="${esc(id)}"
          title="${canOpenConversation() ? esc(t("openChatHint")) : esc(node.displayTitle)}"
        >
          <div class="node-rail" style="background:${esc(node.color)};"></div>
          <div class="node-head">
            ${node.isCurrent ? `<span class="current-pulse" title="${esc(t("currentBadge"))}"></span>` : ""}
            <span class="node-title" title="${esc(node.displayTitle)}">${node.starred ? "★ " : ""}${esc(node.displayTitle)}</span>
            <button
              class="node-quick-add"
              data-action="instant-branch"
              data-node-id="${esc(id)}"
              title="${esc(t("btnCreateBranch"))}"
            >+</button>
          </div>
          <div class="node-summary">${esc(node.note || node.summary || node.title)}</div>
          <div class="node-foot">
            <div class="node-tags">
              <span class="status-pill status-${esc(node.status || "active")}">${esc(t(statusKey))}</span>
              <span>${esc(t("turnsCount", { n: node.turnCount }))}</span>
              <span>· ${esc(t(originKey))}</span>
            </div>
            <span>${esc(formatRelTime(node.updatedAt))}</span>
          </div>
          ${hasChildren ? `<button
            class="collapse-btn"
            data-action="toggle-collapse"
            data-node-id="${esc(id)}"
            title="${esc(collapsed ? t("expandSubtree") : t("collapseSubtree"))}"
          >${collapsed ? `+${hiddenCount}` : `−`}</button>` : ""}
        </div>
      </foreignObject>`;
    })
    .join("");

  return `<main id="stage-el" class="stage">
    <svg id="graph-svg" class="graph-viewport">
      <g id="viewport-transform" transform="translate(${state.transform.x.toFixed(1)}, ${state.transform.y.toFixed(1)}) scale(${state.transform.scale.toFixed(3)})">
        ${edgesSvg}
        ${nodesSvg}
      </g>
    </svg>
    <div class="canvas-controls">
      <button class="btn btn-ghost btn-icon" data-action="zoom-out" title="${esc(t("zoomOut"))}">−</button>
      <span id="zoom-readout" class="zoom-readout">${Math.round(state.transform.scale * 100)}%</span>
      <button class="btn btn-ghost btn-icon" data-action="zoom-in" title="${esc(t("zoomIn"))}">+</button>
      <button class="btn btn-ghost btn-sm" data-action="fit-view">${esc(t("fitView"))}</button>
      ${activeData()?.currentConversationId ? `<button class="btn btn-ghost btn-sm" data-action="focus-current">◎ ${esc(t("focusCurrent"))}</button>` : ""}
    </div>
  </main>`;
}

function renderOutlineStage() {
  const forest = activeForest();
  const roots = getVisibleRootIdsForStage();
  const rows = [];

  function walk(id, depth) {
    const n = forest.nodes[id];
    if (!n || !isNodeVisible(n)) return;
    const kids = (n.childIds || []).filter((cid) => isNodeVisible(forest.nodes[cid]));
    const collapsed = state.collapsedIds.has(id);
    const isSelected = state.selectedNodeId === id;
    rows.push(`<div
      class="outline-row ${isSelected ? "selected" : ""}"
      style="margin-left:${depth * 22}px;border-left:3.5px solid ${esc(n.color)};"
      data-action="select-node"
      data-node-id="${esc(id)}"
    >
      ${kids.length > 0
        ? `<button class="btn btn-ghost btn-icon" style="width:20px;height:20px;font-size:11px;" data-action="toggle-collapse" data-node-id="${esc(id)}">${collapsed ? "▸" : "▾"}</button>`
        : `<span class="outline-branch-dot" style="background:${esc(n.color)};"></span>`}
      <div class="outline-main">
        <div class="outline-title-line">
          <span class="outline-title">${n.starred ? "★ " : ""}${esc(n.displayTitle)}</span>
          ${n.isCurrent ? `<span class="badge badge-current">${esc(t("currentBadge"))}</span>` : ""}
          ${n.forkTurnIndex ? `<span class="badge badge-accent">@T${n.forkTurnIndex}</span>` : ""}
          <span class="status-pill status-${esc(n.status || "active")}">${esc(t(`status_${n.status || "active"}`))}</span>
          <span class="badge">${esc(t("turnsCount", { n: n.turnCount }))}</span>
        </div>
        <div class="outline-sub">${esc(n.note || n.summary || n.title)}</div>
      </div>
      ${canOpenConversation() ? `<button class="btn btn-ghost btn-sm" data-action="open-chat" data-node-id="${esc(id)}">↗</button>` : ""}
      <button class="btn btn-primary btn-sm" data-action="instant-branch" data-node-id="${esc(id)}">+ ${esc(t("btnCreateBranch"))}</button>
    </div>`);
    if (!collapsed) {
      for (const cid of kids) walk(cid, depth + 1);
    }
  }

  for (const r of roots) walk(r, 0);

  return `<main id="stage-el" class="stage outline-mode">
    <div class="outline-tree">
      ${rows.length > 0 ? rows.join("") : `<div class="empty-state">${esc(t("emptyStateTitle"))}</div>`}
    </div>
  </main>`;
}

function renderInspectorInner() {
  const forest = activeForest();
  const node = state.selectedNodeId ? forest.nodes[state.selectedNodeId] : null;
  if (!node) return "";

  const parentNode = node.parentId ? forest.nodes[node.parentId] : null;
  const turns = getTurnsForNode(node.id);
  const isLoadingTurns = state.loadingDetailId === node.id;
  const canJump = canOpenConversation();
  const canMessage = !IS_SIDECAR && Boolean(state.hostCaps?.message);
  const canUpdateCtx = !IS_SIDECAR && Boolean(state.hostCaps?.updateModelContext);

  const forkChildrenByTurn = node.forkPoints || {};
  const siblingOrParent =
    (parentNode && parentNode.childIds.find((id) => id !== node.id)) ||
    node.childIds[0] ||
    node.parentId ||
    null;

  return `
    <div class="inspector-header">
      <div style="min-width:0;">
        <div style="font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(node.displayTitle)}</div>
        <div style="font-size:11px;color:var(--text-tertiary);font-family:var(--font-mono);">${esc(node.id.slice(0, 18))}…</div>
      </div>
      <button class="btn btn-ghost btn-icon" data-action="close-inspector" title="${esc(t("close"))}">✕</button>
    </div>
    <div class="inspector-body">
      <div class="action-grid">
        <button class="btn btn-primary btn-sm" data-action="instant-branch" data-node-id="${esc(node.id)}">⎇ ${esc(t("btnCreateBranch"))}</button>
        ${canJump
          ? `<button class="btn btn-sm" data-action="open-chat" data-node-id="${esc(node.id)}">↗ ${esc(t("btnOpenChat"))}</button>`
          : `<button class="btn btn-sm" data-action="copy-link" data-node-id="${esc(node.id)}">🔗 ${esc(t("btnCopyLink"))}</button>`}
        <button class="btn btn-sm" data-action="custom-branch" data-node-id="${esc(node.id)}">✎ ${esc(t("btnCustomBranch"))}</button>
        <button class="btn btn-sm" data-action="open-reparent" data-node-id="${esc(node.id)}">⇅ ${esc(t("btnReparent"))}</button>
        <button class="btn btn-sm" data-action="open-compare" data-node-id="${esc(node.id)}" ${siblingOrParent ? "" : "disabled"}>⇄ ${esc(t("btnCompare"))}</button>
        ${canJump ? `<button class="btn btn-sm" data-action="copy-link" data-node-id="${esc(node.id)}">🔗 ${esc(t("btnCopyLink"))}</button>` : ""}
        ${canMessage ? `<button class="btn btn-sm" data-action="send-jump-link" data-node-id="${esc(node.id)}">↗ ${esc(t("btnSendLink"))}</button>` : ""}
        ${canUpdateCtx ? `<button class="btn btn-sm" data-action="attach-context" data-node-id="${esc(node.id)}">📎 ${esc(t("btnAttachCtx"))}</button>` : ""}
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="chip ${node.starred ? "active" : ""}" data-action="toggle-star" data-node-id="${esc(node.id)}">${node.starred ? "★" : "☆"} ${esc(t("btnStar"))}</button>
        <button class="chip ${node.pinned ? "active" : ""}" data-action="toggle-pin" data-node-id="${esc(node.id)}">📌 ${esc(t("btnPin"))}</button>
        <button class="chip ${node.archived ? "active" : ""}" data-action="toggle-archive-node" data-node-id="${esc(node.id)}">${esc(node.archived ? t("btnUnarchive") : t("btnArchive"))}</button>
      </div>

      <div class="kv-grid">
        <div class="kv-box">
          <div class="kv-label">${esc(t("parentLabel"))}</div>
          <div class="kv-val">${parentNode
            ? `<a href="#" style="color:var(--accent);text-decoration:none;" data-action="select-node" data-node-id="${esc(parentNode.id)}">${esc(parentNode.displayTitle)}</a>`
            : esc(t("rootBadge"))}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">${esc(t("forkPointLabel"))}</div>
          <div class="kv-val">${node.forkTurnIndex ? esc(t("turnN", { n: node.forkTurnIndex })) : esc(t(`origin_${node.origin || "root"}`))}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">${esc(t("tokensLabel"))}</div>
          <div class="kv-val">${formatTokens(node.inputTokens + node.outputTokens)}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">${esc(t("modelLabel"))}</div>
          <div class="kv-val">${esc(node.primaryModel || "—")}</div>
        </div>
      </div>

      <form id="meta-form" style="display:flex;flex-direction:column;gap:9px;padding-top:4px;border-top:1px solid var(--border-secondary);">
        <div class="field">
          <label>${esc(t("branchLabel"))}</label>
          <input type="text" name="label" value="${esc(node.customLabel || "")}" placeholder="${esc(t("branchLabelPlaceholder"))}" />
        </div>
        <div class="field">
          <label>${esc(t("branchStatus"))}</label>
          <select name="status">
            ${STATUSES.map((st) => `<option value="${st}" ${node.status === st ? "selected" : ""}>${esc(t(`status_${st}`))}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label>${esc(t("branchColor"))}</label>
          <div class="color-swatches">
            ${PALETTE.map((c) => `<button type="button" class="swatch ${node.color?.toLowerCase() === c.toLowerCase() ? "active" : ""}" style="background:${c};" data-action="pick-meta-color" data-color="${c}"></button>`).join("")}
          </div>
          <input type="hidden" name="color" id="meta-color-input" value="${esc(node.color || "")}" />
        </div>
        <div class="field">
          <label>${esc(t("branchNote"))}</label>
          <textarea name="note" rows="3" placeholder="${esc(t("branchNotePlaceholder"))}">${esc(node.note || "")}</textarea>
        </div>
        <button type="submit" class="btn btn-sm">${esc(t("saveMeta"))}</button>
      </form>

      <div style="border-top:1px solid var(--border-secondary);padding-top:10px;">
        <div style="font-weight:700;font-size:12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
          <span>${esc(t("turnsTimeline"))} (${turns.length || node.turnCount})</span>
        </div>
        ${isLoadingTurns
          ? `<div style="color:var(--text-tertiary);font-size:12px;">${esc(t("loadingTurns"))}</div>`
          : turns.length === 0
            ? `<div style="color:var(--text-tertiary);font-size:12px;">${esc(t("noTurns"))}</div>`
            : `<div class="timeline">
                ${turns.map((turn) => {
                  const forkedKids = forkChildrenByTurn[String(turn.turnIndex)] || [];
                  return `<div class="turn-card">
                    <div class="turn-header">
                      <span class="turn-num">T${turn.turnIndex} · ${esc(formatRelTime(turn.createdAt))}</span>
                      <div style="display:flex;gap:4px;">
                        <button
                          class="btn btn-primary btn-sm"
                          style="padding:2px 7px;font-size:11px;"
                          data-action="instant-branch-turn"
                          data-node-id="${esc(node.id)}"
                          data-turn="${turn.turnIndex}"
                        >⎇ ${esc(t("branchFromTurn"))}</button>
                        <button
                          class="btn btn-ghost btn-sm"
                          style="padding:2px 6px;font-size:11px;"
                          data-action="custom-branch-turn"
                          data-node-id="${esc(node.id)}"
                          data-turn="${turn.turnIndex}"
                        >${esc(t("customBranchFromTurn"))}</button>
                      </div>
                    </div>
                    <div class="turn-user"><strong>${esc(t("userRole"))}:</strong> ${esc(turn.userPreview)}</div>
                    ${turn.assistantPreview ? `<div class="turn-assistant"><strong>${esc(t("assistantRole"))}:</strong> ${esc(turn.assistantPreview)}</div>` : ""}
                    ${forkedKids.length > 0 ? `<div class="turn-forks">
                      ${forkedKids.map((cid) => {
                        const cn = forest.nodes[cid];
                        return cn ? `<button class="fork-chip" data-action="select-node" data-node-id="${esc(cid)}" style="border-color:${esc(cn.color)};">↳ ${esc(cn.displayTitle)}</button>` : "";
                      }).join("")}
                    </div>` : ""}
                  </div>`;
                }).join("")}
              </div>`}
      </div>
    </div>
  `;
}

function renderInspector() {
  const open = Boolean(state.selectedNodeId && activeForest().nodes[state.selectedNodeId]);
  return `<aside id="inspector-el" class="inspector ${open ? "" : "hidden"}">
    ${open ? renderInspectorInner() : ""}
  </aside>`;
}

function renderInspectorOnly() {
  const el = document.getElementById("inspector-el");
  if (!el) return;
  const open = Boolean(state.selectedNodeId && activeForest().nodes[state.selectedNodeId]);
  el.classList.toggle("hidden", !open);
  el.innerHTML = open ? renderInspectorInner() : "";
}

// ============================================================
// Modals
// ============================================================

function renderModal() {
  const m = state.modal;
  if (!m) return "";
  const forest = activeForest();

  if (m.type === "create") {
    const parent = forest.nodes[m.parentId];
    if (!parent) return "";
    const turns = getTurnsForNode(parent.id);
    const maxT = Math.max(turns.length, parent.turnCount || 1);
    const selTurn = m.forkTurnIndex || maxT;
    const ctxMode = m.contextMode || "summary";

    return `<div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal">
        <div class="modal-head">
          <h3>⎇ ${esc(t("createModalTitle"))}</h3>
          <button class="btn btn-ghost btn-icon" data-action="close-modal">✕</button>
        </div>
        <form id="create-branch-form">
          <div class="modal-body">
            <div class="field">
              <label>${esc(t("createParent"))}</label>
              <input type="text" value="${esc(parent.displayTitle)}" disabled />
            </div>
            <div class="field">
              <label>${esc(t("createForkTurn"))}</label>
              <select name="forkTurnIndex">
                ${Array.from({ length: maxT }, (_, idx) => {
                  const tn = idx + 1;
                  const preview = turns[idx]?.userPreview || parent.turnsPreview?.[idx]?.userPreview || "";
                  const label = tn === maxT
                    ? `${t("createLatestTurn", { n: tn })}${preview ? ` — ${preview.slice(0, 42)}` : ""}`
                    : `${t("turnN", { n: tn })}${preview ? ` — ${preview.slice(0, 48)}` : ""}`;
                  return `<option value="${tn}" ${tn === selTurn ? "selected" : ""}>${esc(label)}</option>`;
                }).join("")}
              </select>
            </div>
            <div class="field">
              <label>${esc(t("createBranchTitle"))}</label>
              <input type="text" name="branchTitle" value="${esc(m.branchTitle || "")}" placeholder="${esc(t("createBranchTitlePlaceholder"))}" />
            </div>
            <div class="field">
              <label>${esc(t("createContextMode"))}</label>
              <div class="radio-cards">
                ${[
                  { val: "summary", title: t("ctxSummary"), desc: t("ctxSummaryDesc") },
                  { val: "verbatim", title: t("ctxVerbatim"), desc: t("ctxVerbatimDesc") },
                  { val: "empty", title: t("ctxEmpty"), desc: t("ctxEmptyDesc") },
                ].map((opt) => `
                  <div class="radio-card ${ctxMode === opt.val ? "active" : ""}" data-action="pick-ctx-mode" data-val="${opt.val}">
                    <div class="radio-card-title">${esc(opt.title)}</div>
                    <div class="radio-card-desc">${esc(opt.desc)}</div>
                  </div>
                `).join("")}
              </div>
              <input type="hidden" name="contextMode" value="${esc(ctxMode)}" />
            </div>
            <div class="field">
              <label>${esc(t("createPrompt"))}</label>
              <textarea name="prompt" rows="3" placeholder="${esc(t("createPromptPlaceholder"))}">${esc(m.prompt || "")}</textarea>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <div class="field">
                <label>${esc(t("branchStatus"))}</label>
                <select name="status">
                  ${STATUSES.map((st) => `<option value="${st}" ${st === "active" ? "selected" : ""}>${esc(t(`status_${st}`))}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label>${esc(t("createNote"))}</label>
                <input type="text" name="note" value="${esc(m.note || "")}" />
              </div>
            </div>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn" data-action="close-modal">${esc(t("cancel"))}</button>
            <button type="submit" class="btn btn-primary" ${m.submitting ? "disabled" : ""}>${esc(m.submitting ? t("creating") : t("createSubmit"))}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  if (m.type === "reparent") {
    const target = forest.nodes[m.childId];
    if (!target) return "";
    const disallowed = getDescendantSet(target.id);
    const candidates = Object.values(forest.nodes)
      .filter((n) => !disallowed.has(n.id) && !n.isSubagent)
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));

    return `<div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal">
        <div class="modal-head">
          <h3>⇅ ${esc(t("reparentTitle"))}</h3>
          <button class="btn btn-ghost btn-icon" data-action="close-modal">✕</button>
        </div>
        <form id="reparent-form">
          <div class="modal-body">
            <div class="field">
              <label>${esc(t("reparentTarget"))}</label>
              <input type="text" value="${esc(target.displayTitle)}" disabled />
            </div>
            <div class="field">
              <label>${esc(t("reparentParent"))}</label>
              <select name="parentId">
                <option value="">${esc(t("reparentNoParent"))}</option>
                ${candidates.map((c) => `<option value="${esc(c.id)}" ${target.parentId === c.id ? "selected" : ""}>${esc(c.displayTitle)} (${c.turnCount}T)</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label>${esc(t("reparentTurn"))}</label>
              <input type="number" min="1" name="forkTurnIndex" value="${target.forkTurnIndex || ""}" placeholder="e.g. 2" />
            </div>
          </div>
          <div class="modal-foot" style="justify-content:space-between;">
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-sm" data-action="reparent-detach">${esc(t("reparentDetach"))}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="reparent-reset">${esc(t("reparentResetAuto"))}</button>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn" data-action="close-modal">${esc(t("cancel"))}</button>
              <button type="submit" class="btn btn-primary">${esc(t("reparentSave"))}</button>
            </div>
          </div>
        </form>
      </div>
    </div>`;
  }

  if (m.type === "compare") {
    const allNodes = Object.values(forest.nodes)
      .filter((n) => !n.isSubagent)
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const cmp = m.data;
    const canAttach = !IS_SIDECAR && Boolean(state.hostCaps?.updateModelContext);

    return `<div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal modal-wide">
        <div class="modal-head">
          <h3>⇄ ${esc(t("compareTitle"))}</h3>
          <button class="btn btn-ghost btn-icon" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div class="field">
              <label>${esc(t("compareBranchA"))}</label>
              <select id="cmp-select-a">
                ${allNodes.map((n) => `<option value="${esc(n.id)}" ${m.idA === n.id ? "selected" : ""}>${esc(n.displayTitle)}</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label>${esc(t("compareBranchB"))}</label>
              <select id="cmp-select-b">
                ${allNodes.map((n) => `<option value="${esc(n.id)}" ${m.idB === n.id ? "selected" : ""}>${esc(n.displayTitle)}</option>`).join("")}
              </select>
            </div>
          </div>

          ${m.loading ? `<div style="color:var(--text-secondary);">${esc(t("loadingTurns"))}</div>` : cmp && cmp.ok ? `
            <div class="kv-box" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
              <span><strong>${esc(t("compareLca"))}:</strong> ${esc(cmp.lcaTitle || "—")}</span>
              <span class="badge badge-accent">${cmp.divergeAfterTurn > 0 ? esc(t("compareDivergedAfter", { n: cmp.divergeAfterTurn })) : esc(t("compareNoShared"))}</span>
            </div>

            ${cmp.sharedTurns.length > 0 ? `
              <details>
                <summary style="cursor:pointer;font-weight:600;font-size:12px;color:var(--text-secondary);">${esc(t("compareSharedTurns", { n: cmp.sharedTurns.length }))}</summary>
                <div class="timeline" style="margin-top:6px;">
                  ${cmp.sharedTurns.map((st) => `<div class="turn-card">
                    <div class="turn-num">T${st.turnIndex}</div>
                    <div class="turn-user">${esc(st.userPreview)}</div>
                  </div>`).join("")}
                </div>
              </details>
            ` : ""}

            <div class="compare-cols">
              ${[cmp.branchA, cmp.branchB].map((br) => `
                <div class="compare-col">
                  <div class="compare-col-head">
                    <span style="font-weight:700;border-left:3.5px solid ${esc(br.color)};padding-left:7px;">${esc(br.title)}</span>
                    <span class="badge">${formatTokens(br.totalTokens)} tok</span>
                  </div>
                  <div style="font-size:11px;color:var(--text-tertiary);">${esc(t("compareOnlyIn", { n: br.divergingTurns.length }))}</div>
                  ${br.divergingTurns.length === 0
                    ? `<div style="color:var(--text-tertiary);font-size:12px;">${esc(t("compareNone"))}</div>`
                    : br.divergingTurns.map((dt) => `<div class="turn-card">
                        <div class="turn-num">T${dt.turnIndex}</div>
                        <div class="turn-user"><strong>${esc(t("userRole"))}:</strong> ${esc(dt.userPreview)}</div>
                        ${dt.assistantPreview ? `<div class="turn-assistant"><strong>${esc(t("assistantRole"))}:</strong> ${esc(dt.assistantPreview)}</div>` : ""}
                      </div>`).join("")}
                </div>
              `).join("")}
            </div>
          ` : ""}
        </div>
        <div class="modal-foot">
          ${canAttach && cmp?.ok ? `<button class="btn" data-action="attach-compare-ctx">📎 ${esc(t("compareAttach"))}</button>` : ""}
          <button class="btn btn-primary" data-action="close-modal">${esc(t("close"))}</button>
        </div>
      </div>
    </div>`;
  }

  if (m.type === "export") {
    return `<div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal">
        <div class="modal-head">
          <h3>↗ ${esc(t("exportTitle"))}</h3>
          <button class="btn btn-ghost btn-icon" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          <div class="segmented" style="align-self:flex-start;">
            <button class="${m.format === "markdown" ? "active" : ""}" data-action="set-export-format" data-val="markdown">${esc(t("exportMarkdown"))}</button>
            <button class="${m.format === "mermaid" ? "active" : ""}" data-action="set-export-format" data-val="mermaid">${esc(t("exportMermaid"))}</button>
            <button class="${m.format === "json" ? "active" : ""}" data-action="set-export-format" data-val="json">${esc(t("exportJson"))}</button>
          </div>
          <div class="code-box">${esc(m.content || "")}</div>
        </div>
        <div class="modal-foot">
          <button class="btn" data-action="close-modal">${esc(t("close"))}</button>
          <button class="btn btn-primary" data-action="copy-export">${esc(t("copy"))}</button>
        </div>
      </div>
    </div>`;
  }

  return "";
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;
  root.innerHTML = `
    ${renderTopbar()}
    ${renderBanner()}
    <div class="workspace">
      ${renderSidebar()}
      ${state.prefs.viewMode === "graph" ? renderGraphStage() : renderOutlineStage()}
      ${renderInspector()}
    </div>
    ${renderModal()}
  `;
  bindDynamicInteractions();
  renderToastOnly();
}

// ============================================================
// Event Handling & Interactions
// ============================================================

const dragState = {
  active: false,
  startX: 0,
  startY: 0,
  origX: 0,
  origY: 0,
  svg: null,
};

window.addEventListener(
  "mousemove",
  (e) => {
    if (!dragState.active) return;
    state.transform.x = dragState.origX + (e.clientX - dragState.startX);
    state.transform.y = dragState.origY + (e.clientY - dragState.startY);
    applyViewportTransform();
  },
  { passive: true }
);

window.addEventListener("mouseup", () => {
  if (!dragState.active) return;
  dragState.active = false;
  if (dragState.svg) dragState.svg.classList.remove("dragging");
  dragState.svg = null;
});

function bindDynamicInteractions() {
  const searchEl = document.getElementById("search-input");
  if (searchEl) {
    searchEl.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nextEl = document.getElementById("search-input");
      if (nextEl) {
        nextEl.focus();
        nextEl.setSelectionRange(pos, pos);
      }
    });
  }

  const projEl = document.getElementById("project-select");
  if (projEl) {
    projEl.addEventListener("change", (e) => {
      state.projectFilter = e.target.value;
      render();
      if (state.prefs.viewMode === "graph") requestAnimationFrame(() => fitToView());
    });
  }

  const metaForm = document.getElementById("meta-form");
  if (metaForm) {
    metaForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.demoMode) {
        showToast(t("toastDemoReadonly"));
        return;
      }
      const fd = new FormData(metaForm);
      const res = await callBackend("app_update_node_meta", {
        conversationId: state.selectedNodeId,
        label: String(fd.get("label") || ""),
        status: String(fd.get("status") || "active"),
        color: String(fd.get("color") || ""),
        note: String(fd.get("note") || ""),
      });
      if (res?.forest) {
        applyPayload(res, { focusId: state.selectedNodeId, fit: false });
        showToast(t("saved"));
      }
    });
  }

  const createForm = document.getElementById("create-branch-form");
  if (createForm) {
    createForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(createForm);
      const parentId = state.modal.parentId;
      const forkTurnIndex = Number(fd.get("forkTurnIndex")) || 1;
      const branchTitle = String(fd.get("branchTitle") || "").trim();
      const prompt = String(fd.get("prompt") || "").trim();
      const contextMode = String(fd.get("contextMode") || "summary");
      const status = String(fd.get("status") || "active");
      const note = String(fd.get("note") || "").trim();

      state.modal = {
        ...state.modal,
        forkTurnIndex,
        branchTitle,
        prompt,
        contextMode,
        note,
        submitting: true,
      };
      render();

      const ok = await executeAutoCreateBranch({
        parentId,
        forkTurnIndex,
        branchTitle,
        prompt,
        contextMode,
        status,
        note,
      });
      if (!ok && state.modal) {
        state.modal = { ...state.modal, submitting: false };
        render();
      }
    });
  }

  const reparentForm = document.getElementById("reparent-form");
  if (reparentForm) {
    reparentForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (state.demoMode) {
        showToast(t("toastDemoReadonly"));
        return;
      }
      const fd = new FormData(reparentForm);
      const parentId = String(fd.get("parentId") || "").trim();
      const forkTurnRaw = String(fd.get("forkTurnIndex") || "").trim();
      const forkTurnIndex = forkTurnRaw ? Number(forkTurnRaw) : undefined;
      const res = await callBackend("app_register_branch_edge", {
        childId: state.modal.childId,
        parentId: parentId || undefined,
        detach: !parentId,
        forkTurnIndex: Number.isInteger(forkTurnIndex) && forkTurnIndex > 0 ? forkTurnIndex : undefined,
        origin: "manual",
      });
      if (res && res.ok && res.forest) {
        state.modal = null;
        applyPayload(res, { focusId: res.childId });
        showToast(t("toastEdgeUpdated"));
      } else if (res?.error) {
        showToast(res.error);
      }
    });
  }

  const cmpA = document.getElementById("cmp-select-a");
  const cmpB = document.getElementById("cmp-select-b");
  if (cmpA && cmpB) {
    const onCmpChange = () => openCompareModal(cmpA.value, cmpB.value);
    cmpA.addEventListener("change", onCmpChange);
    cmpB.addEventListener("change", onCmpChange);
  }

  const svg = document.getElementById("graph-svg");
  if (svg) {
    svg.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("[data-node-card]")) return;
      dragState.active = true;
      dragState.startX = e.clientX;
      dragState.startY = e.clientY;
      dragState.origX = state.transform.x;
      dragState.origY = state.transform.y;
      dragState.svg = svg;
      svg.classList.add("dragging");
    });

    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = svg.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false }
    );

    svg.querySelectorAll("[data-node-card]").forEach((card) => {
      const id = card.getAttribute("data-node-card");
      card.addEventListener("mouseenter", () => setHoverHighlight(id));
      card.addEventListener("mouseleave", () => setHoverHighlight(null));
      card.addEventListener("dblclick", (e) => {
        if (e.target.closest("button")) return;
        if (!state.demoMode) openConversationInHost(id);
      });
    });
  }
}

async function openCompareModal(idA, idB) {
  const forest = activeForest();
  if (!idA || !forest.nodes[idA]) return;
  let targetB = idB;
  if (!targetB || !forest.nodes[targetB]) {
    const nA = forest.nodes[idA];
    const parent = nA.parentId ? forest.nodes[nA.parentId] : null;
    targetB =
      (parent && parent.childIds.find((c) => c !== idA)) ||
      nA.childIds[0] ||
      nA.parentId ||
      Object.keys(forest.nodes).find((k) => k !== idA);
  }
  if (!targetB) return;

  state.modal = { type: "compare", idA, idB: targetB, loading: true, data: null };
  render();

  if (state.demoMode) {
    const data = activeData();
    const nA = forest.nodes[idA];
    const nB = forest.nodes[targetB];
    const tA = data.detailsById[idA] || [];
    const tB = data.detailsById[targetB] || [];
    let shared = 0;
    while (
      shared < tA.length &&
      shared < tB.length &&
      tA[shared].userText === tB[shared].userText
    ) {
      shared++;
    }
    const ancA = [];
    let c = idA;
    while (c) {
      ancA.unshift(c);
      c = forest.nodes[c]?.parentId;
    }
    const ancB = [];
    c = targetB;
    while (c) {
      ancB.unshift(c);
      c = forest.nodes[c]?.parentId;
    }
    let lcaId = null;
    for (let i = 0; i < Math.min(ancA.length, ancB.length); i++) {
      if (ancA[i] === ancB[i]) lcaId = ancA[i];
      else break;
    }
    state.modal = {
      type: "compare",
      idA,
      idB: targetB,
      loading: false,
      data: {
        ok: true,
        lcaId,
        lcaTitle: lcaId ? forest.nodes[lcaId]?.displayTitle : null,
        divergeAfterTurn: shared,
        sharedTurns: tA.slice(0, shared),
        branchA: {
          id: nA.id,
          title: nA.displayTitle,
          color: nA.color,
          totalTokens: nA.inputTokens + nA.outputTokens,
          divergingTurns: tA.slice(shared),
        },
        branchB: {
          id: nB.id,
          title: nB.displayTitle,
          color: nB.color,
          totalTokens: nB.inputTokens + nB.outputTokens,
          divergingTurns: tB.slice(shared),
        },
      },
    };
    render();
    return;
  }

  try {
    const cmp = await callBackend("app_compare_branches", {
      conversationIdA: idA,
      conversationIdB: targetB,
    });
    state.modal = { type: "compare", idA, idB: targetB, loading: false, data: cmp };
    render();
  } catch (err) {
    state.modal = null;
    render();
    showToast(String(err?.message || err));
  }
}

async function openExportModal(format = "markdown") {
  if (state.demoMode) {
    const forest = activeForest();
    const lines = [];
    function walk(id, pfx, last, root) {
      const n = forest.nodes[id];
      const conn = root ? "" : last ? "└── " : "├── ";
      const fork = n.forkTurnIndex ? ` (@T${n.forkTurnIndex})` : "";
      lines.push(`${pfx}${conn}[${n.displayTitle}](conversation://${n.id})${fork}`);
      const next = root ? "" : pfx + (last ? "    " : "│   ");
      n.childIds.forEach((cid, i) => walk(cid, next, i === n.childIds.length - 1, false));
    }
    const rootId = state.activeRootId || forest.trees[0]?.rootId;
    let content = "";
    if (format === "json") {
      content = JSON.stringify(forest.nodes, null, 2);
    } else if (format === "mermaid") {
      const mLines = ["flowchart LR"];
      Object.values(forest.nodes).forEach((n) => {
        mLines.push(`  ${n.id.replace(/[^a-zA-Z0-9]/g, "_")}["${n.displayTitle}"]`);
        if (n.parentId) {
          mLines.push(`  ${n.parentId.replace(/[^a-zA-Z0-9]/g, "_")} -->|"@T${n.forkTurnIndex || ""}"| ${n.id.replace(/[^a-zA-Z0-9]/g, "_")}`);
        }
      });
      content = mLines.join("\n");
    } else if (rootId) {
      walk(rootId, "", true, true);
      content = lines.join("\n");
    }
    state.modal = { type: "export", format, content };
    render();
    return;
  }

  try {
    const res = await callBackend("app_export_tree", {
      rootId: state.activeRootId || undefined,
      format,
    });
    state.modal = { type: "export", format, content: res?.exported || "" };
    render();
  } catch (err) {
    showToast(String(err?.message || err));
  }
}

// Delegated global click handler
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.getAttribute("data-action");

  if (action === "close-modal-backdrop") {
    if (e.target === btn) {
      state.modal = null;
      render();
    }
    return;
  }

  e.stopPropagation();

  if (action === "close-modal") {
    state.modal = null;
    render();
    return;
  }

  if (action === "toggle-sidebar") {
    state.sidebarOpen = !state.sidebarOpen;
    render();
    return;
  }

  if (action === "set-view") {
    const val = btn.getAttribute("data-val");
    await persistPrefs({ viewMode: val });
    render();
    if (val === "graph") requestAnimationFrame(() => fitToView());
    return;
  }

  if (action === "set-orient") {
    const val = btn.getAttribute("data-val");
    await persistPrefs({ orientation: val });
    render();
    requestAnimationFrame(() => fitToView());
    return;
  }

  if (action === "toggle-lang") {
    const next = state.prefs.lang === "zh-CN" ? "en" : "zh-CN";
    await persistPrefs({ lang: next });
    render();
    return;
  }

  if (action === "toggle-demo") {
    state.demoMode = !state.demoMode;
    state.selectedNodeId = null;
    state.activeRootId = null;
    state.collapsedIds.clear();
    if (state.demoMode) {
      state.demoData = buildDemoPayload(state.prefs.lang);
      state.activeRootId = state.demoData.forest.trees[0].rootId;
      state.selectedNodeId = state.demoData.currentConversationId;
    } else if (state.realData) {
      applyPayload(state.realData);
      return;
    }
    render();
    if (state.prefs.viewMode === "graph") requestAnimationFrame(() => fitToView());
    return;
  }

  if (action === "refresh") {
    await refreshForest(true, { fit: false });
    return;
  }

  if (action === "set-filter") {
    state.filterMode = btn.getAttribute("data-val") || "all";
    render();
    return;
  }

  if (action === "toggle-archived") {
    await persistPrefs({ showArchived: !state.prefs.showArchived });
    render();
    return;
  }

  if (action === "toggle-subagents") {
    await persistPrefs({ showSubagents: !state.prefs.showSubagents });
    render();
    return;
  }

  if (action === "select-tree") {
    const rootId = btn.getAttribute("data-root-id");
    state.activeRootId = rootId;
    state.selectedNodeId = rootId;
    if (window.innerWidth < 780) state.sidebarOpen = false;
    render();
    if (state.prefs.viewMode === "graph") requestAnimationFrame(() => fitToView());
    ensureNodeDetail(rootId);
    return;
  }

  if (action === "select-node") {
    e.preventDefault();
    const id = btn.getAttribute("data-node-id");
    if (!id) return;
    state.selectedNodeId = id;
    const node = activeForest().nodes[id];
    if (node && node.rootId && node.rootId !== state.activeRootId) {
      state.activeRootId = node.rootId;
    }
    render();
    ensureNodeDetail(id);
    return;
  }

  if (action === "open-chat") {
    const id = btn.getAttribute("data-node-id");
    if (state.demoMode) {
      showToast(t("toastDemoReadonly"));
      return;
    }
    openConversationInHost(id);
    return;
  }

  if (action === "close-inspector") {
    state.selectedNodeId = null;
    render();
    return;
  }

  if (action === "toggle-collapse") {
    const id = btn.getAttribute("data-node-id");
    if (state.collapsedIds.has(id)) state.collapsedIds.delete(id);
    else state.collapsedIds.add(id);
    render();
    return;
  }

  if (action === "zoom-in") { zoomBy(1.18); return; }
  if (action === "zoom-out") { zoomBy(0.84); return; }
  if (action === "fit-view") { fitToView(); return; }

  if (action === "focus-current") {
    const curId = activeData()?.currentConversationId;
    const forest = activeForest();
    if (curId && forest.nodes[curId]) {
      state.activeRootId = forest.nodes[curId].rootId || curId;
      state.selectedNodeId = curId;
      render();
      requestAnimationFrame(() => focusNodeInView(curId));
      ensureNodeDetail(curId);
    }
    return;
  }

  // 1-CLICK AUTOMATIC BRANCHING (Zero prompt required!)
  if (action === "instant-branch" || action === "instant-branch-turn") {
    const parentId = btn.getAttribute("data-node-id");
    const turnAttr = btn.getAttribute("data-turn");
    const parent = activeForest().nodes[parentId];
    if (!parent) return;
    const forkTurnIndex = turnAttr
      ? Number(turnAttr)
      : parent.turnCount > 0
        ? parent.turnCount
        : null;
    await executeAutoCreateBranch({
      parentId,
      forkTurnIndex,
      contextMode: "summary",
    });
    return;
  }

  // Optional custom branch modal
  if (action === "custom-branch" || action === "custom-branch-turn") {
    const parentId = btn.getAttribute("data-node-id");
    const turnAttr = btn.getAttribute("data-turn");
    const parent = activeForest().nodes[parentId];
    if (!parent) return;
    await ensureNodeDetail(parentId);
    state.modal = {
      type: "create",
      parentId,
      forkTurnIndex: turnAttr ? Number(turnAttr) : Math.max(1, parent.turnCount || 1),
      contextMode: "summary",
      branchTitle: "",
      prompt: "",
      note: "",
    };
    render();
    return;
  }

  if (action === "pick-ctx-mode") {
    if (state.modal?.type === "create") {
      state.modal.contextMode = btn.getAttribute("data-val");
      const form = document.getElementById("create-branch-form");
      if (form) {
        state.modal.branchTitle = form.querySelector('[name="branchTitle"]')?.value || "";
        state.modal.prompt = form.querySelector('[name="prompt"]')?.value || "";
        state.modal.note = form.querySelector('[name="note"]')?.value || "";
        state.modal.forkTurnIndex = Number(form.querySelector('[name="forkTurnIndex"]')?.value) || state.modal.forkTurnIndex;
      }
      render();
    }
    return;
  }

  if (action === "open-reparent") {
    const childId = btn.getAttribute("data-node-id");
    state.modal = { type: "reparent", childId };
    render();
    return;
  }

  if (action === "reparent-detach" || action === "reparent-reset") {
    if (state.demoMode) { showToast(t("toastDemoReadonly")); return; }
    const res = await callBackend("app_register_branch_edge", {
      childId: state.modal.childId,
      detach: action === "reparent-detach",
      resetAuto: action === "reparent-reset",
    });
    if (res?.forest) {
      state.modal = null;
      applyPayload(res, { focusId: res.childId });
      showToast(t("toastEdgeUpdated"));
    }
    return;
  }

  if (action === "open-compare") {
    const id = btn.getAttribute("data-node-id");
    await openCompareModal(id, null);
    return;
  }

  if (action === "attach-compare-ctx") {
    const cmp = state.modal?.data;
    if (!cmp?.ok || !mcpApp || !state.hostCaps?.updateModelContext) return;
    const summary = [
      `Branch Comparison (LCA: ${cmp.lcaTitle || "none"}, diverged after Turn ${cmp.divergeAfterTurn}):`,
      `- Branch A: [${cmp.branchA.title}](conversation://${cmp.branchA.id}) (${cmp.branchA.divergingTurns.length} diverging turns)`,
      `- Branch B: [${cmp.branchB.title}](conversation://${cmp.branchB.id}) (${cmp.branchB.divergingTurns.length} diverging turns)`,
    ].join("\n");
    await mcpApp.updateModelContext({
      content: [
        {
          type: "text",
          text: summary,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Diff: ${cmp.branchA.title.slice(0, 18)} vs ${cmp.branchB.title.slice(0, 18)}`,
            },
          },
        },
      ],
    });
    showToast(t("toastContextAttached"));
    return;
  }

  if (action === "open-export") {
    await openExportModal("markdown");
    return;
  }

  if (action === "set-export-format") {
    await openExportModal(btn.getAttribute("data-val") || "markdown");
    return;
  }

  if (action === "copy-export") {
    if (state.modal?.content) await copyToClipboard(state.modal.content);
    return;
  }

  if (action === "copy-link") {
    const id = btn.getAttribute("data-node-id");
    const n = activeForest().nodes[id];
    if (n) await copyToClipboard(`[${n.displayTitle}](conversation://${n.id})`);
    return;
  }

  if (action === "send-jump-link") {
    const id = btn.getAttribute("data-node-id");
    const n = activeForest().nodes[id];
    if (!n || !mcpApp || !state.hostCaps?.message) return;
    await mcpApp.sendMessage({
      role: "user",
      content: [
        {
          type: "text",
          text: `Reference branch: [${n.displayTitle}](conversation://${n.id})${n.note ? ` — ${n.note}` : ""}`,
        },
      ],
    });
    showToast(t("toastLinkSent"));
    return;
  }

  if (action === "attach-context") {
    const id = btn.getAttribute("data-node-id");
    const n = activeForest().nodes[id];
    if (!n || !mcpApp || !state.hostCaps?.updateModelContext) return;
    const text = [
      `Selected Conversation Branch: ${n.displayTitle}`,
      `Link: conversation://${n.id}`,
      `Status: ${n.status} | Turns: ${n.turnCount}${n.forkTurnIndex ? ` | Forked at Turn ${n.forkTurnIndex}` : ""}`,
      n.note ? `Note: ${n.note}` : "",
      n.summary ? `Summary: ${n.summary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    await mcpApp.updateModelContext({
      content: [
        {
          type: "text",
          text,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Branch: ${n.displayTitle.slice(0, 28)}`,
            },
          },
        },
      ],
    });
    showToast(t("toastContextAttached"));
    return;
  }

  if (action === "pick-meta-color") {
    const color = btn.getAttribute("data-color");
    const inp = document.getElementById("meta-color-input");
    if (inp) inp.value = color;
    document.querySelectorAll(".swatch").forEach((s) => {
      s.classList.toggle("active", s.getAttribute("data-color") === color);
    });
    return;
  }

  if (
    action === "toggle-star" ||
    action === "toggle-pin" ||
    action === "toggle-archive-node"
  ) {
    if (state.demoMode) { showToast(t("toastDemoReadonly")); return; }
    const id = btn.getAttribute("data-node-id");
    const n = activeForest().nodes[id];
    if (!n) return;
    const patch = { conversationId: id };
    if (action === "toggle-star") patch.starred = !n.starred;
    if (action === "toggle-pin") patch.pinned = !n.pinned;
    if (action === "toggle-archive-node") patch.archived = !n.archived;
    const res = await callBackend("app_update_node_meta", patch);
    if (res?.forest) {
      applyPayload(res, { focusId: id, fit: false });
      showToast(t("saved"));
    }
  }
});

// ============================================================
// Theme Detection & Lifecycle Boot (Sidecar OR MCP App)
// ============================================================

function inferThemeFromColor(colorStr) {
  if (!colorStr || typeof colorStr !== "string") return null;
  const hex = colorStr.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const v = parseInt(hex[1], 16);
    const r = (v >> 16) & 255;
    const g = (v >> 8) & 255;
    const b = v & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 140 ? "light" : "dark";
  }
  const rgb = colorStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    const lum = 0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3]);
    return lum > 140 ? "light" : "dark";
  }
  return null;
}

if (IS_SIDECAR) {
  window.addEventListener("message", (event) => {
    if (event.data?.type === "theme-change") {
      const vars = event.data.payload?.cssVariables || {};
      const inferred = inferThemeFromColor(vars["--background"] || vars["--card"]);
      if (inferred) {
        document.documentElement.setAttribute("data-theme", inferred);
      }
    }
  });

  // Auto-sync when panel regains focus (instantly picks up native Forks!)
  let lastFocusSync = 0;
  window.addEventListener("focus", () => {
    const now = Date.now();
    if (!state.demoMode && now - lastFocusSync > 1800) {
      lastFocusSync = now;
      refreshForest(false, { fit: false });
    }
  });
}

function applyMcpHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

let receivedToolResult = false;
if (mcpApp) {
  mcpApp.ontoolinput = () => {
    if (!state.realData) state.loading = true;
  };
  mcpApp.ontoolresult = (result) => {
    receivedToolResult = true;
    const sc = result?.structuredContent;
    if (sc && sc.forest) applyPayload(sc);
  };
  mcpApp.onhostcontextchanged = (ctx) => applyMcpHostContext(ctx);
}

async function boot() {
  if (IS_SIDECAR) {
    state.connected = true;
    // Detect initial host background color if preload already applied it
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--background");
    const inferred = inferThemeFromColor(bg);
    if (inferred) document.documentElement.setAttribute("data-theme", inferred);
    await refreshForest(false, { fit: true });
    return;
  }

  try {
    await mcpApp.connect();
    state.connected = true;
    state.hostCaps = mcpApp.getHostCapabilities() || {};
    applyMcpHostContext(mcpApp.getHostContext());
    setTimeout(async () => {
      if (!receivedToolResult && !state.realData) {
        await refreshForest(false);
      }
    }, 280);
  } catch {
    state.connected = false;
    state.loading = false;
    state.demoMode = true;
    state.demoData = buildDemoPayload(state.prefs.lang);
    state.activeRootId = state.demoData.forest.trees[0].rootId;
    state.selectedNodeId = state.demoData.currentConversationId;
    render();
    requestAnimationFrame(() => fitToView());
  }
}

boot();
