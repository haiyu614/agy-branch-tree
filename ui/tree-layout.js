/**
 * Deterministic tidy tree layout for the SVG Conversation Branch Graph.
 * Supports Horizontal (L -> R) and Vertical (T -> B) orientations,
 * collapsible subtrees, smooth cubic Bézier edges, and fork-turn pill coordinates.
 */

export const CARD_W = 248;
export const CARD_H = 92;

export function computeTreeLayout(nodesById, rootIds, opts = {}) {
  const orientation = opts.orientation === "vertical" ? "vertical" : "horizontal";
  const collapsedIds = opts.collapsedIds || new Set();
  const visibleFilter = opts.visibleFilter || (() => true);

  const gapMajor = orientation === "horizontal" ? 96 : 82;
  const gapMinor = orientation === "horizontal" ? 26 : 32;
  const treeGap = orientation === "horizontal" ? 56 : 64;

  const placedNodes = [];
  const placedEdges = [];
  const posById = new Map();

  let cursorMinor = 0;

  function getVisibleChildren(nodeId) {
    if (collapsedIds.has(nodeId)) return [];
    const node = nodesById[nodeId];
    if (!node || !Array.isArray(node.childIds)) return [];
    return node.childIds.filter((cid) => nodesById[cid] && visibleFilter(nodesById[cid]));
  }

  function layoutSubtree(nodeId, depth) {
    const kids = getVisibleChildren(nodeId);
    const minorSize = orientation === "horizontal" ? CARD_H : CARD_W;
    const majorSize = orientation === "horizontal" ? CARD_W : CARD_H;
    const majorPos = depth * (majorSize + gapMajor);

    if (kids.length === 0) {
      const minorPos = cursorMinor;
      cursorMinor += minorSize + gapMinor;
      const x = orientation === "horizontal" ? majorPos : minorPos;
      const y = orientation === "horizontal" ? minorPos : majorPos;
      posById.set(nodeId, { x, y, w: CARD_W, h: CARD_H, depth });
      return minorPos + minorSize / 2;
    }

    const childCenters = kids.map((cid) => layoutSubtree(cid, depth + 1));
    const firstCenter = childCenters[0];
    const lastCenter = childCenters[childCenters.length - 1];
    const centerMinor = (firstCenter + lastCenter) / 2;
    const minorPos = centerMinor - minorSize / 2;

    const x = orientation === "horizontal" ? majorPos : minorPos;
    const y = orientation === "horizontal" ? minorPos : majorPos;
    posById.set(nodeId, { x, y, w: CARD_W, h: CARD_H, depth });
    return centerMinor;
  }

  const validRoots = rootIds.filter((id) => nodesById[id] && visibleFilter(nodesById[id]));

  validRoots.forEach((rootId, idx) => {
    if (idx > 0) cursorMinor += treeGap;
    layoutSubtree(rootId, 0);
  });

  // Collect nodes and edges
  for (const [id, rect] of posById.entries()) {
    const node = nodesById[id];
    const allKids = (node.childIds || []).filter(
      (cid) => nodesById[cid] && visibleFilter(nodesById[cid])
    );
    placedNodes.push({
      id,
      node,
      ...rect,
      hasChildren: allKids.length > 0,
      hiddenCount: collapsedIds.has(id) ? countVisibleDescendants(id) : 0,
      collapsed: collapsedIds.has(id),
    });

    if (!collapsedIds.has(id)) {
      for (const cid of allKids) {
        const cRect = posById.get(cid);
        if (!cRect) continue;
        const cNode = nodesById[cid];
        const edge = buildEdgeGeometry(rect, cRect, orientation, node, cNode);
        placedEdges.push(edge);
      }
    }
  }

  function countVisibleDescendants(id) {
    const n = nodesById[id];
    if (!n || !n.childIds) return 0;
    let total = 0;
    for (const cid of n.childIds) {
      if (!nodesById[cid] || !visibleFilter(nodesById[cid])) continue;
      total += 1 + countVisibleDescendants(cid);
    }
    return total;
  }

  // Compute bounding box with padding
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of placedNodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.w > maxX) maxX = n.x + n.w;
    if (n.y + n.h > maxY) maxY = n.y + n.h;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = CARD_W;
    maxY = CARD_H;
  }

  return {
    orientation,
    nodes: placedNodes,
    edges: placedEdges,
    posById,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}

function buildEdgeGeometry(pRect, cRect, orientation, pNode, cNode) {
  let x1, y1, x2, y2, path, labelX, labelY;

  if (orientation === "horizontal") {
    x1 = pRect.x + pRect.w;
    y1 = pRect.y + pRect.h / 2;
    x2 = cRect.x;
    y2 = cRect.y + cRect.h / 2;
    const dx = Math.max(36, (x2 - x1) * 0.52);
    path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    // Point at t = 0.52 on the cubic Bézier
    labelX = (x1 + x2) / 2;
    labelY = (y1 + y2) / 2;
  } else {
    x1 = pRect.x + pRect.w / 2;
    y1 = pRect.y + pRect.h;
    x2 = cRect.x + cRect.w / 2;
    y2 = cRect.y;
    const dy = Math.max(32, (y2 - y1) * 0.52);
    path = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
    labelX = (x1 + x2) / 2;
    labelY = (y1 + y2) / 2;
  }

  return {
    id: `${pNode.id}->${cNode.id}`,
    parentId: pNode.id,
    childId: cNode.id,
    color: cNode.color || "#818CF8",
    forkTurnIndex: cNode.forkTurnIndex || null,
    origin: cNode.origin || "manual",
    dashed: cNode.origin === "manual" || cNode.isSubagent,
    x1,
    y1,
    x2,
    y2,
    path,
    labelX,
    labelY,
  };
}
