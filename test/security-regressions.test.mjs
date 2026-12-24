import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { normalizeCwdMap, projectCwd } from '../lib/cwdmap.mjs'
import { tombstoneHash, workspaceTombstoneHash, isWorkspaceTombstoned } from '../lib/tombstones.mjs'

test('mapped roots containing traversal are rejected or fail closed', () => {
  assert.throws(() => normalizeCwdMap([{ from: 'C:/Users/a/../../Windows', to: 'C:/safe' }]), /must not contain|relative/i)
  const map = normalizeCwdMap([{ from: 'C:/Users/a', to: 'C:/safe' }])
  const result = projectCwd('C:/Users/a/../../../outside/Project', { map, sessionRoot: 'C:/sessions', platform: 'win32' })
  assert.equal(result.unmapped, true)
  assert.equal(result.readOnly, true)
  assert.equal(result.cwd, path.join('C:/sessions', '--unmapped--'))
})

test('Windows workspace tombstones ignore case while session ids remain exact', { skip: process.platform !== 'win32' }, () => {
  const canonical = '--C-Users-Alice--'
  const markers = { workspaceHashes: new Set([workspaceTombstoneHash(canonical)]), sessionHashes: new Set([tombstoneHash('Session-A')]) }
  assert.equal(workspaceTombstoneHash('--c-USERS-alice--'), workspaceTombstoneHash(canonical))
  assert.equal(isWorkspaceTombstoned(markers, '--C-USERS-ALICE--'), true)
  assert.equal(markers.sessionHashes.has(tombstoneHash('session-a')), false)
  assert.equal(isWorkspaceTombstoned({ workspaceHashes: new Set([tombstoneHash(canonical)]) }, canonical), true, 'legacy uppercase marker still applies')
})
