"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  Expand,
  Maximize2,
  Minimize2,
  RotateCcw,
  Settings2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { GraphEdge, GraphNode, GraphSnapshot } from "@/lib/api";
import { NeuButton } from "@/components/ui/NeuButton";
import { useTheme } from "@/components/ui/ThemeProvider";

type LayoutId = "force" | "components" | "circle" | "grid" | "radial" | "arc";

type SimNode = GraphNode & {
  x: number;
  y: number;
  vx: number;
  vy: number;
  componentId?: number;
};

type Selection =
  | { kind: "node"; node: GraphNode }
  | { kind: "edge"; edge: GraphEdge; sourceName: string; targetName: string }
  | null;

type View = { x: number; y: number; k: number };

type ArrowPosition = "start" | "middle" | "end";

type LayoutParams = {
  spacing: number;
  repulsion: number;
  linkDistance: number;
  gravity: number;
  nodeSize: number;
  showEdgeLabels: boolean;
  showNodeLabels: boolean;
  arrowPosition: ArrowPosition;
};

type ComponentHull = {
  id: number;
  size: number;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  color: string;
};

const WIDTH = 900;
const HEIGHT = 560;

const LAYOUT_OPTIONS: { value: LayoutId; label: string; hint: string }[] = [
  { value: "force", label: "Force", hint: "Physics" },
  {
    value: "components",
    label: "Clusters",
    hint: "Connected components",
  },
  { value: "circle", label: "Circle", hint: "Ring" },
  { value: "grid", label: "Grid", hint: "Matrix" },
  { value: "radial", label: "Radial", hint: "By type" },
  { value: "arc", label: "Arc", hint: "By degree" },
];

const ARROW_OPTIONS: { value: ArrowPosition; label: string }[] = [
  { value: "start", label: "Start" },
  { value: "middle", label: "Middle" },
  { value: "end", label: "End" },
];

const DEFAULT_PARAMS: LayoutParams = {
  spacing: 1,
  repulsion: 1,
  linkDistance: 120,
  gravity: 1,
  nodeSize: 22,
  showEdgeLabels: true,
  showNodeLabels: true,
  arrowPosition: "end",
};

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function edgeAngleDeg(x1: number, y1: number, x2: number, y2: number) {
  return (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
}

/** Soft fills so nodes read clearly against the gray canvas */
const NODE_PALETTE_LIGHT = [
  { fill: "#ffffff", stroke: "#5b91c9" },
  { fill: "#eef6ff", stroke: "#4a7fb8" },
  { fill: "#f3f8f4", stroke: "#5a9a78" },
  { fill: "#fff8ef", stroke: "#c49a5b" },
  { fill: "#f8f0f6", stroke: "#9a6b8c" },
  { fill: "#f0f4fa", stroke: "#6b7f9c" },
];

const NODE_PALETTE_DARK = [
  { fill: "#2a3342", stroke: "#6ea0d4" },
  { fill: "#243246", stroke: "#7aa8d8" },
  { fill: "#24382f", stroke: "#6db08c" },
  { fill: "#3a3226", stroke: "#d4b07a" },
  { fill: "#352a36", stroke: "#b889a8" },
  { fill: "#2a3340", stroke: "#8a9cb4" },
];

/** Distinct fills so connected components are easy to tell apart by eye */
const COMPONENT_PALETTE_LIGHT = [
  { fill: "#dbeafe", stroke: "#3b82f6", hull: "rgba(59,130,246,0.16)" },
  { fill: "#dcfce7", stroke: "#16a34a", hull: "rgba(22,163,74,0.16)" },
  { fill: "#ffedd5", stroke: "#ea580c", hull: "rgba(234,88,12,0.16)" },
  { fill: "#fce7f3", stroke: "#db2777", hull: "rgba(219,39,119,0.16)" },
  { fill: "#e0e7ff", stroke: "#4f46e5", hull: "rgba(79,70,229,0.16)" },
  { fill: "#fef9c3", stroke: "#ca8a04", hull: "rgba(202,138,4,0.18)" },
  { fill: "#ccfbf1", stroke: "#0d9488", hull: "rgba(13,148,136,0.16)" },
  { fill: "#ede9fe", stroke: "#7c3aed", hull: "rgba(124,58,237,0.16)" },
];

const COMPONENT_PALETTE_DARK = [
  { fill: "#1e3a5f", stroke: "#60a5fa", hull: "rgba(96,165,250,0.18)" },
  { fill: "#1a3d2a", stroke: "#4ade80", hull: "rgba(74,222,128,0.16)" },
  { fill: "#3d2a18", stroke: "#fb923c", hull: "rgba(251,146,60,0.16)" },
  { fill: "#3d1f30", stroke: "#f472b6", hull: "rgba(244,114,182,0.16)" },
  { fill: "#252045", stroke: "#818cf8", hull: "rgba(129,140,248,0.16)" },
  { fill: "#3d3520", stroke: "#facc15", hull: "rgba(250,204,21,0.16)" },
  { fill: "#1a3d3a", stroke: "#2dd4bf", hull: "rgba(45,212,191,0.16)" },
  { fill: "#2e2448", stroke: "#a78bfa", hull: "rgba(167,139,250,0.16)" },
];

function colorForLabel(label: string, dark: boolean) {
  const palette = dark ? NODE_PALETTE_DARK : NODE_PALETTE_LIGHT;
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

function colorForComponent(componentId: number, dark: boolean) {
  const palette = dark ? COMPONENT_PALETTE_DARK : COMPONENT_PALETTE_LIGHT;
  return palette[Math.abs(componentId) % palette.length];
}

/** Undirected connected components (isolated nodes = size-1 components). */
function findConnectedComponents(
  nodes: GraphNode[],
  edges: GraphEdge[],
): { components: GraphNode[][]; nodeToComponent: Map<string, number> } {
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n.id, new Set());
  for (const e of edges) {
    if (!adj.has(e.source) || !adj.has(e.target)) continue;
    adj.get(e.source)!.add(e.target);
    adj.get(e.target)!.add(e.source);
  }

  const seen = new Set<string>();
  const components: GraphNode[][] = [];
  const nodeToComponent = new Map<string, number>();
  const byId = new Map(nodes.map((n) => [n.id, n]));

  for (const n of nodes) {
    if (seen.has(n.id)) continue;
    const queue = [n.id];
    seen.add(n.id);
    const group: GraphNode[] = [];
    while (queue.length) {
      const id = queue.shift()!;
      const node = byId.get(id);
      if (node) group.push(node);
      for (const nb of adj.get(id) ?? []) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        queue.push(nb);
      }
    }
    const cid = components.length;
    for (const member of group) nodeToComponent.set(member.id, cid);
    components.push(group);
  }

  // Largest components first — easier to spot
  const order = components
    .map((c, i) => ({ c, i, size: c.length }))
    .sort((a, b) => b.size - a.size || a.i - b.i);
  const remapped: GraphNode[][] = [];
  const remap = new Map<number, number>();
  order.forEach((item, newId) => {
    remap.set(item.i, newId);
    remapped.push(item.c);
  });
  for (const [nid, old] of nodeToComponent) {
    nodeToComponent.set(nid, remap.get(old) ?? old);
  }
  return { components: remapped, nodeToComponent };
}

function layoutConnectedComponents(
  nodes: GraphNode[],
  edges: GraphEdge[],
  params: LayoutParams,
): { nodes: SimNode[]; hulls: ComponentHull[] } {
  if (nodes.length === 0) return { nodes: [], hulls: [] };

  const { components, nodeToComponent } = findConnectedComponents(nodes, edges);
  const k = components.length;
  const cols = Math.ceil(Math.sqrt(k));
  const rows = Math.ceil(k / cols);
  const cellW = (WIDTH - 80) / cols;
  const cellH = (HEIGHT - 80) / rows;
  const pad = 28 * params.spacing;

  const result: SimNode[] = [];
  const hulls: ComponentHull[] = [];

  components.forEach((group, cid) => {
    const col = cid % cols;
    const row = Math.floor(cid / cols);
    const cx = 40 + cellW * (col + 0.5);
    const cy = 40 + cellH * (row + 0.5);
    const palette = colorForComponent(cid, false);

    // Seed in a small local circle, then run local force
    const localEdges = edges.filter(
      (e) =>
        nodeToComponent.get(e.source) === cid &&
        nodeToComponent.get(e.target) === cid,
    );
    const n = Math.max(group.length, 1);
    const localR =
      Math.min(cellW, cellH) * 0.28 * params.spacing * (n < 4 ? 0.7 : 1);
    let local = group.map((node, i) => {
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
      return {
        ...node,
        x: cx + Math.cos(angle) * localR,
        y: cy + Math.sin(angle) * localR,
        vx: 0,
        vy: 0,
        componentId: cid,
      };
    });

    const localParams: LayoutParams = {
      ...params,
      // Pull toward this cluster center, not the canvas center
      gravity: 0,
      linkDistance: Math.min(params.linkDistance, localR * 1.4),
      repulsion: params.repulsion * 0.85,
    };
    local = runForceTicks(local, localEdges, localParams, 70);

    // Re-center + clamp into cell
    let sx = 0;
    let sy = 0;
    for (const node of local) {
      sx += node.x;
      sy += node.y;
    }
    const mx = sx / n;
    const my = sy / n;
    const halfW = cellW / 2 - pad;
    const halfH = cellH / 2 - pad;
    for (const node of local) {
      node.x = clamp(node.x - mx + cx, cx - halfW, cx + halfW);
      node.y = clamp(node.y - my + cy, cy - halfH, cy + halfH);
      node.vx = 0;
      node.vy = 0;
      node.componentId = cid;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of local) {
      minX = Math.min(minX, node.x);
      maxX = Math.max(maxX, node.x);
      minY = Math.min(minY, node.y);
      maxY = Math.max(maxY, node.y);
    }
    const margin = 36;
    hulls.push({
      id: cid,
      size: group.length,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      rx: Math.max((maxX - minX) / 2 + margin, 48),
      ry: Math.max((maxY - minY) / 2 + margin, 40),
      color: palette.hull,
    });
    result.push(...local);
  });

  return { nodes: result, hulls };
}

function layoutCircle(nodes: GraphNode[], spacing: number): SimNode[] {
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const n = Math.max(nodes.length, 1);
  const radius =
    Math.min(WIDTH, HEIGHT) * (n < 8 ? 0.28 : 0.36) * spacing;
  return nodes.map((node, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    return {
      ...node,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    };
  });
}

function layoutGrid(nodes: GraphNode[], spacing: number): SimNode[] {
  const n = Math.max(nodes.length, 1);
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const cell = 90 * spacing;
  const totalW = cols * cell;
  const totalH = rows * cell;
  const ox = (WIDTH - totalW) / 2 + cell / 2;
  const oy = (HEIGHT - totalH) / 2 + cell / 2;
  return nodes.map((node, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return {
      ...node,
      x: ox + col * cell,
      y: oy + row * cell,
      vx: 0,
      vy: 0,
    };
  });
}

function layoutRadialByLabel(nodes: GraphNode[], spacing: number): SimNode[] {
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const groups = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const key = node.label || "Entity";
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  const labels = [...groups.keys()].sort();
  const result: SimNode[] = [];
  labels.forEach((label, ring) => {
    const members = groups.get(label) ?? [];
    const radius = (70 + ring * 85) * spacing;
    members.forEach((node, i) => {
      const angle =
        (i / Math.max(members.length, 1)) * Math.PI * 2 -
        Math.PI / 2 +
        ring * 0.15;
      result.push({
        ...node,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
      });
    });
  });
  return result;
}

function layoutDegreeArc(
  nodes: GraphNode[],
  edges: GraphEdge[],
  spacing: number,
): SimNode[] {
  const degree = new Map<string, number>();
  for (const n of nodes) degree.set(n.id, 0);
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const sorted = [...nodes].sort(
    (a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0),
  );
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const maxDeg = Math.max(1, ...degree.values());
  return sorted.map((node, i) => {
    const deg = degree.get(node.id) ?? 0;
    // high degree → closer to center
    const t = 1 - deg / maxDeg;
    const radius = (40 + t * 200) * spacing;
    const angle = (i / Math.max(sorted.length, 1)) * Math.PI * 2 - Math.PI / 2;
    return {
      ...node,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    };
  });
}

function runForceTicks(
  nodes: SimNode[],
  edges: GraphEdge[],
  params: LayoutParams,
  ticks = 100,
): SimNode[] {
  const copy = nodes.map((n) => ({ ...n }));
  const byId = new Map(copy.map((n) => [n.id, n]));
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const repulsion = 1400 * params.repulsion * params.spacing;
  const linkDist = params.linkDistance * params.spacing;
  const gravity = 0.012 * params.gravity;

  for (let t = 0; t < ticks; t++) {
    const alpha = 1 - t / ticks;

    for (let i = 0; i < copy.length; i++) {
      for (let j = i + 1; j < copy.length; j++) {
        const a = copy[i];
        const b = copy[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const force = (repulsion * alpha) / (dist * dist);
        dx = (dx / dist) * force;
        dy = (dy / dist) * force;
        a.vx += dx;
        a.vy += dy;
        b.vx -= dx;
        b.vy -= dy;
      }
    }

    for (const e of edges) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = (dist - linkDist) * 0.04 * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    for (const n of copy) {
      n.vx += (cx - n.x) * gravity * alpha;
      n.vy += (cy - n.y) * gravity * alpha;
      n.vx *= 0.85;
      n.vy *= 0.85;
      n.x += n.vx;
      n.y += n.vy;
      n.x = clamp(n.x, 40, WIDTH - 40);
      n.y = clamp(n.y, 40, HEIGHT - 40);
    }
  }
  return copy;
}

function buildLayout(
  layout: LayoutId,
  nodes: GraphNode[],
  edges: GraphEdge[],
  params: LayoutParams,
): { nodes: SimNode[]; hulls: ComponentHull[] } {
  switch (layout) {
    case "circle":
      return { nodes: layoutCircle(nodes, params.spacing), hulls: [] };
    case "grid":
      return { nodes: layoutGrid(nodes, params.spacing), hulls: [] };
    case "radial":
      return { nodes: layoutRadialByLabel(nodes, params.spacing), hulls: [] };
    case "arc":
      return {
        nodes: layoutDegreeArc(nodes, edges, params.spacing),
        hulls: [],
      };
    case "components":
      return layoutConnectedComponents(nodes, edges, params);
    case "force":
    default:
      return {
        nodes: runForceTicks(
          layoutCircle(nodes, params.spacing * 0.85),
          edges,
          params,
        ),
        hulls: [],
      };
  }
}

function ParamSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
  disabled = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);

  const setFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el || disabled) return;
      const rect = el.getBoundingClientRect();
      const t = clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1);
      const raw = min + t * (max - min);
      const stepped = Math.round(raw / step) * step;
      const next = clamp(Number(stepped.toFixed(4)), min, max);
      onChange(next);
    },
    [disabled, max, min, onChange, step],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setFromClientX(e.clientX);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    setFromClientX(e.clientX);
  };

  const pct = ((value - min) / Math.max(max - min, 0.0001)) * 100;

  return (
    <div
      className={`flex min-w-[6.5rem] flex-1 flex-col gap-2 ${
        disabled ? "pointer-events-none opacity-45" : ""
      }`}
    >
      <div className="flex items-baseline justify-between gap-1 text-[10px] leading-none sm:text-[11px]">
        <span className="truncate font-medium text-[var(--neu-muted)]">
          {label}
        </span>
        <span className="shrink-0 select-none tabular-nums text-[var(--neu-text)]">
          {display}
        </span>
      </div>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={display}
        aria-disabled={disabled || undefined}
        className="graph-slider-track relative h-2.5 w-full cursor-pointer touch-none rounded-full"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            onChange(clamp(value + step, min, max));
          } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            onChange(clamp(value - step, min, max));
          } else if (e.key === "Home") {
            e.preventDefault();
            onChange(min);
          } else if (e.key === "End") {
            e.preventDefault();
            onChange(max);
          }
        }}
      >
        <div
          className="graph-slider-fill absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${pct}%` }}
        />
        <div
          className="graph-slider-thumb absolute top-1/2"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function PropsTable({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; value: string }[];
}) {
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold text-[var(--neu-text)]">{title}</h4>
      <dl className="space-y-1.5 text-sm">
        {rows.map((row) => (
          <div
            key={row.key}
            className="neu-inset-sm grid grid-cols-[5.5rem_1fr] gap-2 rounded-[12px] px-2.5 py-1.5"
          >
            <dt className="truncate text-xs text-[var(--neu-muted)]">{row.key}</dt>
            <dd className="break-words text-xs text-[var(--neu-text)]">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function InteractiveGraphCanvas({
  snapshot,
}: {
  snapshot: GraphSnapshot;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const graphInk = {
    accent: isDark ? "#6ea0d4" : "#5b91c9",
    accentStrong: isDark ? "#8bb4df" : "#4578b0",
    accentSoft: isDark ? "#2a3a4f" : "#d4e3f4",
    muted: isDark ? "#9aa3b2" : "#8a93a3",
    text: isDark ? "#e6ebf2" : "#3d4654",
    textSoft: isDark ? "#b0b8c6" : "#5f6b7a",
    shadow: isDark ? "#0a0d12" : "#8a93a3",
  };
  const nodesKey = useMemo(
    () => snapshot.nodes.map((n) => n.id).join("|"),
    [snapshot.nodes],
  );
  const edges = snapshot.edges;

  const [layout, setLayout] = useState<LayoutId>("force");
  const [params, setParams] = useState<LayoutParams>(DEFAULT_PARAMS);
  const [showParams, setShowParams] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [simNodes, setSimNodes] = useState<SimNode[]>([]);
  const [hulls, setHulls] = useState<ComponentHull[]>([]);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [selection, setSelection] = useState<Selection>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);

  const dragNodeRef = useRef<string | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onFs = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const built = buildLayout(
        layout,
        snapshot.nodes,
        snapshot.edges,
        params,
      );
      setSimNodes(built.nodes);
      setHulls(built.hulls);
    }, 80);
    return () => window.clearTimeout(t);
  }, [nodesKey, layout, params, snapshot.nodes, snapshot.edges]);

  useEffect(() => {
    setSelection(null);
    setView({ x: 0, y: 0, k: 1 });
  }, [nodesKey, layout]);

  const nodeById = useMemo(() => {
    const map = new Map<string, SimNode>();
    simNodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [simNodes]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const sx = ((clientX - rect.left) / rect.width) * WIDTH;
      const sy = ((clientY - rect.top) / rect.height) * HEIGHT;
      return {
        x: (sx - view.x) / view.k,
        y: (sy - view.y) / view.k,
      };
    },
    [view],
  );

  const zoomBy = (factor: number, centerX = WIDTH / 2, centerY = HEIGHT / 2) => {
    setView((v) => {
      const nextK = clamp(v.k * factor, 0.35, 3.5);
      const wx = (centerX - v.x) / v.k;
      const wy = (centerY - v.y) / v.k;
      return {
        k: nextK,
        x: centerX - wx * nextK,
        y: centerY - wy * nextK,
      };
    });
  };

  const fitView = () => setView({ x: 0, y: 0, k: 1 });

  const resetParams = () => {
    setParams(DEFAULT_PARAMS);
    setLayout("force");
  };

  const applyAndCloseParams = () => {
    setShowParams(false);
  };

  const cancelParams = () => {
    resetParams();
    setShowParams(false);
  };

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      /* browser may block fullscreen without gesture */
    }
  };

  const onWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * WIDTH;
    const cy = ((e.clientY - rect.top) / rect.height) * HEIGHT;
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, cx, cy);
  };

  const onPointerDownBackground = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if ((e.target as Element).closest("[data-graph-node],[data-graph-edge]")) {
      return;
    }
    setSelection(null);
    panRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: view.x,
      originY: view.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (dragNodeRef.current) {
      const world = clientToWorld(e.clientX, e.clientY);
      const id = dragNodeRef.current;
      setSimNodes((nodes) =>
        nodes.map((n) =>
          n.id === id ? { ...n, x: world.x, y: world.y, vx: 0, vy: 0 } : n,
        ),
      );
      return;
    }
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const dx = ((e.clientX - pan.startX) / rect.width) * WIDTH;
    const dy = ((e.clientY - pan.startY) / rect.height) * HEIGHT;
    setView((v) => ({ ...v, x: pan.originX + dx, y: pan.originY + dy }));
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    dragNodeRef.current = null;
    if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  const selectedNodeId =
    selection?.kind === "node" ? selection.node.id : null;
  const selectedEdgeId =
    selection?.kind === "edge" ? selection.edge.id ?? null : null;

  const inspectorRows = useMemo(() => {
    if (!selection) return [];
    if (selection.kind === "node") {
      const n = selection.node;
      const sim = nodeById.get(n.id);
      const rows = [
        { key: "id", value: n.id },
        { key: "label", value: n.label },
        { key: "name", value: n.name },
      ];
      if (sim?.componentId != null) {
        rows.push({
          key: "component",
          value: `Component ${sim.componentId + 1}`,
        });
      }
      const props = n.properties ?? {};
      for (const [k, v] of Object.entries(props)) {
        if (k === "name" || k === "title") continue;
        rows.push({ key: k, value: v == null ? "—" : String(v) });
      }
      return rows;
    }
    const e = selection.edge;
    const rows = [
      { key: "id", value: e.id ?? "—" },
      { key: "type", value: e.type },
      { key: "from", value: selection.sourceName },
      { key: "to", value: selection.targetName },
      { key: "source id", value: e.source },
      { key: "target id", value: e.target },
    ];
    for (const [k, v] of Object.entries(e.properties ?? {})) {
      rows.push({ key: k, value: v == null ? "—" : String(v) });
    }
    return rows;
  }, [selection, nodeById]);

  const r = params.nodeSize;
  const nameFont = clamp(r * 0.48, 5, 14);
  const typeFont = clamp(r * 0.36, 4, 11);
  const nameMaxChars = Math.max(4, Math.round(r * 0.55));
  const activeLayout = LAYOUT_OPTIONS.find((o) => o.value === layout);

  return (
    <div
      ref={stageRef}
      className={`flex flex-col gap-2.5 ${
        isFullscreen
          ? "h-full min-h-screen bg-[var(--neu-bg)] p-3 sm:p-5"
          : ""
      }`}
    >
      {/* Compact toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="scroll-x min-w-0 flex-1 items-center gap-1.5 pb-0.5">
          {LAYOUT_OPTIONS.map((opt) => {
            const active = layout === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                title={opt.hint}
                onClick={() => setLayout(opt.value)}
                className={`neu-pill shrink-0 px-3.5 py-2 text-sm transition-all touch-manipulation ${
                  active
                    ? "neu-accent"
                    : "neu-raised-sm text-[var(--neu-muted)] hover:text-[var(--neu-text)]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <NeuButton
            type="button"
            variant={showParams ? "accent" : "ghost"}
            className="!min-h-9 !px-3 text-xs"
            onClick={() => setShowParams((v) => !v)}
            aria-expanded={showParams}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Params
          </NeuButton>
          <NeuButton
            type="button"
            variant="ghost"
            className="!min-h-9 !rounded-full !px-2.5"
            aria-label="Zoom in"
            onClick={() => zoomBy(1.2)}
          >
            <ZoomIn className="h-4 w-4" />
          </NeuButton>
          <NeuButton
            type="button"
            variant="ghost"
            className="!min-h-9 !rounded-full !px-2.5"
            aria-label="Zoom out"
            onClick={() => zoomBy(1 / 1.2)}
          >
            <ZoomOut className="h-4 w-4" />
          </NeuButton>
          <NeuButton
            type="button"
            variant="ghost"
            className="!min-h-9 !rounded-full !px-2.5"
            aria-label="Fit view"
            onClick={fitView}
          >
            <Maximize2 className="h-4 w-4" />
          </NeuButton>
          <NeuButton
            type="button"
            variant="ghost"
            className="!min-h-9 !rounded-full !px-2.5"
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen graph"}
            onClick={() => void toggleFullscreen()}
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Expand className="h-4 w-4" />
            )}
          </NeuButton>
        </div>
      </div>

      {/* Params panel — three clear rows with breathing room */}
      {showParams ? (
        <div className="neu-inset-sm flex flex-col gap-5 rounded-[14px] px-3 py-3.5 sm:px-4 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-[var(--neu-text)] sm:text-sm">
              Layout parameters
              <span className="ml-1.5 text-[11px] font-normal text-[var(--neu-muted)]">
                {activeLayout?.label} · {activeLayout?.hint}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-1">
              <NeuButton
                type="button"
                variant="ghost"
                className="!min-h-7 !px-2 text-[11px]"
                onClick={resetParams}
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </NeuButton>
              <NeuButton
                type="button"
                variant="ghost"
                className="!min-h-7 !px-2 text-[11px]"
                onClick={cancelParams}
              >
                <X className="h-3 w-3" />
                Cancel
              </NeuButton>
              <NeuButton
                type="button"
                variant="accent"
                className="!min-h-7 !px-2.5 text-[11px]"
                onClick={applyAndCloseParams}
              >
                Done
              </NeuButton>
            </div>
          </div>

          <div className="flex flex-nowrap items-end gap-2.5 overflow-x-auto pb-0.5">
            <ParamSlider
              label="Spacing"
              value={params.spacing}
              min={0.5}
              max={2}
              step={0.05}
              display={`${params.spacing.toFixed(2)}×`}
              onChange={(spacing) => setParams((p) => ({ ...p, spacing }))}
            />
            <ParamSlider
              label="Repulsion"
              value={params.repulsion}
              min={0.2}
              max={2.5}
              step={0.05}
              display={`${params.repulsion.toFixed(2)}×`}
              disabled={layout !== "force" && layout !== "components"}
              onChange={(repulsion) =>
                setParams((p) => ({ ...p, repulsion }))
              }
            />
            <ParamSlider
              label="Link distance"
              value={params.linkDistance}
              min={40}
              max={260}
              step={5}
              display={`${Math.round(params.linkDistance)}`}
              disabled={layout !== "force" && layout !== "components"}
              onChange={(linkDistance) =>
                setParams((p) => ({ ...p, linkDistance }))
              }
            />
            <ParamSlider
              label="Center pull"
              value={params.gravity}
              min={0}
              max={2.5}
              step={0.05}
              display={`${params.gravity.toFixed(2)}×`}
              disabled={layout !== "force"}
              onChange={(gravity) => setParams((p) => ({ ...p, gravity }))}
            />
            <ParamSlider
              label="Node size"
              value={params.nodeSize}
              min={12}
              max={36}
              step={1}
              display={`${Math.round(params.nodeSize)}`}
              onChange={(nodeSize) => setParams((p) => ({ ...p, nodeSize }))}
            />
          </div>

          <div className="flex flex-col gap-2">
          {layout !== "force" && layout !== "components" ? (
            <p className="text-[10px] text-[var(--neu-muted)]">
              Repulsion, link distance, and center pull apply to Force and
              Clusters layouts.
            </p>
          ) : layout === "components" ? (
            <p className="text-[10px] text-[var(--neu-muted)]">
              Clusters = connected components. Each colored island is a separate
              component ({hulls.length} found).
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--neu-muted)]">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={params.showNodeLabels}
                onChange={(e) =>
                  setParams((p) => ({
                    ...p,
                    showNodeLabels: e.target.checked,
                  }))
                }
                className="accent-[var(--neu-accent)]"
              />
              Node labels
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={params.showEdgeLabels}
                onChange={(e) =>
                  setParams((p) => ({
                    ...p,
                    showEdgeLabels: e.target.checked,
                  }))
                }
                className="accent-[var(--neu-accent)]"
              />
              Edge labels
            </label>
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-0.5 text-[11px] font-medium">Arrow</span>
              {ARROW_OPTIONS.map((opt) => {
                const active = params.arrowPosition === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setParams((p) => ({ ...p, arrowPosition: opt.value }))
                    }
                    className={`neu-pill px-2.5 py-1 text-[11px] transition-all ${
                      active
                        ? "neu-accent"
                        : "neu-raised-sm text-[var(--neu-muted)] hover:text-[var(--neu-text)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
          </div>
        </div>
      ) : null}

      {/* Graph stage — primary surface */}
      <div
        className={`relative overflow-hidden rounded-[18px] ${
          isFullscreen
            ? "min-h-0 flex-1"
            : "min-h-[320px] sm:min-h-[420px]"
        }`}
        style={{
          background: isDark
            ? "linear-gradient(160deg,#1a2029 0%,#171c24 50%,#141920 100%)"
            : "linear-gradient(160deg,#d8dee8 0%,#cfd7e3 50%,#c5cedc 100%)",
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className={`w-full touch-none cursor-grab active:cursor-grabbing ${
            isFullscreen ? "h-full min-h-[70dvh]" : "h-[min(68dvh,580px)]"
          }`}
          onWheel={onWheel}
          onPointerDown={onPointerDownBackground}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <filter
              id="node-shadow"
              x="-40%"
              y="-40%"
              width="180%"
              height="180%"
            >
              <feDropShadow
                dx="0"
                dy="2"
                stdDeviation="2.5"
                floodColor={graphInk.shadow}
                floodOpacity={isDark ? 0.7 : 0.45}
              />
            </filter>
            <marker
              id="arrow-end"
              viewBox="0 0 10 10"
              refX={String(r + 4)}
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 0 L 10 5 L 0 10 z"
                fill={graphInk.accent}
                fillOpacity="0.85"
              />
            </marker>
            <marker
              id="arrow-start"
              viewBox="0 0 10 10"
              refX={String(-(r - 2))}
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 0 L 10 5 L 0 10 z"
                fill={graphInk.accent}
                fillOpacity="0.85"
              />
            </marker>
          </defs>

          <rect width={WIDTH} height={HEIGHT} fill="transparent" />

          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {layout === "components"
              ? hulls.map((h) => (
                  <g key={`hull-${h.id}`} className="pointer-events-none">
                    <ellipse
                      cx={h.cx}
                      cy={h.cy}
                      rx={h.rx}
                      ry={h.ry}
                      fill={colorForComponent(h.id, isDark).hull}
                      stroke={colorForComponent(h.id, isDark).stroke}
                      strokeOpacity={0.45}
                      strokeWidth={2}
                      strokeDasharray="6 4"
                    />
                    <text
                      x={h.cx}
                      y={h.cy - h.ry + 14}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight={600}
                      fill={colorForComponent(h.id, isDark).stroke}
                      className="select-none"
                    >
                      Component {h.id + 1} · {h.size} node
                      {h.size === 1 ? "" : "s"}
                    </text>
                  </g>
                ))
              : null}
            {edges.map((e, i) => {
              const a = nodeById.get(e.source);
              const b = nodeById.get(e.target);
              if (!a || !b) return null;
              const edgeKey = e.id ?? `${e.source}-${e.target}-${i}`;
              const active =
                selectedEdgeId === edgeKey ||
                hoverId === edgeKey ||
                (selectedNodeId != null &&
                  (e.source === selectedNodeId || e.target === selectedNodeId));
              const mx = (a.x + b.x) / 2;
              const my = (a.y + b.y) / 2;
              const angle = edgeAngleDeg(a.x, a.y, b.x, b.y);
              const arrowAt = params.arrowPosition;
              return (
                <g
                  key={edgeKey}
                  data-graph-edge
                  className="cursor-pointer"
                  onPointerEnter={() => setHoverId(edgeKey)}
                  onPointerLeave={() =>
                    setHoverId((id) => (id === edgeKey ? null : id))
                  }
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelection({
                      kind: "edge",
                      edge: { ...e, id: edgeKey },
                      sourceName: a.name || a.label,
                      targetName: b.name || b.label,
                    });
                  }}
                >
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={graphInk.accent}
                    strokeOpacity={active ? 0.9 : 0.35}
                    strokeWidth={active ? 3.5 : 2}
                    markerStart={
                      arrowAt === "start" ? "url(#arrow-start)" : undefined
                    }
                    markerEnd={
                      arrowAt === "end" ? "url(#arrow-end)" : undefined
                    }
                  />
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="transparent"
                    strokeWidth={14}
                  />
                  {arrowAt === "middle" ? (
                    <g transform={`translate(${mx} ${my}) rotate(${angle})`}>
                      <polygon
                        points="-7,-5 9,0 -7,5"
                        fill={graphInk.accent}
                        fillOpacity={active ? 0.95 : 0.7}
                        className="pointer-events-none"
                      />
                    </g>
                  ) : null}
                  {params.showEdgeLabels ? (
                    <text
                      x={mx}
                      y={my - (arrowAt === "middle" ? 12 : 6)}
                      textAnchor="middle"
                      fontSize="10"
                      fill={active ? graphInk.accentStrong : graphInk.muted}
                      className="pointer-events-none select-none"
                    >
                      {e.type}
                    </text>
                  ) : null}
                </g>
              );
            })}

            {simNodes.map((n) => {
              const title = n.name || n.label;
              const colors =
                layout === "components" && n.componentId != null
                  ? colorForComponent(n.componentId, isDark)
                  : colorForLabel(n.label || "Entity", isDark);
              const active =
                selectedNodeId === n.id ||
                hoverId === n.id ||
                (selection?.kind === "edge" &&
                  (selection.edge.source === n.id ||
                    selection.edge.target === n.id));
              return (
                <g
                  key={n.id}
                  data-graph-node
                  className="cursor-pointer"
                  transform={`translate(${n.x} ${n.y})`}
                  onPointerEnter={() => setHoverId(n.id)}
                  onPointerLeave={() =>
                    setHoverId((id) => (id === n.id ? null : id))
                  }
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    dragNodeRef.current = n.id;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setSelection({ kind: "node", node: n });
                  }}
                >
                  <circle
                    r={active ? r + 4 : r}
                    fill={active ? graphInk.accentSoft : colors.fill}
                    stroke={active ? graphInk.accentStrong : colors.stroke}
                    strokeWidth={active ? 3 : 2.25}
                    filter="url(#node-shadow)"
                  />
                  {params.showNodeLabels ? (
                    <>
                      <text
                        y={nameFont * 0.35}
                        textAnchor="middle"
                        fontSize={nameFont}
                        fontWeight={600}
                        fill={graphInk.text}
                        className="pointer-events-none select-none"
                      >
                        {title.length > nameMaxChars
                          ? `${title.slice(0, Math.max(1, nameMaxChars - 1))}…`
                          : title}
                      </text>
                      {r >= 14 ? (
                        <text
                          y={r + typeFont + 4}
                          textAnchor="middle"
                          fontSize={typeFont}
                          fill={graphInk.textSoft}
                          className="pointer-events-none select-none"
                        >
                          {n.label}
                        </text>
                      ) : null}
                    </>
                  ) : null}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Inspector overlay — only when something is selected */}
        {selection ? (
          <aside className="neu-raised absolute bottom-3 left-3 right-3 z-20 max-h-[42%] overflow-y-auto rounded-[16px] p-3 sm:bottom-auto sm:left-auto sm:right-3 sm:top-3 sm:max-h-[min(70%,28rem)] sm:w-64 sm:p-4">
            <div className="mb-2 flex items-start justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">Inspector</h3>
              <button
                type="button"
                className="neu-raised-sm flex h-8 w-8 items-center justify-center rounded-full text-[var(--neu-muted)] hover:text-[var(--neu-text)]"
                aria-label="Close inspector"
                onClick={() => setSelection(null)}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {selection.kind === "node" ? (
              <PropsTable
                title={`Node · ${selection.node.label}`}
                rows={inspectorRows}
              />
            ) : (
              <PropsTable
                title={`Relation · ${selection.edge.type}`}
                rows={inspectorRows}
              />
            )}
          </aside>
        ) : null}

        <p className="pointer-events-none absolute bottom-2 left-0 right-0 px-3 text-center text-[11px] text-[var(--neu-muted)] sm:bottom-2.5">
          {activeLayout?.label}
          {selection ? "" : " · click a node or edge for details"} ·{" "}
          {simNodes.length}/{snapshot.node_count} nodes
        </p>
      </div>
    </div>
  );
}
