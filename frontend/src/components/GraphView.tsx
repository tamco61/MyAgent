import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Cpu,
  LocateFixed,
  Orbit,
  RefreshCw,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { GraphData, GraphEdge } from '../types';
import {
  findNodeAt,
  renderGraphFrame,
  screenToWorld,
  stepGraphPhysics,
  syncGraphNodes,
  type GraphCamera,
  type SimNode,
} from '../utils/graphEngine';
import {
  DEFAULT_CAMERA_3D,
  findNodeAt3D,
  moveNodeByScreenDelta3D,
  renderGraphFrame3D,
  stepGraphPhysics3D,
  syncGraphNodes3D,
  type GraphCamera3D,
  type SimNode3D,
} from '../utils/graphEngine3D';
import { getFolderColor } from '../utils/wikilinks';

type ViewDim = '2d' | '3d';
type InteractionMode3D = 'none' | 'node' | 'orbit' | 'pan';

const LS_VIEW_DIM_KEY = 'synapse.graph.viewDim';

function readStoredViewDim(): ViewDim {
  try {
    const raw = window.localStorage.getItem(LS_VIEW_DIM_KEY);
    if (raw === '2d' || raw === '3d') return raw;
  } catch {
    // Ignore storage errors in restricted environments
  }
  return '3d';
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

  // 2D simulation state
  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<GraphEdge[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const cameraRef = useRef<GraphCamera>({ panX: 0, panY: 0, zoom: 1 });
  const alphaRef = useRef(1);
  const dragNodeRef = useRef<SimNode | null>(null);
  const isPanningRef = useRef(false);
  const hoveredNode2DRef = useRef<SimNode | null>(null);

  // 3D simulation state
  const simNodes3DRef = useRef<SimNode3D[]>([]);
  const nodeMap3DRef = useRef<Map<string, SimNode3D>>(new Map());
  const camera3DRef = useRef<GraphCamera3D>({ ...DEFAULT_CAMERA_3D });
  const alpha3DRef = useRef(1);
  const dragNode3DRef = useRef<SimNode3D | null>(null);
  const orbitVelRef = useRef({ yaw: 0, pitch: 0 });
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
  const [zoomPct, setZoomPct] = useState(() =>
    viewDim === '3d'
      ? Math.round((DEFAULT_CAMERA_3D.distance / camera3DRef.current.distance) * 100)
      : 100
  );

  const legendFolders = useMemo(() => {
    const set = new Set<string>();
    for (const n of graphData?.nodes ?? []) {
      const top = (n.folder.split('/')[0] || '').trim();
      if (top && top.toLowerCase() !== 'root') {
        set.add(top);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [graphData]);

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
    dragNodeRef.current = null;
    dragNode3DRef.current = null;
    isPanningRef.current = false;
    interactionMode3DRef.current = 'none';
    setIsDraggingCanvas(false);
    setHovered(null);

    if (nextDim === '3d') {
      setZoomPct(
        Math.round((DEFAULT_CAMERA_3D.distance / camera3DRef.current.distance) * 100)
      );
    } else {
      setZoomPct(Math.round(cameraRef.current.zoom * 100));
    }
    scheduleRenderRef.current();
  }, []);

  const resetView = useCallback(() => {
    if (viewDimRef.current === '3d') {
      camera3DRef.current = { ...DEFAULT_CAMERA_3D };
      orbitVelRef.current = { yaw: 0, pitch: 0 };
      setZoomPct(100);
    } else {
      cameraRef.current = {
        panX: sizeRef.current.width / 2,
        panY: sizeRef.current.height / 2,
        zoom: 1,
      };
      setZoomPct(100);
    }
    scheduleRenderRef.current();
  }, []);

  const zoomBy = useCallback((factor: number) => {
    if (viewDimRef.current === '3d') {
      const cam = camera3DRef.current;
      const nextDist = Math.min(1600, Math.max(180, cam.distance / factor));
      cam.distance = nextDist;
      setZoomPct(Math.round((DEFAULT_CAMERA_3D.distance / nextDist) * 100));
    } else {
      const cam = cameraRef.current;
      const cx = sizeRef.current.width / 2;
      const cy = sizeRef.current.height / 2;
      const nextZoom = Math.min(3.2, Math.max(0.3, cam.zoom * factor));
      const ratio = nextZoom / cam.zoom;
      cam.panX = cx - (cx - cam.panX) * ratio;
      cam.panY = cy - (cy - cam.panY) * ratio;
      cam.zoom = nextZoom;
      setZoomPct(Math.round(nextZoom * 100));
    }
    scheduleRenderRef.current();
  }, []);

  // Sync graphData into both 2D and 3D simulation nodes/edges while preserving existing coordinates
  useEffect(() => {
    if (!graphData) return;
    const synced2D = syncGraphNodes(graphData, nodeMapRef.current);
    simNodesRef.current = synced2D.nodes;
    nodeMapRef.current = synced2D.nodeMap;
    simEdgesRef.current = synced2D.edges;
    alphaRef.current = 1;

    const synced3D = syncGraphNodes3D(graphData, nodeMap3DRef.current);
    simNodes3DRef.current = synced3D.nodes;
    nodeMap3DRef.current = synced3D.nodeMap;
    alpha3DRef.current = 1;

    scheduleRenderRef.current();
  }, [graphData]);

  useEffect(() => {
    scheduleRenderRef.current();
  }, [activeNotePath, scopePaths, citedPaths, includeSemantic, viewDim, autoRotate]);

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

      if (!initialized) {
        cameraRef.current = { panX: w / 2, panY: h / 2, zoom: 1 };
        initialized = true;
      } else {
        const dx = (w - sizeRef.current.width) / 2;
        const dy = (h - sizeRef.current.height) / 2;
        cameraRef.current.panX += dx;
        cameraRef.current.panY += dy;
      }
      sizeRef.current = { width: w, height: h };
      scheduleRenderRef.current();
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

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
              dragNode3DRef.current,
              alpha3DRef.current
            );

            if (autoRotateRef.current && interactionMode3DRef.current === 'none') {
              cam3D.yaw += 0.0022;
            } else if (interactionMode3DRef.current === 'none') {
              const vel = orbitVelRef.current;
              if (Math.abs(vel.yaw) > 0.0002 || Math.abs(vel.pitch) > 0.0002) {
                cam3D.yaw += vel.yaw;
                cam3D.pitch = Math.max(-1.42, Math.min(1.42, cam3D.pitch + vel.pitch));
                vel.yaw *= 0.9;
                vel.pitch *= 0.9;
                if (Math.abs(vel.yaw) <= 0.0002) vel.yaw = 0;
                if (Math.abs(vel.pitch) <= 0.0002) vel.pitch = 0;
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
            });
          }
        }

        const hasInertia =
          Math.abs(orbitVelRef.current.yaw) > 0.0002 ||
          Math.abs(orbitVelRef.current.pitch) > 0.0002;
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
              dragNodeRef.current,
              alphaRef.current
            );
            renderGraphFrame(ctx, nodes, edges, nodeMap, {
              camera: cameraRef.current,
              size: sizeRef.current,
              dpr: window.devicePixelRatio || 1,
              hoveredNode: hoveredNode2DRef.current,
              activeNoteId: activeNoteRef.current,
              scopeSet: scopeSetRef.current,
              citedSet: citedSetRef.current,
            });
          }
        }

        if (alphaRef.current > 0.008 || dragNodeRef.current || isPanningRef.current) {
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
      const hit = findNodeAt3D(
        simNodes3DRef.current,
        camera3DRef.current,
        sizeRef.current,
        sx,
        sy
      );
      orbitVelRef.current = { yaw: 0, pitch: 0 };

      if (hit) {
        dragNode3DRef.current = hit;
        interactionMode3DRef.current = 'node';
        alpha3DRef.current = Math.max(alpha3DRef.current, 0.35);
        if (autoRotateRef.current) {
          autoRotateRef.current = false;
          setAutoRotate(false);
        }
      } else if (e.button === 2 || e.button === 1 || e.shiftKey) {
        interactionMode3DRef.current = 'pan';
      } else {
        interactionMode3DRef.current = 'orbit';
        if (autoRotateRef.current) {
          autoRotateRef.current = false;
          setAutoRotate(false);
        }
      }
      setIsDraggingCanvas(true);
      canvas.setPointerCapture(e.pointerId);
      scheduleRenderRef.current();
      return;
    }

    const hit = findNodeAt(simNodesRef.current, cameraRef.current, sx, sy);
    if (hit) {
      dragNodeRef.current = hit;
      alphaRef.current = Math.max(alphaRef.current, 0.35);
    } else {
      isPanningRef.current = true;
    }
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
      if (mode3D === 'node' && dragNode3DRef.current) {
        moveNodeByScreenDelta3D(
          dragNode3DRef.current,
          dx,
          dy,
          camera3DRef.current,
          sizeRef.current
        );
        alpha3DRef.current = Math.max(alpha3DRef.current, 0.25);
        setHovered({ node: dragNode3DRef.current, screenX: sx, screenY: sy });
        scheduleRenderRef.current();
      } else if (mode3D === 'orbit') {
        const cam3D = camera3DRef.current;
        cam3D.yaw += dx * 0.0065;
        cam3D.pitch = Math.max(-1.42, Math.min(1.42, cam3D.pitch + dy * 0.0065));
        orbitVelRef.current = { yaw: dx * 0.004, pitch: dy * 0.004 };
        scheduleRenderRef.current();
      } else if (mode3D === 'pan') {
        camera3DRef.current.panX += dx;
        camera3DRef.current.panY += dy;
        scheduleRenderRef.current();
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

    if (dragNodeRef.current) {
      const { wx, wy } = screenToWorld(cameraRef.current, sx, sy);
      dragNodeRef.current.x = wx;
      dragNodeRef.current.y = wy;
      dragNodeRef.current.vx = 0;
      dragNodeRef.current.vy = 0;
      alphaRef.current = Math.max(alphaRef.current, 0.25);
      setHovered({ node: dragNodeRef.current, screenX: sx, screenY: sy });
      scheduleRenderRef.current();
    } else if (isPanningRef.current) {
      cameraRef.current.panX += dx;
      cameraRef.current.panY += dy;
      scheduleRenderRef.current();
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
      if (interactionMode3DRef.current === 'node' && dragNode3DRef.current) {
        const clicked = dragNode3DRef.current;
        if (!pointerMovedRef.current) {
          onOpenNote(clicked.id);
        }
      }
      dragNode3DRef.current = null;
      interactionMode3DRef.current = 'none';
      setIsDraggingCanvas(false);
      scheduleRenderRef.current();
      return;
    }

    if (dragNodeRef.current) {
      const clicked = dragNodeRef.current;
      dragNodeRef.current = null;
      if (!pointerMovedRef.current) {
        onOpenNote(clicked.id);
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
      const factor = e.deltaY < 0 ? 0.91 : 1.1;
      const cam = camera3DRef.current;
      const nextDist = Math.min(1600, Math.max(180, cam.distance * factor));
      cam.distance = nextDist;
      setZoomPct(Math.round((DEFAULT_CAMERA_3D.distance / nextDist) * 100));
      scheduleRenderRef.current();
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const cam = cameraRef.current;
    const nextZoom = Math.min(3.2, Math.max(0.3, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;
    cam.panX = sx - (sx - cam.panX) * ratio;
    cam.panY = sy - (sy - cam.panY) * ratio;
    cam.zoom = nextZoom;
    setZoomPct(Math.round(nextZoom * 100));
    scheduleRenderRef.current();
  };

  const nodeCount = graphData?.nodes.length ?? 0;
  const edgeCount = graphData?.edges.length ?? 0;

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
            title="Сбросить вид"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Left Legend */}
      <div className="absolute bottom-3 left-3 max-w-xs rounded-xl bg-ui-header/90 border border-slate-800/90 backdrop-blur px-3 py-2.5 text-[11px] text-slate-300 space-y-2 pointer-events-none">
        {legendFolders.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {legendFolders.map((folder) => {
              const style = getFolderColor(folder);
              return (
                <span key={folder} className="inline-flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-full ${style.dotClass}`} />
                  {folder}
                </span>
              );
            })}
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

        {viewDim === '3d' && (
          <div className="border-t border-slate-800/80 pt-1.5 text-[10px] text-slate-500">
            ЛКМ — вращение · ПКМ / Shift — сдвиг · колесо — зум
          </div>
        )}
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
            {hovered.node.id}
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
            Нажмите, чтобы открыть заметку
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
