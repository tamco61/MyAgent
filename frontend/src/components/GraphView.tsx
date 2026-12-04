import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Cpu,
  Layers,
  LocateFixed,
  Orbit,
  RefreshCw,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { GraphData, GraphEdge } from '../types';
import {
  buildCollapsedGraphData,
  getTopFolder,
  type GraphLayoutMode,
} from '../utils/graphClustering';
import {
  computeFitCamera2D,
  findNodeAt,
  renderGraphFrame,
  stepGraphPhysics,
  syncGraphNodes,
  type GraphCamera,
  type SimNode,
} from '../utils/graphEngine';
import {
  computeFitCamera3D,
  DEFAULT_CAMERA_3D,
  findNodeAt3D,
  renderGraphFrame3D,
  rotateCameraQuat,
  stepGraphPhysics3D,
  syncGraphNodes3D,
  type GraphCamera3D,
  type SimNode3D,
} from '../utils/graphEngine3D';
import { getFolderColor } from '../utils/wikilinks';

type ViewDim = '2d' | '3d';
type InteractionMode3D = 'none' | 'orbit' | 'roll' | 'pan';

const LS_VIEW_DIM_KEY = 'synapse.graph.viewDim';
const LS_CLUSTERED_KEY = 'synapse.graph.clustered';
const LS_LAYOUT_MODE_KEY = 'synapse.graph.layoutMode';

function readStoredViewDim(): ViewDim {
  try {
    const raw = window.localStorage.getItem(LS_VIEW_DIM_KEY);
    if (raw === '2d' || raw === '3d') return raw;
  } catch {
    // Ignore storage errors in restricted environments
  }
  return '3d';
}

function readStoredLayoutMode(): GraphLayoutMode {
  try {
    const raw = window.localStorage.getItem(LS_LAYOUT_MODE_KEY);
    if (raw === 'clustered' || raw === 'force' || raw === 'free') return raw;
    const legacy = window.localStorage.getItem(LS_CLUSTERED_KEY);
    if (legacy === 'false') return 'force';
  } catch {
    // Ignore storage errors in restricted environments
  }
  return 'clustered';
}

interface GraphViewProps {
  graphData: GraphData | null;
  loading: boolean;
  includeSemantic: boolean;
  activeNotePath: string | null;
  scopePaths: string[];
  citedPaths: string[];
  onToggleSemantic: () => void;
  onRefresh: () => void;
  onOpenNote: (path: string) => void;
}

interface HoveredInfo {
  node: SimNode | SimNode3D;
  screenX: number;
  screenY: number;
}

export function GraphView({
  graphData,
  loading,
  includeSemantic,
  activeNotePath,
  scopePaths,
  citedPaths,
  onToggleSemantic,
  onRefresh,
  onOpenNote,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [viewDim, setViewDim] = useState<ViewDim>(readStoredViewDim);
  const viewDimRef = useRef<ViewDim>(viewDim);
  viewDimRef.current = viewDim;

  const [autoRotate, setAutoRotate] = useState(true);
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>(readStoredLayoutMode);
  const layoutModeRef = useRef<GraphLayoutMode>(layoutMode);
  layoutModeRef.current = layoutMode;
  const prevLayoutModeRef = useRef<GraphLayoutMode>(layoutMode);

  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

  // 2D simulation state
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<GraphEdge[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const cameraRef = useRef<GraphCamera>({ panX: 0, panY: 0, zoom: 1 });
  const fitZoom2DRef = useRef(1);
  const userControlled2DRef = useRef(false);
  const alphaRef = useRef(1);
  const pressedNode2DRef = useRef<SimNode | null>(null);
  const isPanningRef = useRef(false);
  const hoveredNode2DRef = useRef<SimNode | null>(null);

  // 3D simulation state
  const simNodes3DRef = useRef<SimNode3D[]>([]);
  const nodeMap3DRef = useRef<Map<string, SimNode3D>>(new Map());
  const camera3DRef = useRef<GraphCamera3D>({
    ...DEFAULT_CAMERA_3D,
    quat: [...DEFAULT_CAMERA_3D.quat],
  });
  const fitDistance3DRef = useRef(DEFAULT_CAMERA_3D.distance);
  const userControlled3DRef = useRef(false);
  const alpha3DRef = useRef(1);
  const pressedNode3DRef = useRef<SimNode3D | null>(null);
  const orbitVelRef = useRef({ vx: 0, vy: 0, vz: 0 });
  const interactionMode3DRef = useRef<InteractionMode3D>('none');
  const hoveredNode3DRef = useRef<SimNode3D | null>(null);

  // Shared viewport & pointer refs
  const sizeRef = useRef({ width: 800, height: 600 });
  const pointerDownPosRef = useRef({ x: 0, y: 0 });
  const lastPointerPosRef = useRef({ x: 0, y: 0 });
  const pointerMovedRef = useRef(false);
  const scheduleRenderRef = useRef<() => void>(() => {});

  const activeNoteRef = useRef(activeNotePath);
  const scopeSetRef = useRef(new Set(scopePaths));
  const citedSetRef = useRef(new Set(citedPaths));

  activeNoteRef.current = activeNotePath;
  scopeSetRef.current = new Set(scopePaths);
  citedSetRef.current = new Set(citedPaths);

  const [hovered, setHovered] = useState<HoveredInfo | null>(null);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

  const computeRelativeZoomPct = useCallback((dim: ViewDim = viewDimRef.current): number => {
    if (dim === '3d') {
      const base = Math.max(1, fitDistance3DRef.current);
      return Math.round((base / Math.max(1, camera3DRef.current.distance)) * 100);
    }
    const base = Math.max(0.05, fitZoom2DRef.current);
    return Math.round((cameraRef.current.zoom / base) * 100);
  }, []);

  const fitCameraForDim = useCallback((dim: ViewDim, resetAngles = false) => {
    if (dim === '3d') {
      const baseAngles = resetAngles ? DEFAULT_CAMERA_3D : camera3DRef.current;
      const fitted = computeFitCamera3D(simNodes3DRef.current, sizeRef.current, baseAngles);
      fitDistance3DRef.current = fitted.distance;
      camera3DRef.current = fitted;
    } else {
      const fitted = computeFitCamera2D(simNodesRef.current, sizeRef.current);
      fitZoom2DRef.current = fitted.zoom;
      cameraRef.current = fitted;
    }
  }, []);

  const { legendFolders, folderCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of graphData?.nodes ?? []) {
      const top = getTopFolder(n.folder || n.id);
      if (top) {
        counts.set(top, (counts.get(top) ?? 0) + 1);
      }
    }
    return {
      legendFolders: Array.from(counts.keys()).sort((a, b) => a.localeCompare(b)),
      folderCounts: counts,
    };
  }, [graphData]);

  const effectiveGraphData = useMemo(
    () => (graphData ? buildCollapsedGraphData(graphData, collapsedFolders) : null),
    [graphData, collapsedFolders]
  );

  const toggleCollapseFolder = useCallback((folder: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  }, []);

  const handleSelectLayoutMode = useCallback((nextMode: GraphLayoutMode) => {
    if (layoutModeRef.current === nextMode) return;
    layoutModeRef.current = nextMode;
    setLayoutMode(nextMode);
    try {
      window.localStorage.setItem(LS_LAYOUT_MODE_KEY, nextMode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSwitchViewDim = useCallback((nextDim: ViewDim) => {
    if (viewDimRef.current === nextDim) return;
    viewDimRef.current = nextDim;
    setViewDim(nextDim);
    try {
      window.localStorage.setItem(LS_VIEW_DIM_KEY, nextDim);
    } catch {
      // Ignore storage errors in restricted environments
    }

    hoveredNode2DRef.current = null;
    hoveredNode3DRef.current = null;
    pressedNode2DRef.current = null;
    pressedNode3DRef.current = null;
    isPanningRef.current = false;
    interactionMode3DRef.current = 'none';
    setIsDraggingCanvas(false);
    setHovered(null);

    setZoomPct(computeRelativeZoomPct(nextDim));
    scheduleRenderRef.current();
  }, [computeRelativeZoomPct]);

  const resetView = useCallback(() => {
    if (viewDimRef.current === '3d') {
      userControlled3DRef.current = false;
      orbitVelRef.current = { vx: 0, vy: 0, vz: 0 };
      fitCameraForDim('3d', true);
      setZoomPct(100);
    } else {
      userControlled2DRef.current = false;
      fitCameraForDim('2d', true);
      setZoomPct(100);
    }
    scheduleRenderRef.current();
  }, [fitCameraForDim]);

  const zoomBy = useCallback((factor: number) => {
    if (viewDimRef.current === '3d') {
      userControlled3DRef.current = true;
      const cam = camera3DRef.current;
      const base = Math.max(1, fitDistance3DRef.current);
      const minDist = Math.max(120, base * 0.25);
      const maxDist = Math.max(2400, base * 3.5);
      const nextDist = Math.min(maxDist, Math.max(minDist, cam.distance / factor));
      cam.distance = nextDist;
      setZoomPct(Math.round((base / nextDist) * 100));
    } else {
      userControlled2DRef.current = true;
      const cam = cameraRef.current;
      const cx = sizeRef.current.width / 2;
      const cy = sizeRef.current.height / 2;
      const base = Math.max(0.05, fitZoom2DRef.current);
      const minZoom = Math.min(0.12, base * 0.25);
      const maxZoom = Math.max(3.2, base * 4.5);
      const nextZoom = Math.min(maxZoom, Math.max(minZoom, cam.zoom * factor));
      const ratio = nextZoom / cam.zoom;
      cam.panX = cx - (cx - cam.panX) * ratio;
      cam.panY = cy - (cy - cam.panY) * ratio;
      cam.zoom = nextZoom;
      setZoomPct(Math.round((nextZoom / base) * 100));
    }
    scheduleRenderRef.current();
  }, []);

  // Sync effectiveGraphData into both 2D and 3D simulation nodes/edges while preserving existing coordinates
  useEffect(() => {
    if (!effectiveGraphData) return;

    if (prevLayoutModeRef.current !== layoutMode) {
      nodeMapRef.current.clear();
      nodeMap3DRef.current.clear();
      prevLayoutModeRef.current = layoutMode;
    }

    const synced2D = syncGraphNodes(effectiveGraphData, nodeMapRef.current, layoutMode);
    simNodesRef.current = synced2D.nodes;
    nodeMapRef.current = synced2D.nodeMap;
    simEdgesRef.current = synced2D.edges;

    const synced3D = syncGraphNodes3D(effectiveGraphData, nodeMap3DRef.current, layoutMode);
    simNodes3DRef.current = synced3D.nodes;
    nodeMap3DRef.current = synced3D.nodeMap;

    let alpha2D = 1;
    let alpha3D = 1;
    if (synced2D.nodes.length > 0 && synced2D.nodes.length <= 250) {
      for (let i = 0; i < 60; i++) {
        alpha2D = stepGraphPhysics(
          synced2D.nodes,
          synced2D.edges,
          synced2D.nodeMap,
          alpha2D,
          layoutMode
        );
        alpha3D = stepGraphPhysics3D(
          synced3D.nodes,
          synced2D.edges,
          synced3D.nodeMap,
          alpha3D,
          layoutMode
        );
      }
    }
    alphaRef.current = alpha2D;
    alpha3DRef.current = alpha3D;

    hoveredNode2DRef.current = null;
    hoveredNode3DRef.current = null;
    setHovered(null);

    userControlled2DRef.current = false;
    userControlled3DRef.current = false;
    fitCameraForDim('2d');
    fitCameraForDim('3d');
    setZoomPct(100);

    scheduleRenderRef.current();
  }, [effectiveGraphData, fitCameraForDim, layoutMode]);

  useEffect(() => {
    scheduleRenderRef.current();
  }, [activeNotePath, scopePaths, citedPaths, includeSemantic, viewDim, autoRotate, layoutMode]);

  useEffect(() => {
    const onAppearanceChange = () => {
      scheduleRenderRef.current();
    };
    window.addEventListener('synapse:appearance-change', onAppearanceChange);
    return () => window.removeEventListener('synapse:appearance-change', onAppearanceChange);
  }, []);

  // ResizeObserver for crisp high-DPI canvas
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let initialized = false;
    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const prevW = sizeRef.current.width;
      const prevH = sizeRef.current.height;
      sizeRef.current = { width: w, height: h };

      if (!initialized) {
        initialized = true;
        if (simNodesRef.current.length > 0 && !userControlled2DRef.current) {
          fitCameraForDim('2d');
        } else {
          cameraRef.current = { panX: w / 2, panY: h / 2, zoom: 1 };
        }
        if (simNodes3DRef.current.length > 0 && !userControlled3DRef.current) {
          fitCameraForDim('3d');
        }
      } else {
        if (!userControlled2DRef.current && simNodesRef.current.length > 0) {
          fitCameraForDim('2d');
        } else {
          const dx = (w - prevW) / 2;
          const dy = (h - prevH) / 2;
          cameraRef.current.panX += dx;
          cameraRef.current.panY += dy;
        }
        if (!userControlled3DRef.current && simNodes3DRef.current.length > 0) {
          fitCameraForDim('3d');
        }
      }
      setZoomPct(computeRelativeZoomPct());
      scheduleRenderRef.current();
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [computeRelativeZoomPct, fitCameraForDim]);

  // Physics + On-Demand Render Loop (stops scheduling when settled and idle)
  useEffect(() => {
    let rafId = 0;

    const tick = () => {
      rafId = 0;
      const edges = simEdgesRef.current;
      const canvas = canvasRef.current;

      if (viewDimRef.current === '3d') {
        const nodes3D = simNodes3DRef.current;
        const nodeMap3D = nodeMap3DRef.current;
        const cam3D = camera3DRef.current;

        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            alpha3DRef.current = stepGraphPhysics3D(
              nodes3D,
              edges,
              nodeMap3D,
              alpha3DRef.current,
              layoutModeRef.current
            );

            if (
              !userControlled3DRef.current &&
              nodes3D.length > 0 &&
              alpha3DRef.current > 0.006
            ) {
              const targetCam = computeFitCamera3D(nodes3D, sizeRef.current, cam3D);
              cam3D.distance += (targetCam.distance - cam3D.distance) * 0.22;
              cam3D.panX += (targetCam.panX - cam3D.panX) * 0.22;
              cam3D.panY += (targetCam.panY - cam3D.panY) * 0.22;
              fitDistance3DRef.current = cam3D.distance;
            }

            if (autoRotateRef.current && interactionMode3DRef.current === 'none') {
              cam3D.quat = rotateCameraQuat(cam3D.quat, 0, -0.0022, 0);
            } else if (interactionMode3DRef.current === 'none') {
              const vel = orbitVelRef.current;
              if (
                Math.abs(vel.vx) > 0.0002 ||
                Math.abs(vel.vy) > 0.0002 ||
                Math.abs(vel.vz) > 0.0002
              ) {
                cam3D.quat = rotateCameraQuat(cam3D.quat, vel.vx, vel.vy, vel.vz);
                vel.vx *= 0.9;
                vel.vy *= 0.9;
                vel.vz *= 0.9;
                if (Math.abs(vel.vx) <= 0.0002) vel.vx = 0;
                if (Math.abs(vel.vy) <= 0.0002) vel.vy = 0;
                if (Math.abs(vel.vz) <= 0.0002) vel.vz = 0;
              }
            }

            renderGraphFrame3D(ctx, nodes3D, edges, {
              camera: cam3D,
              size: sizeRef.current,
              dpr: window.devicePixelRatio || 1,
              hoveredNode: hoveredNode3DRef.current,
              activeNoteId: activeNoteRef.current,
              scopeSet: scopeSetRef.current,
              citedSet: citedSetRef.current,
              layoutMode: layoutModeRef.current,
            });
          }
        }

        const hasInertia =
          Math.abs(orbitVelRef.current.vx) > 0.0002 ||
          Math.abs(orbitVelRef.current.vy) > 0.0002 ||
          Math.abs(orbitVelRef.current.vz) > 0.0002;
        if (
          alpha3DRef.current > 0.006 ||
          interactionMode3DRef.current !== 'none' ||
          autoRotateRef.current ||
          hasInertia
        ) {
          rafId = window.requestAnimationFrame(tick);
        }
      } else {
        const nodes = simNodesRef.current;
        const nodeMap = nodeMapRef.current;

        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            alphaRef.current = stepGraphPhysics(
              nodes,
              edges,
              nodeMap,
              alphaRef.current,
              layoutModeRef.current
            );

            if (
              !userControlled2DRef.current &&
              nodes.length > 0 &&
              alphaRef.current > 0.008
            ) {
              const targetCam = computeFitCamera2D(nodes, sizeRef.current);
              cameraRef.current.zoom += (targetCam.zoom - cameraRef.current.zoom) * 0.22;
              cameraRef.current.panX += (targetCam.panX - cameraRef.current.panX) * 0.22;
              cameraRef.current.panY += (targetCam.panY - cameraRef.current.panY) * 0.22;
              fitZoom2DRef.current = cameraRef.current.zoom;
            }

            renderGraphFrame(ctx, nodes, edges, nodeMap, {
              camera: cameraRef.current,
              size: sizeRef.current,
              dpr: window.devicePixelRatio || 1,
              hoveredNode: hoveredNode2DRef.current,
              activeNoteId: activeNoteRef.current,
              scopeSet: scopeSetRef.current,
              citedSet: citedSetRef.current,
              layoutMode: layoutModeRef.current,
            });
          }
        }

        if (alphaRef.current > 0.008 || isPanningRef.current) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    const scheduleRender = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    scheduleRenderRef.current = scheduleRender;
    scheduleRender();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scheduleRenderRef.current = () => {};
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointerDownPosRef.current = { x: sx, y: sy };
    lastPointerPosRef.current = { x: sx, y: sy };
    pointerMovedRef.current = false;

    if (viewDimRef.current === '3d') {
      pressedNode3DRef.current = findNodeAt3D(
        simNodes3DRef.current,
        camera3DRef.current,
        sizeRef.current,
        sx,
        sy
      );
      orbitVelRef.current = { vx: 0, vy: 0, vz: 0 };

      if (e.button === 2 || e.button === 1 || e.shiftKey) {
        interactionMode3DRef.current = 'pan';
      } else if (e.altKey) {
        interactionMode3DRef.current = 'roll';
      } else {
        interactionMode3DRef.current = 'orbit';
      }
      setIsDraggingCanvas(true);
      canvas.setPointerCapture(e.pointerId);
      scheduleRenderRef.current();
      return;
    }

    pressedNode2DRef.current = findNodeAt(simNodesRef.current, cameraRef.current, sx, sy);
    isPanningRef.current = true;
    setIsDraggingCanvas(true);
    canvas.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const dx = sx - lastPointerPosRef.current.x;
    const dy = sy - lastPointerPosRef.current.y;

    const totalDx = sx - pointerDownPosRef.current.x;
    const totalDy = sy - pointerDownPosRef.current.y;
    if (totalDx * totalDx + totalDy * totalDy > 20) {
      pointerMovedRef.current = true;
    }

    if (viewDimRef.current === '3d') {
      const mode3D = interactionMode3DRef.current;
      if (mode3D === 'roll' || (mode3D === 'orbit' && e.altKey)) {
        if (pointerMovedRef.current) {
          if (autoRotateRef.current) {
            autoRotateRef.current = false;
            setAutoRotate(false);
          }
          const cam3D = camera3DRef.current;
          const cx = sizeRef.current.width / 2 + cam3D.panX;
          const cy = sizeRef.current.height / 2 + cam3D.panY;
          const lastX = lastPointerPosRef.current.x;
          const lastY = lastPointerPosRef.current.y;
          let dRoll: number;
          if (
            Math.hypot(sx - cx, sy - cy) >= 24 &&
            Math.hypot(lastX - cx, lastY - cy) >= 24
          ) {
            dRoll = Math.atan2(sy - cy, sx - cx) - Math.atan2(lastY - cy, lastX - cx);
            if (dRoll > Math.PI) dRoll -= Math.PI * 2;
            if (dRoll < -Math.PI) dRoll += Math.PI * 2;
          } else {
            dRoll = dx * 0.0075;
          }
          cam3D.quat = rotateCameraQuat(cam3D.quat, 0, 0, dRoll);
          orbitVelRef.current = { vx: 0, vy: 0, vz: dRoll * 0.65 };
          scheduleRenderRef.current();
        }
      } else if (mode3D === 'orbit') {
        if (pointerMovedRef.current) {
          if (autoRotateRef.current) {
            autoRotateRef.current = false;
            setAutoRotate(false);
          }
          const cam3D = camera3DRef.current;
          const dPitch = dy * 0.0065;
          const dYaw = -dx * 0.0065;
          cam3D.quat = rotateCameraQuat(cam3D.quat, dPitch, dYaw, 0);
          orbitVelRef.current = { vx: dy * 0.004, vy: -dx * 0.004, vz: 0 };
          scheduleRenderRef.current();
        }
      } else if (mode3D === 'pan') {
        if (pointerMovedRef.current) {
          userControlled3DRef.current = true;
          camera3DRef.current.panX += dx;
          camera3DRef.current.panY += dy;
          scheduleRenderRef.current();
        }
      } else {
        const hit = findNodeAt3D(
          simNodes3DRef.current,
          camera3DRef.current,
          sizeRef.current,
          sx,
          sy
        );
        const prevHit = hoveredNode3DRef.current;
        hoveredNode3DRef.current = hit;
        if (hit) {
          setHovered({ node: hit, screenX: sx, screenY: sy });
        } else if (prevHit) {
          setHovered(null);
        }
        if (prevHit !== hit) {
          scheduleRenderRef.current();
        }
      }

      lastPointerPosRef.current = { x: sx, y: sy };
      return;
    }

    if (isPanningRef.current) {
      if (pointerMovedRef.current) {
        userControlled2DRef.current = true;
        cameraRef.current.panX += dx;
        cameraRef.current.panY += dy;
        scheduleRenderRef.current();
      }
    } else {
      const hit = findNodeAt(simNodesRef.current, cameraRef.current, sx, sy);
      const prevHit = hoveredNode2DRef.current;
      hoveredNode2DRef.current = hit;
      if (hit) {
        setHovered({ node: hit, screenX: sx, screenY: sy });
      } else if (prevHit) {
        setHovered(null);
      }
      if (prevHit !== hit) {
        scheduleRenderRef.current();
      }
    }

    lastPointerPosRef.current = { x: sx, y: sy };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (viewDimRef.current === '3d') {
      const clicked = pressedNode3DRef.current;
      pressedNode3DRef.current = null;
      if (!pointerMovedRef.current && clicked) {
        if (clicked.is_cluster && clicked.cluster_folder) {
          toggleCollapseFolder(clicked.cluster_folder);
        } else {
          onOpenNote(clicked.id);
        }
      }
      interactionMode3DRef.current = 'none';
      setIsDraggingCanvas(false);
      scheduleRenderRef.current();
      return;
    }

    const clicked2D = pressedNode2DRef.current;
    pressedNode2DRef.current = null;
    if (!pointerMovedRef.current && clicked2D) {
      if (clicked2D.is_cluster && clicked2D.cluster_folder) {
        toggleCollapseFolder(clicked2D.cluster_folder);
      } else {
        onOpenNote(clicked2D.id);
      }
    }
    isPanningRef.current = false;
    setIsDraggingCanvas(false);
    scheduleRenderRef.current();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (viewDimRef.current === '3d') {
      if (e.altKey) {
        const dRoll = (e.deltaY > 0 ? 1 : -1) * 0.08;
        camera3DRef.current.quat = rotateCameraQuat(
          camera3DRef.current.quat,
          0,
          0,
          dRoll
        );
        scheduleRenderRef.current();
        return;
      }
      userControlled3DRef.current = true;
      const factor = e.deltaY < 0 ? 0.91 : 1.1;
      const cam = camera3DRef.current;
      const base = Math.max(1, fitDistance3DRef.current);
      const minDist = Math.max(120, base * 0.25);
      const maxDist = Math.max(2400, base * 3.5);
      const nextDist = Math.min(maxDist, Math.max(minDist, cam.distance * factor));
      cam.distance = nextDist;
      setZoomPct(Math.round((base / nextDist) * 100));
      scheduleRenderRef.current();
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    userControlled2DRef.current = true;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const cam = cameraRef.current;
    const base = Math.max(0.05, fitZoom2DRef.current);
    const minZoom = Math.min(0.12, base * 0.25);
    const maxZoom = Math.max(3.2, base * 4.5);
    const nextZoom = Math.min(maxZoom, Math.max(minZoom, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;
    cam.panX = sx - (sx - cam.panX) * ratio;
    cam.panY = sy - (sy - cam.panY) * ratio;
    cam.zoom = nextZoom;
    setZoomPct(Math.round((nextZoom / base) * 100));
    scheduleRenderRef.current();
  };

  const nodeCount = effectiveGraphData?.nodes.length ?? 0;
  const edgeCount = effectiveGraphData?.edges.length ?? 0;
  const allCollapsed =
    legendFolders.length > 0 && collapsedFolders.size >= legendFolders.length;

  return (
    <div ref={containerRef} className="relative w-full h-full bg-ui-input overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          if (hoveredNode2DRef.current || hoveredNode3DRef.current) {
            hoveredNode2DRef.current = null;
            hoveredNode3DRef.current = null;
            setHovered(null);
            scheduleRenderRef.current();
          }
        }}
        onWheel={handleWheel}
        onDoubleClick={resetView}
        onContextMenu={(e) => {
          if (viewDimRef.current === '3d') e.preventDefault();
        }}
        className={`block w-full h-full ${
          isDraggingCanvas
            ? 'cursor-grabbing'
            : hovered
              ? 'cursor-pointer'
              : 'cursor-grab'
        }`}
      />

      {/* Responsive Top Overlay Controls (no overlap at 1024px) */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <div className="px-2.5 py-1 rounded-lg bg-ui-header/90 border border-slate-800 text-[11px] text-slate-300 backdrop-blur">
            Узлов: <strong className="text-slate-100">{nodeCount}</strong> · Связей:{' '}
            <strong className="text-slate-100">{edgeCount}</strong>
          </div>

          {/* 2D | 3D Mode Switcher */}
          <div
            role="group"
            aria-label="Режим отображения графа"
            className="inline-flex items-center p-0.5 rounded-lg bg-ui-header/90 border border-slate-800 text-[11px] backdrop-blur"
          >
            <button
              type="button"
              onClick={() => handleSwitchViewDim('2d')}
              aria-pressed={viewDim === '2d'}
              className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                viewDim === '2d'
                  ? 'bg-slate-800 text-slate-100 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              2D
            </button>
            <button
              type="button"
              onClick={() => handleSwitchViewDim('3d')}
              aria-pressed={viewDim === '3d'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                viewDim === '3d'
                  ? 'bg-indigo-600/80 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>3D</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Режим раскладки графа"
            className="inline-flex items-center p-0.5 rounded-lg bg-ui-header/90 border border-slate-800 text-[11px] backdrop-blur"
          >
            <button
              type="button"
              onClick={() => handleSelectLayoutMode('clustered')}
              aria-pressed={layoutMode === 'clustered'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                layoutMode === 'clustered'
                  ? 'bg-indigo-500/25 text-indigo-200 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Группировка созвездий по блокнотам"
            >
              <Layers className="w-3 h-3" />
              <span>Кластеры</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectLayoutMode('force')}
              aria-pressed={layoutMode === 'force'}
              className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                layoutMode === 'force'
                  ? 'bg-indigo-500/25 text-indigo-200 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Органическая физика с притяжением по связям"
            >
              Связи
            </button>
            <button
              type="button"
              onClick={() => handleSelectLayoutMode('free')}
              aria-pressed={layoutMode === 'free'}
              className={`px-2 py-0.5 rounded-md font-medium transition cursor-pointer ${
                layoutMode === 'free'
                  ? 'bg-indigo-500/25 text-indigo-200 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Равномерная раскладка без притяжения гравитацией и связями"
            >
              Без притяжения
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleSemantic}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] backdrop-blur transition cursor-pointer ${
              includeSemantic
                ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200'
                : 'bg-ui-header/90 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
            title="Показать/скрыть семантические мосты из локальных RAG-эмбеддингов"
          >
            <Sparkles className="w-3 h-3" />
            <span>Семантические мосты</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-ui-header/90 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 backdrop-blur cursor-pointer disabled:opacity-50"
            title="Обновить граф"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            <span>Обновить</span>
          </button>

          {viewDim === '3d' && (
            <button
              type="button"
              onClick={() => {
                setAutoRotate((v) => {
                  const next = !v;
                  autoRotateRef.current = next;
                  return next;
                });
                scheduleRenderRef.current();
              }}
              aria-pressed={autoRotate}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] backdrop-blur transition cursor-pointer ${
                autoRotate
                  ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200'
                  : 'bg-ui-header/90 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Автоматическое орбитальное вращение 3D-графа"
            >
              <Orbit className="w-3 h-3" />
              <span>Автовращение</span>
            </button>
          )}
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 bg-ui-header/90 border border-slate-800 rounded-lg p-1 backdrop-blur pointer-events-auto ml-auto">
          <button
            type="button"
            onClick={() => zoomBy(1.18)}
            className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
            title="Приблизить"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="text-[10px] font-mono text-slate-400 px-1 min-w-[36px] text-center">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(0.85)}
            className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer"
            title="Отдалить"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="p-1 rounded hover:bg-slate-800 text-slate-300 cursor-pointer border-l border-slate-800 ml-0.5 pl-1.5"
            title="Вместить весь граф (100%)"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Left Interactive Legend */}
      <div className="absolute bottom-3 left-3 max-w-sm rounded-xl bg-ui-header/90 border border-slate-800/90 backdrop-blur px-3 py-2.5 text-[11px] text-slate-300 space-y-2 pointer-events-auto">
        {legendFolders.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
              <span>Блокноты (клик — свернуть/развернуть)</span>
              {legendFolders.length >= 2 && (
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedFolders(
                      allCollapsed ? new Set() : new Set(legendFolders)
                    )
                  }
                  className="text-indigo-300 hover:text-indigo-200 hover:underline cursor-pointer shrink-0"
                >
                  {allCollapsed ? 'Развернуть все' : 'Свернуть все'}
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {legendFolders.map((folder) => {
                const style = getFolderColor(folder);
                const isCollapsed = collapsedFolders.has(folder);
                const cnt = folderCounts.get(folder) ?? 0;
                return (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => toggleCollapseFolder(folder)}
                    aria-pressed={isCollapsed}
                    title={
                      isCollapsed
                        ? `Развернуть блокнот «${folder}» (${cnt})`
                        : `Свернуть блокнот «${folder}» в супер-узел (${cnt})`
                    }
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] transition cursor-pointer ${
                      isCollapsed
                        ? 'bg-ui-input border-dashed border-indigo-400/50 text-slate-200'
                        : 'bg-slate-800/40 hover:bg-slate-800/80 border-slate-800 text-slate-300'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${style.dotClass} ${
                        isCollapsed ? 'ring-2 ring-indigo-400/50' : ''
                      }`}
                    />
                    <span>{folder}</span>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {isCollapsed ? `[${cnt}]` : cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div
          className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400 ${
            legendFolders.length > 0 ? 'border-t border-slate-800/80 pt-1.5' : ''
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-slate-400 inline-block" />
            [[wikilink]]
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t border-dashed border-indigo-400 inline-block" />
            RAG-мост
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-white inline-block" />
            открыта
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-indigo-500 inline-block" />
            фокус
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-pink-400 inline-block" />
            источник ИИ
          </span>
        </div>
      </div>

      {/* Hover Tooltip */}
      {hovered && (
        <div
          style={{
            left: Math.min(sizeRef.current.width - 240, Math.max(12, hovered.screenX + 14)),
            top: Math.min(sizeRef.current.height - 110, Math.max(12, hovered.screenY + 14)),
          }}
          className="absolute z-20 w-56 rounded-xl bg-ui-elevated/95 border border-slate-700/80 shadow-xl p-2.5 pointer-events-none backdrop-blur"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: hovered.node.color }}
            />
            <span className="text-xs font-semibold text-slate-100 truncate">
              {hovered.node.label}
            </span>
          </div>
          <div className="text-[10px] font-mono text-slate-400 truncate mb-1.5">
            {hovered.node.is_cluster
              ? `Свёрнутый блокнот · заметок: ${hovered.node.cluster_count ?? 0}`
              : hovered.node.id}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Связей: {hovered.node.degree}</span>
            <span>Слов: {hovered.node.word_count}</span>
          </div>
          {hovered.node.author_model && (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-cyan-200/90">
              <Cpu className="w-3 h-3 text-cyan-400 shrink-0" />
              <span className="truncate font-mono">{hovered.node.author_model}</span>
            </div>
          )}
          {hovered.node.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {hovered.node.tags.slice(0, 4).map((t) => (
                <span
                  key={t}
                  className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300"
                >
                  #{t}
                </span>
              ))}
            </div>
          )}
          <div className="mt-1.5 text-[10px] text-indigo-300">
            {hovered.node.is_cluster
              ? 'Нажмите, чтобы развернуть блокнот'
              : 'Нажмите, чтобы открыть заметку'}
          </div>
        </div>
      )}

      {nodeCount === 0 && !loading && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-xs text-slate-500">
            В Vault пока нет заметок для построения графа
          </div>
        </div>
      )}
    </div>
  );
}
