import { expect, it } from 'vite-plus/test'
import { ground, normals, png, sprite } from './drawing.ts'
import { fixture, page } from './helpers.ts'
import { font, triangle } from './media.ts'

it('makes everything in a game smaller with one line', async () => {
  const { build, messages } = await fixture(
    {
      'package.json': '{ "dependencies": { "three": "*" } }',
      'index.html': page('/main.js', '<img src="/logo.png" alt=""><link rel="stylesheet" href="/app.css">'),
      'app.css': `@font-face { font-family: Schibsted; src: url('./schibsted.woff2') } body { font-family: Schibsted }`,
      'main.js': `
        import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
        import ball from './ball.png'
        import robot from './robot.glb?url'
        import bumps from './bumps.png'
        console.log(GLTFLoader, ball, robot, bumps)`,
      'schibsted.woff2': font,
      'logo.png': await png(200, 200, ground),
      'ball.png': await png(200, 200, sprite(200)),
      'bumps.png': await png(200, 200, normals),
      'robot.glb': await triangle(),
    },
    { budget: 'crazygames', fonts: { characters: 'split', languages: ['en'] } },
  )
  const { files, text } = await build({ base: './' })
  expect(await text('index.html')).toContain('<picture>')
  for (const name of ['ball', 'bumps']) {
    expect(files.filter((file) => file.includes(`${name}-`))).toEqual([expect.stringMatching(/\.webp$/)])
  }
  expect(files.filter((file) => file.endsWith('.glb'))).toHaveLength(1)
  const output = messages.join('\n')
  expect(output).toMatch(/squeeze-images\] 1 image/)
  expect(output).toMatch(/squeeze-3d\] 1 model, .*-\d+%/)
  expect(output).toMatch(/squeeze-fonts\] 1 font, .*-\d+%/)
  expect(output).toMatch(/plugin-squeeze\] three\.js 0\.[\d.]+, \d+ files/)
  expect(output).toMatch(/Graphics memory {2}.*2 textures .*1 model/)
  expect(output).toMatch(/CrazyGames {7}fits/)
  // The report about the whole game comes last.
  expect(output.lastIndexOf('plugin-squeeze]')).toBeGreaterThan(output.lastIndexOf('squeeze-images]'))
})
