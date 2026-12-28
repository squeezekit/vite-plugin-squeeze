import { describe, expect, it } from 'vite-plus/test'
import { pack, type Packed } from '../src/pack.ts'

interface Box {
  width: number
  height: number
}

/** Sizes that look random, and are the same in every run. */
const boxes = (amount: number, largest: number): Box[] =>
  Array.from({ length: amount }, (_, i) => {
    const size = (seed: number): number => 4 * Math.ceil((((i + 1) * seed) % 97) * (largest / 97 / 4) + 1)
    return { width: size(61), height: size(37) }
  })

function check(list: Box[], { places, pages }: Packed, limit: number): void {
  expect(places).toHaveLength(list.length)
  for (const [i, { page, x, y }] of places.entries()) {
    const { width, height } = list[i]!
    expect(x + width).toBeLessThanOrEqual(pages[page]!.width)
    expect(y + height).toBeLessThanOrEqual(pages[page]!.height)
    for (const [j, other] of places.slice(0, i).entries()) {
      const apart =
        other.page !== page ||
        other.x >= x + width ||
        x >= other.x + list[j]!.width ||
        other.y >= y + height ||
        y >= other.y + list[j]!.height
      expect([i, j, apart]).toEqual([i, j, true])
    }
  }
  for (const { width, height } of pages) {
    expect(Math.max(width, height)).toBeLessThanOrEqual(limit)
    expect([width % 4, height % 4]).toEqual([0, 0])
  }
}

const areaOf = (list: Box[]): number => list.reduce((sum, { width, height }) => sum + width * height, 0)

describe('pack', () => {
  it('leaves little space empty', () => {
    for (const [amount, least] of [
      [20, 0.8],
      [300, 0.95],
    ] as const) {
      const list = boxes(amount, 120)
      const result = pack(list, 4096, 4)
      check(list, result, 4096)
      expect(result.pages).toHaveLength(1)
      expect(areaOf(list) / areaOf(result.pages)).toBeGreaterThan(least)
    }
    const tiles = Array.from({ length: 64 }, () => ({ width: 36, height: 36 }))
    expect(areaOf(pack(tiles, 4096, 4).pages)).toBe(areaOf(tiles))
  })

  it('uses more pages when one is not enough', () => {
    const list = boxes(200, 120)
    const result = pack(list, 256, 4)
    check(list, result, 256)
    expect(result.pages.length).toBeGreaterThan(1)
    // The last page is only as large as it has to be.
    expect(areaOf(result.pages.slice(-1))).toBeLessThan(256 * 256)
  })

  it('fills a page to its limit', () => {
    const whole = [{ width: 256, height: 256 }]
    expect(pack(whole, 256, 4)).toEqual({ places: [{ page: 0, x: 0, y: 0 }], pages: whole })
    expect(pack([...whole, ...whole], 256, 4).pages).toEqual([...whole, ...whole])
    expect(pack([], 256, 4)).toEqual({ places: [], pages: [] })
  })

  it('handles thousands of boxes', () => {
    const list = boxes(5000, 60)
    const { places, pages } = pack(list, 4096, 4)
    expect(places).toHaveLength(5000)
    expect(areaOf(list) / areaOf(pages)).toBeGreaterThan(0.95)
  })
})
