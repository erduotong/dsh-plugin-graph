/**
 * Self-contained force-directed graph renderer (SVG). No external layout
 * library: the physics is a compact Fruchterman-Reingold-style loop — pair
 * repulsion, edge springs, weak centering, velocity damping with alpha decay —
 * kept entirely in this file. Interactions: drag nodes (reheats the
 * simulation), drag the canvas to pan, wheel to zoom around the cursor, and
 * hover highlighting or a persistent one-hop selection.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import css from './ForceGraph.module.css'

/** One input node: identity plus the visual facts the renderer needs. */
export interface ForceGraphNode {
  /** Full package name or slot key. */
  id: string
  /** Node family, drives shape and color. */
  kind: 'plugin' | 'slot'
  /** Short display label (package tail). */
  label: string
  /** Incident edge count, drives node radius. */
  degree: number
  /** Plugin nodes: packages this plugin injects. */
  dependencies?: string[]
  /** Plugin nodes: packages injecting this one. */
  dependents?: string[]
  /** Slot nodes: the plugin that declared the slot (absent for built-in 'root'). */
  declaredBy?: string
  /** Slot nodes: plugins registered into this slot. */
  registrants?: string[]
}

/** One input edge: endpoint ids plus the family that drives its color. */
export interface ForceGraphEdge {
  source: string
  target: string
  kind: 'inject' | 'declares' | 'registers'
}

/** Mutable simulation node: input facts plus position/velocity state. */
interface SimNode extends ForceGraphNode {
  x: number
  y: number
  vx: number
  vy: number
  /** Visual radius in world units. */
  r: number
}

/** Simulation edge: node indices plus the input edge kind. */
interface SimEdge {
  source: number
  target: number
  kind: ForceGraphEdge['kind']
}

/** Props for the force-graph canvas. */
export interface ForceGraphProps {
  nodes: ForceGraphNode[]
  edges: ForceGraphEdge[]
  /** Canvas height in px (or a CSS length like '100%'); width fills the section. */
  height?: number | string
  /** When set, renders the expand button in the top-right corner. */
  onExpand?: () => void
  /** Accessible label for the expand button. */
  expandLabel?: string
  /** A new request recenters even if the user revisits the same node after panning. */
  focus?: { id: string | null }
  onSelect?: (id: string) => void
  /** Renders a hover info box next to a node; returns null to show nothing. */
  renderInfo?: (node: ForceGraphNode) => ReactNode
}

const REPULSION = 6500
const SPRING = 0.008
const REST_LENGTH = 190
const CENTER = 0.008
const DAMPING = 0.78
const MAX_SPEED = 12
const ALPHA_DECAY = 0.975
const MIN_ALPHA = 0.04
const SUBSTEPS = 1
const MIN_ZOOM = 0.25
const MAX_ZOOM = 3
const FOCUS_ZOOM = 1.6

/** Edge-kind → CSS module class (flat CSS-modules exports, so a lookup map). */
const EDGE_CLASS: Record<ForceGraphEdge['kind'], string> = {
  inject: 'edgeInject',
  declares: 'edgeDeclares',
  registers: 'edgeRegisters',
}

/** Node radius by incident degree, clamped. */
function radiusOf(degree: number): number {
  return 4 + Math.min(8, degree * 1.2)
}

/** One physics step: repulsion, springs, centering, damping, integration. */
function tickSim(sim: SimNode[], edges: SimEdge[], alpha: number, w: number, h: number, pinned = -1): void {
  const n = sim.length
  const isPinned = (i: number): boolean => i === pinned
  for (let i = 0; i < n; i++) {
    const a = sim[i]
    for (let j = i + 1; j < n; j++) {
      const b = sim[j]
      let dx = a.x - b.x
      let dy = a.y - b.y
      let d2 = dx * dx + dy * dy
      if (d2 < 0.01) {
        dx = (Math.random() - 0.5) * 0.5
        dy = (Math.random() - 0.5) * 0.5
        d2 = dx * dx + dy * dy
      }
      const d = Math.sqrt(d2)
      const f = (REPULSION * alpha) / d2
      const fx = (dx / d) * f
      const fy = (dy / d) * f
      if (!isPinned(i)) {
        a.vx += fx
        a.vy += fy
      }
      if (!isPinned(j)) {
        b.vx -= fx
        b.vy -= fy
      }
    }
  }

  for (const edge of edges) {
    const a = sim[edge.source]
    const b = sim[edge.target]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.max(1, Math.sqrt(dx * dx + dy * dy))
    const f = (d - REST_LENGTH) * SPRING * alpha
    const fx = (dx / d) * f
    const fy = (dy / d) * f
    if (!isPinned(edge.source)) {
      a.vx += fx
      a.vy += fy
    }
    if (!isPinned(edge.target)) {
      b.vx -= fx
      b.vy -= fy
    }
  }

  for (let i = 0; i < n; i++) {
    if (isPinned(i)) continue
    const a = sim[i]
    a.vx += (w / 2 - a.x) * CENTER * alpha
    a.vy += (h / 2 - a.y) * CENTER * alpha
    a.vx *= DAMPING
    a.vy *= DAMPING
    const speed = Math.hypot(a.vx, a.vy)
    if (speed > MAX_SPEED) {
      a.vx = (a.vx / speed) * MAX_SPEED
      a.vy = (a.vy / speed) * MAX_SPEED
    }
    a.x += a.vx
    a.y += a.vy
  }
}

/** Clamp a zoom factor into the allowed range. */
function clampZoom(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))
}

/** Keep the original scale when possible, but include nodes that drifted off canvas. */
export function graphView(
  nodes: Pick<SimNode, 'x' | 'y' | 'r'>[],
  { w, h }: { w: number; h: number },
  selected?: Pick<SimNode, 'x' | 'y'>,
): { x: number; y: number; k: number } {
  if (!w || !h) return { x: 0, y: 0, k: 1 }
  const center = (x: number, y: number, k: number) => ({ x: w / 2 - x * k, y: h / 2 - y * k, k })
  if (selected) return center(selected.x, selected.y, FOCUS_ZOOM)
  let left = 0, top = 0, right = w, bottom = h
  for (const node of nodes) {
    const pad = node.r + 16
    left = Math.min(left, node.x - pad)
    right = Math.max(right, node.x + pad)
    top = Math.min(top, node.y - pad)
    bottom = Math.max(bottom, node.y + pad)
  }
  return center((left + right) / 2, (top + bottom) / 2, Math.min(w / (right - left), h / (bottom - top)))
}

/** Render the force-directed graph canvas. */
export function ForceGraph({ nodes, edges, height = 520, onExpand, expandLabel = 'Expand', focus, onSelect, renderInfo }: ForceGraphProps): ReactNode {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const sizeRef = useRef(size)
  sizeRef.current = size

  // Follow the moving target until the user drags or zooms. Searching never
  // restarts the simulation or changes a node's world coordinates.
  const simRef = useRef<SimNode[]>([])
  const selected = focus?.id == null ? undefined : simRef.current.find(node => node.id === focus.id)
  const [manualView, setView] = useState<ReturnType<typeof graphView> | null>(null)
  const view = manualView ?? graphView(simRef.current, size, selected)
  const viewRef = useRef(view)
  viewRef.current = view

  const edgeRef = useRef<SimEdge[]>([])
  const alphaRef = useRef(1)
  const rafRef = useRef(0)
  const runningRef = useRef(false)
  const dragRef = useRef<{ index: number; mode: 'node' | 'pan'; moved: boolean; startX: number; startY: number; viewX: number; viewY: number } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [, setFrame] = useState(0)

  useLayoutEffect(() => {
    setView(null)
    setHover(null)
  }, [focus])

  /** Start (or resume) the rAF simulation loop until alpha decays. */
  const startSim = useCallback((): void => {
    if (runningRef.current) return
    runningRef.current = true
    const loop = (): void => {
      const alpha = alphaRef.current
      if (alpha < MIN_ALPHA || simRef.current.length === 0) {
        runningRef.current = false
        return
      }
      const { w, h } = sizeRef.current
      // A node being dragged is pinned: it keeps its pointer position while
      // every other node still feels its repulsion and springs.
      const pinned = dragRef.current !== null && dragRef.current.mode === 'node' ? dragRef.current.index : -1
      for (let i = 0; i < SUBSTEPS; i++) tickSim(simRef.current, edgeRef.current, alpha, w, h, pinned)
      alphaRef.current = alpha * ALPHA_DECAY
      setFrame(frame => frame + 1)
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
  }, [])

  /** Track the canvas size so the viewBox tracks the rendered box. */
  useEffect(() => {
    const el = wrapRef.current
    if (el === null) return
    const measure = (): void => {
      const rect = el.getBoundingClientRect()
      setSize(prev =>
        prev.w === rect.width && prev.h === rect.height ? prev : { w: Math.max(1, rect.width), h: Math.max(1, rect.height) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /** Rebuild the simulation whenever the graph or the canvas size changes. */
  useEffect(() => {
    if (size.w === 0 || size.h === 0) return
    const index = new Map(nodes.map((node, i) => [node.id, i]))
    const sim: SimNode[] = nodes.map((node, i) => {
      const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2
      const radius = Math.min(size.w, size.h) * 0.35
      return {
        ...node,
        x: size.w / 2 + Math.cos(angle) * radius,
        y: size.h / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        r: radiusOf(node.degree),
      }
    })
    const simEdges: SimEdge[] = []
    for (const edge of edges) {
      const source = index.get(edge.source)
      const target = index.get(edge.target)
      if (source === undefined || target === undefined) continue
      simEdges.push({ source, target, kind: edge.kind })
    }
    simRef.current = sim
    edgeRef.current = simEdges
    alphaRef.current = 1
    setView(null)
    dragRef.current = null
    setHover(null)
    startSim()
  }, [nodes, edges, size.w, size.h, startSim])

  useEffect(() => () => {
    cancelAnimationFrame(rafRef.current)
    runningRef.current = false
  }, [])

  /** Pointer → world coordinates (undo pan/zoom), plus raw screen coords. */
  const toWorld = useCallback((event: PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect()
    const { w, h } = sizeRef.current
    if (rect === undefined || w === 0 || h === 0) return { x: 0, y: 0, sx: 0, sy: 0 }
    const sx = (event.clientX - rect.left) * (w / rect.width)
    const sy = (event.clientY - rect.top) * (h / rect.height)
    const v = viewRef.current
    return { x: (sx - v.x) / v.k, y: (sy - v.y) / v.k, sx, sy }
  }, [])

  const handlePointerDown = (event: PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0) return
    const { x, y, sx, sy } = toWorld(event)
    const v = viewRef.current
    const margin = Math.max(10, 14 / v.k)
    const sim = simRef.current
    let hit = -1
    let nearest = Infinity
    for (let i = sim.length - 1; i >= 0; i--) {
      const node = sim[i]
      const dx = node.x - x
      const dy = node.y - y
      const distance = dx * dx + dy * dy
      if (distance < nearest && distance <= (node.r + margin) ** 2) {
        hit = i
        nearest = distance
      }
    }
    dragRef.current = { index: hit, mode: hit >= 0 ? 'node' : 'pan', moved: false, startX: sx, startY: sy, viewX: v.x, viewY: v.y }
    event.currentTarget.setPointerCapture(event.pointerId)
    setHover(null)
  }

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current
    if (drag === null) return
    const { x, y, sx, sy } = toWorld(event)
    if (!drag.moved) {
      if (Math.hypot(sx - drag.startX, sy - drag.startY) < 4) return
      drag.moved = true
      setView(viewRef.current)
    }
    if (drag.mode === 'node') {
      const node = simRef.current[drag.index]
      if (node !== undefined) {
        node.x = x
        node.y = y
        node.vx = 0
        node.vy = 0
        alphaRef.current = Math.max(alphaRef.current, 0.65)
        startSim()
        setFrame(frame => frame + 1)
      }
    } else {
      setView({ x: drag.viewX + (sx - drag.startX), y: drag.viewY + (sy - drag.startY), k: viewRef.current.k })
    }
  }

  const handlePointerUp = (event: PointerEvent<SVGSVGElement>): void => {
    const drag = dragRef.current
    dragRef.current = null
    if (event.type === 'pointerup' && drag?.mode === 'node' && !drag.moved) {
      const node = simRef.current[drag.index]
      if (node !== undefined) onSelect?.(node.id)
    }
  }

  /** Non-passive wheel zoom around the cursor (React's onWheel is passive). */
  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) return
    const onWheel = (event: globalThis.WheelEvent): void => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const { w, h } = sizeRef.current
      if (w === 0 || h === 0) return
      const sx = (event.clientX - rect.left) * (w / rect.width)
      const sy = (event.clientY - rect.top) * (h / rect.height)
      const v = viewRef.current
      const k = clampZoom(v.k * Math.exp(-event.deltaY * 0.0015))
      setView({ k, x: sx - (sx - v.x) * (k / v.k), y: sy - (sy - v.y) * (k / v.k) })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  /** Adjacency map for hover highlighting (id → neighbor ids). */
  const adjacency = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const edge of edges) {
      let from = map.get(edge.source)
      if (from === undefined) map.set(edge.source, from = new Set())
      from.add(edge.target)
      let to = map.get(edge.target)
      if (to === undefined) map.set(edge.target, to = new Set())
      to.add(edge.source)
    }
    return map
  }, [edges])

  const activeId = selected?.id ?? hover
  const neighbors = activeId === null ? undefined : adjacency.get(activeId)
  const isRelated = (id: string): boolean => activeId === null || id === activeId || neighbors?.has(id) === true

  if (nodes.length === 0) return <p className={css.empty}>—</p>

  const sim = simRef.current
  const v = viewRef.current
  const showLabels = v.k >= 0.55

  // Screen position of the hovered node (viewBox maps 1:1 to the container),
  // used to anchor the info box next to it.
  const hoveredSim = selected ?? (hover === null ? undefined : sim.find(node => node.id === hover))
  const hoverScreen = hoveredSim === undefined ? null : {
    x: v.x + hoveredSim.x * v.k,
    y: v.y + hoveredSim.y * v.k,
  }
  const infoRight = hoverScreen !== null && hoverScreen.x > size.w / 2

  return (
    <div ref={wrapRef} className={css.canvas} style={{ height }}>
      <svg
        ref={svgRef}
        tabIndex={-1}
        className={css.svg}
        viewBox={`0 0 ${size.w} ${size.h}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label="plugin relationship graph"
      >
        <g transform={`translate(${v.x} ${v.y}) scale(${v.k})`}>
          {edgeRef.current.map((edge, i) => {
            const a = sim[edge.source]
            const b = sim[edge.target]
            if (a === undefined || b === undefined) return null
            const active = a.id === activeId || b.id === activeId
            const dimmed = selected ? !active : !isRelated(a.id) && !isRelated(b.id)
            return (
              <line
                key={i}
                className={css[EDGE_CLASS[edge.kind]]}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                strokeWidth={active ? 2 : 1.1}
                opacity={dimmed ? 0.06 : active ? 0.95 : 0.5}
              />
            )
          })}
          {sim.map(node => {
            const dimmed = !isRelated(node.id)
            const active = activeId === node.id
            const shape = node.kind === 'slot' ? (
              <rect
                x={-node.r}
                y={-node.r}
                width={node.r * 2}
                height={node.r * 2}
                transform={`rotate(45)`}
                className={css.nodeSlot}
              />
            ) : (
              <circle r={node.r} className={css.nodePlugin} />
            )
            return (
              <g
                key={node.id}
                transform={`translate(${node.x} ${node.y})`}
                opacity={dimmed ? 0.15 : 1}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(current => current === node.id ? null : current)}
              >
                <title>{node.id}</title>
                {node === selected && <circle className={css.focusRing} r={node.r + 4} />}
                {shape}
                {(showLabels || active) && (
                  <text className={css.label} y={node.r + 11} textAnchor="middle">{node.label}</text>
                )}
              </g>
            )
          })}
        </g>
      </svg>
      {onExpand !== undefined && (
        <button
          type="button"
          className={css.expand}
          aria-label={expandLabel}
          title={expandLabel}
          onClick={onExpand}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 15 6 6" />
            <path d="m15 9 6-6" />
            <path d="M21 16v5h-5" />
            <path d="M21 8V3h-5" />
            <path d="M3 16v5h5" />
            <path d="m3 21 6-6" />
            <path d="M3 8V3h5" />
            <path d="M9 9 3 3" />
          </svg>
        </button>
      )}

      {hoverScreen !== null && renderInfo !== undefined && hoveredSim !== undefined && (
        <div
          className={css.infoBox}
          style={selected ? { left: 10, bottom: 10, transform: 'none' } : {
            left: infoRight ? undefined : hoverScreen.x + 14,
            right: infoRight ? size.w - hoverScreen.x + 14 : undefined,
            top: hoverScreen.y,
          }}
        >
          {renderInfo(hoveredSim)}
        </div>
      )}
    </div>
  )
}
