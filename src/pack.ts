import type { Size } from '@squeezekit/core/textures'

/** Where a box is. */
export interface Place {
  page: number
  x: number
  y: number
}

export interface Packed {
  /** In the order of the boxes. */
  places: Place[]
  pages: Size[]
}

interface Rect extends Size {
  x: number
  y: number
}

/** How good a free area is for a box. The smallest numbers win, and the second one decides a draw. */
type Rule = (free: Rect, box: Size) => [number, number]

const RULES: Rule[] = [
  // As far up as possible.
  (free, box) => [free.y + box.height, free.x],
  // Where the box leaves the smallest gap next to it.
  (free, box) => {
    const [a, b] = [free.width - box.width, free.height - box.height]
    return [Math.min(a, b), Math.max(a, b)]
  },
]

type Order = (a: Size, b: Size) => number

/** Large boxes come first, because small ones still fit into the gaps later. */
const ORDERS: Order[] = [
  (a, b) => b.height - a.height || b.width - a.width,
  (a, b) =>
    Math.max(b.width, b.height) - Math.max(a.width, a.height) || b.width * b.height - a.width * a.height,
  (a, b) => b.width * b.height - a.width * a.height || b.height - a.height,
]

/** Shapes of a page, from high to wide. 1 is a square. */
const SHAPES = [1, 0.5, 0.6, 0.7, 0.8, 0.9, 1.15, 1.3, 1.5, 1.75, 2]

/** With more boxes, a page has few gaps anyway, and each try takes longer. */
const MANY = 1000

const areaOf = ({ width, height }: Size): number => width * height

/**
 * Puts boxes into one page. It remembers all free areas, also those that overlap each other, so
 * that no gap gets lost. Returns the places by the index of the box.
 */
function fill(page: Size, boxes: readonly Size[], order: readonly number[], rule: Rule, all: boolean) {
  let free: Rect[] = [{ x: 0, y: 0, ...page }]
  const found = new Map<number, Rect>()
  for (const index of order) {
    const box = boxes[index]!
    let best: Rect | undefined
    let score: [number, number] = [Infinity, Infinity]
    for (const area of free) {
      if (area.width < box.width || area.height < box.height) continue
      const [first, second] = rule(area, box)
      if (first > score[0] || (first === score[0] && second >= score[1])) continue
      best = area
      score = [first, second]
    }
    if (!best) {
      if (all) return undefined
      continue
    }
    const place = { x: best.x, y: best.y, width: box.width, height: box.height }
    found.set(index, place)
    free = without(free, place)
  }
  return found
}

const contains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height

/** The free areas that are left when a box takes a place. */
function without(free: Rect[], taken: Rect): Rect[] {
  const right = taken.x + taken.width
  const bottom = taken.y + taken.height
  const same: Rect[] = []
  const parts: Rect[] = []
  for (const area of free) {
    const areaRight = area.x + area.width
    const areaBottom = area.y + area.height
    if (area.x >= right || areaRight <= taken.x || area.y >= bottom || areaBottom <= taken.y) {
      same.push(area)
      continue
    }
    if (area.x < taken.x) parts.push({ ...area, width: taken.x - area.x })
    if (areaRight > right) parts.push({ ...area, x: right, width: areaRight - right })
    if (area.y < taken.y) parts.push({ ...area, height: taken.y - area.y })
    if (areaBottom > bottom) parts.push({ ...area, y: bottom, height: areaBottom - bottom })
  }
  // Only the new parts can be inside of another area.
  const kept = parts.filter(
    (part, i) =>
      !same.some((area) => contains(area, part)) &&
      !parts.some((other, j) => i !== j && contains(other, part) && (j < i || !contains(part, other))),
  )
  return [...same, ...kept]
}

const boundsOf = (places: Iterable<Rect>): Size => {
  let [width, height] = [0, 0]
  for (const place of places) {
    width = Math.max(width, place.x + place.width)
    height = Math.max(height, place.y + place.height)
  }
  return { width, height }
}

/**
 * Puts boxes on pages that are as small as possible. All sides have to be a multiple of `step`,
 * and no box may be larger than `limit`. The same boxes always give the same pages.
 */
export function pack(boxes: readonly Size[], limit: number, step: number): Packed {
  const places: Place[] = Array.from({ length: boxes.length })
  const pages: Size[] = []
  const sorted = (order: Order, list: number[]): number[] =>
    list.toSorted((a, b) => order(boxes[a]!, boxes[b]!) || a - b)
  let rest = boxes.map((_, index) => index)

  /** The smallest page that has space for all boxes that are left. */
  const fit = (): Map<number, Rect> | undefined => {
    const total = rest.reduce((sum, index) => sum + areaOf(boxes[index]!), 0)
    if (total > limit * limit) return undefined
    const widest = Math.max(...rest.map((index) => boxes[index]!.width))
    const widths = new Set(
      SHAPES.map((shape) => {
        const width = Math.ceil((Math.sqrt(total * 1.04) * Math.sqrt(shape)) / step) * step
        return Math.min(limit, Math.max(widest, width))
      }),
    )
    // Boxes of the same size often fit exactly next to each other.
    const orders = rest.length > MANY ? ORDERS.slice(0, 1) : ORDERS
    let best: Map<number, Rect> | undefined
    let area = Infinity
    for (const order of orders.map((one) => sorted(one, rest))) {
      for (const width of widths) {
        for (const rule of rest.length > MANY ? RULES.slice(0, 1) : RULES) {
          // Each try has to be better than the best one.
          for (;;) {
            const height = Math.min(limit, Math.floor((area - 1) / width / step) * step)
            if (height * width < total) break
            const found = fill({ width, height }, boxes, order, rule, true)
            if (!found) break
            best = found
            area = areaOf(boundsOf(found.values()))
          }
        }
      }
    }
    return best
  }

  while (rest.length > 0) {
    const found =
      fit() ?? fill({ width: limit, height: limit }, boxes, sorted(ORDERS[1]!, rest), RULES[1]!, false)!
    for (const [index, { x, y }] of found) places[index] = { page: pages.length, x, y }
    pages.push(boundsOf(found.values()))
    rest = rest.filter((index) => !found.has(index))
  }
  return { places, pages }
}
