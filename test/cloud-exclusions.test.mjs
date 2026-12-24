// @ts-nocheck -- real-Git multi-device fixture with isolated temporary directories.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { GitBackend } from '../lib/git.mjs'
import { SyncEngine } from '../lib/engine.mjs'
import { WorkspaceScope } from '../lib/workspace-scope.mjs'
import { normalizeCwdMap, projectKey } from '../lib/cwdmap.mjs'
import { ensureRemoteWorkspaces } from '../lib/cloud-workspaces.mjs'
import { restoreDeliverables } from '../lib/deliverables.mjs'
import { workspaceTombstoneHash } from '../lib/tombstones.mjs'

const TMP = path.join(os.tmpdir(), `dsh-cloud-exclusions-${process.pid}`)
const bundledGit = process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'tools', 'mingit', 'cmd', 'git.exe') : ''
const GIT = bundledGit && existsSync(bundledGit) ? bundledGit : 'git'
const remote = path.join(TMP, 'remote.git')
const dsh1 = path.join(TMP, 'dsh1'), dsh2 = path.join(TMP, 'dsh2')
const root1 = path.join(dsh1, 'sessions'), root2 = path.join(dsh2, 'sessions')
const repo1 = path.join(TMP, 'dsh1-repo'), repo2 = path.join(TMP, 'dsh2-repo')
const device2 = path.join(TMP, 'device2')
const dev1 = name => path.join(TMP, 'device1', name)
const dev2 = name => path.join(device2, name)
const keep1 = dev1('KeepProject'), quiet1 = dev1('QuietProject'), excluded1 = dev1('ExcludedProject')
const keep2 = dev2('KeepProject'), quiet2 = dev2('QuietProject'), excluded2 = dev2('ExcludedProject')

function runGit(args, opts = {}) {
  const r = spawnSync(GIT, args, {
    cwd: opts.cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true,
  })
  if (r.error) throw r.error
  return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}
function gitText(args, cwd = TMP) {
  const r = runGit(args, { cwd })
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
function logText(sid, cwd, body) {
  return `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd })}\n${JSON.stringify({ type: 'event', body })}\n`
}
async function putSession(root, cwd, sid, body) {
  const file = path.join(root, projectKey(cwd), sid, 'session.v4.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, logText(sid, cwd, body))
  return file
}
async function exists(file) {
  try { await fs.access(file); return true } catch { return false }
}
function makeEngine(deviceId, dshRoot, root, repo, registry, scope, extra = {}) {
  const deps = {
    git: new GitBackend({ repoDir: repo, remote, branch: 'main', commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot: root, repoDir: repo, remote, branch: 'main', deviceId, cwdMap: extra.cwdMap ?? [], dshRoot,
    syncDeliverables: true, getRegistry: () => registry,
    followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0,
    reportMeta: () => {}, reportError: () => {},
    logger: { debug() {}, info() {}, warn(...args) { if (process.env.DSH_SYNC_DEBUG) console.error(...args) }, error(...args) { if (process.env.DSH_SYNC_DEBUG) console.error(...args) } }, onForks: async () => {},
    workspaceScope: scope, repairAfterPull: false,
    autoCreateRoots: [device2],
    ...extra,
  }
  return new SyncEngine(deps)
}

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  for (const dir of [keep1, quiet1, excluded1, dsh1, dsh2, root1, root2, device2]) await fs.mkdir(dir, { recursive: true })
  gitText(['init', '--bare', '-b', 'main', remote])
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }).catch(() => {}) })

test('pull restores every non-excluded workspace even when upload selection is narrower; file pull stays independent', { timeout: 120000 }, async () => {
  // Device 1 uploads all three workspaces (default broad scope).
  const registry1 = [
    { id: 'k1', path: keep1, title: 'KeepProject', sessionIds: ['session-keep'] },
    { id: 'q1', path: quiet1, title: 'QuietProject', sessionIds: ['session-quiet'] },
    { id: 'e1', path: excluded1, title: 'ExcludedProject', sessionIds: ['session-excluded'] },
  ]
  await putSession(root1, keep1, 'session-keep', 'keep-secret-body')
  await putSession(root1, quiet1, 'session-quiet', 'quiet-secret-body')
  await putSession(root1, excluded1, 'session-excluded', 'excluded-secret-body')
  await fs.writeFile(path.join(keep1, 'keep.txt'), 'keep file stays local only until selected\n')
  await fs.writeFile(path.join(quiet1, 'quiet.txt'), 'quiet file must not be pulled to selected file scope\n')
  await fs.writeFile(path.join(excluded1, 'excluded.txt'), 'excluded file never arrives\n')
  const cwdMap = normalizeCwdMap([{ from: path.join(TMP, 'device1'), to: device2 }])
  const registry1Api = { list: () => registry1 }
  const scope1 = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root1, repoDir: repo1, cwdMap, getRegistry: () => registry1Api })
  const e1 = makeEngine('11111111-0000-0000-0000-000000000001', dsh1, root1, repo1, registry1Api, scope1, { cwdMap })
  const pushed = await e1.push()
  assert.equal(pushed.ok, true, pushed.error)
  const remoteNames = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  assert.equal(remoteNames.filter(n => n.startsWith('sessions/')).length, 3)
  assert.ok(remoteNames.filter(n => n.startsWith('deliverables/')).length >= 3)

  // Narrowing upload to KeepProject afterwards updates only KeepProject: it
  // neither uploads the new QuietProject turn nor deletes any remote workspace.
  await putSession(root1, quiet1, 'session-quiet', 'quiet-NEW-must-not-upload')
  await putSession(root1, keep1, 'session-keep', 'keep-updated-uploaded')
  const narrowScope1 = new WorkspaceScope({ mode: 'selected', paths: [keep1], sessionRoot: root1, repoDir: repo1, cwdMap, getRegistry: () => registry1Api })
  const e1Narrow = makeEngine('11111111-0000-0000-0000-000000000001', dsh1, root1, repo1, registry1Api, narrowScope1, { cwdMap })
  const narrowed = await e1Narrow.push()
  assert.equal(narrowed.ok, true, narrowed.error)
  const afterNarrow = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  assert.equal(afterNarrow.filter(n => n.startsWith('sessions/')).length, 3, 'unselected remote sessions survive a narrower upload')
  assert.ok(afterNarrow.filter(n => n.startsWith('deliverables/')).length >= 3, 'unselected remote files survive a narrower upload')
  const remoteKeepLog = gitText(['--git-dir', remote, 'show', `main:sessions/${projectKey(keep1)}/session-keep/session.v4.jsonl`])
  const remoteQuietLog = gitText(['--git-dir', remote, 'show', `main:sessions/${projectKey(quiet1)}/session-quiet/session.v4.jsonl`])
  assert.match(remoteKeepLog, /keep-updated-uploaded/u)
  assert.match(remoteQuietLog, /quiet-secret-body/u, 'unselected local turn is not uploaded')
  assert.doesNotMatch(remoteQuietLog, /quiet-NEW-must-not-upload/u)

  // Device 2 has no workspaces yet and only permits KeepProject to upload.
  // Session pull is wider: all cloud workspaces except the locally excluded one.
  // File pull is independently limited to KeepProject.
  const registry2 = []
  const makeRegistry2 = {
    list: () => registry2,
    create: async (dir) => {
      const workspace = { id: `created-${registry2.length + 1}`, path: dir, title: path.basename(dir), sessionIds: [], async attachSession(id) { if (!this.sessionIds.includes(id)) this.sessionIds.push(id) } }
      registry2.push(workspace)
      return workspace
    },
  }
  const scope2Upload = new WorkspaceScope({ mode: 'selected', paths: [keep2], sessionRoot: root2, repoDir: repo2, cwdMap, getRegistry: () => makeRegistry2 })
  const scope2Sessions = new WorkspaceScope({ mode: 'all', excludePaths: [excluded2], sessionRoot: root2, repoDir: repo2, cwdMap, getRegistry: () => makeRegistry2 })
  const scope2Files = new WorkspaceScope({ mode: 'selected', paths: [keep2], excludePaths: [excluded2], sessionRoot: root2, repoDir: repo2, cwdMap, getRegistry: () => makeRegistry2 })
  gitText(['clone', remote, repo2])
  const e2 = makeEngine('22222222-0000-0000-0000-000000000002', dsh2, root2, repo2, makeRegistry2, scope2Upload, { cwdMap, sessionPullScope: scope2Sessions, deliverablesPullScope: scope2Files })
  const pulled = await e2.pull()
  assert.equal(pulled.ok, true, pulled.error)
  assert.equal(pulled.restored, 2)
  assert.equal(pulled.workspacesCreated, 2)
  assert.equal(pulled.workspacesCreatedFromSessions, 2)
  assert.equal(pulled.sessionsAttached, 2)
  const createdByRealPath = new Map()
  for (const workspace of registry2) createdByRealPath.set(path.resolve(await fs.realpath(workspace.path)).toLowerCase(), workspace)
  const expectedKeys = await Promise.all([keep2, quiet2].map(async p => path.resolve(await fs.realpath(p)).toLowerCase()))
  assert.deepEqual([...createdByRealPath.keys()].sort(), expectedKeys.sort())
  const createdKeep = createdByRealPath.get(expectedKeys.find(k => path.basename(k) === 'keepproject'))
  const createdQuiet = createdByRealPath.get(expectedKeys.find(k => path.basename(k) === 'quietproject'))
  assert.deepEqual(createdKeep.sessionIds, ['session-keep'])
  assert.deepEqual(createdQuiet.sessionIds, ['session-quiet'])
  assert.equal(await exists(path.join(root2, projectKey(keep2), 'session-keep', 'session.v4.jsonl')), true)
  assert.equal(await exists(path.join(root2, projectKey(quiet2), 'session-quiet', 'session.v4.jsonl')), true)
  assert.equal(await exists(excluded2), false, 'explicit local exclusion is never auto-created')
  assert.equal(await exists(path.join(root2, projectKey(excluded2), 'session-excluded', 'session.v4.jsonl')), false)
  assert.equal((await fs.readFile(path.join(keep2, 'keep.txt'), 'utf8')).replace(/\r\n/gu, '\n'), 'keep file stays local only until selected\n')
  assert.equal(await exists(path.join(quiet2, 'quiet.txt')), false, 'unselected file scope is not downloaded even though the session workspace exists')
  assert.equal(await exists(path.join(excluded2, 'excluded.txt')), false)
})

test('unmapped cloud paths are provisioned beneath Documents, never at remote-named paths or inside DSH state', async () => {
  const root = path.join(TMP, 'guard-sessions'), repo = path.join(TMP, 'guard-repo')
  const allowed = path.join(TMP, 'guard-allowed'), dsh = path.join(TMP, 'guard-dsh')
  await fs.mkdir(root, { recursive: true })
  const outside = path.join(TMP, 'guard-outside', 'EvilProject')
  const insideDsh = path.join(dsh, 'EvilProject')
  for (const [sid, cwd] of [['outside', outside], ['inside-dsh', insideDsh]]) {
    const file = path.join(repo, 'sessions', projectKey(cwd), sid, 'session.v4.jsonl')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, logText(sid, cwd, 'remote-untrusted'))
  }
  const registry = []
  const stats = await ensureRemoteWorkspaces({
    repoDir: repo, sessionRoot: root, cwdMap: [], dshRoot: dsh, autoCreateRoots: [allowed], syncDeliverables: false,
    workspaceDefaultRoot: allowed,
    getRegistry: () => ({ list: () => registry, create: async (dir) => { registry.push({ path: dir }); return registry.at(-1) } }),
    sessionPullScope: new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root, repoDir: repo, getRegistry: () => ({ list: () => registry }) }),
  })
  assert.equal(stats.workspacesCreated, 2)
  assert.equal(stats.skippedUnsafe, 0)
  assert.equal(registry.length, 2)
  const realAllowed = (await fs.realpath(allowed)).toLowerCase()
  for (const { path: provisioned } of registry) {
    assert.equal(path.dirname(provisioned).toLowerCase(), realAllowed)
    assert.match(path.basename(provisioned), /^EvilProject-[0-9a-f]{8}$/u)
  }
  assert.notEqual(registry[0].path, registry[1].path, 'the same basename at different origins stays distinct')
  assert.equal(await exists(outside), false)
  assert.equal(await exists(insideDsh), false)
})

test('file-only cloud workspace is created from its mapped manifest path, not a same-named local workspace', { timeout: 30000 }, async () => {
  const base = path.join(TMP, 'file-only')
  const originRoot = path.join(base, 'origin-root')
  const targetRoot = path.join(base, 'mapped-root')
  const originPath = path.join(originRoot, 'Project')
  const expected = path.join(targetRoot, 'Project')
  const unrelated = path.join(base, 'unrelated', 'Project')
  await fs.mkdir(unrelated, { recursive: true })
  const repo = path.join(base, 'repo'), root = path.join(base, 'sessions'), dsh = path.join(base, 'dsh')
  const mirror = path.join(repo, 'deliverables', projectKey(originPath))
  await fs.mkdir(path.join(mirror, 'files'), { recursive: true })
  await fs.writeFile(path.join(mirror, '.workspace.json'), JSON.stringify({ version: 1, name: 'Project', path: originPath }))
  await fs.writeFile(path.join(mirror, 'files', 'note.txt'), 'restored into the mapped workspace only\n')
  const cwdMap = normalizeCwdMap([{ from: originRoot, to: targetRoot }])
  const registry = [{ id: 'unrelated', path: unrelated, title: 'Project', sessionIds: [] }]
  const api = {
    list: () => registry,
    create: async (dir) => {
      const workspace = { id: `created-${registry.length}`, path: dir, title: path.basename(dir), sessionIds: [], async attachSession() {} }
      registry.push(workspace)
      return workspace
    },
  }
  const scope = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root, repoDir: repo, cwdMap, getRegistry: () => api })
  const tombstones = { workspaceHashes: new Set(), sessionHashes: new Set() }
  const stats = await ensureRemoteWorkspaces({
    repoDir: repo, sessionRoot: root, cwdMap, platform: process.platform, dshRoot: dsh,
    autoCreateRoots: [base], syncDeliverables: true, getRegistry: () => api, tombstones,
    sessionPullScope: scope, deliverablesPullScope: scope,
  })
  assert.equal(stats.workspacesCreatedFromDeliverables, 1)
  assert.equal(stats.workspacesCreated, 1)
  assert.equal(registry.length, 2, 'the unrelated same-named workspace must not suppress the mapped target')
  assert.equal((await fs.stat(expected)).isDirectory(), true)
  const restored = await restoreDeliverables({
    repoDir: repo, sessionRoot: root, cwdMap, platform: process.platform, dshRoot: dsh,
    deviceId: '33333333-0000-0000-0000-000000000003', getRegistry: () => api, workspaceScope: scope,
  })
  assert.equal(restored.deliverablesRestored, 1, JSON.stringify(restored))
  assert.equal(restored.deliverablesDiverged, 0)
  assert.equal(await fs.readFile(path.join(expected, 'note.txt'), 'utf8'), 'restored into the mapped workspace only\n')
  assert.equal(await exists(path.join(unrelated, 'note.txt')), false, 'same-named unrelated workspace receives nothing')

  // Even if an unforgiving filesystem or interrupted sweep left the mirror
  // directory behind, a canonical workspace tombstone forbids re-provisioning.
  await fs.rm(expected, { recursive: true, force: true })
  const guarded = await ensureRemoteWorkspaces({
    repoDir: repo, sessionRoot: root, cwdMap, platform: process.platform, dshRoot: dsh,
    autoCreateRoots: [base], syncDeliverables: true, getRegistry: () => api,
    tombstones: { workspaceHashes: new Set([workspaceTombstoneHash(projectKey(originPath))]), sessionHashes: new Set() },
    sessionPullScope: scope, deliverablesPullScope: scope,
  })
  assert.equal(guarded.workspacesCreated, 0)
  assert.equal(guarded.workspacesCreatedFromDeliverables, 0)
  assert.equal(await exists(expected), false)
})

test('normalized cwdMap destinations authorize automatic creation, including the exact mapped workspace', { timeout: 30000 }, async () => {
  const base = path.join(TMP, 'mapped-production')
  const originRoot = path.join(base, 'origin-root')
  const targetRoot = path.join(base, 'different-drive', 'mapped-root')
  const repo = path.join(base, 'repo'), root = path.join(base, 'sessions'), dsh = path.join(base, 'dsh')
  const cwdMap = normalizeCwdMap([{ from: originRoot, to: targetRoot }])
  const nestedOrigin = path.join(originRoot, 'NestedProject')
  const fileOrigin = path.join(originRoot, 'FileOnlyProject')
  for (const [sid, cwd] of [['at-root', originRoot], ['nested', nestedOrigin]]) {
    const file = path.join(repo, 'sessions', projectKey(cwd), sid, 'session.v4.jsonl')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, logText(sid, cwd, 'mapped cloud session'))
  }
  const mirror = path.join(repo, 'deliverables', projectKey(fileOrigin))
  await fs.mkdir(path.join(mirror, 'files'), { recursive: true })
  await fs.writeFile(path.join(mirror, '.workspace.json'), JSON.stringify({ version: 1, name: 'FileOnlyProject', path: fileOrigin }))
  await fs.writeFile(path.join(mirror, 'files', 'note.txt'), 'mapped file workspace\n')
  const registry = []
  const api = {
    list: () => registry,
    create: async (dir) => {
      const workspace = { id: `created-${registry.length + 1}`, path: dir, title: path.basename(dir), sessionIds: [], async attachSession(id) { if (!this.sessionIds.includes(id)) this.sessionIds.push(id) } }
      registry.push(workspace)
      return workspace
    },
  }
  const scope = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root, repoDir: repo, cwdMap, getRegistry: () => api })
  // No injected autoCreateRoots: this mirrors the production plugin wiring,
  // where the only non-home authorization comes from the user's cwdMap.
  const stats = await ensureRemoteWorkspaces({
    repoDir: repo, sessionRoot: root, cwdMap, platform: process.platform, dshRoot: dsh,
    syncDeliverables: true, getRegistry: () => api,
    sessionPullScope: scope, deliverablesPullScope: scope,
  })
  assert.equal(stats.workspacesCreated, 3, JSON.stringify(stats))
  assert.equal(stats.workspacesCreatedFromSessions, 2, JSON.stringify(stats))
  assert.equal(stats.workspacesCreatedFromDeliverables, 1, JSON.stringify(stats))
  assert.equal(stats.sessionsAttached, 2)
  assert.equal(await exists(targetRoot), true, 'exact mapped destination is a workspace in its own right')
  assert.equal((await fs.stat(path.join(targetRoot, 'NestedProject'))).isDirectory(), true)
  assert.equal((await fs.stat(path.join(targetRoot, 'FileOnlyProject'))).isDirectory(), true)
  const realTargetRoot = await fs.realpath(targetRoot)
  assert.deepEqual(registry.map(w => w.path).sort(), [realTargetRoot, path.join(realTargetRoot, 'NestedProject'), path.join(realTargetRoot, 'FileOnlyProject')].sort())
})

test('implicit provisioning sends arbitrary home-like paths to the Documents root without touching host state', async () => {
  const base = path.join(TMP, 'home-safety')
  const repo = path.join(base, 'repo'), root = path.join(base, 'sessions'), dsh = path.join(base, 'dsh')
  const documents = path.join(base, 'Documents')
  const sentinel = `dsh-sync-audit-${process.pid}-must-not-exist`
  const home = os.homedir()
  const protectedTargets = [
    path.join(home, '.ssh', sentinel),
    path.join(home, '.config', 'autostart', sentinel),
    path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', sentinel),
  ]
  for (const [index, cwd] of protectedTargets.entries()) {
    const sid = `home-safe-${index}`
    const file = path.join(repo, 'sessions', projectKey(cwd), sid, 'session.v4.jsonl')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, logText(sid, cwd, 'hostile cloud metadata'))
  }
  const registry = []
  const granted = []
  const stats = await ensureRemoteWorkspaces({
    repoDir: repo, sessionRoot: root, cwdMap: [], dshRoot: dsh, workspaceDefaultRoot: documents, syncDeliverables: false,
    getRegistry: () => ({ list: () => registry, create: async (dir) => { granted.push(dir); registry.push({ path: dir }); return registry.at(-1) } }),
    sessionPullScope: new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root, repoDir: repo, getRegistry: () => ({ list: () => registry }) }),
  })
  assert.equal(stats.workspacesCreated, protectedTargets.length)
  assert.equal(stats.skippedUnsafe, 0)
  assert.equal(granted.length, protectedTargets.length)
  const realDocuments = (await fs.realpath(documents)).toLowerCase() + path.sep
  assert.ok(granted.every(dir => dir.toLowerCase().startsWith(realDocuments)))
  assert.ok(granted.every(dir => path.basename(dir).startsWith(sentinel)))
  for (const target of protectedTargets) assert.equal(await exists(target), false)
})
