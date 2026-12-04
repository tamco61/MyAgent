import type { GraphData, GraphEdge, GraphNode } from '../types';

export type GraphLayoutMode = 'clustered' | 'force' | 'free';

export const CLUSTER_NODE_PREFIX = '__cluster__:';

/** Extract top-level notebook name from a folder or note path (`''` for root notes). */
export function getTopFolder(folderOrPath: string): string {
  const top = (folderOrPath.split('/')[0] || '').trim();
  if (!top || top.toLowerCase() === 'root') return '';
  return top;
}

/** Safely convert `#rrggbb` hex color to `rgba(r, g, b, alpha)`. */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) {
    return `rgba(129, 140, 248, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return `rgba(129, 140, 248, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Collapse selected top-level notebooks into single super-nodes and merge cross-edges. */
export function buildCollapsedGraphData(
  raw: GraphData,
  collapsedFolders: Set<string>
): GraphData {
  if (collapsedFolders.size === 0) return raw;

  const clusterAccum = new Map<
    string,
    { count: number; words: number }
  >();
  const nodeToEffectiveId = new Map<string, string>();
  const outNodesMap = new Map<string, GraphNode>();

  for (const n of raw.nodes) {
    const top = getTopFolder(n.folder || n.id);
    if (top && collapsedFolders.has(top)) {
      const clusterId = `${CLUSTER_NODE_PREFIX}${top}`;
      nodeToEffectiveId.set(n.id, clusterId);
      const prev = clusterAccum.get(top);
      if (prev) {
        prev.count += 1;
        prev.words += n.word_count;
      } else {
        clusterAccum.set(top, { count: 1, words: n.word_count });
      }
      if (!outNodesMap.has(clusterId)) {
        outNodesMap.set(clusterId, {
          id: clusterId,
          label: top,
          folder: top,
          tags: [],
          author_model: null,
          word_count: n.word_count,
          degree: 0,
          is_cluster: true,
          cluster_count: 1,
          cluster_folder: top,
        });
      }
    } else {
      nodeToEffectiveId.set(n.id, n.id);
      outNodesMap.set(n.id, { ...n, degree: 0 });
    }
  }

  for (const [folder, stats] of clusterAccum.entries()) {
    const clusterNode = outNodesMap.get(`${CLUSTER_NODE_PREFIX}${folder}`);
    if (clusterNode) {
      clusterNode.word_count = stats.words;
      clusterNode.cluster_count = stats.count;
    }
  }

  const mergedEdgesMap = new Map<string, GraphEdge>();
  for (const e of raw.edges) {
    const src = nodeToEffectiveId.get(e.source) ?? e.source;
    const dst = nodeToEffectiveId.get(e.target) ?? e.target;
    if (!outNodesMap.has(src) || !outNodesMap.has(dst) || src === dst) {
      continue;
    }

    const involvesCluster =
      src.startsWith(CLUSTER_NODE_PREFIX) || dst.startsWith(CLUSTER_NODE_PREFIX);
    const pairKey = involvesCluster
      ? src < dst
        ? `${src}::${dst}`
        : `${dst}::${src}`
      : `${src}->${dst}::${e.type}`;

    const existing = mergedEdgesMap.get(pairKey);
    if (existing) {
      existing.bundle_count = (existing.bundle_count ?? 1) + (e.bundle_count ?? 1);
      existing.weight = Math.max(existing.weight, e.weight);
      if (e.type === 'wikilink') {
        existing.type = 'wikilink';
      }
    } else {
      mergedEdgesMap.set(pairKey, {
        source: src,
        target: dst,
        type: e.type,
        weight: e.weight,
        bundle_count: e.bundle_count ?? 1,
      });
    }
  }

  const outEdges = Array.from(mergedEdgesMap.values());
  for (const e of outEdges) {
    const sNode = outNodesMap.get(e.source);
    const dNode = outNodesMap.get(e.target);
    if (sNode) sNode.degree += 1;
    if (dNode) dNode.degree += 1;
  }

  return {
    nodes: Array.from(outNodesMap.values()),
    edges: outEdges,
  };
}

/** Arrange top-level notebooks evenly around a 2D circle. */
export function computeFolderAnchors2D(
  folders: string[],
  spreadRadius: number
): Map<string, { x: number; y: number }> {
  const anchors = new Map<string, { x: number; y: number }>();
  const sorted = Array.from(new Set(folders.filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  const count = sorted.length;
  if (count === 0) return anchors;
  if (count === 1) {
    anchors.set(sorted[0], { x: 0, y: 0 });
    return anchors;
  }

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    anchors.set(sorted[i], {
      x: Math.cos(angle) * spreadRadius,
      y: Math.sin(angle) * spreadRadius,
    });
  }
  return anchors;
}

/** Arrange top-level notebooks evenly across a 3D Fibonacci sphere. */
export function computeFolderAnchors3D(
  folders: string[],
  spreadRadius: number
): Map<string, { x: number; y: number; z: number }> {
  const anchors = new Map<string, { x: number; y: number; z: number }>();
  const sorted = Array.from(new Set(folders.filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  const count = sorted.length;
  if (count === 0) return anchors;
  if (count === 1) {
    anchors.set(sorted[0], { x: 0, y: 0, z: 0 });
    return anchors;
  }

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const yNorm = 1 - (i / (count - 1)) * 2;
    const radial = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
    const theta = goldenAngle * i;
    anchors.set(sorted[i], {
      x: Math.cos(theta) * radial * spreadRadius,
      y: yNorm * spreadRadius,
      z: Math.sin(theta) * radial * spreadRadius,
    });
  }
  return anchors;
}
