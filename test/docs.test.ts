import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vite-plus/test'
import * as plugins from '../src/index.ts'
import * as progress from '../src/progress.ts'
import { GAME_OPTIONS, resolveGame } from '../src/options.ts'
import { WEB_OPTIONS, resolveWeb } from '../src/web.ts'

const root = path.join(import.meta.dirname, '..')
const read = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')
const skills = {
  'skills/squeezekit-web': { copies: ['web.md'], run: plugins.squeezeWeb },
  'skills/squeezekit-game': {
    copies: ['game.md', 'atlas.md', 'msdf.md', 'how-it-works.md', 'progress-bar.md'],
    run: plugins.squeezeGame,
  },
}
const documents = [
  'README.md',
  'AGENTS.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'llms.txt',
  ...Object.entries(skills).flatMap(([skill, { copies }]) => [
    `${skill}/SKILL.md`,
    ...copies.flatMap((name) => [`docs/${name}`, `${skill}/references/${name}`]),
  ]),
]
const texts = new Map(await Promise.all(documents.map(async (file) => [file, await read(file)] as const)))

const functions = [
  {
    file: 'docs/web.md',
    names: WEB_OPTIONS,
    prefix: 'WEB',
    defaults: () => resolveWeb({}, {}),
  },
  {
    file: 'docs/game.md',
    names: GAME_OPTIONS,
    prefix: 'GAME',
    defaults: () => {
      const { textures, ...others } = resolveGame({}, {})
      const { format, maxSize, smallScreens } = textures || {}
      return { ...others, textures: { format, maxSize, smallScreens } }
    },
  },
]

const withoutCode = (text: string): string => text.replace(/^( *)```[\s\S]*?^\1```$/gm, '')

/** The anchors GitHub creates for headings. The second one with the same name gets `-1`. */
function anchors(text: string): Set<string> {
  const found = new Set<string>()
  for (const [, title] of withoutCode(text).matchAll(/^#+ (.+)$/gm)) {
    const name = title!
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replaceAll(' ', '-')
    let anchor = name
    for (let i = 1; found.has(anchor); i++) anchor = `${name}-${i}`
    found.add(anchor)
  }
  return found
}

describe.each(functions)('$file', ({ file, names, prefix, defaults }) => {
  const text = texts.get(file)!

  it('describes every option with its default', () => {
    const real = defaults() as unknown as Record<string, unknown>
    const documented = text.split(/^### /m).slice(1)
    const found = documented.map((section) => /^`(\w+)`/.exec(section)![1]!)
    expect(found.toSorted()).toEqual([...names].toSorted())
    for (const [i, section] of documented.entries()) {
      const value = /^\*\*Default:\*\* `(.+)`$/m.exec(section)![1]!
      // As JSON, to get plain objects of this realm. `undefined` becomes `null`.
      const json = vm.runInNewContext(`JSON.stringify([${value}])`) as string
      expect([found[i], JSON.parse(json)]).toEqual([found[i], [real[found[i]!] ?? null]])
    }
  })

  it('lists the environment variables the code reads', async () => {
    const find = (from: string, pattern: RegExp) =>
      [...new Set([...from.matchAll(pattern)].map(([, name]) => name))].toSorted()
    const used = find(await read('src/parts.ts'), /\$\{prefix\}([A-Z_]+)/g)
    expect(used.length).toBeGreaterThan(0)
    expect(find(text, new RegExp(`SQUEEZEKIT_${prefix}_([A-Z_]+)`, 'g'))).toEqual(used)
  })
})

it('links lead to files and headings that exist', () => {
  const broken: string[] = []
  for (const [file, text] of texts) {
    for (const [, link] of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link!)) continue
      const [target, anchor] = link!.split('#')
      const resolved = target ? path.posix.join(path.posix.dirname(file), target) : file
      const missing = !existsSync(path.join(root, resolved))
      if (missing || (anchor && !anchors(texts.get(resolved) ?? '').has(anchor)))
        broken.push(`${file}: ${link}`)
    }
  }
  expect(broken).toEqual([])
})

it('examples use options that exist', () => {
  let examples = 0
  for (const text of texts.values()) {
    // Imports have braces, because there is no default export.
    expect(text).not.toMatch(/^import squeeze\w+ from '@squeezekit\/vite-plugin-squeeze'/m)
    for (const [, code] of text.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
      const call = /(squeezeWeb|squeezeGame)\((\{[\s\S]*?\})\)$/m.exec(code!)
      if (!call) continue
      examples++
      const run = plugins[call[1] as 'squeezeGame']
      expect(() => run(vm.runInNewContext(`(${call[2]})`) as object)).not.toThrow()
    }
  }
  expect(examples).toBeGreaterThan(2)
})

it('imports for the game exist', async () => {
  const { exports } = JSON.parse(await read('package.json')) as { exports: Record<string, object> }
  const config = await read('tsdown.config.ts')
  let imports = 0
  for (const text of texts.values()) {
    for (const [, names, file] of text.matchAll(
      /^import \{ (.+) \} from '@squeezekit\/vite-plugin-squeeze\/(\w+)'$/gm,
    )) {
      imports++
      expect(exports[`./${file}`]).toEqual({ types: `./dist/${file}.d.ts`, default: `./dist/${file}.js` })
      expect(config).toContain(`'src/${file}.ts'`)
      for (const name of names!.split(', ')) expect(progress).toHaveProperty(name)
    }
  }
  expect(imports).toBeGreaterThan(5)
})

it('the types for "?atlas" and "?msdf" are published', async () => {
  const { exports, files } = JSON.parse(await read('package.json')) as {
    exports: Record<string, object>
    files: string[]
  }
  for (const file of ['docs/atlas.md', 'docs/msdf.md'])
    expect(texts.get(file)).toContain('<reference types="@squeezekit/vite-plugin-squeeze/client" />')
  expect(exports['./client']).toEqual({ types: './client.d.ts' })
  expect(files).toContain('client.d.ts')
})

describe.each(Object.entries(skills))('%s', (skill, { copies, run }) => {
  const text = texts.get(`${skill}/SKILL.md`)!

  it('has a copy of the documents', () => {
    for (const name of copies)
      expect(texts.get(`${skill}/references/${name}`)).toBe(texts.get(`docs/${name}`))
  })

  it('follows the format that tools expect', () => {
    const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text)!
    expect(name).toBe(path.basename(skill))
    expect(description!.length).toBeLessThanOrEqual(1024)
    // An unquoted YAML value must not contain these.
    expect(description).not.toMatch(/: | #/)
  })

  it('only shows settings that exist', () => {
    const rows = [...text.matchAll(/^\| .+? +\| (.+?) +\|$/gm)].slice(2)
    const settings = rows.flatMap(([, cell]) => [...cell!.matchAll(/`(\w+: .+?)`/g)].map(([, code]) => code))
    expect(settings.length).toBeGreaterThan(4)
    for (const code of settings)
      expect(() => run(vm.runInNewContext(`({ ${code} })`) as object)).not.toThrow()
  })
})
