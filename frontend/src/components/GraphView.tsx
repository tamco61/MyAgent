import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, RefreshCw, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
import type { GraphData, GraphEdge, GraphNode } from '../types';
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

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
}

interface HoveredInfo {
  node: SimNode;
  screenX: number;
  screenY: number;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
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

  const cameraRef = useRef({ panX: 0, panY: 0, zoom: 1 });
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

    const prevMap = nodeMapRef.current;
    const nextMap = new Map<string, SimNode>();
    const total = Math.max(1, graphData.nodes.length);

    const nextNodes: SimNode[] = graphData.nodes.map((n, idx) => {
      const existing = prevMap.get(n.id);
      const radius = 8 + Math.min(10, n.degree * 1.45) + Math.min(4, Math.sqrt(n.word_count) * 0.14);
      const color = getFolderColor(n.folder || n.id).hex;

      if (existing) {
        existing.label = n.label;
        existing.folder = n.folder;
        existing.tags = n.tags;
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

    simNodesRef.current = nextNodes;
    nodeMapRef.current = nextMap;
    simEdgesRef.current = graphData.edges;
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
          // 1. Physics step
          const alpha = alphaRef.current;
          if (alpha > 0.008 && nodes.length > 0) {
            const repulsion = 9600;
            const gravity = 0.014;

            // Center gravity
            for (const n of nodes) {
              if (dragNodeRef.current === n) continue;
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

                if (dragNodeRef.current !== a) {
                  a.vx -= nx * totalForce;
                  a.vy -= ny * totalForce;
                }
                if (dragNodeRef.current !== b) {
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
              if (dragNodeRef.current !== src) {
                src.vx += fx;
                src.vy += fy;
              }
              if (dragNodeRef.current !== dst) {
                dst.vx -= fx;
                dst.vy -= fy;
              }
            }

            // Integrate + damp
            for (const n of nodes) {
              if (dragNodeRef.current === n) {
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

            if (!dragNodeRef.current) {
              const nextAlpha = alpha * 0.992;
              alphaRef.current = nextAlpha <= 0.008 ? 0 : nextAlpha;
            }
          }

          // 2. Render frame
          const dpr = window.devicePixelRatio || 1;
          const { width, height } = sizeRef.current;
          const { panX, panY, zoom } = cameraRef.current;

          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, width, height);

          // Subtle dot background grid
          const gridStep = 32 * zoom;
          if (gridStep > 12) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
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

          const hoveredNode = hoveredNodeRef.current;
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
              !hoveredNode ||
              edge.source === hoveredNode.id ||
              edge.target === hoveredNode.id;

            ctx.save();
            if (edge.type === 'semantic') {
              ctx.setLineDash([5 / zoom, 5 / zoom]);
              ctx.strokeStyle = isRelated
                ? hoveredNode
                  ? 'rgba(129, 140, 248, 0.9)'
                  : 'rgba(129, 140, 248, 0.45)'
                : 'rgba(129, 140, 248, 0.1)';
              ctx.lineWidth = (isRelated && hoveredNode ? 1.8 : 1.2) / zoom;
            } else {
              ctx.setLineDash([]);
              ctx.strokeStyle = isRelated
                ? hoveredNode
                  ? 'rgba(226, 232, 240, 0.85)'
                  : 'rgba(148, 163, 184, 0.5)'
                : 'rgba(148, 163, 184, 0.1)';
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
          const activeId = activeNoteRef.current;
          const scopeSet = scopeSetRef.current;
          const citedSet = citedSetRef.current;

          for (const node of nodes) {
            const isActive = node.id === activeId;
            const isScoped = scopeSet.has(node.id);
            const isCited = citedSet.has(node.id);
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
              ctx.strokeStyle = 'rgba(99, 102, 241, 0.95)';
              ctx.lineWidth = 2 / zoom;
              ctx.shadowColor = 'rgba(99, 102, 241, 0.65)';
              ctx.shadowBlur = 10;
              ctx.stroke();
              ctx.shadowBlur = 0;
            }

            if (isActive || isHovered) {
              ctx.beginPath();
              ctx.arc(node.x, node.y, node.r + 3, 0, Math.PI * 2);
              ctx.strokeStyle = '#f8fafc';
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
            ctx.strokeStyle = '#0b0e14';
            ctx.stroke();

            // Label
            if (zoom >= 0.55 || isActive || isHovered || isScoped || isCited) {
              const fontSize = Math.max(9.5, Math.min(13, 11.5 / Math.sqrt(zoom)));
              ctx.font = `${isActive || isHovered ? '600' : '500'} ${fontSize}px Inter, system-ui, sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'top';
              const shortLabel =
                node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label;
              const ty = node.y + node.r + 5;
              // Crisp text halo
              ctx.lineWidth = 3 / zoom;
              ctx.strokeStyle = 'rgba(11, 14, 20, 0.9)';
              ctx.strokeText(shortLabel, node.x, ty);
              ctx.fillStyle = isActive || isHovered ? '#f8fafc' : '#cbd5e1';
              ctx.fillText(shortLabel, node.x, ty);
            }

            ctx.restore();
          }

          ctx.restore();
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

  const screenToWorld = (sx: number, sy: number) => {
    const { panX, panY, zoom } = cameraRef.current;
    return {
      wx: (sx - panX) / zoom,
      wy: (sy - panY) / zoom,
    };
  };

  const findNodeAt = (sx: number, sy: number): SimNode | null => {
    const { wx, wy } = screenToWorld(sx, sy);
    const pad = 6 / cameraRef.current.zoom;
    const nodes = simNodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= (n.r + pad) * (n.r + pad)) {
        return n;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointerDownPosRef.current = { x: sx, y: sy };
    lastPointerPosRef.current = { x: sx, y: sy };
    pointerMovedRef.current = false;

    const hit = findNodeAt(sx, sy);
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
      const { wx, wy } = screenToWorld(sx, sy);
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
      const hit = findNodeAt(sx, sy);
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
