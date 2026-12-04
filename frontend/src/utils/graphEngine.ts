import type { GraphData, GraphEdge, GraphNode } from '../types';
import {
  computeFolderAnchors2D,
  getTopFolder,
  hexToRgba,
  type GraphLayoutMode,
} from './graphClustering';
import {
  drawNodeScreenLabel,
  truncateLabel,
  type LabelBounds,
  type LabelBox,
} from './graphLabels';
import { getFolderColor } from './wikilinks';

export interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
}

export interface GraphCamera {
  panX: number;
  panY: number;
  zoom: number;
}

export interface GraphSize {
  width: number;
  height: number;
}

export interface GraphRenderOptions {
  camera: GraphCamera;
  size: GraphSize;
  dpr: number;
  hoveredNode: SimNode | null;
  activeNoteId: string | null;
  scopeSet: Set<string>;
  citedSet: Set<string>;
  layoutMode?: GraphLayoutMode;
}

export interface GraphThemeTokens {
  center: string;
  edge: string;
  grid: string;
  label: string;
  labelActive: string;
  halo: string;
  nodeStroke: string;
  link: string;
  linkActive: string;
  accentRgb: string;
  fontSans: string;
  isLight: boolean;
}

export function readGraphTheme(): GraphThemeTokens {
  if (typeof document === 'undefined') {
    return {
      center: '#0e1322',
      edge: '#070a10',
      grid: 'rgba(148, 163, 184, 0.08)',
      label: '#cbd5e1',
      labelActive: '#f8fafc',
      halo: 'rgba(11, 14, 20, 0.92)',
      nodeStroke: '#0b0e14',
      link: 'rgba(148, 163, 184, 0.5)',
      linkActive: 'rgba(226, 232, 240, 0.85)',
      accentRgb: '99, 102, 241',
      fontSans: 'Inter, system-ui, sans-serif',
      isLight: false,
    };
  }
  const root = document.documentElement;
  const st = getComputedStyle(root);
  const get = (v: string, fb: string) => st.getPropertyValue(v).trim() || fb;
  return {
    center: get('--ui-graph-center', '#0e1322'),
    edge: get('--ui-graph-edge', '#070a10'),
    grid: get('--ui-graph-grid', 'rgba(148, 163, 184, 0.08)'),
    label: get('--ui-graph-label', '#cbd5e1'),
    labelActive: get('--ui-graph-label-active', '#f8fafc'),
    halo: get('--ui-graph-halo', 'rgba(11, 14, 20, 0.92)'),
    nodeStroke: get('--ui-graph-node-stroke', '#0b0e14'),
    link: get('--ui-graph-link', 'rgba(148, 163, 184, 0.5)'),
    linkActive: get('--ui-graph-link-active', 'rgba(226, 232, 240, 0.85)'),
    accentRgb: get('--ui-accent-rgb', '99, 102, 241'),
    fontSans: get('--ui-font-sans', 'Inter, system-ui, sans-serif'),
    isLight: root.dataset.theme === 'paper',
  };
}

export function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function syncGraphNodes(
  graphData: GraphData,
  prevMap: Map<string, SimNode>,
  layoutMode: GraphLayoutMode = 'clustered'
): { nodes: SimNode[]; nodeMap: Map<string, SimNode>; edges: GraphEdge[] } {
  const nextMap = new Map<string, SimNode>();
  const total = Math.max(1, graphData.nodes.length);
  const folders = graphData.nodes.map((n) => getTopFolder(n.folder || n.id)).filter(Boolean);
  const uniqueFolders = Array.from(new Set(folders));
  const anchors = computeFolderAnchors2D(uniqueFolders, 190 + uniqueFolders.length * 26);

  const nodes: SimNode[] = graphData.nodes.map((n, idx) => {
    const existing = prevMap.get(n.id);
    const radius = n.is_cluster
      ? 18 + Math.min(14, Math.sqrt(n.cluster_count ?? 1) * 3.5)
      : 8 + Math.min(10, n.degree * 1.45) + Math.min(4, Math.sqrt(n.word_count) * 0.14);
    const color = getFolderColor(n.folder || n.id).hex;

    if (existing) {
      existing.label = n.label;
      existing.folder = n.folder;
      existing.tags = n.tags;
      existing.author_model = n.author_model;
      existing.word_count = n.word_count;
      existing.degree = n.degree;
      existing.is_cluster = n.is_cluster;
      existing.cluster_count = n.cluster_count;
      existing.cluster_folder = n.cluster_folder;
      existing.r = radius;
      existing.color = color;
      nextMap.set(n.id, existing);
      return existing;
    }

    const angle = (idx / total) * Math.PI * 2 + hashSeed(n.id) * 0.7;
    const topFolder = getTopFolder(n.folder || n.id);
    const anchor = layoutMode === 'clustered' && topFolder ? anchors.get(topFolder) : undefined;
    let initX: number;
    let initY: number;
    if (anchor) {
      const jitter = n.is_cluster ? 0 : 28 + hashSeed(n.id + '_r') * 55;
      initX = anchor.x + Math.cos(angle) * jitter;
      initY = anchor.y + Math.sin(angle) * jitter;
    } else if (layoutMode === 'free') {
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const r = Math.sqrt((idx + 0.5) / total) * (185 + Math.sqrt(total) * 34);
      const theta = goldenAngle * idx;
      initX = Math.cos(theta) * r;
      initY = Math.sin(theta) * r;
    } else {
      const dist = 145 + hashSeed(n.id + '_r') * 130;
      initX = Math.cos(angle) * dist;
      initY = Math.sin(angle) * dist;
    }
    const sim: SimNode = {
      ...n,
      x: initX,
      y: initY,
      vx: 0,
      vy: 0,
      r: radius,
      color,
    };
    nextMap.set(n.id, sim);
    return sim;
  });

  return { nodes, nodeMap: nextMap, edges: graphData.edges };
}

export function stepGraphPhysics(
  nodes: SimNode[],
  edges: GraphEdge[],
  nodeMap: Map<string, SimNode>,
  alpha: number,
  layoutMode: GraphLayoutMode = 'clustered'
): number {
  if (alpha <= 0.008 || nodes.length === 0) {
    return alpha;
  }

  if (layoutMode === 'free') {
    // No center gravity, no folder anchors, no edge springs:
    // only bounded short-range separation so notes stay calm and non-overlapping.
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 1) {
          dx = (hashSeed(a.id) - 0.5) * 2;
          dy = (hashSeed(b.id) - 0.5) * 2;
          dist = Math.hypot(dx, dy) || 1;
        }
        const comfortSep = a.r + b.r + 88;
        if (dist < comfortSep) {
          const nx = dx / dist;
          const ny = dy / dist;
          const minSep = a.r + b.r + 16;
          const sepForce =
            ((comfortSep - dist) / comfortSep) * 3.0 * alpha +
            (dist < minSep ? (minSep - dist) * 0.2 : 0);
          a.vx -= nx * sepForce;
          a.vy -= ny * sepForce;
          b.vx += nx * sepForce;
          b.vy += ny * sepForce;
        }
      }
    }
  } else if (layoutMode === 'clustered') {
    const repulsion = 9600;
    const folderSet = new Set<string>();
    const centroids = new Map<string, { sumX: number; sumY: number; count: number }>();
    for (const n of nodes) {
      const tf = getTopFolder(n.folder || n.id);
      if (!tf) continue;
      folderSet.add(tf);
      if (!n.is_cluster) {
        const c = centroids.get(tf);
        if (c) {
          c.sumX += n.x;
          c.sumY += n.y;
          c.count += 1;
        } else {
          centroids.set(tf, { sumX: n.x, sumY: n.y, count: 1 });
        }
      }
    }
    const anchors = computeFolderAnchors2D(Array.from(folderSet), 190 + folderSet.size * 26);

    for (const n of nodes) {
      const tf = getTopFolder(n.folder || n.id);
      const anchor = tf ? anchors.get(tf) : undefined;
      if (anchor) {
        const pull = n.is_cluster ? 0.024 : 0.03;
        n.vx += (anchor.x - n.x) * pull * alpha;
        n.vy += (anchor.y - n.y) * pull * alpha;
        const c = centroids.get(tf);
        if (!n.is_cluster && c && c.count > 1) {
          n.vx += (c.sumX / c.count - n.x) * 0.016 * alpha;
          n.vy += (c.sumY / c.count - n.y) * 0.016 * alpha;
        }
      } else {
        n.vx -= n.x * 0.018 * alpha;
        n.vy -= n.y * 0.018 * alpha;
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const topA = getTopFolder(a.folder || a.id);
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const topB = getTopFolder(b.folder || b.id);
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashSeed(a.id) - 0.5) * 2;
          dy = (hashSeed(b.id) - 0.5) * 2;
          distSq = dx * dx + dy * dy + 1;
        }
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;

        const repForce = (repulsion / distSq) * alpha;
        const crossPad = topA !== topB ? 22 : 0;
        const minSep = a.r + b.r + 68 + crossPad;
        const colForce = dist < minSep ? (minSep - dist) * 0.28 : 0;
        const totalForce = repForce + colForce;

        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
      }
    }

    for (const edge of edges) {
      const src = nodeMap.get(edge.source);
      const dst = nodeMap.get(edge.target);
      if (!src || !dst) continue;
      const dx = dst.x - src.x;
      const dy = dst.y - src.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const isSemantic = edge.type === 'semantic';
      const topSrc = getTopFolder(src.folder || src.id);
      const topDst = getTopFolder(dst.folder || dst.id);
      const sameFolder = topSrc !== '' && topSrc === topDst;
      const targetLen = sameFolder
        ? isSemantic
          ? 145
          : 115
        : isSemantic
          ? 265
          : 210;
      const k = (isSemantic ? 0.018 : 0.042) * (sameFolder ? 1.15 : 0.28);
      const force = (dist - targetLen) * k * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      src.vx += fx;
      src.vy += fy;
      dst.vx -= fx;
      dst.vy -= fy;
    }
  } else {
    // 'force': organic link-driven physics without notebook anchors
    const gravity = 0.014;
    for (const n of nodes) {
      n.vx -= n.x * gravity * alpha;
      n.vy -= n.y * gravity * alpha;
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          dx = (hashSeed(a.id) - 0.5) * 2;
          dy = (hashSeed(b.id) - 0.5) * 2;
          distSq = dx * dx + dy * dy + 1;
        }
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;

        const repForce = (8200 / (distSq + 350)) * alpha;
        const minSep = a.r + b.r + 22;
        const colForce = dist < minSep ? (minSep - dist) * 0.18 : 0;
        const totalForce = repForce + colForce;

        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
      }
    }

    for (const edge of edges) {
      const src = nodeMap.get(edge.source);
      const dst = nodeMap.get(edge.target);
      if (!src || !dst) continue;
      const dx = dst.x - src.x;
      const dy = dst.y - src.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const isSemantic = edge.type === 'semantic';
      const targetLen = isSemantic ? 195 : 135;
      const k = isSemantic ? 0.018 : 0.048;
      const force = (dist - targetLen) * k * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      src.vx += fx;
      src.vy += fy;
      dst.vx -= fx;
      dst.vy -= fy;
    }
  }

  // Integrate + damp
  for (const n of nodes) {
    n.vx *= 0.84;
    n.vy *= 0.84;
    const maxV = 18;
    n.vx = Math.max(-maxV, Math.min(maxV, n.vx));
    n.vy = Math.max(-maxV, Math.min(maxV, n.vy));
    n.x += n.vx;
    n.y += n.vy;
  }

  const nextAlpha = alpha * 0.992;
  return nextAlpha <= 0.008 ? 0 : nextAlpha;
}

export function computeFitCamera2D(
  nodes: SimNode[],
  size: GraphSize
): GraphCamera {
  if (nodes.length === 0) {
    return { panX: size.width / 2, panY: size.height / 2, zoom: 1 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const padHoriz = n.r + 36;
    const padTopNode = n.r + 14;
    const padBotNode = n.r + 28;
    if (n.x - padHoriz < minX) minX = n.x - padHoriz;
    if (n.x + padHoriz > maxX) maxX = n.x + padHoriz;
    if (n.y - padTopNode < minY) minY = n.y - padTopNode;
    if (n.y + padBotNode > maxY) maxY = n.y + padBotNode;
  }

  const padTop = 64;
  const padBottom = 108;
  const padX = 40;
  const availW = Math.max(120, size.width - padX * 2);
  const availH = Math.max(120, size.height - padTop - padBottom);

  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const fitZoom = Math.max(0.15, Math.min(1.6, Math.min(availW / spanX, availH / spanY)));

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const targetX = padX + availW / 2;
  const targetY = padTop + availH / 2;

  return {
    zoom: fitZoom,
    panX: targetX - cx * fitZoom,
    panY: targetY - cy * fitZoom,
  };
}

export function renderGraphFrame(
  ctx: CanvasRenderingContext2D,
  nodes: SimNode[],
  edges: GraphEdge[],
  nodeMap: Map<string, SimNode>,
  opts: GraphRenderOptions
): void {
  const { width, height } = opts.size;
  const { panX, panY, zoom } = opts.camera;
  const theme = readGraphTheme();

  ctx.save();
  ctx.setTransform(opts.dpr, 0, 0, opts.dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // Subtle dot background grid
  const gridStep = 32 * zoom;
  if (gridStep > 12) {
    ctx.fillStyle = theme.grid;
    const offX = ((panX % gridStep) + gridStep) % gridStep;
    const offY = ((panY % gridStep) + gridStep) % gridStep;
    for (let gx = offX; gx < width; gx += gridStep) {
      for (let gy = offY; gy < height; gy += gridStep) {
        ctx.fillRect(gx, gy, 1.2, 1.2);
      }
    }
  }

  // Pass 1: World-space geometry
  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);

  const hoveredNode = opts.hoveredNode;
  const neighborSet = new Set<string>();
  if (hoveredNode) {
    neighborSet.add(hoveredNode.id);
    for (const e of edges) {
      if (e.source === hoveredNode.id) neighborSet.add(e.target);
      if (e.target === hoveredNode.id) neighborSet.add(e.source);
    }
  }

  // Draw soft radial notebook cluster glow (no expanded group text labels)
  const layoutMode = opts.layoutMode ?? 'clustered';
  if (layoutMode === 'clustered') {
    const groups = new Map<string, SimNode[]>();
    for (const n of nodes) {
      if (n.is_cluster) continue;
      const tf = getTopFolder(n.folder || n.id);
      if (!tf) continue;
      const arr = groups.get(tf);
      if (arr) arr.push(n);
      else groups.set(tf, [n]);
    }
    for (const [folder, group] of groups.entries()) {
      if (group.length < 2) continue;
      let cx = 0;
      let cy = 0;
      for (const n of group) {
        cx += n.x;
        cy += n.y;
      }
      cx /= group.length;
      cy /= group.length;
      let maxDist = 36;
      for (const n of group) {
        const d = Math.hypot(n.x - cx, n.y - cy) + n.r;
        if (d > maxDist) maxDist = d;
      }
      const haloR = maxDist + 24;
      const colorHex = getFolderColor(folder).hex;
      const nebGrad = ctx.createRadialGradient(
        cx,
        cy,
        haloR * 0.1,
        cx,
        cy,
        haloR
      );
      nebGrad.addColorStop(0, hexToRgba(colorHex, theme.isLight ? 0.12 : 0.11));
      nebGrad.addColorStop(0.65, hexToRgba(colorHex, theme.isLight ? 0.05 : 0.04));
      nebGrad.addColorStop(1, hexToRgba(colorHex, 0));

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fillStyle = nebGrad;
      ctx.fill();
      ctx.restore();
    }
  }

  // Draw edges
  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) continue;

    const isRelated =
      !hoveredNode || edge.source === hoveredNode.id || edge.target === hoveredNode.id;
    const bundleMul =
      edge.bundle_count && edge.bundle_count > 1
        ? 1 + Math.min(2.2, Math.log2(edge.bundle_count) * 0.7)
        : 1;

    ctx.save();
    if (edge.type === 'semantic') {
      ctx.setLineDash([5 / zoom, 5 / zoom]);
      ctx.strokeStyle = isRelated
        ? hoveredNode
          ? `rgba(${theme.accentRgb}, 0.9)`
          : `rgba(${theme.accentRgb}, 0.48)`
        : `rgba(${theme.accentRgb}, 0.12)`;
      ctx.lineWidth = ((isRelated && hoveredNode ? 1.8 : 1.2) * bundleMul) / zoom;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = isRelated
        ? hoveredNode
          ? theme.linkActive
          : theme.link
        : theme.grid;
      ctx.lineWidth = ((isRelated && hoveredNode ? 2.0 : 1.45) * bundleMul) / zoom;
    }

    ctx.beginPath();
    ctx.moveTo(src.x, src.y);
    ctx.lineTo(dst.x, dst.y);
    ctx.stroke();

    // Subtle directional arrow for wikilinks
    if (edge.type === 'wikilink' && isRelated) {
      const angle = Math.atan2(dst.y - src.y, dst.x - src.x);
      const tipX = dst.x - Math.cos(angle) * (dst.r + 4);
      const tipY = dst.y - Math.sin(angle) * (dst.r + 4);
      const arrowLen = 6 / zoom;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(
        tipX - arrowLen * Math.cos(angle - Math.PI / 7),
        tipY - arrowLen * Math.sin(angle - Math.PI / 7)
      );
      ctx.lineTo(
        tipX - arrowLen * Math.cos(angle + Math.PI / 7),
        tipY - arrowLen * Math.sin(angle + Math.PI / 7)
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw nodes
  for (const node of nodes) {
    const isActive = node.id === opts.activeNoteId;
    const isScoped = opts.scopeSet.has(node.id);
    const isCited = opts.citedSet.has(node.id);
    const isHovered = hoveredNode?.id === node.id;
    const dimmed = hoveredNode !== null && !neighborSet.has(node.id);

    ctx.save();
    ctx.globalAlpha = dimmed ? 0.22 : 1;

    // Outer highlight rings (cited -> scope -> active)
    if (isCited) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r + 7, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.85)';
      ctx.lineWidth = 2 / zoom;
      ctx.shadowColor = 'rgba(244, 114, 182, 0.7)';
      ctx.shadowBlur = 12;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (isScoped) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r + 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${theme.accentRgb}, 0.95)`;
      ctx.lineWidth = 2 / zoom;
      ctx.shadowColor = `rgba(${theme.accentRgb}, 0.65)`;
      ctx.shadowBlur = 10;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (isActive || isHovered) {
      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r + 3, 0, Math.PI * 2);
      ctx.strokeStyle = theme.labelActive;
      ctx.lineWidth = 2.2 / zoom;
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Main node circle
    if (node.is_cluster) {
      ctx.beginPath();
      ctx.setLineDash([3.5 / zoom, 2.5 / zoom]);
      ctx.arc(node.x, node.y, node.r + 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(node.color, 0.72);
      ctx.lineWidth = 1.5 / zoom;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
    ctx.fillStyle = node.color;
    if (isActive || isScoped || isCited || node.is_cluster) {
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 10;
    }
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.lineWidth = (node.is_cluster ? 2.0 : 1.4) / zoom;
    ctx.strokeStyle = theme.nodeStroke;
    ctx.stroke();

    if (node.is_cluster && node.cluster_count !== undefined) {
      const countFontSize = Math.max(10, Math.min(14, node.r * 0.75));
      ctx.font = `700 ${countFontSize}px ${theme.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(node.cluster_count), node.x, node.y + 0.5);
    }

    ctx.restore();
  }

  // Exit world-space transform cleanly before screen-space label pass
  ctx.restore();

  // Pass 2: Dedicated screen-space label pass with priority sorting and AABB collision culling
  const placedLabels: LabelBox[] = [];
  const labelBounds: LabelBounds = {
    width,
    height,
    padTop: 52,
    padBottom: 18,
    padX: 8,
  };
  const placedNodeIds = new Set<string>();

  const placeNodeLabel = (
    node: SimNode,
    isHovered: boolean,
    isEmphasized: boolean,
    maxLen: number,
    alpha: number
  ) => {
    const sx = node.x * zoom + panX;
    const sy = node.y * zoom + panY;
    const screenR = node.r * zoom;
    const fontSize = Math.max(
      9.5,
      Math.min(13, (isHovered || isEmphasized ? 11.8 : 11) * Math.min(1.12, Math.max(0.88, Math.sqrt(zoom))))
    );
    const placed = drawNodeScreenLabel(ctx, {
      text: truncateLabel(node.label, maxLen),
      sx,
      sy,
      screenR,
      fontSize,
      fontWeight: isHovered || isEmphasized ? 600 : 500,
      alpha,
      isHovered,
      isEmphasized,
      color: node.color,
      theme,
      placed: placedLabels,
      bounds: labelBounds,
      padX: 8,
      padY: 5,
    });
    if (placed) {
      placedNodeIds.add(node.id);
    }
  };

  // 1. Hovered node (always placed with pill backdrop)
  if (hoveredNode) {
    const hNode = nodeMap.get(hoveredNode.id);
    if (hNode) {
      placeNodeLabel(hNode, true, true, 34, 1);
    }
  }

  // 2. Focus nodes: active -> cluster super-node -> cited -> scoped
  const focusNodes: Array<{ node: SimNode; rank: number; isActive: boolean }> = [];
  for (const node of nodes) {
    if (placedNodeIds.has(node.id)) continue;
    const isActive = node.id === opts.activeNoteId;
    const isCluster = Boolean(node.is_cluster);
    const isCited = opts.citedSet.has(node.id);
    const isScoped = opts.scopeSet.has(node.id);
    if (!isActive && !isCluster && !isCited && !isScoped) continue;
    const rank = isActive ? 0 : isCluster ? 1 : isCited ? 2 : 3;
    focusNodes.push({ node, rank, isActive });
  }
  focusNodes.sort((a, b) => a.rank - b.rank || b.node.degree - a.node.degree);
  for (const { node, isActive } of focusNodes) {
    const dimmed = hoveredNode !== null && !neighborSet.has(node.id);
    placeNodeLabel(
      node,
      false,
      isActive || Boolean(node.is_cluster),
      isActive ? 30 : 24,
      dimmed ? 0.35 : 0.96
    );
  }

  // 3. Hovered neighbors (only when hovering)
  if (hoveredNode) {
    const neighbors = nodes
      .filter((node) => !placedNodeIds.has(node.id) && neighborSet.has(node.id))
      .sort((a, b) => b.degree - a.degree);
    for (const node of neighbors) {
      placeNodeLabel(node, false, false, 24, 0.94);
    }
  }

  // 4. Regular node labels (when not hovering and zoom is legible)
  if (!hoveredNode && zoom >= 0.35) {
    const regularNodes = nodes
      .filter((node) => !placedNodeIds.has(node.id))
      .sort((a, b) => b.degree - a.degree);
    for (const node of regularNodes) {
      placeNodeLabel(node, false, false, 22, 0.92);
    }
  }

  ctx.restore();
}

export function screenToWorld(camera: GraphCamera, sx: number, sy: number) {
  return {
    wx: (sx - camera.panX) / camera.zoom,
    wy: (sy - camera.panY) / camera.zoom,
  };
}

export function findNodeAt(
  nodes: SimNode[],
  camera: GraphCamera,
  sx: number,
  sy: number
): SimNode | null {
  const { wx, wy } = screenToWorld(camera, sx, sy);
  const pad = 6 / camera.zoom;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const dx = wx - n.x;
    const dy = wy - n.y;
    if (dx * dx + dy * dy <= (n.r + pad) * (n.r + pad)) {
      return n;
    }
  }
  return null;
}
