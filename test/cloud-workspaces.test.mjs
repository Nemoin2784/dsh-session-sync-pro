// @ts-nocheck -- isolated mock registry; filesystem configuration is intentionally dynamic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureRemoteWorkspaces, decodeProjectKey } from '../lib/cloud-workspaces.mjs'
import { projectKey, normalizeCwdMap } from '../lib/cwdmap.mjs'

const TMP = path.join(os.tmpdir(), `dsh-cloud-workspaces-${process.pid}`)
const originRoot = path.join(TMP, 'device1')
const localRoot = path.join(TMP, 'device2')
const a1 = path.join(originRoot, 'A'), b1 = path.join(originRoot, 'B'), c1 = path.join(originRoot, 'C')
const a2 = path.join(localRoot, 'A'), b2 = path.join(localRoot, 'B'), c2 = path.join(localRoot, 'C')
const maps = () => normalizeCwdMap([{ from: originRoot, to: localRoot }])

async function freshRepo(name) {
  const base = path.join(TMP, name)
  await fs.rm(base, { recursive: true, force: true })
  const repoDir = path.join(base, 'repo'), sessionRoot = path.join(base, 'sessions')
  await fs.mkdir(repoDir, { recursive: true })
  return { base, repoDir, sessionRoot }
}
async function putSession(repoDir, cwd, sid) {
  const file = path.join(repoDir, 'sessions', projectKey(cwd), sid, 'session.v4.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd })}\n${JSON.stringify({ type: 'event', body: sid })}\n`)
}
async function putDeliverables(repoDir, originPath, manifest) {
  const dir = path.join(repoDir, 'deliverables', projectKey(originPath))
  await fs.mkdir(path.join(dir, 'files'), { recursive: true })
  await fs.writeFile(path.join(dir, '.workspace.json'), JSON.stringify(manifest))
  await fs.writeFile(path.join(dir, 'files', 'note.txt'), 'cloud note\n')
}
function mockRegistry(initial = []) {
  const state = { workspaces: [...initial], createCalls: [] }
  const api = {
    list: () => state.workspaces,
    create: async (dir) => {
      state.createCalls.push(dir)
      const workspace = {
        id: `ws-${state.workspaces.length + 1}`, path: dir, title: path.basename(dir), sessionIds: [],
        async attachSession(sessionId) { this.sessionIds.push(sessionId) },
      }
      state.workspaces.push(workspace)
      return workspace
    },
  }
  return { state, api }
}

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  for (const dir of [a1, b1, c1, a2, b2, c2]) await fs.mkdir(dir, { recursive: true })
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }).catch(() => {}) })

test('existing local workspace at the mapped path gets the restored session attached; no duplicate is created', async () => {
  const { repoDir, sessionRoot } = await freshRepo('existing')
  await putSession(repoDir, a1, 'session-a')
  const existing = { id: 'ws-a', path: a2, title: 'A', sessionIds: [], attached: [], async attachSession(id) { this.attached.push(id); this.sessionIds.push(id) } }
  const registry = { list: () => [existing], create: async () => { throw new Error('must not create a duplicate') } }
  const stats = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => registry, syncDeliverables: false, archived: new Set() })
  assert.equal(stats.workspacesCreated, 0)
  assert.equal(stats.sessionsAttached, 1)
  assert.equal(stats.existing, 0)
  assert.deepEqual(existing.attached, ['session-a'])
  assert.deepEqual(stats.warnings, [])
})

test('a cloud workspace missing on this device is created and every restored session is linked to it', async () => {
  const { repoDir, sessionRoot } = await freshRepo('create')
  await putSession(repoDir, a1, 'session-a1')
  await putSession(repoDir, a1, 'session-a2')
  await putSession(repoDir, b1, 'session-b')
  const { state, api } = mockRegistry()
  const stats = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api, syncDeliverables: false, archived: new Set() })
  assert.equal(stats.workspacesCreated, 2)
  assert.equal(stats.workspacesCreatedFromSessions, 2)
  assert.equal(stats.sessionsAttached, 3)
  assert.equal(state.createCalls.length, 2)
  const realA2 = await fs.realpath(a2), realB2 = await fs.realpath(b2)
  const byPath = new Map(state.workspaces.map(item => [path.resolve(item.path), item]))
  assert.deepEqual(byPath.get(realA2).sessionIds.sort(), ['session-a1', 'session-a2'])
  assert.deepEqual(byPath.get(realB2).sessionIds, ['session-b'])
  // Idempotent: a second run attaches nothing new and creates nothing.
  const again = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api, syncDeliverables: false, archived: new Set() })
  assert.equal(again.workspacesCreated, 0)
  assert.equal(again.sessionsAttached, 0)
})

test('a workspace that only exists as cloud deliverables is recreated from the manifest origin path', async () => {
  const { repoDir, sessionRoot } = await freshRepo('deliverables')
  await putSession(repoDir, a1, 'session-a')
  await putDeliverables(repoDir, c1, { version: 1, name: 'ProjectC', path: c1 })
  const { state, api } = mockRegistry()
  const stats = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api, syncDeliverables: true, archived: new Set() })
  assert.equal(stats.workspacesCreated, 2)
  assert.equal(stats.workspacesCreatedFromDeliverables, 1)
  assert.equal(stats.workspacesCreatedFromSessions, 1)
  const realA2 = await fs.realpath(a2), realC2 = await fs.realpath(c2)
  const paths = state.workspaces.map(item => path.resolve(item.path)).sort()
  assert.deepEqual(paths, [realA2, realC2].sort())
  assert.equal(state.workspaces.find(item => path.resolve(item.path) === realC2).title, path.basename(c2))
  assert.equal(await fs.stat(c2).then(() => true), true)
})

test('legacy manifest without a path falls back to the matching cloud session cwd, and never creates duplicates by name', async () => {
  const { repoDir, sessionRoot } = await freshRepo('legacy')
  await putSession(repoDir, b1, 'session-b')
  await putDeliverables(repoDir, b1, { version: 1, name: 'B' })
  const { state, api } = mockRegistry()
  const stats = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api, syncDeliverables: true, archived: new Set() })
  assert.equal(stats.workspacesCreated, 1)
  assert.equal(stats.workspacesCreatedFromSessions, 1)
  assert.equal(stats.workspacesCreatedFromDeliverables, 0)
  assert.equal(state.workspaces.length, 1)
  assert.equal(path.resolve(state.workspaces[0].path), await fs.realpath(b2))
  // Same-named local workspace keeps the deliverables mirror mapped by name.
  const { api: api2, state: state2 } = mockRegistry([{ id: 'local-b', path: b2, title: 'B', sessionIds: ['session-b'] }])
  const second = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api2, syncDeliverables: true, archived: new Set() })
  assert.equal(second.workspacesCreated, 0)
  assert.equal(state2.createCalls.length, 0)
})

test('archived sessions, unmapped foreign cwds and unsafe deliverable paths are skipped; old registries stay safe', async () => {
  const { repoDir, sessionRoot } = await freshRepo('skips')
  await putSession(repoDir, a1, 'session-archived')
  await putSession(repoDir, '/home/other/project', 'session-foreign')
  await putDeliverables(repoDir, os.homedir(), { version: 1, name: 'Home', path: os.homedir() })
  const { state, api } = mockRegistry()
  const stats = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => api, syncDeliverables: true, archived: new Set(['session-archived']) })
  assert.equal(stats.workspacesCreated, 0)
  assert.equal(stats.sessionsAttached, 0)
  assert.equal(stats.skippedArchived, 1)
  assert.ok(stats.skippedUnmapped + stats.skippedUnsafe >= 1)
  assert.equal(state.workspaces.length, 0)
  const legacy = await ensureRemoteWorkspaces({ repoDir, sessionRoot, cwdMap: maps(), getRegistry: () => ({ list: () => [] }), syncDeliverables: true })
  assert.equal(legacy.supported, false)
  assert.equal(legacy.workspacesCreated, 0)
})

test('decodeProjectKey is a best-effort Windows drive path guess', () => {
  assert.equal(decodeProjectKey(projectKey('C:/Users/Nemoin/Documents/DeepSeek_Record')), 'C:/Users/Nemoin/Documents/DeepSeek_Record')
  assert.equal(decodeProjectKey('--root--'), undefined)
  assert.equal(decodeProjectKey('not-a-key'), undefined)
})
