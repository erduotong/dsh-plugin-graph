// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { graphView } from '../src/client/ForceGraph.tsx'

describe('graph view', () => {
  const size = { w: 320, h: 480 }
  const nodes = [{ x: -250, y: 40, r: 10 }, { x: 720, y: 660, r: 12 }]

  it('centers the selected node at a readable zoom without moving it', () => {
    const [node] = nodes
    const view = graphView(nodes, size, node)
    expect(view.k).toBeGreaterThan(1)
    expect(view.x + view.k * node.x).toBeCloseTo(size.w / 2)
    expect(view.y + view.k * node.y).toBeCloseTo(size.h / 2)
    expect(node).toEqual({ x: -250, y: 40, r: 10 })
  })

  it('fits outlying nodes on reset and leaves an already visible graph at its original scale', () => {
    const view = graphView(nodes, size)
    for (const node of nodes) {
      expect(view.x + view.k * (node.x - node.r)).toBeGreaterThanOrEqual(0)
      expect(view.x + view.k * (node.x + node.r)).toBeLessThanOrEqual(size.w)
      expect(view.y + view.k * (node.y - node.r)).toBeGreaterThanOrEqual(0)
      expect(view.y + view.k * (node.y + node.r)).toBeLessThanOrEqual(size.h)
    }
    expect(graphView([{ x: 80, y: 80, r: 8 }], size)).toEqual({ x: 0, y: 0, k: 1 })
    expect(graphView([], { w: 0, h: 0 })).toEqual({ x: 0, y: 0, k: 1 })
  })
})
