// Builds a small game for each engine, without the plugin, with it, and with an absolute `base`.
// Then it serves them: `node playground/build.mjs`, or with the names of engines.
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import { build, preview } from 'vite'
import { squeezeGame } from '../dist/index.js'
import { drawFiles } from './files.mjs'

const root = import.meta.dirname
const ENGINES = ['three', 'babylon', 'playcanvas', 'pixi', 'pixi3d']
const chosen = process.argv.slice(2)
const names = chosen.length > 0 ? chosen : ENGINES

await drawFiles()
for (const name of names) {
  for (const [kind, base] of [
    ['before', './'],
    ['after', './'],
    ['absolute', `/${name}/absolute/`],
  ]) {
    await build({
      root,
      base,
      configFile: false,
      logLevel: kind === 'after' ? 'info' : 'warn',
      resolve: { alias: { 'virtual-engine': path.join(root, `engines/${name}.js`) } },
      build: {
        outDir: `dist/${name}/${kind}`,
        target: 'esnext',
        chunkSizeWarningLimit: 20_000,
        reportCompressedSize: false,
      },
      plugins: [
        kind !== 'before' &&
          squeezeGame({
            engine: name,
            cacheDir: 'dist/cache',
            budget: 'poki',
            report: kind === 'after' ? 'verbose' : false,
          }),
      ],
    })
  }
}
await copyFile(path.join(root, 'compare.html'), path.join(root, 'dist/compare.html'))

/** Blocks every other server, also for workers. The game has to work without them. */
const OFFLINE = "default-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'"
const server = await preview({
  root,
  configFile: false,
  appType: 'mpa',
  build: { outDir: 'dist' },
  preview: { port: 4804, host: '127.0.0.1' },
  plugins: [
    {
      name: 'offline',
      configurePreviewServer({ middlewares }) {
        middlewares.use((request, response, next) => {
          if (/^\/\w+\/(?:after|absolute)\//.test(request.url)) {
            response.setHeader('Content-Security-Policy', OFFLINE)
          }
          next()
        })
      },
    },
  ],
})
const { port } = server.httpServer.address()
for (const name of names) {
  console.log(`http://127.0.0.1:${port}/compare.html?${name} (or with &webgpu at the end)`)
}
