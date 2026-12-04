import type { GraphData, GraphEdge, GraphNode } from '../types';
import {
  computeFolderAnchors3D,
  getTopFolder,
  hexToRgba,
  type GraphLayoutMode,
} from './graphClustering';
import { hashSeed, readGraphTheme, type GraphSize } from './graphEngine';
import {
  drawNodeScreenLabel,
  truncateLabel,
  type LabelBounds,
  type LabelBox,
} from './graphLabels';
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

export type Quat3D = [number, number, number, number];

export interface GraphCamera3D {
  quat: Quat3D;
  distance: number;
  fov: number;
  panX: number;
  panY: number;
}

export function quatFromAxisAngle(
  ax: number,
  ay: number,
  az: number,
  rad: number
): Quat3D {
  const len = Math.hypot(ax, ay, az) || 1;
  const half = rad * 0.5;
  const s = Math.sin(half) / len;
  return [ax * s, ay * s, az * s, Math.cos(half)];
}

export function quatMul(a: Quat3D, b: Quat3D): Quat3D {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatNormalize(q: Quat3D): Quat3D {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function rotateCameraQuat(
  q: Quat3D,
  dPitchX: number,
  dYawY: number,
  dRollZ = 0
): Quat3D {
  let next: Quat3D = q;
  if (dYawY !== 0) {
    next = quatMul(quatFromAxisAngle(0, 1, 0, dYawY), next);
  }
  if (dPitchX !== 0) {
    next = quatMul(quatFromAxisAngle(1, 0, 0, dPitchX), next);
  }
  if (dRollZ !== 0) {
    next = quatMul(quatFromAxisAngle(0, 0, 1, dRollZ), next);
  }
  return quatNormalize(next);
}

export function rotateVecByQuat(
  vx: number,
  vy: number,
  vz: number,
  q: Quat3D
): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function rotateVecByQuatInv(
  vx: number,
  vy: number,
  vz: number,
  q: Quat3D
): [number, number, number] {
  return rotateVecByQuat(vx, vy, vz, [-q[0], -q[1], -q[2], q[3]]);
}

export const DEFAULT_CAMERA_3D: GraphCamera3D = {
  quat: quatNormalize(
    quatMul(
      quatFromAxisAngle(1, 0, 0, 0.28),
      quatFromAxisAngle(0, 1, 0, -0.55)
    )
  ),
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
  layoutMode?: GraphLayoutMode;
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
  prevMap: Map<string, SimNode3D>,
  layoutMode: GraphLayoutMode = 'clustered'
): { nodes: SimNode3D[]; nodeMap: Map<string, SimNode3D>; edges: GraphEdge[] } {
  const nextMap = new Map<string, SimNode3D>();
  const total = Math.max(1, graphData.nodes.length);
  const folders = graphData.nodes.map((n) => getTopFolder(n.folder || n.id)).filter(Boolean);
  const uniqueFolders = Array.from(new Set(folders));
  const anchors = computeFolderAnchors3D(uniqueFolders, 185 + uniqueFolders.length * 22);

  const nodes: SimNode3D[] = graphData.nodes.map((n, idx) => {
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

    const phi = Math.acos(1 - (2 * (idx + 0.5)) / total);
    const theta = Math.PI * (1 + Math.sqrt(5)) * idx + hashSeed(n.id) * 0.5;
    const topFolder = getTopFolder(n.folder || n.id);
    const anchor = layoutMode === 'clustered' && topFolder ? anchors.get(topFolder) : undefined;
    let initX: number;
    let initY: number;
    let initZ: number;
    if (anchor) {
      const jitter = n.is_cluster ? 0 : 28 + hashSeed(n.id + '_r') * 55;
      initX = anchor.x + jitter * Math.sin(phi) * Math.cos(theta);
      initY = anchor.y + jitter * Math.cos(phi);
      initZ = anchor.z + jitter * Math.sin(phi) * Math.sin(theta);
    } else if (layoutMode === 'free') {
      const volR = Math.cbrt((idx + 0.5) / total) * (200 + Math.sqrt(total) * 28);
      const jitter = 12 + hashSeed(n.id + '_r') * 28;
      const dist = volR + jitter;
      initX = dist * Math.sin(phi) * Math.cos(theta);
      initY = dist * Math.cos(phi);
      initZ = dist * Math.sin(phi) * Math.sin(theta);
    } else {
      const dist = 135 + hashSeed(n.id + '_r') * 115;
      initX = dist * Math.sin(phi) * Math.cos(theta);
      initY = dist * Math.cos(phi);
      initZ = dist * Math.sin(phi) * Math.sin(theta);
    }

    const sim: SimNode3D = {
      ...n,
      x: initX,
      y: initY,
      z: initZ,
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
  alpha: number,
  layoutMode: GraphLayoutMode = 'clustered'
): number {
  if (alpha <= 0.006 || nodes.length === 0) {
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
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dy, dz);
        if (dist < 1) {
          dx = (hashSeed(a.id) - 0.5) * 2;
          dy = (hashSeed(b.id) - 0.5) * 2;
          dz = (hashSeed(a.id + b.id) - 0.5) * 2;
          dist = Math.hypot(dx, dy, dz) || 1;
        }
        const comfortSep = a.r + b.r + 95;
        if (dist < comfortSep) {
          const nx = dx / dist;
          const ny = dy / dist;
          const nz = dz / dist;
          const minSep = a.r + b.r + 18;
          const sepForce =
            ((comfortSep - dist) / comfortSep) * 3.2 * alpha +
            (dist < minSep ? (minSep - dist) * 0.2 : 0);
          a.vx -= nx * sepForce;
          a.vy -= ny * sepForce;
          a.vz -= nz * sepForce;
          b.vx += nx * sepForce;
          b.vy += ny * sepForce;
          b.vz += nz * sepForce;
        }
      }
    }
  } else if (layoutMode === 'clustered') {
    const repulsion = 14000;
    const folderSet = new Set<string>();
    const folderAccum = new Map<
      string,
      { sumX: number; sumY: number; sumZ: number; count: number }
    >();

    for (const n of nodes) {
      const topFolder = getTopFolder(n.folder || n.id);
      if (!topFolder) continue;
      folderSet.add(topFolder);
      if (!n.is_cluster) {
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
    }

    const anchors = computeFolderAnchors3D(
      Array.from(folderSet),
      185 + folderSet.size * 22
    );

    for (const n of nodes) {
      const topFolder = getTopFolder(n.folder || n.id);
      const anchor = topFolder ? anchors.get(topFolder) : undefined;
      if (anchor) {
        const pull = n.is_cluster ? 0.025 : 0.032;
        n.vx += (anchor.x - n.x) * pull * alpha;
        n.vy += (anchor.y - n.y) * pull * alpha;
        n.vz += (anchor.z - n.z) * pull * alpha;
        const acc = folderAccum.get(topFolder);
        if (!n.is_cluster && acc && acc.count > 1) {
          n.vx += (acc.sumX / acc.count - n.x) * 0.018 * alpha;
          n.vy += (acc.sumY / acc.count - n.y) * 0.018 * alpha;
          n.vz += (acc.sumZ / acc.count - n.z) * 0.018 * alpha;
        }
      } else {
        n.vx -= n.x * 0.018 * alpha;
        n.vy -= n.y * 0.018 * alpha;
        n.vz -= n.z * 0.018 * alpha;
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
        const crossPad = topA !== topB ? 22 : 0;
        const minSep = a.r + b.r + 74 + crossPad;
        const colForce = dist < minSep ? (minSep - dist) * 0.28 : 0;
        const totalForce = repForce + colForce;

        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
        a.vz -= nz * totalForce;
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
        b.vz += nz * totalForce;
      }
    }

    for (const edge of edges) {
      const src = nodeMap.get(edge.source);
      const dst = nodeMap.get(edge.target);
      if (!src || !dst) continue;
      const dx = dst.x - src.x;
      const dy = dst.y - src.y;
      const dz = dst.z - src.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const isSemantic = edge.type === 'semantic';
      const topSrc = getTopFolder(src.folder || src.id);
      const topDst = getTopFolder(dst.folder || dst.id);
      const sameFolder = topSrc !== '' && topSrc === topDst;
      const targetLen = sameFolder
        ? isSemantic
          ? 150
          : 115
        : isSemantic
          ? 260
          : 195;
      const k = (isSemantic ? 0.018 : 0.044) * (sameFolder ? 1.15 : 0.25);
      const force = (dist - targetLen) * k * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;
      src.vx += fx;
      src.vy += fy;
      src.vz += fz;
      dst.vx -= fx;
      dst.vy -= fy;
      dst.vz -= fz;
    }
  } else {
    // 'force': organic link-driven physics without notebook anchors
    const gravity = 0.014;
    for (const n of nodes) {
      n.vx -= n.x * gravity * alpha;
      n.vy -= n.y * gravity * alpha;
      n.vz -= n.z * gravity * alpha;
    }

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

        const repForce = (11000 / (distSq + 400)) * alpha;
        const minSep = a.r + b.r + 24;
        const colForce = dist < minSep ? (minSep - dist) * 0.18 : 0;
        const totalForce = repForce + colForce;

        a.vx -= nx * totalForce;
        a.vy -= ny * totalForce;
        a.vz -= nz * totalForce;
        b.vx += nx * totalForce;
        b.vy += ny * totalForce;
        b.vz += nz * totalForce;
      }
    }

    for (const edge of edges) {
      const src = nodeMap.get(edge.source);
      const dst = nodeMap.get(edge.target);
      if (!src || !dst) continue;
      const dx = dst.x - src.x;
      const dy = dst.y - src.y;
      const dz = dst.z - src.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const isSemantic = edge.type === 'semantic';
      const targetLen = isSemantic ? 200 : 135;
      const k = isSemantic ? 0.018 : 0.048;
      const force = (dist - targetLen) * k * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;
      src.vx += fx;
      src.vy += fy;
      src.vz += fz;
      dst.vx -= fx;
      dst.vy -= fy;
      dst.vz -= fz;
    }
  }

  // Integrate + damp
  for (const n of nodes) {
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

  const nextAlpha = alpha * 0.992;
  return nextAlpha <= 0.006 ? 0 : nextAlpha;
}

export function projectPoint3D(
  wx: number,
  wy: number,
  wz: number,
  camera: GraphCamera3D,
  size: GraphSize
): { sx: number; sy: number; depth: number; scale: number; visible: boolean } {
  const [x2, y2, z2] = rotateVecByQuat(wx, wy, wz, camera.quat);

  const depth = camera.distance + z2;
  const visible = depth > 40;
  const scale = camera.fov / Math.max(40, depth);
  const sx = size.width / 2 + camera.panX + x2 * scale;
  const sy = size.height / 2 + camera.panY + y2 * scale;

  return { sx, sy, depth, scale, visible };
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

export function computeFitCamera3D(
  nodes: SimNode3D[],
  size: GraphSize,
  baseCamera: Pick<GraphCamera3D, 'quat' | 'fov'> = DEFAULT_CAMERA_3D
): GraphCamera3D {
  if (nodes.length === 0) {
    return { ...DEFAULT_CAMERA_3D, quat: [...DEFAULT_CAMERA_3D.quat] as Quat3D };
  }

  let maxR = 110;
  for (const n of nodes) {
    const radial = Math.hypot(n.x, n.y, n.z) + n.r + 22;
    if (radial > maxR) maxR = radial;
  }

  const padTop = 64;
  const padBottom = 108;
  const padX = 44;
  const availW = Math.max(140, size.width - padX * 2);
  const availH = Math.max(140, size.height - padTop - padBottom);
  const halfSpan = Math.max(60, Math.min(availW, availH) / 2);

  const rawDist = maxR * Math.sqrt(1 + (baseCamera.fov / halfSpan) ** 2);
  const fitDist = Math.max(260, Math.min(4200, rawDist));

  return {
    quat: [...baseCamera.quat] as Quat3D,
    fov: baseCamera.fov,
    distance: fitDist,
    panX: 0,
    panY: Math.round((padTop - padBottom) / 2),
  };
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

  const { projected, projectedMap } = projectNodes3D(nodes, camera, opts.size);

  // Pass 1: Soft 3D constellation nebulae (glow disks only, no expanded group text labels)
  const layoutMode = opts.layoutMode ?? 'clustered';
  if (layoutMode === 'clustered') {
    const groups = new Map<string, ProjectedNode[]>();
    for (const proj of projected) {
      if (!proj.visible || proj.node.is_cluster) continue;
      const tf = getTopFolder(proj.node.folder || proj.node.id);
      if (!tf) continue;
      const arr = groups.get(tf);
      if (arr) arr.push(proj);
      else groups.set(tf, [proj]);
    }
    for (const [folder, group] of groups.entries()) {
      if (group.length < 2) continue;
      let cx3 = 0;
      let cy3 = 0;
      let cz3 = 0;
      for (const p of group) {
        cx3 += p.node.x;
        cy3 += p.node.y;
        cz3 += p.node.z;
      }
      cx3 /= group.length;
      cy3 /= group.length;
      cz3 /= group.length;
      const cProj = projectPoint3D(cx3, cy3, cz3, camera, opts.size);
      if (!cProj.visible) continue;

      let maxScreenR = 32 * cProj.scale;
      for (const p of group) {
        const d = Math.hypot(p.sx - cProj.sx, p.sy - cProj.sy) + p.screenR + 18 * p.scale;
        if (d > maxScreenR) maxScreenR = d;
      }

      const colorHex = getFolderColor(folder).hex;
      const nebGrad = ctx.createRadialGradient(
        cProj.sx,
        cProj.sy,
        maxScreenR * 0.1,
        cProj.sx,
        cProj.sy,
        maxScreenR
      );
      nebGrad.addColorStop(0, hexToRgba(colorHex, theme.isLight ? 0.12 : 0.11));
      nebGrad.addColorStop(0.65, hexToRgba(colorHex, theme.isLight ? 0.05 : 0.04));
      nebGrad.addColorStop(1, hexToRgba(colorHex, 0));

      ctx.save();
      ctx.fillStyle = nebGrad;
      ctx.beginPath();
      ctx.arc(cProj.sx, cProj.sy, maxScreenR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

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

  const depthToFactor = (depth: number) => {
    const relDepth = depth - camera.distance;
    const span = Math.max(320, camera.distance * 0.9);
    return Math.max(0.35, Math.min(1, 0.72 - relDepth / span));
  };

  for (const item of drawList) {
    if (item.kind === 'edge') {
      const { edge, src, dst, depth } = item;
      const isRelated =
        !hoveredNode || edge.source === hoveredNode.id || edge.target === hoveredNode.id;
      const depthFactor = depthToFactor(depth);
      const avgScale = Math.max(0.35, Math.min(1.6, (src.scale + dst.scale) * 0.5));
      const bundleMul =
        edge.bundle_count && edge.bundle_count > 1
          ? 1 + Math.min(2.2, Math.log2(edge.bundle_count) * 0.7)
          : 1;

      ctx.save();
      if (edge.type === 'semantic') {
        ctx.setLineDash([5 * avgScale, 5 * avgScale]);
        const alpha = isRelated
          ? (hoveredNode ? 0.9 : 0.48) * depthFactor
          : 0.1 * depthFactor;
        ctx.strokeStyle = `rgba(${theme.accentRgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = (isRelated && hoveredNode ? 1.8 : 1.2) * avgScale * bundleMul;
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
        ctx.lineWidth = (isRelated && hoveredNode ? 2.0 : 1.4) * avgScale * bundleMul;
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
      if (node.is_cluster) {
        ctx.beginPath();
        ctx.setLineDash([3.5 * scale, 2.5 * scale]);
        ctx.arc(sx, sy, rSafe + 5 * scale, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(node.color, 0.78);
        ctx.lineWidth = Math.max(1.1, 1.5 * scale);
        ctx.stroke();
        ctx.setLineDash([]);
      }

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
      if (isActive || isScoped || isCited || node.is_cluster) {
        ctx.shadowColor = node.color;
        ctx.shadowBlur = 10 * scale;
      }
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.lineWidth = Math.max(0.8, (node.is_cluster ? 1.8 : 1.1) * scale);
      ctx.strokeStyle = theme.nodeStroke;
      ctx.stroke();

      if (node.is_cluster && node.cluster_count !== undefined && rSafe >= 7) {
        const countSize = Math.max(9.5, Math.min(15, rSafe * 0.72));
        ctx.font = `700 ${countSize}px ${theme.fontSans}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(String(node.cluster_count), sx, sy + 0.5);
      }

      ctx.restore();
    }
  }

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

  const placeProjNodeLabel = (
    proj: ProjectedNode,
    isHovered: boolean,
    isEmphasized: boolean,
    maxLen: number,
    alpha: number
  ) => {
    const scaleClamped = Math.max(0.86, Math.min(1.18, proj.scale));
    const fontSize = Math.max(
      9.5,
      Math.min(13.5, (isHovered || isEmphasized ? 11.6 : 10.8) * scaleClamped)
    );
    const placed = drawNodeScreenLabel(ctx, {
      text: truncateLabel(proj.node.label, maxLen),
      sx: proj.sx,
      sy: proj.sy,
      screenR: Math.max(1.5, proj.screenR),
      fontSize,
      fontWeight: isHovered || isEmphasized ? 600 : 500,
      alpha,
      isHovered,
      isEmphasized,
      color: proj.node.color,
      theme,
      placed: placedLabels,
      bounds: labelBounds,
      padX: 8,
      padY: 5,
    });
    if (placed) {
      placedNodeIds.add(proj.node.id);
    }
  };

  // 1. Hovered node (highest priority, always placed with pill backdrop)
  if (hoveredNode) {
    const hProj = projectedMap.get(hoveredNode.id);
    if (hProj && hProj.visible) {
      placeProjNodeLabel(hProj, true, true, 34, 1);
    }
  }

  // 2. Focus nodes: active -> cluster super-node -> cited -> scoped
  const focusNodes: Array<{ proj: ProjectedNode; rank: number; isActive: boolean }> = [];
  for (const proj of projected) {
    if (!proj.visible || placedNodeIds.has(proj.node.id)) continue;
    const isActive = proj.node.id === opts.activeNoteId;
    const isCluster = Boolean(proj.node.is_cluster);
    const isCited = opts.citedSet.has(proj.node.id);
    const isScoped = opts.scopeSet.has(proj.node.id);
    if (!isActive && !isCluster && !isCited && !isScoped) continue;
    const rank = isActive ? 0 : isCluster ? 1 : isCited ? 2 : 3;
    focusNodes.push({ proj, rank, isActive });
  }
  focusNodes.sort((a, b) => a.rank - b.rank || a.proj.depth - b.proj.depth);
  for (const { proj, isActive } of focusNodes) {
    const dimmed = hoveredNode !== null && !neighborSet.has(proj.node.id);
    placeProjNodeLabel(
      proj,
      false,
      isActive || Boolean(proj.node.is_cluster),
      isActive ? 30 : 24,
      dimmed ? 0.35 : 0.96
    );
  }

  // 3. Hovered neighbors (only when hovering a node)
  if (hoveredNode) {
    const neighbors = projected
      .filter(
        (proj) =>
          proj.visible &&
          !placedNodeIds.has(proj.node.id) &&
          neighborSet.has(proj.node.id)
      )
      .sort((a, b) => a.depth - b.depth);
    for (const proj of neighbors) {
      placeProjNodeLabel(proj, false, false, 24, 0.94);
    }
  }

  // 4. Regular node labels (when not hovering, front-to-back with gentle hub boost)
  if (!hoveredNode) {
    const regularNodes = projected
      .filter(
        (proj) =>
          proj.visible &&
          !placedNodeIds.has(proj.node.id) &&
          proj.screenR >= 4.6 &&
          depthToFactor(proj.depth) >= 0.56
      )
      .sort(
        (a, b) =>
          a.depth -
          Math.min(70, a.node.degree * 9) -
          (b.depth - Math.min(70, b.node.degree * 9))
      );
    for (const proj of regularNodes) {
      const df = depthToFactor(proj.depth);
      const alpha = Math.max(0.58, 0.35 + 0.65 * df);
      placeProjNodeLabel(proj, false, false, 22, alpha);
    }
  }

  ctx.restore();
}
