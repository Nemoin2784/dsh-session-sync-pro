// @ts-nocheck -- isolated mock harness; filesystem configuration is intentionally dynamic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { GitBackend } from '../lib/git.mjs'
import { SyncEngine } from '../lib/engine.mjs'
import { WorkspaceScope } from '../lib/workspace-scope.mjs'
import { projectKey, normalizeCwdMap } from '../lib/cwdmap.mjs'

const TMP = path.join(os.tmpdir(), 'dsh-engine-workspaces')
const bundledGit = process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'tools', 'mingit', 'cmd', 'git.exe') : ''
const GIT = bundledGit && existsSync(bundledGit) ? bundledGit : 'git'
const remote = path.join(TMP, 'remote.git')
const d1Root = path.join(TMP, 'device1-sessions'), d2Root = path.join(TMP, 'device2-sessions')
const d1Repo = path.join(TMP, 'device1-repo'), d2Repo = path.join(TMP, 'device2-repo')
const a1 = path.join(TMP, 'device1', 'A'), b1 = path.join(TMP, 'device1', 'B'), c1 = path.join(TMP, 'device1', 'C')
const a2 = path.join(TMP, 'device2', 'A'), b2 = path.join(TMP, 'device2', 'B')

function runGit(args, opts = {}) {
  const result = spawnSync(GIT, args, {
    cwd: opts.cwd, encoding: opts.binary === true ? undefined : 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true,
  })
  if (result.error) throw result.error
  return { code: result.status ?? 1, stdout: result.stdout ?? (opts.binary === true ? Buffer.alloc(0) : ''), stderr: result.stderr === undefined ? '' : String(result.stderr) }
}
function logText(sid, cwd, body) { return `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd })}\n${JSON.stringify({ type: 'event', body })}\n` }
async function put(root, ws, sid, cwd, body) {
  const file = path.join(root, projectKey(cwd), sid, 'session.v4.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, logText(sid, cwd, body))
  return file
}
async function exists(p) { try { await fs.stat(p); return true } catch { return false } }
function registryApi(ref) {
  return {
    list: () => ref.current,
    create: async (dir) => {
      const existing = ref.current.find(item => path.resolve(item.path) === path.resolve(dir))
      if (existing) return existing
      const created = {
        id: `ws-${ref.current.length + 1}`, path: dir, title: path.basename(dir), sessionIds: [],
        async attachSession(sessionId) { this.sessionIds.push(sessionId) },
      }
      ref.current.push(created)
      return created
    },
  }
}
function engineFor(deviceId, root, repo, registry, workspaceScope, cwdMap = []) {
  const deps = {
    git: new GitBackend({ repoDir: repo, remote, branch: 'main', commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot: root, repoDir: repo, remote, branch: 'main', deviceId, cwdMap,
    followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0,
    reportMeta: () => {}, reportError: (e) => console.error('ENGINE ERROR', e),
    logger: { debug() {}, info() {}, warn() {}, error() {} }, onForks: async () => {},
    workspaceScope, repairAfterPull: false, getRegistry: () => registryApi(registry),
  }
  return new SyncEngine(deps)
}
function scopeFor(root, repo, registryRef, mode, paths, cwdMap = []) {
  return new WorkspaceScope({ mode, paths, sessionRoot: root, repoDir: repo, cwdMap, getRegistry: () => registryApi(registryRef) })
}
async function remoteMirrorText(rel) {
  const r = runGit(['--git-dir', remote, 'show', `main:sessions/${rel}`], { binary: true })
  assert.equal(r.code, 0, `remote show failed ${rel}: ${r.stderr}`)
  return r.stdout.toString('utf8')
}
const relOf = (cwd, sid) => `${projectKey(cwd)}/${sid}/session.v4.jsonl`

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  for (const d of [d1Root, d2Root, a1, b1, c1, a2, b2]) await fs.mkdir(d, { recursive: true })
  let r = runGit(['init', '--bare', '-b', 'main', remote])
  assert.equal(r.code, 0, r.stderr)
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }) })

test('two devices: selected-workspace upload, cwdMap pull, unselected preservation, deletion propagation', { timeout: 120000 }, async () => {
  await put(d1Root, a1, 'session-a', a1, 'a1')
  await put(d1Root, b1, 'session-b', b1, 'b1')
  const registry1 = { current: [{ id: 'wsa', path: a1, title: 'A', sessionIds: ['session-a'] }, { id: 'wsb', path: b1, title: 'B', sessionIds: ['session-b'] }] }
  const scope1all = scopeFor(d1Root, d1Repo, registry1, 'all', [])
  const engine1all = engineFor('11111111-aaaa-bbbb-cccc-000000000001', d1Root, d1Repo, registry1, scope1all)
  let r = await engine1all.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.mirrored, 2)
  assert.match(await remoteMirrorText(relOf(a1, 'session-a')), /a1/)
  assert.match(await remoteMirrorText(relOf(b1, 'session-b')), /b1/)

  // Device 2 has no workspaces yet; it maps origin cwd A→a2, B→b2. Pull is
  // deliberately wider than push: it restores every cloud session and
  // recreates the cloud workspaces locally, even though push only selects A.
  const registry2 = { current: [] }
  const cwdMap = normalizeCwdMap([{ from: path.join(TMP, 'device1'), to: path.join(TMP, 'device2') }])
  const scope2A = scopeFor(d2Root, d2Repo, registry2, 'selected', [a2], cwdMap)
  const engine2 = engineFor('22222222-aaaa-bbbb-cccc-000000000002', d2Root, d2Repo, registry2, scope2A, cwdMap)
  r = await engine2.pull()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.restored, 2)
  assert.equal(r.workspaceSkipped, 0)
  assert.equal(r.workspacesCreated, 2)
  assert.equal(r.sessionsAttached, 2)
  assert.deepEqual(registry2.current.map(item => path.resolve(item.path)).sort(), [await fs.realpath(a2), await fs.realpath(b2)].sort())
  assert.deepEqual(registry2.current.flatMap(item => item.sessionIds).sort(), ['session-a', 'session-b'])
  const d2AFile = path.join(d2Root, projectKey(a2), 'session-a', 'session.v4.jsonl')
  const d2BFile = path.join(d2Root, projectKey(b2), 'session-b', 'session.v4.jsonl')
  assert.equal(await exists(d2AFile), true)
  assert.equal(await exists(d2BFile), true)
  assert.match(await fs.readFile(d2AFile, 'utf8'), /a1/)
  assert.ok((await fs.readFile(d2AFile, 'utf8')).includes(JSON.stringify(a2)))
  assert.match(await fs.readFile(d2BFile, 'utf8'), /b1/)
  assert.ok((await fs.readFile(d2BFile, 'utf8')).includes(JSON.stringify(b2)))

  // Device 1 selects only A; modifies A and B, creates unmanaged C.
  registry1.current = [{ id: 'wsa', path: a1, sessionIds: ['session-a'] }]
  const scope1A = scopeFor(d1Root, d1Repo, registry1, 'selected', [a1])
  const engine1 = engineFor('11111111-aaaa-bbbb-cccc-000000000001', d1Root, d1Repo, registry1, scope1A)
  await put(d1Root, a1, 'session-a', a1, 'a2')
  await put(d1Root, b1, 'session-b', b1, 'b2')
  await put(d1Root, c1, 'session-c', c1, 'c1')
  r = await engine1.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.mirrored, 1)
  assert.equal(r.workspaceFiltered, 2)
  assert.match(await remoteMirrorText(relOf(a1, 'session-a')), /a2/)
  assert.match(await remoteMirrorText(relOf(b1, 'session-b')), /b1/) // selected off => remote stays old
  let probe = runGit(['--git-dir', remote, 'cat-file', '-e', `main:sessions/${relOf(c1, 'session-c')}`])
  assert.notEqual(probe.code, 0)

  // Device 2 pulls: A is updated, B stays at its previous remote version.
  r = await engine2.pull()
  assert.equal(r.ok, true, r.error)
  assert.match(await fs.readFile(d2AFile, 'utf8'), /a2/)
  assert.equal(await exists(d2BFile), true)
  assert.match(await fs.readFile(d2BFile, 'utf8'), /b1/)

  // Device 1 deletes local selected A: real deletion is committed while B survives.
  await fs.rm(path.join(d1Root, relOf(a1, 'session-a')))
  r = await engine1.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.deleted, 1)
  probe = runGit(['--git-dir', remote, 'cat-file', '-e', `main:sessions/${relOf(a1, 'session-a')}`])
  assert.notEqual(probe.code, 0)
  assert.match(await remoteMirrorText(relOf(b1, 'session-b')), /b1/)

  // Device 2 pull sees the deletion (A's owner on device 1 pushed it) and prunes the unchanged restored copy.
  r = await engine2.pull()
  assert.equal(r.ok, true, r.error)
  assert.equal(await exists(d2AFile), false)

  // B still exists on the other device, so it must be kept locally.
  assert.equal(await exists(d2BFile), true)
})
