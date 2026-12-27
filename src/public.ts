import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { publicFiles, textOf } from '@squeezekit/core'
import type { ResolvedConfig, Rolldown } from 'vite'

/** Files that browsers, phones and other websites read, and not the game. Some only know PNG and JPEG. */
const PAGE_FILES =
  /^(?:favicon|apple-touch|android-chrome|mstile|maskable|icon|og|opengraph|twitter|social|share|screenshot)(?:[-_.\d]|$)/i
/** Text that says which images belong to the page. */
const PAGE_TEXT = /\.(?:html|css|webmanifest|xml)$|(?:^|\/)manifest\.json$/i
/** Pages that are not a part of the bundle, for example in SvelteKit. */
const TEMPLATES = ['index.html', 'src/app.html']

export interface PublicFile {
  file: string
  name: string
}

/**
 * The images in `public/` that scripts load by their name. A new file with the same name replaces
 * them, so images stay as they are when a page, a stylesheet, a manifest or a model needs them.
 */
export async function publicTextures(
  config: Pick<ResolvedConfig, 'root' | 'publicDir'>,
  bundle: Rolldown.OutputBundle,
  pattern: RegExp,
): Promise<PublicFile[]> {
  const files = await publicFiles(config, pattern)
  if (files.length === 0) return []
  const texts = Object.values(bundle).flatMap((file) =>
    file.type === 'asset' && PAGE_TEXT.test(file.fileName) ? textOf(file.source) : [],
  )
  const read = [
    ...(await publicFiles(config, PAGE_TEXT)).map(({ file }) => file),
    ...TEMPLATES.map((name) => path.join(config.root, name)).filter((file) => existsSync(file)),
  ]
  texts.push(...(await Promise.all(read.map((file) => readFile(file, 'utf8')))))

  const parts = new Set<string>()
  for (const { file } of await publicFiles(config, /\.gltf$/)) {
    // `squeeze3D()` explains what is wrong with a broken file.
    const json = await readFile(file, 'utf8')
      .then((text) => JSON.parse(text) as { images?: { uri?: string }[] })
      .catch(() => ({ images: [] }))
    for (const { uri } of json.images ?? []) {
      if (uri && !uri.startsWith('data:'))
        parts.add(path.resolve(path.dirname(file), decodeURIComponent(uri)))
    }
  }
  return files.filter(({ file, name }) => {
    const base = path.posix.basename(name)
    if (PAGE_FILES.test(base) || parts.has(path.normalize(file))) return false
    return !texts.some((text) => text.includes(base) || text.includes(encodeURI(base)))
  })
}
