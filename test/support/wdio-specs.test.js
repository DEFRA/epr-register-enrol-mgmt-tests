// Unit tests for wdio-specs.js (node:test, `npm run test:unit`). Not a wdio
// spec: wdio only runs test/specs.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  DEFAULT_E2E_SESSIONS,
  e2eSessions,
  groupSpecs,
  onSpecFileChange,
  specGroups
} from './wdio-specs.js'

const files = (count) =>
  Array.from({ length: count }, (_, i) => `s${String(i).padStart(3, '0')}.js`)

describe('e2eSessions', () => {
  it('is 4 when E2E_SESSIONS is unset or empty', () => {
    assert.equal(DEFAULT_E2E_SESSIONS, 4)
    assert.equal(e2eSessions({}), 4)
    assert.equal(e2eSessions({ E2E_SESSIONS: '' }), 4)
  })

  it('takes a whole number from E2E_SESSIONS', () => {
    assert.equal(e2eSessions({ E2E_SESSIONS: '6' }), 6)
  })

  it('refuses anything else', () => {
    for (const value of ['0', '-1', '2.5', 'six']) {
      assert.throws(() => e2eSessions({ E2E_SESSIONS: value }), /E2E_SESSIONS/)
    }
  })
})

describe('groupSpecs', () => {
  it('gives the first workers the biggest groups and ends with single specs', () => {
    const groups = groupSpecs(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
      2
    )

    assert.deepEqual(groups, [
      ['a', 'b', 'c'],
      ['d', 'e'],
      ['f', 'g'],
      'h',
      'i',
      'j'
    ])
  })

  it('runs every spec exactly once, in name order', () => {
    const all = files(138)
    for (const sessions of [1, 3, 4, 6, 8]) {
      const groups = groupSpecs([...all].reverse(), sessions)

      assert.deepEqual(groups.flat(), all, `at ${sessions} sessions`)
    }
  })

  it('drops a spec listed twice', () => {
    assert.deepEqual(groupSpecs(['b', 'a', 'b'], 4), ['a', 'b'])
  })

  it('puts the 138 specs into 26 groups at 4 sessions', () => {
    const groups = groupSpecs(files(138), 4)

    assert.equal(groups.length, 26)
    assert.equal(groups[0].length, 18)
    assert.equal(groups.at(-1), 's137.js')
  })
})

describe('specGroups', () => {
  it('picks up every spec file under the pattern, a new one included', () => {
    const rootDir = mkdtempSync(path.join(tmpdir(), 'wdio-specs-'))
    mkdirSync(path.join(rootDir, 'specs'))
    for (const name of ['b.e2e.js', 'a.e2e.js', 'new.e2e.js']) {
      writeFileSync(path.join(rootDir, 'specs', name), '')
    }

    const groups = specGroups({ rootDir, pattern: 'specs/*.js', sessions: 1 })

    assert.deepEqual(groups, [
      [
        path.join(rootDir, 'specs/a.e2e.js'),
        path.join(rootDir, 'specs/b.e2e.js')
      ],
      path.join(rootDir, 'specs/new.e2e.js')
    ])
  })
})

describe('onSpecFileChange', () => {
  it('calls back when a worker moves on to the next spec file, not before the first', async () => {
    const changes = []
    const check = onSpecFileChange(async (file) => changes.push(file))

    await check('a.e2e.js')
    await check('a.e2e.js')
    await check(undefined)
    await check('b.e2e.js')
    await check('b.e2e.js')
    await check('c.e2e.js')

    assert.deepEqual(changes, ['b.e2e.js', 'c.e2e.js'])
  })
})
