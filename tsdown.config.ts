import { defineConfig } from 'tsdown'

// `vp pack` runs tsdown too, but only when `vite` is replaced by Vite+'s own copy.
// We want to develop and test against the Vite that most people use.
export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: 'esm',
    platform: 'node',
    dts: true,
    fixedExtension: false,
  },
  // Games contain this file, so it must not share anything with the plugin.
  {
    entry: ['src/progress.ts'],
    format: 'esm',
    platform: 'browser',
    // Not the version of Node.js that the plugin needs. Vite translates it again for the game.
    target: 'es2022',
    dts: true,
  },
])
