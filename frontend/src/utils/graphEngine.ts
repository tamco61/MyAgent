import type { GraphData, GraphEdge, GraphNode } from '../types';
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
  prevMap: Map<string, SimNode>
): { nodes: SimNode[]; nodeMap: Map<string, SimNode>; edges: GraphEdge[] } {
  const nextMap = new Map<string, SimNode>();
  const total = Math.max(1, graphData.nodes.length);

  const nodes: SimNode[] = graphData.nodes.map((n, idx) => {
    const existing = prevMap.get(n.id);
    const radius =
      8 + Math.min(10, n.degree * 1.45) + Math.min(4, Math.sqrt(n.word_count) * 0.14);
    const color = getFolderColor(n.folder || n.id).hex;

    if (existing) {
      existing.label = n.label;
      existing.folder = n.folder;
      existing.tags = n.tags;
      existing.author_model = n.author_model;
      existing.word_count = n.word_count;
      existing.degree = n.degree;
      existing.r = radius;
      existing.color = color;
      nextMap.set(n.id, existing);
      return existing;
    }

    const angle = (idx / total) * Math.PI * 2 + hashSeed(n.id) * 0.7;
    const dist = 145 + hashSeed(n.id + '_r') * 130;
    const sim: SimNode = {
      ...n,
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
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
  dragNode: SimNode | null,
  alpha: number
): number {
  if (alpha <= 0.008 || nodes.length === 0) {
    return alpha;
  }

  const repulsion = 9600;
  const gravity = 0.014;

  // Center gravity
  for (const n of nodes) {
    if (dragNode === n) continue;
    n.vx -= n.x * gravity * alpha;
    n.vy -= n.y * gravity * alpha;
  }

  // Pairwise repulsion & collision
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

      const repForce = (repulsion / distSq) * alpha;
      const minSep = a.r + b.r + 68;
      const colForce = dist < minSep ? (minSep - dist) * 0.28 : 0;
      const totalForce = repForce + colForce;

      if (dragNode !== a) {
        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
      }
      if (dragNode !== b) {
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
      }
    }
  }

  // Spring attraction along edges
  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) continue;
    const dx = dst.x - src.x;
    const dy = dst.y - src.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    const isSemantic = edge.type === 'semantic';
    const targetLen = isSemantic ? 245 : 190;
    const k = isSemantic ? 0.018 : 0.042;
    const force = (dist - targetLen) * k * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    if (dragNode !== src) {
      src.vx += fx;
      src.vy += fy;
    }
    if (dragNode !== dst) {
      dst.vx -= fx;
      dst.vy -= fy;
    }
  }

  // Integrate + damp
  for (const n of nodes) {
    if (dragNode === n) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.vx *= 0.84;
    n.vy *= 0.84;
    const maxV = 18;
    n.vx = Math.max(-maxV, Math.min(maxV, n.vx));
    n.vy = Math.max(-maxV, Math.min(maxV, n.vy));
    n.x += n.vx;
    n.y += n.vy;
  }

  if (!dragNode) {
    const nextAlpha = alpha * 0.992;
    return nextAlpha <= 0.008 ? 0 : nextAlpha;
  }
  return alpha;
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

  // Draw edges
  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) continue;

    const isRelated =
      !hoveredNode || edge.source === hoveredNode.id || edge.target === hoveredNode.id;

    ctx.save();
    if (edge.type === 'semantic') {
      ctx.setLineDash([5 / zoom, 5 / zoom]);
      ctx.strokeStyle = isRelated
        ? hoveredNode
          ? `rgba(${theme.accentRgb}, 0.9)`
          : `rgba(${theme.accentRgb}, 0.48)`
        : `rgba(${theme.accentRgb}, 0.12)`;
      ctx.lineWidth = (isRelated && hoveredNode ? 1.8 : 1.2) / zoom;
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = isRelated
        ? hoveredNode
          ? theme.linkActive
          : theme.link
        : theme.grid;
      ctx.lineWidth = (isRelated && hoveredNode ? 2.0 : 1.45) / zoom;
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
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
    ctx.fillStyle = node.color;
    if (isActive || isScoped || isCited) {
      ctx.shadowColor = node.color;
      ctx.shadowBlur = 10;
    }
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.lineWidth = 1.4 / zoom;
    ctx.strokeStyle = theme.nodeStroke;
    ctx.stroke();

    // Label
    if (zoom >= 0.55 || isActive || isHovered || isScoped || isCited) {
      const fontSize = Math.max(9.5, Math.min(13, 11.5 / Math.sqrt(zoom)));
      ctx.font = `${isActive || isHovered ? '600' : '500'} ${fontSize}px ${theme.fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const shortLabel =
        node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label;
      const ty = node.y + node.r + 5;
      // Crisp text halo
      ctx.lineWidth = 3 / zoom;
      ctx.strokeStyle = theme.halo;
      ctx.strokeText(shortLabel, node.x, ty);
      ctx.fillStyle = isActive || isHovered ? theme.labelActive : theme.label;
      ctx.fillText(shortLabel, node.x, ty);
    }

    ctx.restore();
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
