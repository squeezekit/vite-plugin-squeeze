/**
 * Draws a letter as a distance field with three channels. Each pixel says how far away the outline is,
 * so a shader can draw it sharp at any size. One channel alone would make corners round. With three,
 * the two lines of a corner are in different channels, and the shader takes the middle value.
 *
 * The idea is from the thesis of Viktor Chlumský, "Shape Decomposition for Multi-channel Distance
 * Fields" (2015). This is our own code for it.
 */

/** One step of an outline: `M`, `L`, `Q`, `C` or `Z`, with points in pixels. */
export interface Step {
  type: string
  values: readonly number[]
}

/** The three channels of a letter. */
export interface Field {
  width: number
  height: number
  /** Where the letter starts, seen from the first pixel. */
  left: number
  top: number
  /** Red, green and blue. */
  data: Uint8Array
}

export interface DrawnField extends Field {
  /** Pixels where the channels did not fit together, so all three have the plain distance. */
  repaired: number
  /** How much of the outline is missing, from 0 to 1. Lines can be too thin for the size of the letter. */
  lost: number
}

/** How far a line may be away from its curve, in pixels. */
const TOLERANCE = 0.005

/** Points are on a fine grid, so that two of them are either the same or not. */
const GRID = 2 ** 16

/** Points that are closer than this say nothing about the direction of an outline. */
const CLOSE = 0.01

/** A turn of about 17 degrees or more is a corner. Lines that replace a curve turn less. */
const CORNER = 0.3

/** How many points between two pixels are checked, in each direction. */
const CHECKS = 8

const RED = 1
const GREEN = 2
const BLUE = 4
const PAIRS = [RED | GREEN, GREEN | BLUE, RED | BLUE] as const
const ALL = RED | GREEN | BLUE

type Points = number[]

const snap = (value: number): number => Math.round(value * GRID) / GRID

/** Replaces curves with short lines. Each contour is a list of `x, y`, and its last point is not repeated. */
export function flatten(steps: readonly Step[]): Points[] {
  const contours: Points[] = []
  let points: Points = []
  let [x, y] = [0, 0]
  const add = (toX: number, toY: number): void => {
    const last = points.length
    const [nextX, nextY] = [snap(toX), snap(toY)]
    if (points[last - 2] !== nextX || points[last - 1] !== nextY) points.push(nextX, nextY)
    x = toX
    y = toY
  }
  const close = (): void => {
    const last = points.length
    if (last > 2 && points[0] === points[last - 2] && points[1] === points[last - 1]) points.length -= 2
    if (points.length >= 6) contours.push(points)
    points = []
  }
  for (const { type, values } of steps) {
    const [ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0] = values
    const [startX, startY] = [x, y]
    if (type === 'M') {
      close()
      add(ax, ay)
    } else if (type === 'L') add(ax, ay)
    else if (type === 'Q') {
      const bend = Math.hypot(startX - 2 * ax + bx, startY - 2 * ay + by)
      const count = Math.max(1, Math.ceil(Math.sqrt(bend / (4 * TOLERANCE))))
      for (let i = 1; i < count; i++) {
        const t = i / count
        const s = 1 - t
        add(s * s * startX + 2 * s * t * ax + t * t * bx, s * s * startY + 2 * s * t * ay + t * t * by)
      }
      add(bx, by)
    } else if (type === 'C') {
      const bend = Math.max(
        Math.hypot(startX - 2 * ax + bx, startY - 2 * ay + by),
        Math.hypot(ax - 2 * bx + cx, ay - 2 * by + cy),
      )
      const count = Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / TOLERANCE)))
      for (let i = 1; i < count; i++) {
        const t = i / count
        const s = 1 - t
        const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]
        add(p * startX + q * ax + r * bx + u * cx, p * startY + q * ay + r * by + u * cy)
      }
      add(cx, cy)
    } else if (type === 'Z') close()
  }
  close()
  return contours
}

/** A line between two points of the list. The letter is on the side where `side()` is positive. */
interface Line {
  from: number
  to: number
}

/** All lines, cut into parts wherever they meet, so that no two of them cross. */
function cut(contours: readonly Points[]): {
  xs: number[]
  ys: number[]
  lines: (Line & { count: number })[]
} {
  const xs: number[] = []
  const ys: number[] = []
  const ids = new Map<number, number>()
  const idOf = (x: number, y: number): number => {
    const key = (Math.round(x * GRID) + 2 ** 25) * 2 ** 26 + Math.round(y * GRID) + 2 ** 25
    let id = ids.get(key)
    if (id === undefined) {
      id = xs.length
      ids.set(key, id)
      xs.push(snap(x))
      ys.push(snap(y))
    }
    return id
  }
  const parts: (Line & { points: Map<number, number> })[] = contours.flatMap((points) => {
    const list = Array.from({ length: points.length / 2 }, (_, i) => idOf(points[i * 2]!, points[i * 2 + 1]!))
    return list.map((from, i) => ({ from, to: list[(i + 1) % list.length]!, points: new Map() }))
  })
  /** Notes that a line has to be cut at a point, unless it ends there anyway. */
  const cutAt = (line: (typeof parts)[number], id: number): void => {
    if (id === line.from || id === line.to) return
    const [dx, dy] = [xs[line.to]! - xs[line.from]!, ys[line.to]! - ys[line.from]!]
    const place = ((xs[id]! - xs[line.from]!) * dx + (ys[id]! - ys[line.from]!) * dy) / (dx * dx + dy * dy)
    if (place > 0 && place < 1) line.points.set(id, place)
  }
  const [left, right] = [Math.min, Math.max].map((pick) =>
    parts.map(({ from, to }) => pick(xs[from]!, xs[to]!)),
  ) as [number[], number[]]
  const order = parts.map((_, i) => i).toSorted((a, b) => left[a]! - left[b]! || a - b)
  const near = 2 / GRID
  for (const [place, i] of order.entries()) {
    const a = parts[i]!
    const [ax, ay] = [xs[a.from]!, ys[a.from]!]
    const [dx, dy] = [xs[a.to]! - ax, ys[a.to]! - ay]
    const length = Math.hypot(dx, dy)
    if (length === 0) continue
    const [low, high] = [Math.min(ay, ay + dy) - near, Math.max(ay, ay + dy) + near]
    for (let next = place + 1; next < order.length; next++) {
      const j = order[next]!
      if (left[j]! > right[i]! + near) break
      const b = parts[j]!
      const [bx, by, toX, toY] = [xs[b.from]!, ys[b.from]!, xs[b.to]!, ys[b.to]!]
      if (Math.min(by, toY) > high || Math.max(by, toY) < low) continue
      const [ex, ey] = [toX - bx, toY - by]
      const other = Math.hypot(ex, ey)
      if (other === 0) continue
      // How far the ends of one line are away from the other one.
      const [first, second] = [dx * (by - ay) - dy * (bx - ax), dx * (toY - ay) - dy * (toX - ax)].map(
        (value) => value / length,
      ) as [number, number]
      const [third, fourth] = [
        ex * (ay - by) - ey * (ax - bx),
        ex * (ay + dy - by) - ey * (ax + dx - bx),
      ].map((value) => value / other) as [number, number]
      if (Math.abs(first) < near) cutAt(a, b.from)
      if (Math.abs(second) < near) cutAt(a, b.to)
      if (Math.abs(third) < near) cutAt(b, a.from)
      if (Math.abs(fourth) < near) cutAt(b, a.to)
      if ([first, second, third, fourth].some((value) => Math.abs(value) < near)) continue
      if (first > 0 === second > 0 || third > 0 === fourth > 0) continue
      const t = third / (third - fourth)
      const id = idOf(ax + dx * t, ay + dy * t)
      cutAt(a, id)
      cutAt(b, id)
    }
  }
  // Lines that are on top of each other count once, or not at all when they go in opposite directions.
  const lines = new Map<number, Line & { count: number }>()
  for (const { from, to, points } of parts) {
    const ends = [from, ...[...points].toSorted(([, a], [, b]) => a - b).map(([id]) => id), to]
    for (let i = 1; i < ends.length; i++) {
      const [start, end] = [ends[i - 1]!, ends[i]!]
      if (start === end) continue
      const [low, high] = start < end ? [start, end] : [end, start]
      const key = low * 2 ** 26 + high
      const line = lines.get(key) ?? { from: low, to: high, count: 0 }
      line.count += start < end ? 1 : -1
      lines.set(key, line)
    }
  }
  return { xs, ys, lines: [...lines.values()].filter(({ count }) => count !== 0) }
}

/**
 * Finds the outline of what is really visible. The parts of a letter can overlap, above all in variable
 * fonts, and lines inside of the letter would be a mistake in a distance field.
 */
export function outline(contours: readonly Points[]): Points[] | undefined {
  const { xs, ys, lines } = cut(contours)
  const next = new Map<number, number[]>()
  let kept = 0
  for (const line of lines) {
    const { from, to, count } = line
    const [ax, ay, bx, by] = [xs[from]!, ys[from]!, xs[to]!, ys[to]!]
    const [x, y] = [(ax + bx) / 2, (ay + by) / 2]
    // Follows a ray from the middle of the line. It goes down for flat lines, and to the right for others.
    const flat = Math.abs(bx - ax) > Math.abs(by - ay)
    const [here, along] = flat ? [y, x] : [x, y]
    const [across, forward] = flat ? [ys, xs] : [xs, ys]
    let after = 0
    for (const one of lines) {
      if (one === line) continue
      const [start, end] = [forward[one.from]!, forward[one.to]!]
      if (start <= along === end <= along) continue
      const place = (along - start) / (end - start)
      const crossing = across[one.from]! + (across[one.to]! - across[one.from]!) * place
      if (crossing > here) after += end > start ? one.count : -one.count
    }
    const before = after + (forward[to]! > forward[from]! ? count : -count)
    if ((after === 0) === (before === 0)) continue
    // The letter is on the right side of each line, when you look along it and y goes down.
    const insideAfter = after !== 0
    const turned = flat
      ? forward[to]! > forward[from]! !== insideAfter
      : forward[to]! > forward[from]! === insideAfter
    const [start, end] = turned ? [to, from] : [from, to]
    next.set(start, [...(next.get(start) ?? []), end])
    kept++
  }
  const loops: Points[] = []
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const loop: Points = []
      let [previous, current] = [-1, start]
      do {
        loop.push(xs[current]!, ys[current]!)
        const ends = next.get(current)
        if (!ends?.length) return undefined
        let choice = 0
        if (ends.length > 1 && previous >= 0) {
          // Where contours touch, the sharpest turn to the right stays in the same part of the letter.
          const turnTo = (id: number): number => {
            const [ax, ay] = [xs[current]! - xs[previous]!, ys[current]! - ys[previous]!]
            const [bx, by] = [xs[id]! - xs[current]!, ys[id]! - ys[current]!]
            return Math.atan2(ax * by - ay * bx, ax * bx + ay * by)
          }
          for (let i = 1; i < ends.length; i++) if (turnTo(ends[i]!) > turnTo(ends[choice]!)) choice = i
        }
        const [id] = ends.splice(choice, 1)
        kept--
        previous = current
        current = id!
      } while (current !== start)
      loops.push(loop)
    }
  }
  return kept === 0 ? loops : undefined
}

/** A part of an outline between two corners. */
interface Edge {
  points: Points
  /** It has no ends, because the whole contour is round. */
  closed: boolean
}

interface Contour {
  edges: Edge[]
  /** It has a single corner, like a drop. So only its first and its last edge meet at one. */
  isDrop: boolean
}

/** Leaves out points that are too close, and divides a contour at its corners. */
function divide(loop: Points): Contour | undefined {
  const points: Points = []
  for (let i = 0; i < loop.length; i += 2) {
    const last = points.length
    if (last > 0 && Math.hypot(loop[i]! - points[last - 2]!, loop[i + 1]! - points[last - 1]!) < CLOSE)
      continue
    points.push(loop[i]!, loop[i + 1]!)
  }
  while (points.length > 2 && Math.hypot(points[0]! - points.at(-2)!, points[1]! - points.at(-1)!) < CLOSE)
    points.length -= 2
  const count = points.length / 2
  // It is too small to be seen.
  if (count < 3) return undefined
  const at = (i: number): [number, number] => {
    const index = ((i + count) % count) * 2
    return [points[index]!, points[index + 1]!]
  }
  const corners: number[] = []
  for (let i = 0; i < count; i++) {
    const [[px, py], [x, y], [nx, ny]] = [at(i - 1), at(i), at(i + 1)]
    const [ax, ay, bx, by] = [x - px, y - py, nx - x, ny - y]
    if (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) > CORNER) corners.push(i)
  }
  const part = (from: number, to: number): Edge => ({
    points: Array.from({ length: to - from + 1 }, (_, i) => at(from + i)).flat(),
    closed: false,
  })
  if (corners.length === 0) {
    return { edges: [{ points: [...points, points[0]!, points[1]!], closed: true }], isDrop: false }
  }
  if (corners.length > 1) {
    const edges = corners.map((corner, i) => part(corner, corners[i + 1] ?? corners[0]! + count))
    return { edges, isDrop: false }
  }
  // With a single corner, like in a drop, both of its sides are one line. It needs three parts.
  const [corner] = corners as [number]
  let length = 0
  const lengths = Array.from({ length: count + 1 }, (_, i) => {
    const [[ax, ay], [bx, by]] = [at(corner + i - 1), at(corner + i)]
    if (i > 0) length += Math.hypot(bx - ax, by - ay)
    return length
  })
  const places = [1, 2].map((third) => {
    const place = lengths.findIndex((one) => one >= (length * third) / 3)
    return Math.min(count - 3 + third, Math.max(third, place))
  }) as [number, number]
  const edges = [
    part(corner, corner + places[0]),
    part(corner + places[0], corner + places[1]),
    part(corner + places[1], corner + count),
  ]
  return { edges, isDrop: true }
}

/** How many lines are measured together. */
const GROUP = 8

/** How far each pixel is away from one edge. */
interface Distances {
  /** The square of the distance. */
  square: Float64Array
  /** How far it is to the left or right, also after the end of the edge. It is positive in the letter. */
  signed: Float64Array
  /** Decides which edge of a corner is closer, when both end at the same point. */
  beside: Float64Array
}

function measure(
  { points, closed }: Edge,
  width: number,
  height: number,
  left: number,
  top: number,
): Distances {
  const [square, signed, beside] = [0, 1, 2].map(() => new Float64Array(width * height)) as [
    Float64Array,
    Float64Array,
    Float64Array,
  ]
  const count = points.length / 2 - 1
  const lines = new Float64Array(count * 5)
  for (let i = 0; i < count; i++) {
    const [ax, ay, bx, by] = points.slice(i * 2, i * 2 + 4) as [number, number, number, number]
    const length = Math.hypot(bx - ax, by - ay)
    lines.set([ax, ay, (bx - ax) / length, (by - ay) / length, length], i * 5)
  }
  const [endX, endY] = [points[count * 2]!, points[count * 2 + 1]!]
  // Most groups of lines are too far away, so nobody has to look at each of their lines.
  const groups = new Float64Array(Math.ceil(count / GROUP) * 4)
  for (let group = 0; group < groups.length / 4; group++) {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = group * GROUP; i <= Math.min(count, (group + 1) * GROUP); i++) {
      minX = Math.min(minX, points[i * 2]!)
      minY = Math.min(minY, points[i * 2 + 1]!)
      maxX = Math.max(maxX, points[i * 2]!)
      maxY = Math.max(maxY, points[i * 2 + 1]!)
    }
    groups.set([minX, minY, maxX, maxY], group * 4)
  }
  /** The closest group of the pixel before. */
  let start = 0
  for (let row = 0; row < height; row++) {
    const y = top + row + 0.5
    for (let column = 0; column < width; column++) {
      const x = left + column + 0.5
      let [best, line, place] = [Infinity, 0, 0]
      for (let next = -1; next < groups.length / 4; next++) {
        const group = next < 0 ? start : next
        if (next === start) continue
        const box = group * 4
        const dx = Math.max(groups[box]! - x, 0, x - groups[box + 2]!)
        const dy = Math.max(groups[box + 1]! - y, 0, y - groups[box + 3]!)
        // Rounding can make the distance to a line a little smaller than the one to its box.
        if ((dx * dx + dy * dy) * 0.999999 > best) continue
        const last = Math.min(count, (group + 1) * GROUP)
        for (let i = group * GROUP; i < last; i++) {
          const at = i * 5
          const px = x - lines[at]!
          const py = y - lines[at + 1]!
          const along = px * lines[at + 2]! + py * lines[at + 3]!
          let distance: number
          if (along <= 0) distance = px * px + py * py
          else if (along >= lines[at + 4]!) {
            const qx = x - (i + 1 < count ? lines[at + 5]! : endX)
            const qy = y - (i + 1 < count ? lines[at + 6]! : endY)
            distance = qx * qx + qy * qy
          } else {
            const aside = px * lines[at + 3]! - py * lines[at + 2]!
            distance = aside * aside
          }
          // The first of two equal lines counts, whatever the order of the groups is.
          if (distance > best || (distance === best && i > line)) continue
          best = distance
          line = i
          place = along
        }
      }
      start = Math.floor(line / GROUP)
      const at = line * 5
      const [px, py] = [x - lines[at]!, y - lines[at + 1]!]
      const aside = lines[at + 2]! * py - lines[at + 3]! * px
      const pixel = row * width + column
      const distance = Math.sqrt(best)
      const isAfterEnd =
        !closed && ((line === 0 && place <= 0) || (line === count - 1 && place >= lines[at + 4]!))
      square[pixel] = best
      signed[pixel] = isAfterEnd ? aside : aside < 0 ? -distance : distance
      beside[pixel] = distance === 0 ? 1 : Math.abs(aside) / distance
    }
  }
  return { square, signed, beside }
}

/** Whether points are in the letter. The points are between the middles of pixels. */
function rasterize(
  loops: readonly Points[],
  width: number,
  height: number,
  left: number,
  top: number,
): Uint8Array {
  const columns = (width - 1) * CHECKS
  const rows = (height - 1) * CHECKS
  const inside = new Uint8Array(columns * rows)
  for (let row = 0; row < rows; row++) {
    const y = top + 0.5 + (row + 0.5) / CHECKS
    const crossings: number[] = []
    for (const points of loops) {
      let [ax, ay] = [points.at(-2)!, points.at(-1)!]
      for (let i = 0; i < points.length; i += 2) {
        const [bx, by] = [points[i]!, points[i + 1]!]
        if (ay <= y !== by <= y) crossings.push(ax + ((bx - ax) * (y - ay)) / (by - ay))
        ax = bx
        ay = by
      }
    }
    crossings.sort((a, b) => a - b)
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const [start, end] = [crossings[i]!, crossings[i + 1]!].map((x) =>
        Math.min(columns, Math.max(0, Math.ceil((x - left - 0.5) * CHECKS - 0.5))),
      ) as [number, number]
      inside.fill(1, row * columns + start, row * columns + end)
    }
  }
  return inside
}

const OUTSIDE = 0
const INSIDE = 1
const BOTH = 2

/** Whether the outline goes through the square between a pixel and the next ones. */
function kindsOf(inside: Uint8Array, width: number, height: number): Uint8Array {
  const kinds = new Uint8Array(width * height)
  for (let y = 0; y + 1 < height; y++) {
    for (let x = 0; x + 1 < width; x++) {
      let count = 0
      for (let row = 0; row < CHECKS; row++) {
        const first = ((y * CHECKS + row) * (width - 1) + x) * CHECKS
        for (let column = 0; column < CHECKS; column++) count += inside[first + column]!
      }
      kinds[y * width + x] = count === 0 ? OUTSIDE : count === CHECKS * CHECKS ? INSIDE : BOTH
    }
  }
  return kinds
}

/** Colors for the edges of a contour. Two that meet at a corner have one channel in common. */
function colorsFor({ edges, isDrop }: Contour, variant: number): number[] {
  const first = variant % 3
  const count = edges.length
  if (count === 1) return [ALL]
  if (isDrop) return [PAIRS[first]!, ALL, PAIRS[(first + 1) % 3]!]
  const colors = [first]
  let steps = Math.floor(variant / 3)
  for (let i = 1; i < count; i++) {
    // Two steps are the same as one step back.
    let color = (colors[i - 1]! + 1 + (i % 2 === 1 ? steps & 1 : 1 - (steps & 1))) % 3
    steps >>= 1
    if (i === count - 1 && color === first) color = 3 - first - colors[i - 1]!
    colors.push(color)
  }
  return colors.map((color) => PAIRS[color]!)
}

/** How many ways to color a contour are tried. */
const VARIANTS = 12

/** Where three channels show something else than the letter. */
interface Check {
  /** How far all points on the wrong side are away from the right one. Next to corners, a few always are. */
  wrong: number
  /** The pixels around points that are so wrong that players could see them. */
  broken: Set<number>
}

interface Result extends Check {
  data: Uint8Array
  repaired: number
}

/** The size of the picture of a letter. */
export type Place = Pick<Field, 'width' | 'height' | 'left' | 'top'>

function placeFor(contours: readonly Points[], range: number, square: boolean): Place {
  const all = contours.flat()
  const [xs, ys] = [0, 1].map((axis) => all.filter((_, i) => i % 2 === axis)) as [number[], number[]]
  const bounds = [xs, ys].map((list) => [
    list.reduce((low, value) => Math.min(low, value)),
    list.reduce((high, value) => Math.max(high, value)),
  ]) as [[number, number], [number, number]]
  // The values reach zero before the picture ends.
  const [left, top] = bounds.map(([low]) => Math.floor(low - range / 2)) as [number, number]
  const width = Math.ceil(bounds[0][1] + range / 2) - left
  const height = Math.ceil(bounds[1][1] + range / 2) - top
  if (!square) return { width, height, left, top }
  const side = Math.max(width, height)
  return {
    width: side,
    height: side,
    left: left - Math.floor((side - width) / 2),
    top: top - Math.floor((side - height) / 2),
  }
}

/** How much space a letter needs. This is much faster than drawing it. */
export function measureField(steps: readonly Step[], range: number, square = false): Place | undefined {
  const contours = flatten(steps)
  return contours.length > 0 ? placeFor(contours, range, square) : undefined
}

/** The distance field of a letter. `range` is the distance from the darkest to the brightest value. */
export function drawField(steps: readonly Step[], range: number, square = false): DrawnField | undefined {
  const drawn = flatten(steps)
  const loops = outline(drawn) ?? drawn
  const contours = loops.map(divide).filter((contour) => contour !== undefined)
  if (contours.length === 0) return undefined
  const { width, height, left, top } = placeFor(drawn, range, square)
  const pixels = width * height
  const flat = contours.flatMap(({ edges }) => edges.map((edge) => measure(edge, width, height, left, top)))

  /** The real distance to the outline. */
  const plain = new Float64Array(pixels)
  for (let pixel = 0; pixel < pixels; pixel++) {
    let best = flat[0]!
    for (const one of flat) {
      const difference = one.square[pixel]! - best.square[pixel]!
      if (difference < 0 || (difference === 0 && one.beside[pixel]! > best.beside[pixel]!)) best = one
    }
    plain[pixel] = Math.sqrt(best.square[pixel]!) * (best.signed[pixel]! < 0 ? -1 : 1)
  }
  const byteOf = (distance: number): number =>
    Math.round(255 * Math.min(1, Math.max(0, distance / range + 0.5)))
  const inside = rasterize(loops, width, height, left, top)
  const kinds = kindsOf(inside, width, height)
  const [starts, slopes] = [new Float64Array(3), new Float64Array(3)]

  const draw = (colors: readonly number[][]): Uint8Array => {
    const data = new Uint8Array(pixels * 3)
    const list = colors.flat()
    for (const [channel, bit] of [RED, GREEN, BLUE].entries()) {
      const own = flat.filter((_, i) => list[i]! & bit)
      for (let pixel = 0; pixel < pixels; pixel++) {
        let best = own[0]!
        for (let i = 1; i < own.length; i++) {
          const one = own[i]!
          const difference = one.square[pixel]! - best.square[pixel]!
          if (difference < 0 || (difference === 0 && one.beside[pixel]! > best.beside[pixel]!)) best = one
        }
        data[pixel * 3 + channel] = byteOf(best.signed[pixel]!)
      }
    }
    return data
  }

  const check = (data: Uint8Array): Check => {
    let wrong = 0
    const broken = new Set<number>()
    for (let y = 0; y + 1 < height; y++) {
      for (let x = 0; x + 1 < width; x++) {
        const pixel = y * width + x
        const [a, b, c, d] = [pixel, pixel + 1, pixel + width, pixel + width + 1] as const
        let above = 0
        for (let i = 0; i < 6; i++) {
          if (data[a * 3 + i]! > 127) above++
          if (data[c * 3 + i]! > 127) above++
        }
        const kind = kinds[pixel]
        // Between these pixels, all channels and the letter are on the same side.
        if ((above === 0 && kind === OUTSIDE) || (above === 12 && kind === INSIDE)) continue
        let isBroken = false
        for (let row = 0; row < CHECKS; row++) {
          const v = (row + 0.5) / CHECKS
          for (let channel = 0; channel < 3; channel++) {
            const upper = data[a * 3 + channel]! * (1 - v) + data[c * 3 + channel]! * v
            starts[channel] = upper
            slopes[channel] = data[b * 3 + channel]! * (1 - v) + data[d * 3 + channel]! * v - upper
          }
          const first = ((y * CHECKS + row) * (width - 1) + x) * CHECKS
          for (let column = 0; column < CHECKS; column++) {
            const u = (column + 0.5) / CHECKS
            const red = starts[0]! + slopes[0]! * u
            const green = starts[1]! + slopes[1]! * u
            const blue = starts[2]! + slopes[2]! * u
            const middle = Math.max(Math.min(red, green), Math.min(Math.max(red, green), blue))
            if (middle > 127.5 === (inside[first + column] === 1)) continue
            // How far the line is in the wrong place. Next to corners, it can never be exact.
            const shift = (Math.abs(middle - 127.5) / 255) * range
            wrong += shift
            if (shift <= 0.1 || isBroken) continue
            const upper = plain[a]! * (1 - u) + plain[b]! * u
            const lower = plain[c]! * (1 - u) + plain[d]! * u
            isBroken = Math.abs(upper * (1 - v) + lower * v) > 0.2
          }
        }
        if (isBroken) broken.add(a).add(b).add(c).add(d)
      }
    }
    return { wrong, broken }
  }

  /** Uses the plain distance where the channels are wrong, unless this makes it worse, as in thin lines. */
  const repair = (colors: readonly number[][]): Result => {
    let data = draw(colors)
    let best: Result = { ...check(data), data, repaired: 0 }
    const repaired = new Set<number>()
    for (let last: Check = best, round = 0; round < 4 && last.broken.size > 0; round++) {
      data = data.slice()
      for (const pixel of last.broken) {
        data.fill(byteOf(plain[pixel]!), pixel * 3, pixel * 3 + 3)
        repaired.add(pixel)
      }
      last = check(data)
      if (last.wrong < best.wrong) best = { ...last, data, repaired: repaired.size }
    }
    return best
  }

  const color = (variant: number, i: number): number[] => colorsFor(contours[i]!, variant)
  let colors = contours.map((_, i) => color(i, i))
  let best = repair(colors)
  // Some letters have thin or crowded parts. Other colors can fit better there.
  for (let i = 0; i < contours.length && best.repaired + best.broken.size > 0; i++) {
    if (contours[i]!.edges.length === 1) continue
    for (let variant = 0; variant < VARIANTS; variant++) {
      const others = colors.with(i, color(variant, i))
      const result = repair(others)
      if (result.wrong >= best.wrong) continue
      colors = others
      best = result
    }
  }
  const field: Field = { width, height, left, top, data: best.data }
  return { ...field, repaired: best.repaired, lost: lostIn(field, loops, range) }
}

/** How much of an outline is in another place than it should be. */
function lostIn({ width, left, top, data }: Field, loops: readonly Points[], range: number): number {
  let [all, lost] = [0, 0]
  for (const points of loops) {
    let [ax, ay] = [points.at(-2)!, points.at(-1)!]
    for (let i = 0; i < points.length; i += 2) {
      const [bx, by] = [points[i]!, points[i + 1]!]
      const length = Math.hypot(bx - ax, by - ay)
      // Four points for each pixel are enough.
      const count = Math.ceil(length * 4)
      for (let j = 0; j < count; j++) {
        const t = (j + 0.5) / count
        const [x, y] = [ax + (bx - ax) * t - left - 0.5, ay + (by - ay) * t - top - 0.5]
        const [column, row] = [Math.floor(x), Math.floor(y)]
        const [u, v] = [x - column, y - row]
        const valueOf = (channel: number): number => {
          const at = (row * width + column) * 3 + channel
          const upper = data[at]! * (1 - u) + data[at + 3]! * u
          const lower = data[at + width * 3]! * (1 - u) + data[at + width * 3 + 3]! * u
          return upper * (1 - v) + lower * v
        }
        const [red, green, blue] = [valueOf(0), valueOf(1), valueOf(2)]
        const middle = Math.max(Math.min(red, green), Math.min(Math.max(red, green), blue))
        all += length / count
        if ((Math.abs(middle - 127.5) / 255) * range > 0.2) lost += length / count
      }
      ax = bx
      ay = by
    }
  }
  return all > 0 ? lost / all : 0
}
