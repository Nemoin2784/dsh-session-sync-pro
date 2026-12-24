// @ts-nocheck -- real-Git fixture with temporary filesystem configuration.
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
import { buildWorkspaceKeyAliases, canonicalWorkspaceKey, planWorkspaceForget, quarantineLocalTombstonedSessions, readTombstones, tombstoneHash, workspaceTombstoneHash, writeTombstones } from '../lib/tombstones.mjs'

const TMP = path.join(os.tmpdir(), `dsh-tombstones-${process.pid}`)
const bundledGit = process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'tools', 'mingit', 'cmd', 'git.exe') : ''
const GIT = bundledGit && existsSync(bundledGit) ? bundledGit : 'git'
const remote = path.join(TMP, 'remote.git')
const alpha1 = path.join(TMP, 'device1', 'AlphaProject')
const beta1 = path.join(TMP, 'device1', 'BetaProject')
const alpha2 = path.join(TMP, 'device2', 'AlphaProject')
const beta2 = path.join(TMP, 'device2', 'BetaProject')
const dsh1 = path.join(TMP, 'dsh1'), dsh2 = path.join(TMP, 'dsh2')
const root1 = path.join(dsh1, 'sessions'), root2 = path.join(dsh2, 'sessions')
const repo1 = path.join(TMP, 'repo1'), repo2 = path.join(TMP, 'repo2')
const keyA = projectKey(alpha1), keyB = projectKey(beta1)

function runGit(args, opts = {}) {
  const binary = opts.binary === true
  const r = spawnSync(GIT, args, {
    cwd: opts.cwd, encoding: binary ? undefined : 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true,
  })
  if (r.error) throw r.error
  return { code: r.status ?? 1, stdout: r.stdout ?? (binary ? Buffer.alloc(0) : ''), stderr: r.stderr === undefined ? '' : String(r.stderr) }
}
function gitText(args, cwd = TMP) {
  const r = runGit(args, { cwd })
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}
function logText(sid, cwd, body) {
  return `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd })}\n${JSON.stringify({ type: 'event', body })}\n`
}
async function put(root, cwd, sid, body) {
  const file = path.join(root, projectKey(cwd), sid, 'session.v4.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, logText(sid, cwd, body))
  return file
}
async function exists(file) {
  try { await fs.access(file); return true } catch { return false }
}
function engineFor(deviceId, dshRoot, root, repo, registry, scope, cwdMap = [], remoteUrl = remote) {
  const deps = {
    git: new GitBackend({ repoDir: repo, remote: remoteUrl, branch: 'main', commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot: root, repoDir: repo, remote: remoteUrl, branch: 'main', deviceId, cwdMap, dshRoot,
    syncDeliverables: true, getRegistry: () => ({ list: () => registry.current }),
    followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0,
    reportMeta: () => {}, reportError: () => {},
    logger: { debug() {}, info() {}, warn() {}, error() {} }, onForks: async () => {},
    workspaceScope: scope, repairAfterPull: false,
  }
  return new SyncEngine(deps)
}
function scopeFor(dshRoot, root, repo, registry) {
  return new WorkspaceScope({ mode: 'selected', paths: [alpha1, beta1], sessionRoot: root, repoDir: repo, cwdMap: [], getRegistry: () => ({ list: () => registry.current }) })
}

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  for (const dir of [alpha1, beta1, alpha2, beta2, dsh1, dsh2, root1, root2, repo1, repo2]) await fs.mkdir(dir, { recursive: true })
  gitText(['init', '--bare', '-b', 'main', remote])
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }).catch(() => {}) })

test('forget dry-run/apply pushes hashed tombstones, quarantines sessions, keeps deliverables, and propagates on pull', { timeout: 120000 }, async () => {
  const registry1 = { current: [{ id: 'a', path: alpha1, title: 'AlphaProject', sessionIds: ['session-alpha'] }, { id: 'b', path: beta1, title: 'BetaProject', sessionIds: ['session-beta'] }] }
  const scope1 = scopeFor(dsh1, root1, repo1, registry1)
  await fs.writeFile(path.join(alpha1, 'precious.txt'), 'workspace deliverable stays\n')
  const alphaFile1 = await put(root1, alpha1, 'session-alpha', 'alpha-only-secret')
  const betaFile1 = await put(root1, beta1, 'session-beta', 'beta-remains')
  const e1 = engineFor('11111111-aaaa-bbbb-cccc-000000000001', dsh1, root1, repo1, registry1, scope1)
  let r = await e1.push()
  assert.equal(r.ok, true, r.error)
  assert.ok(r.mirrored >= 2)
  const before = gitText(['--git-dir', remote, 'rev-parse', 'refs/heads/main']).trim()

  const dry = await e1.forgetWorkspace({ target: 'alphaproject' })
  assert.equal(dry.ok, true, dry.error)
  assert.equal(dry.apply, false)
  assert.deepEqual(dry.matchedWorkspaceKeys, [keyA])
  assert.deepEqual(dry.matchedSessionIds, ['session-alpha'])
  assert.ok(dry.mirrorPaths.length >= 1)
  assert.equal(await exists(alphaFile1), true, 'dry run leaves host session in place')
  assert.equal(gitText(['--git-dir', remote, 'rev-parse', 'refs/heads/main']).trim(), before, 'dry run does not push')

  const applied = await e1.forgetWorkspace({ target: 'AlphaProject', apply: true })
  assert.equal(applied.ok, true, applied.error)
  assert.equal(applied.pushed, true)
  assert.ok(applied.mirrorFilesRemoved >= 1)
  assert.deepEqual(applied.quarantined, [`${keyA}/session-alpha`])
  assert.equal(await exists(alphaFile1), false)
  assert.equal(await exists(betaFile1), true)
  assert.equal(await fs.readFile(path.join(alpha1, 'precious.txt'), 'utf8'), 'workspace deliverable stays\n')
  assert.ok(applied.quarantined.length === 1)
  const qRoot = path.join(repo1, '.git', 'dsh-session-sync-quarantine')
  async function walk(dir) {
    const out = []
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...await walk(full))
      else out.push(full)
    }
    return out
  }
  const quarantined = await walk(qRoot)
  assert.equal(quarantined.length, 1)
  assert.match(await fs.readFile(quarantined[0], 'utf8'), /alpha-only-secret/)

  const names = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  assert.equal(names.some(name => name.startsWith(`sessions/${keyA}/`)), false)
  assert.equal(names.includes(`sessions/${keyB}/session-beta/session.v4.jsonl`), true)
  const tombstoned = names.filter(name => name.startsWith('tombstones/'))
  assert.ok(tombstoned.length >= 2)
  const tombText = gitText(['--git-dir', remote, 'show', `main:tombstones/workspace-${workspaceTombstoneHash(keyA)}.json`])
  assert.match(tombText, /"version": 1/)
  assert.equal(tombText.includes('AlphaProject'), false)
  assert.equal(tombText.includes(keyA), false)

  const registry2 = { current: [{ id: 'a2', path: alpha2, title: 'AlphaProject', sessionIds: [] }, { id: 'b2', path: beta2, title: 'BetaProject', sessionIds: [] }] }
  const scope2 = new WorkspaceScope({ mode: 'selected', paths: [alpha2, beta2], sessionRoot: root2, repoDir: repo2, cwdMap: [{ from: TMP + '\\device1', to: TMP + '\\device2' }], getRegistry: () => ({ list: () => registry2.current }) })
  const e2 = engineFor('22222222-aaaa-bbbb-cccc-000000000002', dsh2, root2, repo2, registry2, scope2)
  // Seed device 2 from the pre-forget remote snapshot.
  gitText(['clone', remote, repo2])
  await fs.mkdir(root2, { recursive: true })
  const a2File = await put(root2, alpha2, 'session-alpha', 'alpha-old-on-device2')
  const b2File = await put(root2, beta2, 'session-beta', 'beta-remains')
  assert.equal(await exists(a2File), true)
  // Device 2 now pulls the tombstones; both its stale local copy and remote copy remain forgotten.
  const pulled = await e2.pull()
  assert.equal(pulled.ok, true, pulled.error)
  assert.equal(await exists(a2File), false)
  assert.equal(await exists(b2File), true)
  const pushedAgain = await e2.push()
  assert.equal(pushedAgain.ok, true, pushedAgain.error)
  const after = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  assert.equal(after.some(name => name.startsWith(`sessions/${keyA}/`)), false, 'push after forget never resurrects forgotten sessions')
  assert.ok(after.filter(name => name.startsWith('tombstones/')).length >= 2, 'tombstones survive later pushes')
  const parsed = await readTombstones(repo2)
  assert.ok(parsed.workspaceHashes.has(workspaceTombstoneHash(keyA)))
  assert.ok(parsed.sessionHashes.has(tombstoneHash('session-alpha')))
})

test('deterministic tombstones merge without plaintext workspace names', async () => {
  const repo = path.join(TMP, 'tomb-unit')
  await fs.mkdir(repo, { recursive: true })
  const first = await writeTombstones(repo, { workspaceKeys: ['--C-alpha--'], sessionIds: ['session-a'] })
  assert.equal(first.files.length, 2)
  const again = await writeTombstones(repo, { workspaceKeys: ['--C-alpha--'], sessionIds: ['session-a'] })
  assert.equal(again.written, 0)
  const all = await fs.readdir(path.join(repo, 'tombstones'))
  const bodies = await Promise.all(all.map(name => fs.readFile(path.join(repo, 'tombstones', name), 'utf8')))
  assert.equal(bodies.some(body => body.includes('alpha') || body.includes('session-a')), false)
})

test('mapped workspaces quarantine stale local sessions and canonical tombstones block resurrection', { timeout: 120000 }, async () => {
  const base = path.join(TMP, 'mapped')
  const originRoot = path.join(base, 'origin-pc')
  const targetRoot = path.join(base, 'target-pc')
  const originAlpha = path.join(originRoot, 'Nested', 'AlphaMapped')
  const targetAlpha = path.join(targetRoot, 'Nested', 'AlphaMapped')
  const targetBeta = path.join(targetRoot, 'Nested', 'BetaMapped')
  const remoteMapped = path.join(TMP, 'mapped-remote.git')
  const dshA = path.join(base, 'dshA'), dshB = path.join(base, 'dshB')
  const rootA = path.join(dshA, 'sessions'), rootB = path.join(dshB, 'sessions')
  const repoA = path.join(base, 'repoA'), repoB = path.join(base, 'repoB')
  const maps = normalizeCwdMap([{ from: originRoot, to: targetRoot }])
  for (const dir of [originAlpha, targetAlpha, targetBeta, dshA, dshB, rootA, rootB, repoA, repoB]) await fs.mkdir(dir, { recursive: true })
  gitText(['init', '--bare', '-b', 'main', remoteMapped])
  const registryA = { current: [{ id: 'ma', path: originAlpha, title: 'AlphaMapped', sessionIds: [] }, { id: 'mb', path: path.join(originRoot, 'Nested', 'BetaMapped'), title: 'BetaMapped', sessionIds: [] }] }
  const registryB = { current: [{ id: 'ta', path: targetAlpha, title: 'AlphaMapped', sessionIds: [] }, { id: 'tb', path: targetBeta, title: 'BetaMapped', sessionIds: [] }] }
  const depsA = {
    followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0,
    reportMeta: () => {}, reportError: () => {}, logger: { debug() {}, info() {}, warn() {}, error() {} }, onForks: async () => {},
    repairAfterPull: false, workspaceScope: undefined,
  }
  const eA = new SyncEngine({
    ...depsA,
    git: new GitBackend({ repoDir: repoA, remote: remoteMapped, branch: 'main', commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot: rootA, repoDir: repoA, remote: remoteMapped, branch: 'main', deviceId: '11111111-aaaa-bbbb-cccc-000000000001', cwdMap: maps, dshRoot: dshA,
    syncDeliverables: false, getRegistry: () => ({ list: () => registryA.current }),
  })
  const seedId = 'session-mapped-uploaded'
  await put(rootA, originAlpha, seedId, 'canonical mapped content')
  const firstPush = await eA.push()
  assert.equal(firstPush.ok, true, firstPush.error)
  gitText(['clone', remoteMapped, repoB])
  const scopeB = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: rootB, repoDir: repoB, cwdMap: maps, getRegistry: () => ({ list: () => registryB.current }) })
  const eB = engineFor('22222222-aaaa-bbbb-cccc-000000000002', dshB, rootB, repoB, registryB, scopeB, maps, remoteMapped)
  // This local-only session never reached the remote. Only the canonical
  // workspace tombstone (target key mapped back to origin key) can identify it.
  const localStale = await put(rootB, targetAlpha, 'session-mapped-local-only', 'never uploaded from target pc')
  const betaB = await put(rootB, targetBeta, 'session-beta-mapped', 'other mapped project stays')
  const dry = await eA.forgetWorkspace({ target: 'alphamapped' })
  assert.equal(dry.ok, true, dry.error)
  assert.equal(dry.matchedWorkspaceKeys.includes(projectKey(originAlpha)), true)
  assert.deepEqual(dry.tombstoneWorkspaceKeys, [projectKey(originAlpha)])
  const forgotten = await eA.forgetWorkspace({ target: 'alphamapped', apply: true })
  assert.equal(forgotten.ok, true, forgotten.error)
  const alias = buildWorkspaceKeyAliases({ cwdMap: maps, getRegistry: () => ({ list: () => registryB.current }) })
  assert.equal(canonicalWorkspaceKey(projectKey(targetAlpha), alias), projectKey(originAlpha))
  const pulled = await eB.pull()
  assert.equal(pulled.ok, true, JSON.stringify(pulled))
  const mirroredMarkers = await readTombstones(repoB)
  assert.ok(mirroredMarkers.workspaceHashes.has(workspaceTombstoneHash(projectKey(originAlpha))))
  assert.equal(mirroredMarkers.workspaceHashes.has(workspaceTombstoneHash(projectKey(targetAlpha))), false)
  assert.equal(await exists(localStale), false, 'mapped stale local session is quarantined')
  assert.equal(await exists(betaB), true, 'unrelated mapped workspace remains')
  const repushed = await eB.push()
  assert.equal(repushed.ok, true, repushed.error)
  const names = gitText(['--git-dir', remoteMapped, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  assert.equal(names.some(name => name.startsWith(`sessions/${projectKey(originAlpha)}/`)), false, 'canonical forgotten workspace stays absent')
  assert.equal(names.some(name => name.startsWith(`sessions/${projectKey(targetAlpha)}/`)), false, 'mapped local key is not re-uploaded')
  assert.equal(names.some(name => name.startsWith(`sessions/${projectKey(targetBeta)}/`)), true, 'other mapped workspace still uploads')
})

test('quarantine preserves a live host session untouched and never touches non-session files', async () => {
  const root = path.join(TMP, 'live-root')
  const repo = path.join(TMP, 'live-repo')
  const key = '--C-live--'
  const liveFile = path.join(root, key, 'session-live', 'session.v4.jsonl')
  const idleFile = path.join(root, key, 'session-idle', 'session.v4.jsonl')
  await fs.mkdir(path.dirname(liveFile), { recursive: true })
  await fs.mkdir(path.dirname(idleFile), { recursive: true })
  await fs.writeFile(liveFile, 'live bytes')
  await fs.writeFile(idleFile, 'idle bytes')
  await writeTombstones(repo, { workspaceKeys: [key], sessionIds: ['session-live', 'session-idle'] })
  const markers = await readTombstones(repo)
  const moved = await quarantineLocalTombstonedSessions({
    repoDir: repo, sessionRoot: root, tombstones: markers,
    isSessionLive: id => id === 'session-live',
  })
  assert.deepEqual(moved.keptLive, [`${key}/session-live`])
  assert.deepEqual(moved.quarantined, [`${key}/session-idle`])
  assert.equal(await fs.readFile(liveFile, 'utf8'), 'live bytes')
  assert.equal(await exists(idleFile), false)
})

test('workspace forget refuses an ambiguous substring and accepts exact keys', async () => {
  const repo = path.join(TMP, 'plan-repo')
  const sessionRoot = path.join(TMP, 'plan-sessions')
  const older = '--C-work-old--'
  const shorter = '--C-work--'
  for (const key of [older, shorter]) {
    await fs.mkdir(path.join(repo, 'sessions', key, `session-${key.slice(2, -2)}`), { recursive: true })
    await fs.mkdir(path.join(sessionRoot, key), { recursive: true })
  }
  await assert.rejects(
    planWorkspaceForget({ repoDir: repo, sessionRoot, target: 'work' }),
    /workspace target "work" is ambiguous.*C-work--.*C-work-old--|workspace target "work" is ambiguous.*C-work-old--.*C-work--/,
  )
  const exact = await planWorkspaceForget({ repoDir: repo, sessionRoot, target: older })
  assert.deepEqual(exact.matchedWorkspaceKeys, [older])
  assert.deepEqual(exact.tombstoneWorkspaceKeys, [older])
  assert.deepEqual(exact.matchedSessionIds, ['session-C-work-old'])
  const uniqueSubstring = await planWorkspaceForget({ repoDir: repo, sessionRoot, target: 'work-old' })
  assert.deepEqual(uniqueSubstring.matchedWorkspaceKeys, [older])
})

test('workspace forget groups origin and mapped local aliases as one target', async () => {
  const repo = path.join(TMP, 'alias-plan-repo')
  const sessionRoot = path.join(TMP, 'alias-plan-sessions')
  const origin = '--C-origin--'
  const local = '--C-local--'
  await fs.mkdir(path.join(repo, 'sessions', origin, 'session-origin'), { recursive: true })
  await fs.mkdir(path.join(sessionRoot, local, 'session-local'), { recursive: true })
  const lookup = process.platform === 'win32' ? local.toLowerCase() : local
  const aliases = new Map([[lookup, origin]])
  const plan = await planWorkspaceForget({ repoDir: repo, sessionRoot, target: local, workspaceKeyAliases: aliases })
  assert.deepEqual(plan.matchedWorkspaceKeys, [origin, local].sort())
  assert.deepEqual(plan.tombstoneWorkspaceKeys, [origin])
  assert.deepEqual(plan.matchedSessionIds, ['session-local', 'session-origin'])
  assert.ok(plan.mirrorPaths.includes(`sessions/${origin}`))
})
