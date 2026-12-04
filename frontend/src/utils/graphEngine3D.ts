import type { GraphData, GraphEdge, GraphNode } from '../types';
import { hashSeed, readGraphTheme, type GraphSize } from './graphEngine';
import { getFolderColor } from './wikilinks';

export interface SimNode3D extends GraphNode {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  color: string;
}

export interface GraphCamera3D {
  yaw: number;
  pitch: number;
  distance: number;
  fov: number;
  panX: number;
  panY: number;
}

export const DEFAULT_CAMERA_3D: GraphCamera3D = {
  yaw: 0.55,
  pitch: 0.28,
  distance: 620,
  fov: 640,
  panX: 0,
  panY: 0,
};

export interface ProjectedNode {
  node: SimNode3D;
  sx: number;
  sy: number;
  depth: number;
  scale: number;
  screenR: number;
  visible: boolean;
}

export interface GraphRenderOptions3D {
  camera: GraphCamera3D;
  size: GraphSize;
  dpr: number;
  hoveredNode: SimNode3D | null;
  activeNoteId: string | null;
  scopeSet: Set<string>;
  citedSet: Set<string>;
}

interface StarPoint {
  x: number;
  y: number;
  z: number;
  size: number;
}

const STARFIELD: StarPoint[] = Array.from({ length: 60 }, (_, idx) => {
  const phi = Math.acos(1 - (2 * (idx + 0.5)) / 60);
  const theta = Math.PI * (1 + Math.sqrt(5)) * idx + hashSeed(`star_${idx}`) * 0.8;
  const r = 640 + hashSeed(`star_r_${idx}`) * 140;
  return {
    x: r * Math.sin(phi) * Math.cos(theta),
    y: r * Math.cos(phi),
    z: r * Math.sin(phi) * Math.sin(theta),
    size: 0.9 + hashSeed(`star_s_${idx}`) * 0.9,
  };
});

function mixHex(hexA: string, hexB: string, t: number): string {
  const parse = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return [129, 140, 248];
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function syncGraphNodes3D(
  graphData: GraphData,
  prevMap: Map<string, SimNode3D>
): { nodes: SimNode3D[]; nodeMap: Map<string, SimNode3D>; edges: GraphEdge[] } {
  const nextMap = new Map<string, SimNode3D>();
  const total = Math.max(1, graphData.nodes.length);

  const nodes: SimNode3D[] = graphData.nodes.map((n, idx) => {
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

    const phi = Math.acos(1 - (2 * (idx + 0.5)) / total);
    const theta = Math.PI * (1 + Math.sqrt(5)) * idx + hashSeed(n.id) * 0.5;
    const dist = 135 + hashSeed(n.id + '_r') * 115;

    const sim: SimNode3D = {
      ...n,
      x: dist * Math.sin(phi) * Math.cos(theta),
      y: dist * Math.cos(phi),
      z: dist * Math.sin(phi) * Math.sin(theta),
      vx: 0,
      vy: 0,
      vz: 0,
      r: radius,
      color,
    };
    nextMap.set(n.id, sim);
    return sim;
  });

  return { nodes, nodeMap: nextMap, edges: graphData.edges };
}

export function stepGraphPhysics3D(
  nodes: SimNode3D[],
  edges: GraphEdge[],
  nodeMap: Map<string, SimNode3D>,
  dragNode: SimNode3D | null,
  alpha: number
): number {
  if (alpha <= 0.006 || nodes.length === 0) {
    return alpha;
  }

  const repulsion = 14000;
  const gravity = 0.016;

  // Center gravity + folder centroid accumulation
  const folderAccum = new Map<
    string,
    { sumX: number; sumY: number; sumZ: number; count: number }
  >();

  for (const n of nodes) {
    const topFolder = (n.folder.split('/')[0] || '').trim();
    if (topFolder && topFolder.toLowerCase() !== 'root') {
      const acc = folderAccum.get(topFolder);
      if (acc) {
        acc.sumX += n.x;
        acc.sumY += n.y;
        acc.sumZ += n.z;
        acc.count += 1;
      } else {
        folderAccum.set(topFolder, { sumX: n.x, sumY: n.y, sumZ: n.z, count: 1 });
      }
    }

    if (dragNode === n) continue;
    n.vx -= n.x * gravity * alpha;
    n.vy -= n.y * gravity * alpha;
    n.vz -= n.z * gravity * alpha;
  }

  // Gentle same-folder cohesion so notebooks form 3D constellations
  for (const n of nodes) {
    if (dragNode === n) continue;
    const topFolder = (n.folder.split('/')[0] || '').trim();
    if (!topFolder || topFolder.toLowerCase() === 'root') continue;
    const acc = folderAccum.get(topFolder);
    if (!acc || acc.count <= 1) continue;
    const cx = acc.sumX / acc.count;
    const cy = acc.sumY / acc.count;
    const cz = acc.sumZ / acc.count;
    n.vx += (cx - n.x) * 0.004 * alpha;
    n.vy += (cy - n.y) * 0.004 * alpha;
    n.vz += (cz - n.z) * 0.004 * alpha;
  }

  // Pairwise 3D repulsion & collision
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dz = b.z - a.z;
      let distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < 1) {
        dx = (hashSeed(a.id) - 0.5) * 2;
        dy = (hashSeed(b.id) - 0.5) * 2;
        dz = (hashSeed(a.id + b.id) - 0.5) * 2;
        distSq = dx * dx + dy * dy + dz * dz + 1;
      }
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;

      const repForce = (repulsion / distSq) * alpha;
      const minSep = a.r + b.r + 74;
      const colForce = dist < minSep ? (minSep - dist) * 0.28 : 0;
      const totalForce = repForce + colForce;

      if (dragNode !== a) {
        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
        a.vz -= nz * totalForce;
      }
      if (dragNode !== b) {
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
        b.vz += nz * totalForce;
      }
    }
  }

  // Spring attraction along 3D edges
  for (const edge of edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) continue;
    const dx = dst.x - src.x;
    const dy = dst.y - src.y;
    const dz = dst.z - src.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const isSemantic = edge.type === 'semantic';
    const targetLen = isSemantic ? 240 : 175;
    const k = isSemantic ? 0.018 : 0.044;
    const force = (dist - targetLen) * k * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    const fz = (dz / dist) * force;
    if (dragNode !== src) {
      src.vx += fx;
      src.vy += fy;
      src.vz += fz;
    }
    if (dragNode !== dst) {
      dst.vx -= fx;
      dst.vy -= fy;
      dst.vz -= fz;
    }
  }

  // Integrate + damp
  for (const n of nodes) {
    if (dragNode === n) {
      n.vx = 0;
      n.vy = 0;
      n.vz = 0;
      continue;
    }
    n.vx *= 0.84;
    n.vy *= 0.84;
    n.vz *= 0.84;
    const maxV = 18;
    n.vx = Math.max(-maxV, Math.min(maxV, n.vx));
    n.vy = Math.max(-maxV, Math.min(maxV, n.vy));
    n.vz = Math.max(-maxV, Math.min(maxV, n.vz));
    n.x += n.vx;
    n.y += n.vy;
    n.z += n.vz;
  }

  if (!dragNode) {
    const nextAlpha = alpha * 0.992;
    return nextAlpha <= 0.006 ? 0 : nextAlpha;
  }
  return alpha;
}

export function projectPoint3D(
  wx: number,
  wy: number,
  wz: number,
  camera: GraphCamera3D,
  size: GraphSize
): { sx: number; sy: number; depth: number; scale: number; visible: boolean } {
  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);

  const x1 = wx * cosY - wz * sinY;
  const z1 = wx * sinY + wz * cosY;
  const y1 = wy;

  const y2 = y1 * cosP - z1 * sinP;
  const z2 = y1 * sinP + z1 * cosP;
  const x2 = x1;

  const depth = camera.distance + z2;
  const visible = depth > 40;
  const scale = camera.fov / Math.max(40, depth);
  const sx = size.width / 2 + camera.panX + x2 * scale;
  const sy = size.height / 2 + camera.panY + y2 * scale;

  return { sx, sy, depth, scale, visible };
}

export function moveNodeByScreenDelta3D(
  node: SimNode3D,
  dsx: number,
  dsy: number,
  camera: GraphCamera3D,
  size: GraphSize
): void {
  const proj = projectPoint3D(node.x, node.y, node.z, camera, size);
  const scale = Math.max(0.05, proj.scale);
  const dx2 = dsx / scale;
  const dy2 = dsy / scale;

  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);

  // Inverse of X rotation (+pitch) followed by Y rotation (+yaw)
  const dx1 = dx2;
  const dy1 = dy2 * cosP;
  const dz1 = -dy2 * sinP;

  node.x += dx1 * cosY + dz1 * sinY;
  node.y += dy1;
  node.z += -dx1 * sinY + dz1 * cosY;
  node.vx = 0;
  node.vy = 0;
  node.vz = 0;
}

export function projectNodes3D(
  nodes: SimNode3D[],
  camera: GraphCamera3D,
  size: GraphSize
): { projected: ProjectedNode[]; projectedMap: Map<string, ProjectedNode> } {
  const projected: ProjectedNode[] = [];
  const projectedMap = new Map<string, ProjectedNode>();

  for (const node of nodes) {
    const p = projectPoint3D(node.x, node.y, node.z, camera, size);
    const entry: ProjectedNode = {
      node,
      sx: p.sx,
      sy: p.sy,
      depth: p.depth,
      scale: p.scale,
      screenR: node.r * p.scale,
      visible: p.visible,
    };
    projected.push(entry);
    projectedMap.set(node.id, entry);
  }

  return { projected, projectedMap };
}

export function findNodeAt3D(
  nodes: SimNode3D[],
  camera: GraphCamera3D,
  size: GraphSize,
  sx: number,
  sy: number
): SimNode3D | null {
  const { projected } = projectNodes3D(nodes, camera, size);
  const visible = projected.filter((p) => p.visible);
  visible.sort((a, b) => a.depth - b.depth);

  for (const p of visible) {
    const dx = sx - p.sx;
    const dy = sy - p.sy;
    const hitR = p.screenR + 6;
    if (dx * dx + dy * dy <= hitR * hitR) {
      return p.node;
    }
  }
  return null;
}

type DrawItem =
  | { kind: 'edge'; depth: number; edge: GraphEdge; src: ProjectedNode; dst: ProjectedNode }
  | { kind: 'node'; depth: number; proj: ProjectedNode };

export function renderGraphFrame3D(
  ctx: CanvasRenderingContext2D,
  nodes: SimNode3D[],
  edges: GraphEdge[],
  opts: GraphRenderOptions3D
): void {
  const { width, height } = opts.size;
  const { camera } = opts;
  const theme = readGraphTheme();

  ctx.save();
  ctx.setTransform(opts.dpr, 0, 0, opts.dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // Subtle radial background
  const cx = width / 2;
  const cy = height / 2;
  const bgGrad = ctx.createRadialGradient(
    cx,
    cy,
    20,
    cx,
    cy,
    Math.max(width, height) * 0.72
  );
  bgGrad.addColorStop(0, theme.center);
  bgGrad.addColorStop(1, theme.edge);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle 3D parallax starfield
  const starRgb = theme.isLight ? '100, 116, 139' : '148, 163, 184';
  for (const star of STARFIELD) {
    const p = projectPoint3D(star.x, star.y, star.z, camera, opts.size);
    if (!p.visible || p.sx < -4 || p.sx > width + 4 || p.sy < -4 || p.sy > height + 4) {
      continue;
    }
    const alpha = Math.max(0.05, Math.min(0.24, 0.18 * p.scale));
    ctx.fillStyle = `rgba(${starRgb}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, Math.max(0.6, star.size * Math.min(1.2, p.scale)), 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint 3D equatorial reference ring at y = 0
  const ringSegments = 48;
  const ringRadius = 290;
  ctx.save();
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  let ringStarted = false;
  for (let i = 0; i <= ringSegments; i++) {
    const a = (i / ringSegments) * Math.PI * 2;
    const rx = Math.cos(a) * ringRadius;
    const rz = Math.sin(a) * ringRadius;
    const p = projectPoint3D(rx, 0, rz, camera, opts.size);
    if (!p.visible) {
      ringStarted = false;
      continue;
    }
    if (!ringStarted) {
      ctx.moveTo(p.sx, p.sy);
      ringStarted = true;
    } else {
      ctx.lineTo(p.sx, p.sy);
    }
  }
  ctx.stroke();
  ctx.restore();

  const { projected, projectedMap } = projectNodes3D(nodes, camera, opts.size);

  const hoveredNode = opts.hoveredNode;
  const neighborSet = new Set<string>();
  if (hoveredNode) {
    neighborSet.add(hoveredNode.id);
    for (const e of edges) {
      if (e.source === hoveredNode.id) neighborSet.add(e.target);
      if (e.target === hoveredNode.id) neighborSet.add(e.source);
    }
  }

  const drawList: DrawItem[] = [];
  for (const edge of edges) {
    const src = projectedMap.get(edge.source);
    const dst = projectedMap.get(edge.target);
    if (!src || !dst || !src.visible || !dst.visible) continue;
    drawList.push({
      kind: 'edge',
      depth: (src.depth + dst.depth) / 2,
      edge,
      src,
      dst,
    });
  }

  for (const proj of projected) {
    if (!proj.visible) continue;
    drawList.push({
      kind: 'node',
      depth: proj.depth,
      proj,
    });
  }

  // Painter's algorithm: far -> near
  drawList.sort((a, b) => b.depth - a.depth);

  const depthToFactor = (depth: number) =>
    Math.max(0.3, Math.min(1, 1 - (depth - 280) / 950));

  for (const item of drawList) {
    if (item.kind === 'edge') {
      const { edge, src, dst, depth } = item;
      const isRelated =
        !hoveredNode || edge.source === hoveredNode.id || edge.target === hoveredNode.id;
      const depthFactor = depthToFactor(depth);
      const avgScale = Math.max(0.35, Math.min(1.6, (src.scale + dst.scale) * 0.5));

      ctx.save();
      if (edge.type === 'semantic') {
        ctx.setLineDash([5 * avgScale, 5 * avgScale]);
        const alpha = isRelated
          ? (hoveredNode ? 0.9 : 0.48) * depthFactor
          : 0.1 * depthFactor;
        ctx.strokeStyle = `rgba(${theme.accentRgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = (isRelated && hoveredNode ? 1.8 : 1.2) * avgScale;
      } else {
        ctx.setLineDash([]);
        const alpha = isRelated
          ? (hoveredNode ? 0.88 : 0.52) * depthFactor
          : 0.1 * depthFactor;
        const baseLinkRgb = theme.isLight ? '51, 65, 85' : '148, 163, 184';
        const activeLinkRgb = theme.isLight ? '15, 23, 42' : '226, 232, 240';
        ctx.strokeStyle =
          isRelated && hoveredNode
            ? `rgba(${activeLinkRgb}, ${alpha.toFixed(3)})`
            : `rgba(${baseLinkRgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = (isRelated && hoveredNode ? 2.0 : 1.4) * avgScale;
      }

      ctx.beginPath();
      ctx.moveTo(src.sx, src.sy);
      ctx.lineTo(dst.sx, dst.sy);
      ctx.stroke();

      // Directional arrow for wikilinks near dst sphere edge
      if (edge.type === 'wikilink' && isRelated) {
        const angle = Math.atan2(dst.sy - src.sy, dst.sx - src.sx);
        const tipDist = dst.screenR + 4 * dst.scale;
        const tipX = dst.sx - Math.cos(angle) * tipDist;
        const tipY = dst.sy - Math.sin(angle) * tipDist;
        const arrowLen = Math.max(4, 6.5 * dst.scale);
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
    } else {
      const { proj } = item;
      const { node, sx, sy, screenR, scale, depth } = proj;
      const isActive = node.id === opts.activeNoteId;
      const isScoped = opts.scopeSet.has(node.id);
      const isCited = opts.citedSet.has(node.id);
      const isHovered = hoveredNode?.id === node.id;
      const dimmed = hoveredNode !== null && !neighborSet.has(node.id);
      const depthFactor = depthToFactor(depth);

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.16 : 0.45 + 0.55 * depthFactor;

      // Outer highlight rings (cited -> scope -> active)
      if (isCited) {
        ctx.beginPath();
        ctx.arc(sx, sy, screenR + 6.5 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(244, 114, 182, 0.85)';
        ctx.lineWidth = Math.max(1.2, 2 * scale);
        ctx.shadowColor = 'rgba(244, 114, 182, 0.7)';
        ctx.shadowBlur = 12 * scale;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      if (isScoped) {
        ctx.beginPath();
        ctx.arc(sx, sy, screenR + 4.2 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${theme.accentRgb}, 0.95)`;
        ctx.lineWidth = Math.max(1.2, 2 * scale);
        ctx.shadowColor = `rgba(${theme.accentRgb}, 0.65)`;
        ctx.shadowBlur = 10 * scale;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      if (isActive || isHovered) {
        ctx.beginPath();
        ctx.arc(sx, sy, screenR + 2.8 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = theme.labelActive;
        ctx.lineWidth = Math.max(1.4, 2.2 * scale);
        ctx.shadowColor = node.color;
        ctx.shadowBlur = 16 * scale;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // Volumetric 3D sphere shading
      const rSafe = Math.max(1.5, screenR);
      const sphereGrad = ctx.createRadialGradient(
        sx - rSafe * 0.32,
        sy - rSafe * 0.32,
        rSafe * 0.1,
        sx,
        sy,
        rSafe
      );
      sphereGrad.addColorStop(0, mixHex(node.color, '#ffffff', 0.55));
      sphereGrad.addColorStop(0.55, node.color);
      sphereGrad.addColorStop(1, mixHex(node.color, theme.isLight ? '#1e293b' : '#060911', theme.isLight ? 0.35 : 0.68));

      ctx.beginPath();
      ctx.arc(sx, sy, rSafe, 0, Math.PI * 2);
      ctx.fillStyle = sphereGrad;
      if (isActive || isScoped || isCited) {
        ctx.shadowColor = node.color;
        ctx.shadowBlur = 10 * scale;
      }
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.lineWidth = Math.max(0.8, 1.1 * scale);
      ctx.strokeStyle = theme.nodeStroke;
      ctx.stroke();

      // Label
      if (screenR >= 5.5 || isActive || isHovered || isScoped || isCited) {
        const fontSize = Math.max(9, Math.min(13.5, 11.2 * scale));
        ctx.font = `${isActive || isHovered ? '600' : '500'} ${fontSize}px ${theme.fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const shortLabel =
          node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label;
        const ty = sy + rSafe + Math.max(3, 4.5 * scale);
        ctx.lineWidth = Math.max(2, 3 * scale);
        ctx.strokeStyle = theme.halo;
        ctx.strokeText(shortLabel, sx, ty);
        ctx.fillStyle = isActive || isHovered ? theme.labelActive : theme.label;
        ctx.fillText(shortLabel, sx, ty);
      }

      ctx.restore();
    }
  }

  ctx.restore();
}
