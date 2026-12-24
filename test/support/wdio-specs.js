import { globSync } from 'node:fs'
import path from 'node:path'

// RA-941: how many browser sessions a run against the compose stack uses at
// once. E2E_SESSIONS is the one setting: wdio.github.conf.js takes it as
// maxInstances and compose.yml as selenium's SE_NODE_MAX_SESSIONS, so the two
// match as long as both see the same value: run-journey-tests sets it from its
// `sessions` input for both. Locally, keep it equal for `docker compose up` and
// `npm run test:github`.
// Unset, both default to 4: change the two defaults together.
export const DEFAULT_E2E_SESSIONS = 4

/** @returns {number} */
export function e2eSessions(env = process.env) {
  const value = env.E2E_SESSIONS
  if (value === undefined || value === '') {
    return DEFAULT_E2E_SESSIONS
  }

  const sessions = Number(value)
  if (!Number.isInteger(sessions) || sessions < 1) {
    throw new Error(
      `E2E_SESSIONS must be a whole number of at least 1, not "${value}"`
    )
  }
  return sessions
}

/**
 * RA-941: wdio's `specs`, with the spec files grouped. wdio runs an inner
 * array in one worker and one browser session, one file after another, so a
 * group pays the worker start-up and new browser session once instead of
 * once per file, which on the 138 small specs added up to about a sixth of
 * the run. Between files the browser is reset (test/support/fresh-browser.js).
 *
 * The groups are cut from the files in name order and shrink as they go
 * (guided scheduling): each takes 1/(2 x sessions) of the files left, so the
 * first workers get the big groups and the run ends on single specs, which
 * keeps the last worker from finishing long after the others. wdio starts
 * the groups in this order. Nothing is listed by hand: a new spec file joins
 * a group by itself, and every file runs exactly once.
 *
 * @param {string[]} files spec paths
 * @param {number} sessions workers running at once
 * @returns {Array<string | string[]>} a group of one is a plain path
 */
export function groupSpecs(files, sessions) {
  const remaining = [...new Set(files)].sort()
  const groups = []
  while (remaining.length > 0) {
    const size = Math.ceil(remaining.length / (2 * sessions))
    const group = remaining.splice(0, size)
    groups.push(group.length === 1 ? group[0] : group)
  }
  return groups
}

/**
 * groupSpecs for every file `pattern` matches under `rootDir`.
 *
 * @param {object} options
 * @param {string} options.rootDir directory the pattern is relative to
 * @param {string} options.pattern glob for every spec, e.g. test/specs/**\/*.js
 * @param {number} options.sessions workers running at once
 * @returns {Array<string | string[]>} absolute paths
 */
export function specGroups({ rootDir, pattern, sessions }) {
  const files = globSync(pattern, { cwd: rootDir }).map((file) =>
    path.resolve(rootDir, file)
  )
  return groupSpecs(files, sessions)
}

/**
 * RA-941: calls `onChange(file)` each time a grouped worker moves on to its
 * next spec file (not before its first), so wdio.github.conf.js can hand
 * every file a browser as a fresh worker would have it. Call it with the
 * spec file of each hook and test as it starts; an unknown file is ignored.
 *
 * @param {(file: string) => Promise<void>} onChange
 * @returns {(file: string | undefined) => Promise<void>}
 */
export function onSpecFileChange(onChange) {
  let current
  return async (file) => {
    if (!file || file === current) {
      return
    }
    const previous = current
    current = file
    if (previous !== undefined) {
      await onChange(file)
    }
  }
}
