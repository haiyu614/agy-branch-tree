import { BRANCH_PALETTE } from "./store.mjs";

function parseTimeMs(iso) {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Computes how many leading user turns match between a candidate parent and child.
 * Returns { prefixLen, strongTimestampMatch, forkStepIndex }.
 */
export function computeSharedTurnPrefix(parentTurns, childTurns) {
  if (!Array.isArray(parentTurns) || !Array.isArray(childTurns)) {
    return { prefixLen: 0, strongTimestampMatch: false, forkStepIndex: null };
  }
  const maxLen = Math.min(parentTurns.length, childTurns.length);
  if (maxLen === 0) {
    return { prefixLen: 0, strongTimestampMatch: false, forkStepIndex: null };
  }

  let matched = 0;
  let anyStrongTs = false;
  let lastMatchedStepEnd = null;

  for (let i = 0; i < maxLen; i++) {
    const p = parentTurns[i];
    const c = childTurns[i];
    if (!p || !c || !p.userHash || p.userHash !== c.userHash) break;
    const pt = parseTimeMs(p.createdAt);
    const ct = parseTimeMs(c.createdAt);
    if (pt > 0 && ct > 0 && Math.abs(pt - ct) <= 2500) {
      anyStrongTs = true;
    }
    matched++;
    lastMatchedStepEnd = Number.isInteger(p.stepIndexEnd) ? p.stepIndexEnd : p.stepIndex;
  }

  if (matched === 0) {
    return { prefixLen: 0, strongTimestampMatch: false, forkStepIndex: null };
  }

  // Guard against accidental single-turn collisions like "hi" / "你好" when timestamps differ.
  if (matched === 1 && !anyStrongTs) {
    const firstLen = String(parentTurns[0]?.userText || parentTurns[0]?.userPreview || "").trim().length;
    if (firstLen < 24) {
      return { prefixLen: 0, strongTimestampMatch: false, forkStepIndex: null };
    }
  }

  return {
    prefixLen: matched,
    strongTimestampMatch: anyStrongTs,
    forkStepIndex: lastMatchedStepEnd,
  };
}

/**
 * Extracts explicit handoff metadata if Turn 1 was created with our branch handoff format.
 */
export function parseHandoffMarker(firstUserText) {
  if (!firstUserText || typeof firstUserText !== "string") return null;
  if (!firstUserText.includes("[Conversation Branch Handoff]")) return null;
  const parentMatch = firstUserText.match(/conversation:\/\/([0-9a-zA-Z_-]{2,80})/);
  if (!parentMatch) return null;
  const turnMatch = firstUserText.match(/Branched from:\s*Turn\s+(\d+)/i);
  return {
    parentId: parentMatch[1],
    forkTurnIndex: turnMatch ? Number(turnMatch[1]) : null,
  };
}

/**
 * Checks whether assigning `childId -> newParentId` would introduce a cycle.
 */
export function wouldCreateCycle(parentLookup, childId, newParentId) {
  if (!childId || !newParentId) return false;
  if (childId === newParentId) return true;
  const visited = new Set([childId]);
  let cur = newParentId;
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    cur = parentLookup.get(cur) || null;
  }
  return false;
}

/**
 * Merges live API conversations, hook-cached API conversations, local transcripts,
 * activity cache, and branch-tree store into a unified map of node records.
 */
export function mergeConversationSources({
  apiConversations = [],
  cachedConversations = {},
  transcripts = new Map(),
  activityCache = {},
  storeState = {},
  explicitCurrentId = null,
} = {}) {
  const apiMap = new Map();
  for (const c of apiConversations) {
    if (c && c.id) apiMap.set(c.id, c);
  }

  const allIds = new Set([
    ...apiMap.keys(),
    ...Object.keys(cachedConversations || {}),
    ...transcripts.keys(),
  ]);

  // Also include explicitly tracked edges if their conversations were just created
  const edges = storeState?.edges || {};
  for (const [childId, edge] of Object.entries(edges)) {
    if (childId) allIds.add(childId);
    if (edge?.parentId) allIds.add(edge.parentId);
  }

  const currentId = explicitCurrentId || activityCache?.currentConversationId || null;
  const recentActivity = activityCache?.recent || {};
  const nodeMetas = storeState?.nodes || {};
  const merged = new Map();

  for (const id of allIds) {
    const api = apiMap.get(id) || cachedConversations?.[id] || null;
    const tr = transcripts.get(id) || null;
    const act = recentActivity[id] || null;
    const meta = nodeMetas[id] || {};

    const apiMeta = api?.metadata || {};
    const apiAnn = api?.annotations || {};
    const apiState = api?.state || {};

    const title =
      (apiAnn.title && String(apiAnn.title).trim()) ||
      (tr?.derivedTitle && String(tr.derivedTitle).trim()) ||
      `Conversation ${id.slice(0, 8)}`;

    const customLabel = meta.label || "";
    const archived =
      typeof meta.archived === "boolean"
        ? meta.archived
        : Boolean(apiAnn.archived);
    const pinned =
      typeof meta.pinned === "boolean"
        ? meta.pinned
        : Boolean(apiAnn.pinned);
    const starred =
      typeof meta.starred === "boolean"
        ? meta.starred
        : Boolean(apiAnn.starred);

    const createdAt =
      apiMeta.createTime ||
      tr?.firstTimestamp ||
      edges[id]?.createdAt ||
      act?.lastSeenAt ||
      new Date(0).toISOString();

    const updatedAt =
      apiState.updateTime ||
      tr?.lastTimestamp ||
      act?.lastSeenAt ||
      createdAt;

    const tags = Array.from(
      new Set([
        ...(Array.isArray(apiMeta.tags) ? apiMeta.tags : []),
        ...(Array.isArray(apiAnn.tags) ? apiAnn.tags : []),
      ])
    );

    const turns = Array.isArray(tr?.turns) ? tr.turns : [];
    const handoff = turns.length > 0 ? parseHandoffMarker(turns[0].userText) : null;

    const isSubagent = Boolean(
      tr?.isSubagent &&
        !api &&
        !edges[id]
    );

    merged.set(id, {
      id,
      title,
      customLabel,
      displayTitle: customLabel || title,
      summary: (apiState.summary || tr?.summary || "").slice(0, 260),
      projectId: apiMeta.projectId || "outside-of-project",
      environmentId: apiMeta.environmentId || "",
      runState: apiState.runState || "RUN_STATE_IDLE",
      createdAt,
      updatedAt,
      archived,
      pinned,
      starred,
      tags,
      status: meta.status || (archived ? "archived" : "active"),
      color: meta.color || null,
      note: meta.note || "",
      isSubagent,
      isCurrent: id === currentId,
      turnCount: turns.length,
      stepCount: tr?.totalSteps || 0,
      toolCallCount: tr?.totalToolCalls || 0,
      inputTokens: tr?.totalInputTokens || 0,
      outputTokens: tr?.totalOutputTokens || 0,
      cacheReadTokens: tr?.totalCacheReadTokens || 0,
      primaryModel: tr?.primaryModel || act?.modelName || null,
      workspacePaths: act?.workspacePaths || [],
      nativeParentId:
        apiMeta.parentConversationId && apiMeta.parentConversationId !== id
          ? apiMeta.parentConversationId
          : null,
      nativeRootId:
        apiMeta.rootConversationId && apiMeta.rootConversationId !== id
          ? apiMeta.rootConversationId
          : null,
      handoff,
      _turns: turns, // stripped before serializing light forest payload
    });
  }

  return merged;
}

/**
 * Resolves all parent-child relationships across merged conversations, breaks any
 * cycles, computes tree metrics, and returns a clean forest payload.
 */
export function buildBranchForest(mergedNodes, storeState = {}) {
  const edgesOverride = storeState?.edges || {};
  const nodesArr = Array.from(mergedNodes.values());

  // Sort chronologically (oldest first) for deterministic ancestor selection
  nodesArr.sort((a, b) => {
    const dt = parseTimeMs(a.createdAt) - parseTimeMs(b.createdAt);
    if (dt !== 0) return dt;
    return a.id.localeCompare(b.id);
  });

  // Resolved edge per child: { parentId, forkTurnIndex, forkStepIndex, origin }
  const resolvedEdges = new Map();

  for (const node of nodesArr) {
    const id = node.id;
    const manual = edgesOverride[id];

    // Layer 1: Explicit override or detached
    if (manual) {
      if (manual.detached) {
        resolvedEdges.set(id, {
          parentId: null,
          forkTurnIndex: null,
          forkStepIndex: null,
          origin: "detached",
        });
        continue;
      }
      if (manual.parentId && mergedNodes.has(manual.parentId) && manual.parentId !== id) {
        const parentNode = mergedNodes.get(manual.parentId);
        let forkTurnIndex = manual.forkTurnIndex || null;
        let forkStepIndex = manual.forkStepIndex ?? null;
        if (!forkTurnIndex && parentNode) {
          const pref = computeSharedTurnPrefix(parentNode._turns, node._turns);
          if (pref.prefixLen > 0) {
            forkTurnIndex = pref.prefixLen;
            forkStepIndex = pref.forkStepIndex;
          }
        }
        resolvedEdges.set(id, {
          parentId: manual.parentId,
          forkTurnIndex,
          forkStepIndex,
          origin: manual.origin || "manual",
        });
        continue;
      }
    }

    // Layer 2: Official ConversationService metadata.parentConversationId
    if (node.nativeParentId && mergedNodes.has(node.nativeParentId)) {
      const parentNode = mergedNodes.get(node.nativeParentId);
      const pref = computeSharedTurnPrefix(parentNode._turns, node._turns);
      resolvedEdges.set(id, {
        parentId: node.nativeParentId,
        forkTurnIndex: pref.prefixLen > 0 ? pref.prefixLen : null,
        forkStepIndex: pref.forkStepIndex,
        origin: "native_api",
      });
      continue;
    }

    // Layer 3: Explicit Branch Handoff marker in Turn 1
    if (node.handoff?.parentId && mergedNodes.has(node.handoff.parentId) && node.handoff.parentId !== id) {
      resolvedEdges.set(id, {
        parentId: node.handoff.parentId,
        forkTurnIndex: node.handoff.forkTurnIndex || null,
        forkStepIndex: null,
        origin: "plugin_branch",
      });
      continue;
    }

    // Layer 4: Automatic Transcript-Prefix Fork Detection
    if (!node.isSubagent && node._turns.length > 0) {
      const nodeCreatedMs = parseTimeMs(node.createdAt);
      let bestCandidate = null;

      for (const cand of nodesArr) {
        if (cand.id === id || cand.isSubagent || cand._turns.length === 0) continue;
        const candCreatedMs = parseTimeMs(cand.createdAt);

        // Parent must be strictly older (or equal timestamp with strictly more turns or smaller id)
        const candIsOlder =
          candCreatedMs < nodeCreatedMs ||
          (candCreatedMs === nodeCreatedMs &&
            (cand._turns.length > node._turns.length ||
              (cand._turns.length === node._turns.length && cand.id < id)));
        if (!candIsOlder) continue;

        const pref = computeSharedTurnPrefix(cand._turns, node._turns);
        if (pref.prefixLen <= 0) continue;

        if (
          !bestCandidate ||
          pref.prefixLen > bestCandidate.prefixLen ||
          (pref.prefixLen === bestCandidate.prefixLen &&
            pref.strongTimestampMatch &&
            !bestCandidate.strongTimestampMatch) ||
          (pref.prefixLen === bestCandidate.prefixLen &&
            pref.strongTimestampMatch === bestCandidate.strongTimestampMatch &&
            candCreatedMs < bestCandidate.createdMs)
        ) {
          bestCandidate = {
            parentId: cand.id,
            prefixLen: pref.prefixLen,
            strongTimestampMatch: pref.strongTimestampMatch,
            forkStepIndex: pref.forkStepIndex,
            createdMs: candCreatedMs,
          };
        }
      }

      if (bestCandidate) {
        resolvedEdges.set(id, {
          parentId: bestCandidate.parentId,
          forkTurnIndex: bestCandidate.prefixLen,
          forkStepIndex: bestCandidate.forkStepIndex,
          origin: "transcript_fork",
        });
        continue;
      }
    }

    // Layer 5: Fallback nativeRootId if distinct
    if (node.nativeRootId && mergedNodes.has(node.nativeRootId)) {
      resolvedEdges.set(id, {
        parentId: node.nativeRootId,
        forkTurnIndex: null,
        forkStepIndex: null,
        origin: "native_root",
      });
      continue;
    }

    resolvedEdges.set(id, {
      parentId: null,
      forkTurnIndex: null,
      forkStepIndex: null,
      origin: "root",
    });
  }

  // Cycle protection: break any cycle deterministically
  const parentLookup = new Map();
  for (const [id, edge] of resolvedEdges.entries()) {
    parentLookup.set(id, edge.parentId);
  }
  for (const [id, edge] of resolvedEdges.entries()) {
    if (!edge.parentId) continue;
    const seen = new Set([id]);
    let cur = edge.parentId;
    let cyclic = false;
    while (cur) {
      if (seen.has(cur)) {
        cyclic = true;
        break;
      }
      seen.add(cur);
      cur = parentLookup.get(cur) || null;
    }
    if (cyclic) {
      edge.parentId = null;
      edge.origin = "root";
      parentLookup.set(id, null);
    }
  }

  // Build adjacency lists
  const childrenByParent = new Map();
  for (const id of mergedNodes.keys()) {
    childrenByParent.set(id, []);
  }
  const rootIds = [];
  for (const [id, edge] of resolvedEdges.entries()) {
    if (edge.parentId && childrenByParent.has(edge.parentId)) {
      childrenByParent.get(edge.parentId).push(id);
    } else {
      rootIds.push(id);
    }
  }

  // Order siblings by forkTurnIndex (ascending, nulls last), then createdAt ascending
  for (const [parentId, kids] of childrenByParent.entries()) {
    kids.sort((a, b) => {
      const ea = resolvedEdges.get(a);
      const eb = resolvedEdges.get(b);
      const fa = ea?.forkTurnIndex ?? Number.MAX_SAFE_INTEGER;
      const fb = eb?.forkTurnIndex ?? Number.MAX_SAFE_INTEGER;
      if (fa !== fb) return fa - fb;
      const dt =
        parseTimeMs(mergedNodes.get(a)?.createdAt) -
        parseTimeMs(mergedNodes.get(b)?.createdAt);
      if (dt !== 0) return dt;
      return a.localeCompare(b);
    });
    childrenByParent.set(parentId, kids);
  }

  // Assign depths, rootIds, branch colors, and build serialized nodes + trees
  const serializedNodes = {};
  const trees = [];

  function walkSubtree(nodeId, rootId, depth, inheritedColorIndex) {
    const raw = mergedNodes.get(nodeId);
    const edge = resolvedEdges.get(nodeId);
    const childIds = childrenByParent.get(nodeId) || [];

    const computedColor =
      raw.color || BRANCH_PALETTE[inheritedColorIndex % BRANCH_PALETTE.length];

    // Map fork points on this node: turnIndex -> [childId...]
    const forkPoints = {};
    for (const cid of childIds) {
      const ce = resolvedEdges.get(cid);
      const key = ce?.forkTurnIndex ? String(ce.forkTurnIndex) : "root";
      if (!forkPoints[key]) forkPoints[key] = [];
      forkPoints[key].push(cid);
    }

    let subtreeCount = 1;
    let maxDepth = depth;
    let latestUpdated = raw.updatedAt;
    let hasCurrent = raw.isCurrent;
    let totalTokens = raw.inputTokens + raw.outputTokens;
    const memberIds = [nodeId];

    childIds.forEach((cid, idx) => {
      const nextColorIndex =
        depth === 0 ? idx + 1 : inheritedColorIndex + idx + 1;
      const sub = walkSubtree(cid, rootId, depth + 1, nextColorIndex);
      subtreeCount += sub.subtreeCount;
      if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
      if (parseTimeMs(sub.latestUpdated) > parseTimeMs(latestUpdated)) {
        latestUpdated = sub.latestUpdated;
      }
      if (sub.hasCurrent) hasCurrent = true;
      totalTokens += sub.totalTokens;
      memberIds.push(...sub.memberIds);
    });

    serializedNodes[nodeId] = {
      id: raw.id,
      title: raw.title,
      customLabel: raw.customLabel,
      displayTitle: raw.displayTitle,
      summary: raw.summary,
      projectId: raw.projectId,
      environmentId: raw.environmentId,
      runState: raw.runState,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
      archived: raw.archived,
      pinned: raw.pinned,
      starred: raw.starred,
      tags: raw.tags,
      status: raw.status,
      color: computedColor,
      hasCustomColor: Boolean(raw.color),
      note: raw.note,
      isSubagent: raw.isSubagent,
      isCurrent: raw.isCurrent,
      turnCount: raw.turnCount,
      stepCount: raw.stepCount,
      toolCallCount: raw.toolCallCount,
      inputTokens: raw.inputTokens,
      outputTokens: raw.outputTokens,
      cacheReadTokens: raw.cacheReadTokens,
      primaryModel: raw.primaryModel,
      workspacePaths: raw.workspacePaths,
      parentId: edge?.parentId || null,
      rootId,
      depth,
      origin: edge?.origin || "root",
      forkTurnIndex: edge?.forkTurnIndex || null,
      forkStepIndex: edge?.forkStepIndex ?? null,
      childIds,
      descendantCount: subtreeCount - 1,
      forkPoints,
      turnsPreview: raw._turns.slice(0, 60).map((t) => ({
        turnIndex: t.turnIndex,
        createdAt: t.createdAt,
        userPreview: t.userPreview,
      })),
    };

    return {
      subtreeCount,
      maxDepth,
      latestUpdated,
      hasCurrent,
      totalTokens,
      memberIds,
    };
  }

  for (const rootId of rootIds) {
    const info = walkSubtree(rootId, rootId, 0, 0);
    const rootNode = serializedNodes[rootId];
    trees.push({
      rootId,
      rootTitle: rootNode.displayTitle,
      projectId: rootNode.projectId,
      nodeCount: info.subtreeCount,
      branchCount: info.subtreeCount - 1,
      maxDepth: info.maxDepth,
      latestUpdatedAt: info.latestUpdated,
      createdAt: rootNode.createdAt,
      hasCurrent: info.hasCurrent,
      archived: rootNode.archived,
      starred: rootNode.starred,
      pinned: rootNode.pinned,
      isSubagent: rootNode.isSubagent,
      totalTokens: info.totalTokens,
      memberIds: info.memberIds,
    });
  }

  // Sort trees: trees with branches first? Or pinned/current -> recent!
  // Let's sort by: hasCurrent desc, multi-node trees desc, pinned desc, latestUpdatedAt desc
  trees.sort((a, b) => {
    if (a.hasCurrent !== b.hasCurrent) return a.hasCurrent ? -1 : 1;
    const aBranched = a.nodeCount > 1;
    const bBranched = b.nodeCount > 1;
    if (aBranched !== bBranched) return aBranched ? -1 : 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return parseTimeMs(b.latestUpdatedAt) - parseTimeMs(a.latestUpdatedAt);
  });

  const projects = Array.from(
    new Set(Object.values(serializedNodes).map((n) => n.projectId).filter(Boolean))
  ).sort();

  const branchedTreeCount = trees.filter((t) => t.nodeCount > 1).length;
  const totalBranchEdges = Object.values(serializedNodes).filter((n) => Boolean(n.parentId)).length;

  return {
    generatedAt: new Date().toISOString(),
    nodes: serializedNodes,
    trees,
    projects,
    stats: {
      totalConversations: Object.keys(serializedNodes).length,
      totalTrees: trees.length,
      branchedTreeCount,
      totalBranchEdges,
    },
  };
}

/**
 * Compares two conversations: computes tree LCA, ancestor paths,
 * shared turn prefix, and diverging turns side-by-side.
 */
export function compareBranches(forest, nodeIdA, nodeIdB, parsedA, parsedB) {
  const nodeA = forest.nodes[nodeIdA] || null;
  const nodeB = forest.nodes[nodeIdB] || null;
  if (!nodeA || !nodeB) {
    return { ok: false, error: "One or both conversations were not found." };
  }

  function ancestorChain(id) {
    const chain = [];
    const seen = new Set();
    let cur = id;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.unshift(cur);
      cur = forest.nodes[cur]?.parentId || null;
    }
    return chain;
  }

  const chainA = ancestorChain(nodeIdA);
  const chainB = ancestorChain(nodeIdB);
  let lcaId = null;
  const minChain = Math.min(chainA.length, chainB.length);
  for (let i = 0; i < minChain; i++) {
    if (chainA[i] === chainB[i]) lcaId = chainA[i];
    else break;
  }

  const turnsA = Array.isArray(parsedA?.turns) ? parsedA.turns : [];
  const turnsB = Array.isArray(parsedB?.turns) ? parsedB.turns : [];
  const pref = computeSharedTurnPrefix(turnsA, turnsB);
  const sharedCount = pref.prefixLen;

  const sharedTurns = turnsA.slice(0, sharedCount).map((t) => ({
    turnIndex: t.turnIndex,
    createdAt: t.createdAt,
    userPreview: t.userPreview,
    assistantPreview: t.assistantPreview,
  }));

  const onlyInA = turnsA.slice(sharedCount).map((t) => ({
    turnIndex: t.turnIndex,
    createdAt: t.createdAt,
    userText: t.userText,
    userPreview: t.userPreview,
    assistantText: t.assistantText,
    assistantPreview: t.assistantPreview,
    models: t.models,
    toolCallCount: t.toolCallCount,
    inputTokens: t.inputTokens,
    outputTokens: t.outputTokens,
  }));

  const onlyInB = turnsB.slice(sharedCount).map((t) => ({
    turnIndex: t.turnIndex,
    createdAt: t.createdAt,
    userText: t.userText,
    userPreview: t.userPreview,
    assistantText: t.assistantText,
    assistantPreview: t.assistantPreview,
    models: t.models,
    toolCallCount: t.toolCallCount,
    inputTokens: t.inputTokens,
    outputTokens: t.outputTokens,
  }));

  return {
    ok: true,
    lcaId,
    lcaTitle: lcaId ? forest.nodes[lcaId]?.displayTitle : null,
    sameTree: Boolean(lcaId),
    pathToA: chainA.map((id) => ({ id, title: forest.nodes[id]?.displayTitle || id })),
    pathToB: chainB.map((id) => ({ id, title: forest.nodes[id]?.displayTitle || id })),
    divergeAfterTurn: sharedCount,
    sharedTurns,
    branchA: {
      id: nodeA.id,
      title: nodeA.displayTitle,
      status: nodeA.status,
      color: nodeA.color,
      turnCount: turnsA.length,
      totalTokens: nodeA.inputTokens + nodeA.outputTokens,
      primaryModel: nodeA.primaryModel,
      divergingTurns: onlyInA,
    },
    branchB: {
      id: nodeB.id,
      title: nodeB.displayTitle,
      status: nodeB.status,
      color: nodeB.color,
      turnCount: turnsB.length,
      totalTokens: nodeB.inputTokens + nodeB.outputTokens,
      primaryModel: nodeB.primaryModel,
      divergingTurns: onlyInB,
    },
  };
}

/**
 * Exports a single tree (or all branched trees if rootId omitted) as Markdown, Mermaid, or JSON.
 */
export function exportBranchTree(forest, rootId, format = "markdown") {
  const targetRoots = rootId && forest.nodes[rootId]
    ? [forest.nodes[rootId].rootId || rootId]
    : forest.trees.filter((t) => t.nodeCount > 1).map((t) => t.rootId);

  const roots = targetRoots.length > 0 ? targetRoots : forest.trees.slice(0, 10).map((t) => t.rootId);

  if (format === "json") {
    function buildJsonNode(id) {
      const n = forest.nodes[id];
      return {
        id: n.id,
        title: n.displayTitle,
        status: n.status,
        origin: n.origin,
        forkTurnIndex: n.forkTurnIndex,
        turnCount: n.turnCount,
        note: n.note || undefined,
        createdAt: n.createdAt,
        children: n.childIds.map(buildJsonNode),
      };
    }
    return JSON.stringify(roots.map(buildJsonNode), null, 2);
  }

  if (format === "mermaid") {
    const lines = ["flowchart LR"];
    const sanitize = (s) =>
      String(s || "")
        .replace(/"/g, "'")
        .replace(/[\r\n]+/g, " ")
        .slice(0, 48);
    const idMap = new Map();
    let seq = 1;
    const nodeKey = (id) => {
      if (!idMap.has(id)) idMap.set(id, `N${seq++}`);
      return idMap.get(id);
    };

    function walkMermaid(id) {
      const n = forest.nodes[id];
      const k = nodeKey(id);
      const label = `${sanitize(n.displayTitle)} (${n.turnCount}T)`;
      lines.push(`  ${k}["${label}"]`);
      for (const cid of n.childIds) {
        const c = forest.nodes[cid];
        const ck = nodeKey(cid);
        const edgeLabel = c.forkTurnIndex ? `|"Turn ${c.forkTurnIndex}"|` : "";
        lines.push(`  ${k} -->${edgeLabel} ${ck}`);
        walkMermaid(cid);
      }
    }
    for (const r of roots) walkMermaid(r);
    return lines.join("\n");
  }

  // Markdown (with clickable conversation://<id> links!)
  const lines = [];
  function walkMd(id, prefix, isLast, isRoot) {
    const n = forest.nodes[id];
    const connector = isRoot ? "" : isLast ? "└── " : "├── ";
    const forkTag = n.forkTurnIndex ? ` *(from Turn ${n.forkTurnIndex})*` : "";
    const statusTag = n.status && n.status !== "active" ? ` \`${n.status}\`` : "";
    const curTag = n.isCurrent ? " **← current**" : "";
    const notePart = n.note ? ` — ${n.note.replace(/\s+/g, " ").slice(0, 80)}` : "";
    lines.push(
      `${prefix}${connector}[${n.displayTitle}](conversation://${n.id})${forkTag}${statusTag} (${n.turnCount} turns)${curTag}${notePart}`
    );
    const nextPrefix = isRoot ? "" : prefix + (isLast ? "    " : "│   ");
    n.childIds.forEach((cid, idx) => {
      walkMd(cid, nextPrefix, idx === n.childIds.length - 1, false);
    });
  }
  roots.forEach((r, idx) => {
    if (idx > 0) lines.push("");
    walkMd(r, "", true, true);
  });
  return lines.join("\n");
}
