import { formatBytes } from '@squeezekit/core'
import type { Measurements } from './measure.ts'
import type { OtherServer } from './offline.ts'
import { PORTALS, type Budget } from './options.ts'

export interface Verdict {
  /** Rules that the game breaks, as full sentences. */
  problems: string[]
  /** What may be a problem, but the build cannot know. */
  notes: string[]
}

/** The home page of CrazyGames on phones only shows smaller games. */
const CRAZYGAMES_MOBILE = 20e6

const MIPMAPS_HINT = 'KTX2 textures need about a quarter: use "models": { "mode": "full" }.'

/** Compares a build with its budget. */
export function checkBudget(
  budget: Budget,
  { files, total, start, textures, models }: Measurements,
  servers: readonly OtherServer[],
  base: string,
): Verdict {
  const problems: string[] = []
  const notes: string[] = []
  const over = (what: string, value: number, limit: number): string =>
    `${what} ${formatBytes(value)}, and the budget is ${formatBytes(limit)}.`

  const { initial } = budget
  if (initial !== undefined) {
    if (start.least > initial)
      problems.push(over('Players download', start.least, initial).replace(',', ' before the game starts,'))
    else if (start.most > initial) {
      notes.push(
        `Nobody knows if the start fits into ${formatBytes(initial)}: it is between ${formatBytes(start.least)} ` +
          `and ${formatBytes(start.most)}. List the files that load first in "initial".`,
      )
    }
  }
  if (budget.total !== undefined && total > budget.total) {
    problems.push(over('All files together have', total, budget.total))
  }
  if (budget.files !== undefined && files > budget.files) {
    problems.push(`The game has ${files} files, and the budget is ${budget.files}.`)
  }
  const memory = [...textures, ...models].reduce((sum, item) => sum + item.memory, 0)
  if (budget.memory !== undefined && memory > budget.memory) {
    const hint = models.length > 0 ? ` ${MIPMAPS_HINT}` : ''
    problems.push(over('Textures and models need', memory, budget.memory) + hint)
  }
  if (!budget.otherServers) {
    for (const { url, users, library } of servers) {
      if (library) continue
      problems.push(`${users.join(', ')} loads ${url}, and the budget allows no other servers.`)
    }
    const libraries = servers
      .filter(({ library }) => library)
      .map(({ url, users }) => `${url} (${users.join(', ')})`)
    // A library contains code for features that the game may never use.
    if (libraries.length > 0) {
      notes.push(
        `Some features of your libraries load files from other servers. Do not use them: ${libraries.join(', ')}.`,
      )
    }
  }
  if (budget.portal === 'crazygames') {
    if (base.startsWith('/')) {
      problems.push(`${PORTALS.crazygames.title} needs relative paths. Set "base": "./" in your Vite config.`)
    }
    if (start.least > CRAZYGAMES_MOBILE && !(initial !== undefined && start.least > initial)) {
      notes.push(
        `The start is larger than ${formatBytes(CRAZYGAMES_MOBILE)}, so CrazyGames does not show the game on its mobile home page.`,
      )
    }
  }
  return { problems, notes }
}
