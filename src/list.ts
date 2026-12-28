/** The element in an HTML file that contains the sizes. Scripts that need them contain this text too. */
export const LIST_ID = 'squeezekit-sizes'

/**
 * The sizes of all files that a game can load, by the short names of their paths in the output.
 * An empty name stands for the seed.
 */
export type SizeList = Record<string, number>

/**
 * A short name for a path, because paths would be most of the list. With another seed, all names
 * are different. The build makes sure that no two files have the same one.
 */
export function shortName(path: string, seed = 0): string {
  // FNV-1a, which is tiny. The same text can have several forms in Unicode.
  let hash = 2166136261 ^ seed
  for (const character of path.normalize()) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619)
  return (hash >>> 0).toString(36)
}
