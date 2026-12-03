import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, RefreshCw, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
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
import { getFolderColor } from '../utils/wikilinks';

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
  node: SimNode;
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

  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<GraphEdge[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());

  const cameraRef = useRef<GraphCamera>({ panX: 0, panY: 0, zoom: 1 });
  const sizeRef = useRef({ width: 800, height: 600 });
  const alphaRef = useRef(1);

  const dragNodeRef = useRef<SimNode | null>(null);
  const isPanningRef = useRef(false);
  const pointerDownPosRef = useRef({ x: 0, y: 0 });
  const lastPointerPosRef = useRef({ x: 0, y: 0 });
  const pointerMovedRef = useRef(false);
  const hoveredNodeRef = useRef<SimNode | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});

  const activeNoteRef = useRef(activeNotePath);
  const scopeSetRef = useRef(new Set(scopePaths));
  const citedSetRef = useRef(new Set(citedPaths));

  activeNoteRef.current = activeNotePath;
  scopeSetRef.current = new Set(scopePaths);
  citedSetRef.current = new Set(citedPaths);

  const [hovered, setHovered] = useState<HoveredInfo | null>(null);
  const [zoomPct, setZoomPct] = useState(100);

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

  const resetView = useCallback(() => {
    cameraRef.current = {
      panX: sizeRef.current.width / 2,
      panY: sizeRef.current.height / 2,
      zoom: 1,
    };
    setZoomPct(100);
    scheduleRenderRef.current();
  }, []);

  const zoomBy = useCallback((factor: number) => {
    const cam = cameraRef.current;
    const cx = sizeRef.current.width / 2;
    const cy = sizeRef.current.height / 2;
    const nextZoom = Math.min(3.2, Math.max(0.3, cam.zoom * factor));
    const ratio = nextZoom / cam.zoom;
    cam.panX = cx - (cx - cam.panX) * ratio;
    cam.panY = cy - (cy - cam.panY) * ratio;
    cam.zoom = nextZoom;
    setZoomPct(Math.round(nextZoom * 100));
    scheduleRenderRef.current();
  }, []);

  // Sync graphData into simulation nodes/edges while preserving existing node coordinates
  useEffect(() => {
    if (!graphData) return;
    const synced = syncGraphNodes(graphData, nodeMapRef.current);
    simNodesRef.current = synced.nodes;
    nodeMapRef.current = synced.nodeMap;
    simEdgesRef.current = synced.edges;
    alphaRef.current = 1;
    scheduleRenderRef.current();
  }, [graphData]);

  useEffect(() => {
    scheduleRenderRef.current();
  }, [activeNotePath, scopePaths, citedPaths, includeSemantic]);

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
      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const nodeMap = nodeMapRef.current;
      const canvas = canvasRef.current;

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
            hoveredNode: hoveredNodeRef.current,
            activeNoteId: activeNoteRef.current,
            scopeSet: scopeSetRef.current,
            citedSet: citedSetRef.current,
          });
        }
      }

      if (alphaRef.current > 0.008 || dragNodeRef.current || isPanningRef.current) {
        rafId = window.requestAnimationFrame(tick);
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

    const hit = findNodeAt(simNodesRef.current, cameraRef.current, sx, sy);
    if (hit) {
      dragNodeRef.current = hit;
      alphaRef.current = Math.max(alphaRef.current, 0.35);
    } else {
      isPanningRef.current = true;
    }
    canvas.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const totalDx = sx - pointerDownPosRef.current.x;
    const totalDy = sy - pointerDownPosRef.current.y;
    if (totalDx * totalDx + totalDy * totalDy > 20) {
      pointerMovedRef.current = true;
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
      const dx = sx - lastPointerPosRef.current.x;
      const dy = sy - lastPointerPosRef.current.y;
      cameraRef.current.panX += dx;
      cameraRef.current.panY += dy;
      scheduleRenderRef.current();
    } else {
      const hit = findNodeAt(simNodesRef.current, cameraRef.current, sx, sy);
      const prevHit = hoveredNodeRef.current;
      hoveredNodeRef.current = hit;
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

    if (dragNodeRef.current) {
      const clicked = dragNodeRef.current;
      dragNodeRef.current = null;
      if (!pointerMovedRef.current) {
        onOpenNote(clicked.id);
      }
    }
    isPanningRef.current = false;
    scheduleRenderRef.current();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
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
    <div ref={containerRef} className="relative w-full h-full bg-[#090c12] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          if (hoveredNodeRef.current) {
            hoveredNodeRef.current = null;
            setHovered(null);
            scheduleRenderRef.current();
          }
        }}
        onWheel={handleWheel}
        onDoubleClick={resetView}
        className={`block w-full h-full ${
          dragNodeRef.current
            ? 'cursor-grabbing'
            : hovered
              ? 'cursor-pointer'
              : 'cursor-grab'
        }`}
      />

      {/* Responsive Top Overlay Controls (no overlap at 1024px) */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <div className="px-2.5 py-1 rounded-lg bg-[#0f1420]/90 border border-slate-800 text-[11px] text-slate-300 backdrop-blur">
            Узлов: <strong className="text-slate-100">{nodeCount}</strong> · Связей:{' '}
            <strong className="text-slate-100">{edgeCount}</strong>
          </div>

          <button
            type="button"
            onClick={onToggleSemantic}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] backdrop-blur transition cursor-pointer ${
              includeSemantic
                ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200'
                : 'bg-[#0f1420]/90 border-slate-800 text-slate-400 hover:text-slate-200'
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0f1420]/90 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 backdrop-blur cursor-pointer disabled:opacity-50"
            title="Обновить граф"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
            <span>Обновить</span>
          </button>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-1 bg-[#0f1420]/90 border border-slate-800 rounded-lg p-1 backdrop-blur pointer-events-auto ml-auto">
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
      <div className="absolute bottom-3 left-3 max-w-xs rounded-xl bg-[#0f1420]/90 border border-slate-800/90 backdrop-blur px-3 py-2.5 text-[11px] text-slate-300 space-y-2 pointer-events-none">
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
      </div>

      {/* Hover Tooltip */}
      {hovered && (
        <div
          style={{
            left: Math.min(sizeRef.current.width - 240, Math.max(12, hovered.screenX + 14)),
            top: Math.min(sizeRef.current.height - 110, Math.max(12, hovered.screenY + 14)),
          }}
          className="absolute z-20 w-56 rounded-xl bg-[#131824]/95 border border-slate-700/80 shadow-xl p-2.5 pointer-events-none backdrop-blur"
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
