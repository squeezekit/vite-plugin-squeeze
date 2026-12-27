/** Why browsers show a PNG file in a way that a new file could change, if there is a reason. */
export function unusualPng(input: Uint8Array): string | undefined {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (bytes.toString('latin1', 1, 4) !== 'PNG') return undefined
  let gamma: number | undefined
  let srgb = false
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (type === 'acTL') return 'it is animated'
    if (type === 'gAMA' && offset + 12 <= bytes.length) gamma = bytes.readUInt32BE(offset + 8)
    if (type === 'sRGB' || type === 'iCCP') srgb = true
    if (type === 'IDAT') break
    offset += 12 + length
  }
  // 45455 is what images without a profile have anyway.
  return gamma !== undefined && !srgb && Math.abs(gamma - 45455) > 500 ? 'it has its own gamma' : undefined
}
