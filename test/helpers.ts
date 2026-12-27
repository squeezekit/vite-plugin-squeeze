import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build, createLogger, type InlineConfig, type PluginOption } from 'vite'
import { squeezeGame, type GameOptions } from '../src/index.ts'

export const TMP = path.join(import.meta.dirname, '.tmp')

export type Files = Record<string, string | Uint8Array>

export async function project(files: Files): Promise<string> {
  const root = path.join(TMP, randomUUID().slice(0, 8))
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), content)
  }
  return root
}

export interface Output {
  dir: string
  files: string[]
  read(match: string | RegExp): Promise<Buffer>
  text(match: string | RegExp): Promise<string>
  /** All scripts together. */
  scripts(): Promise<string>
}

export interface Fixture {
  root: string
  messages: string[]
  build(config?: InlineConfig): Promise<Output>
}

export async function fixture(
  files: Files,
  options: GameOptions | GameOptions[] = {},
  plugins: PluginOption[] = [],
): Promise<Fixture> {
  const root = await project({ 'package.json': '{}', 'index.html': page(), ...files })
  const messages: string[] = []
  const logger = createLogger('info')
  logger.info = logger.warn = logger.warnOnce = logger.error = (message) => void messages.push(message)
  return {
    root,
    messages,
    async build(config = {}) {
      const dir = path.join(root, config.build?.outDir ?? 'dist')
      await build({
        root,
        configFile: false,
        cacheDir: path.join(root, 'node_modules/.vite'),
        customLogger: logger,
        logLevel: 'warn',
        ...config,
        plugins: [...plugins, ...[options].flat().map((one) => squeezeGame(one)), config.plugins],
        build: { outDir: dir, emptyOutDir: true, modulePreload: false, ...config.build },
      })
      const entries = await readdir(dir, { recursive: true, withFileTypes: true })
      const names = entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
      const read = async (match: string | RegExp): Promise<Buffer> => {
        const name = names.find((file) => (typeof match === 'string' ? file === match : match.test(file)))
        if (!name) throw new Error(`no output file matches ${match} in ${names.join(', ')}`)
        return readFile(path.join(dir, name))
      }
      const text = async (match: string | RegExp): Promise<string> => (await read(match)).toString()
      return {
        dir,
        files: names,
        read,
        text,
        async scripts() {
          const all = await Promise.all(
            names.filter((name) => name.endsWith('.js')).map((name) => text(name)),
          )
          return all.join('\n')
        },
      }
    },
  }
}

export const page = (script = '/main.js', body = ''): string =>
  `<!doctype html><html lang="en"><head><title>Test</title><script type="module" src="${script}"></script></head><body>${body}</body></html>`
