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
import { projectKey, normalizeCwdMap } from '../lib/cwdmap.mjs'

const TMP = path.join(os.tmpdir(), `dsh-deliverables-engine-${process.pid}`)
const bundledGit = process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'tools', 'mingit', 'cmd', 'git.exe') : ''
const GIT = bundledGit && existsSync(bundledGit) ? bundledGit : 'git'
const remote = path.join(TMP, 'remote.git')
const ws1 = path.join(TMP, 'device1', 'ProjectAlpha')
const ws2 = path.join(TMP, 'device2', 'ProjectAlpha')
const dsh1 = path.join(TMP, 'dsh1'), dsh2 = path.join(TMP, 'dsh2')
const root1 = path.join(dsh1, 'sessions'), root2 = path.join(dsh2, 'sessions')
const repo1 = path.join(TMP, 'repo1'), repo2 = path.join(TMP, 'repo2')
const key = projectKey(ws1)

function runGit(args, opts = {}) {
  const binary = opts.binary === true
  const r = spawnSync(GIT, args, {
    cwd: opts.cwd, encoding: binary ? undefined : 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true,
    timeout: opts.timeoutMs,
  })
  if (r.error) throw r.error
  return { code: r.status ?? 1, stdout: r.stdout ?? (binary ? Buffer.alloc(0) : ''), stderr: r.stderr === undefined ? '' : String(r.stderr) }
}
function gitText(args, cwd) { return runGit(args, { cwd }) }
function engineFor(deviceId, dshRoot, root, repo, registry, scope, cwdMap = [], forkCalls = []) {
  const deps = {
    git: new GitBackend({ repoDir: repo, remote, branch: 'main', commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot: root, repoDir: repo, remote, branch: 'main', deviceId, cwdMap,
    dshRoot, syncDeliverables: true, getRegistry: () => ({ list: () => registry.current }),
    followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0,
    reportMeta: () => {}, reportError: (e) => console.error('ENGINE ERROR', e),
    logger: { debug() {}, info() {}, warn() {}, error() {} }, onForks: async (list) => { forkCalls.push(...list) },
    workspaceScope: scope, repairAfterPull: false,
  }
  return new SyncEngine(deps)
}
function scopeFor(dshRoot, root, repo, registry, paths, cwdMap = []) {
  return new WorkspaceScope({ mode: 'selected', paths, sessionRoot: root, repoDir: repo, cwdMap, getRegistry: () => ({ list: () => registry.current }) })
}
async function forkFiles(dir) {
  return (await fs.readdir(dir)).filter(name => name.includes('.remote-fork-'))
}

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  for (const dir of [ws1, ws2, dsh1, dsh2, root1, root2, repo1, repo2]) await fs.mkdir(dir, { recursive: true })
  const init = gitText(['init', '--bare', '-b', 'main', remote], TMP)
  assert.equal(init.code, 0, init.stderr)
  await fs.mkdir(path.join(ws1, 'docs'), { recursive: true })
  await fs.writeFile(path.join(ws1, 'docs', 'plan.txt'), 'alpha v1\n')
  await fs.writeFile(path.join(ws1, 'notes.md'), '# Alpha\n')
  await fs.writeFile(path.join(ws1, '.env'), 'TOKEN=local-only\n')
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }).catch(() => {}) })

test('plain engine: opt-in file push/pull, cwd-mapped restore, and rejected-push conflict keeps both versions', { timeout: 120000 }, async () => {
  const reg1 = { current: [{ id: 'a', path: ws1, title: 'Alpha', sessionIds: [] }] }
  const forks1 = []
  const e1 = engineFor('11111111-aaaa-bbbb-cccc-000000000001', dsh1, root1, repo1, reg1, scopeFor(dsh1, root1, repo1, reg1, [ws1]), [], forks1)
  let r = await e1.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.syncDeliverables, true)
  assert.equal(r.deliverablesMirrored, 2)
  let show = gitText(['--git-dir', remote, 'show', `main:deliverables/${key}/files/docs/plan.txt`], TMP)
  assert.equal(show.code, 0, show.stderr)
  assert.equal(show.stdout, 'alpha v1\n')
  show = gitText(['--git-dir', remote, 'show', `main:deliverables/${key}/.workspace.json`], TMP)
  assert.equal(show.code, 0, show.stderr)
  assert.equal(show.stdout.includes('ProjectAlpha'), true, JSON.stringify(show))
  assert.notEqual(gitText(['--git-dir', remote, 'show', `main:deliverables/${key}/files/.env`], TMP).code, 0)
  r = await e1.status()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.deliverablesWorkspaces, 1)
  assert.equal(r.deliverablesMirrored, 0)

  const cwdMap = normalizeCwdMap([{ from: ws1, to: ws2 }])
  const reg2 = { current: [{ id: 'b', path: ws2, title: 'Alpha', sessionIds: [] }] }
  const forks2 = []
  const e2 = engineFor('22222222-aaaa-bbbb-cccc-000000000002', dsh2, root2, repo2, reg2, scopeFor(dsh2, root2, repo2, reg2, [ws2], cwdMap), cwdMap, forks2)
  r = await e2.pull()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.syncDeliverables, true)
  assert.equal(r.deliverablesRestored, 2)
  assert.equal(await fs.readFile(path.join(ws2, 'docs', 'plan.txt'), 'utf8'), 'alpha v1\n')
  assert.equal(await fs.readFile(path.join(ws2, 'notes.md'), 'utf8'), '# Alpha\n')
  assert.equal(await forkFiles(path.join(ws2, 'docs')).then(x => x.length), 0)
  assert.deepEqual(forks2, [])

  // Device 2 publishes v2.
  await fs.writeFile(path.join(ws2, 'docs', 'plan.txt'), 'beta v2\n')
  r = await e2.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(r.deliverablesMirrored, 1)

  // Device 1 independently edits the same file and pushes. The rejected push must
  // reconcile without losing either local change or remote version.
  await fs.writeFile(path.join(ws1, 'docs', 'plan.txt'), 'alpha local v1b\n')
  r = await e1.push()
  assert.equal(r.ok, true, r.error)
  assert.equal(await fs.readFile(path.join(ws1, 'docs', 'plan.txt'), 'utf8'), 'alpha local v1b\n')
  const names = await forkFiles(path.join(ws1, 'docs'))
  assert.equal(names.length, 1, `expected one remote conflict copy, got ${names}`)
  assert.equal(await fs.readFile(path.join(ws1, 'docs', names[0]), 'utf8'), 'beta v2\n')
  // Session fork callbacks must never receive a deliverables/ path.
  assert.equal(forks1.length, 0, `unexpected session fork callback: ${forks1}`)

  // Remote now has local winner plus the remote alternative preserved as a fork.
  show = gitText(['--git-dir', remote, 'show', `main:deliverables/${key}/files/docs/plan.txt`], TMP)
  assert.equal(show.stdout, 'alpha local v1b\n')
  const tree = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main'], TMP).stdout
  assert.match(tree, /deliverables\/[^\n]+\/files\/docs\/plan\.txt\.remote-fork-/u)
})
