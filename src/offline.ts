import { readFileSync } from 'node:fs'
import path from 'node:path'
import { digest, textOf } from '@squeezekit/core'
import { babylonKtx2 } from '@squeezekit/vite-plugin-squeeze-3d/tools'
import MagicString from 'magic-string'
import type { Rolldown } from 'vite'
import { localFile, type Local } from './local-files.ts'
import { decoderIn, type Decoder } from './needs.ts'

/** Servers that games load libraries and files from. A server for scores or players is not one of them. */
const SERVERS =
  'cdn\\.jsdelivr\\.net|unpkg\\.com|cdnjs\\.cloudflare\\.com|esm\\.sh|cdn\\.skypack\\.dev|www\\.gstatic\\.com|' +
  'ajax\\.googleapis\\.com|fonts\\.googleapis\\.com|fonts\\.gstatic\\.com|code\\.jquery\\.com|dl\\.polyhaven\\.org|' +
  'raw\\.githubusercontent\\.com|raw\\.githack\\.com|(?:cdn|preview|assets|models|controllers)\\.babylonjs\\.com'
const SERVER_URL = new RegExp(`^https?://(?:${SERVERS})/.`)
const SERVER_URLS = new RegExp(`https?://(?:${SERVERS})/[^\\s"'\`<>()\\\\]+`, 'g')

/** Babylon.js writes most of its URLs like this. */
const BABYLON_CDN = 'Tools._DefaultCdnUrl'

export const MAY_LOAD: RegExp = new RegExp(`https?://(?:${SERVERS})/|Tools\\._DefaultCdnUrl`)

/** Only for people who look for mistakes in a game, so players never load them. */
const FOR_DEVELOPERS =
  /^https:\/\/(?:cdn|preview)\.babylonjs\.com\/(?:gltf_validator\.js|(?:v[\d.]+\/)?inspector|spector)/

interface Node {
  type: string
  start: number
  end: number
}
type Tree = Node & Record<string, unknown>

export interface FoundUrl {
  url: string
  start: number
  end: number
  /** It has to stay a text, for example in an import. */
  fixed: boolean
}

const FIXED: Record<string, string> = {
  ImportDeclaration: 'source',
  ExportNamedDeclaration: 'source',
  ExportAllDeclaration: 'source',
  ImportExpression: 'source',
  TaggedTemplateExpression: 'quasi',
}
/** Names of properties load nothing. */
const NAMES = new Set(['Property', 'PropertyDefinition', 'MethodDefinition'])

/** Finds URLs of known servers in a script. Comments are not a part of its tree. */
export function findUrls(tree: unknown, code: string): FoundUrl[] {
  const found: FoundUrl[] = []
  const visit = (value: unknown, fixed = false): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (typeof value !== 'object' || value === null) return
    const node = value as Tree
    const add = (url: unknown): void => {
      const { start, end } = node
      if (typeof url === 'string' && SERVER_URL.test(url)) found.push({ url, start, end, fixed })
    }
    if (node.type === 'Literal') return add(node['value'])
    if (node.type === 'TemplateLiteral') {
      const texts = (node['quasis'] as { value: { cooked: string } }[]).map((part) => part.value.cooked)
      const expressions = node['expressions'] as Node[]
      if (expressions.length === 0) return add(texts[0])
      const [first] = expressions
      if (expressions.length === 1 && code.slice(first!.start, first!.end) === BABYLON_CDN && !texts[0]) {
        return add(`https://cdn.babylonjs.com${texts[1]}`)
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'key' && NAMES.has(node.type) && !node['computed']) continue
      visit(child, FIXED[node.type] === key)
    }
  }
  visit(tree)
  return found
}

/** The code for the URL of a file in the output, which also works in a worker of an engine. */
const absolute = (url: string): string => `new URL(${url}, location.href).href`

export interface OtherServer {
  url: string
  /** The scripts, pages and stylesheets that contain the URL. */
  users: string[]
  /** Only packages contain it. Maybe the game never uses that part of them. */
  library: boolean
}

export interface Offline {
  /** Lets a script load files from the build. Returns nothing when it stays as it is. */
  transform(
    hook: Pick<Rolldown.TransformPluginContext, 'parse' | 'emitFile'>,
    code: string,
    id: string,
    assetsDir: string,
  ): Promise<{ code: string; map: ReturnType<MagicString['generateMap']> } | undefined>
  /** The scripts that contain a URL that stays. */
  readonly kept: ReadonlyMap<string, ReadonlySet<string>>
  /** The URLs of decoders that packages load from other servers and that nobody needs, with their names. */
  readonly unused: ReadonlyMap<string, string>
  clear(): void
}

export interface OfflineRequest {
  root: string
  /** `false` only finds the URLs. */
  mode: boolean | 'all'
  /** The decoders that files of the project need. */
  needed(): Promise<Set<Decoder>>
}

const packageOf = (file: string): string | undefined => /.*\/node_modules\/(.+)$/.exec(file)?.[1]
/** How Babylon.js writes a URL of its CDN. */
const inCode = (url: string): string => url.replace('https://cdn.babylonjs.com', '')

export function createOffline({ root, mode, needed }: OfflineRequest): Offline {
  /** The scripts that contain a URL that stays. */
  const kept = new Map<string, Set<string>>()
  /** The URLs of decoders that nobody needs, and their names. */
  const unused = new Map<string, string>()
  /** Folders that are a part of the output already. */
  const folders = new Map<string, string>()

  /** Decoders can be larger than a small game. A game that asks for one itself always gets it. */
  const isNeeded = async (url: string, file: string): Promise<boolean> => {
    const decoder = decoderIn(url)
    if (mode === 'all' || !decoder || !packageOf(file)) return true
    const all = await needed()
    if (decoder.for.some((name) => all.has(name))) return true
    unused.set(url, decoder.name)
    return false
  }

  return {
    async transform(hook, code, id, assetsDir) {
      const file = id.split('?')[0]!.replaceAll('\\', '/')
      // A second plugin in the same config can have been here before.
      const needsKtx2 =
        mode !== false &&
        file.endsWith('/@babylonjs/core/Misc/khronosTextureContainer2.js') &&
        !code.includes('__squeeze_ktx2') &&
        (await isNeeded('https://cdn.babylonjs.com/babylon.ktx2Decoder.js', file))
      if (!needsKtx2 && !MAY_LOAD.test(code)) return undefined
      const tree = hook.parse(code)
      const urls = findUrls(tree, code)
      const isModule = tree.body.some(({ type }) => /^(?:Import|Export)/.test(type))
      const edited = new MagicString(code)
      const imports: string[] = []

      const emitFolder = ({ name, files }: Extract<Local, { type: 'folder' }>): string => {
        const contents = files.map((source) => [path.basename(source), readFileSync(source)] as const)
        const folder = path.posix.join(assetsDir, `${name}-${digest(...contents.flat()).slice(0, 8)}`)
        let reference = folders.get(folder)
        for (const [base, source] of reference ? [] : contents) {
          reference = hook.emitFile({ type: 'asset', fileName: `${folder}/${base}`, source })
        }
        folders.set(folder, reference!)
        // With an absolute `base`, Vite writes a path here, and not a whole URL.
        return `new URL('.', ${absolute(`import.meta.ROLLUP_FILE_URL_${reference}`)}).href`
      }

      for (const { url, start, end, fixed } of urls) {
        // Without imports, the module can use CommonJS, and an import would break it.
        const local = mode !== false && isModule && !fixed ? localFile(url, root) : undefined
        if (local && !(await isNeeded(url, file))) continue
        if (!local) {
          kept.set(url, (kept.get(url) ?? new Set()).add(file))
          continue
        }
        if (local.type === 'nothing') edited.update(start, end, `''`)
        else if (local.type === 'folder') edited.update(start, end, emitFolder(local))
        else {
          const name = `__squeeze_file_${imports.length}`
          imports.push(`import ${name} from ${JSON.stringify(`${local.file}?url&no-inline`)}`)
          edited.update(start, end, absolute(name))
        }
      }
      if (needsKtx2) {
        const files = Object.entries(babylonKtx2()).filter(([setting]) => setting !== 'jsDecoderModule')
        for (const [i, [, source]] of files.entries()) {
          imports.push(`import __squeeze_ktx2_${i} from ${JSON.stringify(`${source}?url&no-inline`)}`)
        }
        const settings = files.map(([setting], i) => `${setting}: ${absolute(`__squeeze_ktx2_${i}`)}`)
        edited.append(`\nObject.assign(KhronosTextureContainer2.URLConfig, { ${settings.join(', ')} })\n`)
      }
      if (!edited.hasChanged()) return undefined
      if (imports.length > 0) edited.prepend(`${imports.join('\n').replaceAll('\\\\', '/')}\n`)
      return { code: edited.toString(), map: edited.generateMap({ hires: 'boundary', source: id }) }
    },
    kept,
    unused,
    clear() {
      kept.clear()
      unused.clear()
      folders.clear()
    },
  }
}

/** The code of all scripts in the output. Those of workers are assets there. */
export const scriptsIn = (bundle: Rolldown.OutputBundle, isWorker: (fileName: string) => boolean): string[] =>
  Object.values(bundle).flatMap((file) =>
    file.type === 'chunk' ? file.code : isWorker(file.fileName) ? textOf(file.source) : [],
  )

/** URLs of other servers that are still in the output. */
export function otherServers(
  root: string,
  bundle: Rolldown.OutputBundle,
  scripts: readonly string[],
  builds: readonly Pick<Offline, 'kept'>[],
): OtherServer[] {
  const found = new Map<string, Set<string>>()
  const add = (url: string, users: Iterable<string>): void =>
    void found.set(url, new Set([...(found.get(url) ?? []), ...users]))
  for (const { kept } of builds) {
    for (const [url, users] of kept) {
      // Code that nobody uses is not a part of the output.
      if (FOR_DEVELOPERS.test(url) || !scripts.some((code) => code.includes(inCode(url)))) continue
      add(url, users)
    }
  }
  for (const file of Object.values(bundle)) {
    if (file.type !== 'asset' || !/\.(?:html|css)$/.test(file.fileName)) continue
    for (const [url] of textOf(file.source).matchAll(SERVER_URLS)) add(url, [file.fileName])
  }
  const nameOf = (file: string): string =>
    packageOf(file) ?? (path.isAbsolute(file) ? path.relative(root, file).replaceAll('\\', '/') : file)
  return [...found]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([url, all]) => ({
      url,
      users: [...all].map((file) => nameOf(file)).toSorted(),
      library: [...all].every((file) => packageOf(file)),
    }))
}

/** Decoders that packages load from other servers, because no file of the project needs them. */
export function leftOutDecoders(
  scripts: readonly string[],
  builds: readonly Pick<Offline, 'unused'>[],
): string[] {
  const found = builds
    .flatMap(({ unused }) => [...unused])
    .filter(([url]) => scripts.some((code) => code.includes(inCode(url))))
  return [...new Set(found.map(([, name]) => name))].toSorted()
}
