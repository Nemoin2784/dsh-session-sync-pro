// @ts-nocheck -- real-Git two-device fixture in isolated temporary directories.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { GitBackend } from '../lib/git.mjs'
import { SyncEngine } from '../lib/engine.mjs'
import { WorkspaceScope } from '../lib/workspace-scope.mjs'
import { projectKey } from '../lib/cwdmap.mjs'
import { readDefaultWorkspaceMaps } from '../lib/default-maps.mjs'

const TMP = path.join(os.tmpdir(), `dshdp-${process.pid}`)
const bundledGit = process.env.DSH_HOME ? path.join(process.env.DSH_HOME, 'tools', 'mingit', 'cmd', 'git.exe') : ''
const GIT = bundledGit && existsSync(bundledGit) ? bundledGit : 'git'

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
function engineFor({ id, dshRoot, sessionRoot, repoDir, remote, branch, scope, getRegistry, workspaceDefaultRoot }) {
  return new SyncEngine({
    git: new GitBackend({ repoDir, remote, branch, commitName: 'test', commitEmail: 'test@local', run: runGit, timeoutMs: 30000 }),
    sessionRoot, repoDir, remote, branch, deviceId: id, cwdMap: [], dshRoot, workspaceDefaultRoot,
    syncDeliverables: true, getRegistry, followSessionSymlinks: false, isSessionLive: () => false, importMode: 'all',
    readLocalArchiveSet: async () => new Set(), forkRetentionDays: 0, reportMeta: () => {}, reportError: () => {},
    logger: { debug() {}, info() {}, warn() {}, error() {} }, onForks: async () => {},
    workspaceScope: scope, repairAfterPull: false, autoCreateRoots: null,
  })
}

test('new pull workspace, session projection, and file round-trip use Documents without leaking a second mirror identity', { timeout: 120000 }, async () => {
  const base = path.join(TMP, 'workflow')
  const remote = path.join(base, 'remote.git')
  const dsh1 = path.join(base, 'device1-dsh'), dsh2 = path.join(base, 'device2-dsh')
  const root1 = path.join(base, 'device1-sessions'), root2 = path.join(base, 'device2-sessions')
  const repo1 = path.join(base, 'device1-repo'), repo2 = path.join(base, 'device2-repo')
  const origin = path.join(base, 'origin', 'My Project')
  const documents = path.join(base, 'device2-home', 'Documents')
  await fs.mkdir(base, { recursive: true })
  for (const dir of [origin, dsh1, dsh2, root1, root2, documents]) await fs.mkdir(dir, { recursive: true })
  gitText(['init', '--bare', '-b', 'main', remote])

  const sid = 'documents-projection-session'
  const sessionFile = path.join(root1, projectKey(origin), sid, 'session.v4.jsonl')
  await fs.mkdir(path.dirname(sessionFile), { recursive: true })
  await fs.writeFile(sessionFile, `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd: origin })}\n${JSON.stringify({ type: 'event', body: 'origin turn' })}\n`)
  await fs.writeFile(path.join(origin, 'original.txt'), 'origin file\n')
  const ws1 = { id: 'source', path: origin, title: 'My Project', sessionIds: [sid] }
  const registry1 = { list: () => [ws1] }
  const scope1 = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root1, repoDir: repo1, cwdMap: [], getRegistry: () => registry1 })
  const e1 = engineFor({ id: '11111111-0000-0000-0000-000000000011', dshRoot: dsh1, sessionRoot: root1, repoDir: repo1, remote, branch: 'main', scope: scope1, getRegistry: () => registry1 })
  const pushed = await e1.push()
  assert.equal(pushed.ok, true, pushed.error)

  // The origin directory is absent on the second simulated device.
  await fs.rm(origin, { recursive: true, force: true })
  const registry2 = []
  const api2 = {
    list: () => registry2,
    create: async (dir) => {
      const workspace = { id: `created-${registry2.length + 1}`, path: dir, title: path.basename(dir), sessionIds: [], async attachSession(id) { if (!this.sessionIds.includes(id)) this.sessionIds.push(id) } }
      registry2.push(workspace)
      return workspace
    },
  }
  gitText(['clone', remote, repo2])
  const scope2 = new WorkspaceScope({ mode: 'all', paths: [], sessionRoot: root2, repoDir: repo2, cwdMap: [], getRegistry: () => api2 })
  const e2 = engineFor({ id: '22222222-0000-0000-0000-000000000022', dshRoot: dsh2, sessionRoot: root2, repoDir: repo2, remote, branch: 'main', scope: scope2, getRegistry: () => api2, workspaceDefaultRoot: documents })
  const pulled = await e2.pull()
  assert.equal(pulled.ok, true, pulled.error)
  assert.equal(pulled.workspacesCreated, 1, JSON.stringify(pulled))
  assert.equal(pulled.workspacesCreatedFromSessions, 1)
  assert.equal(pulled.sessionsAttached, 1)
  assert.equal(registry2.length, 1)
  const created = registry2[0].path
  assert.equal(path.dirname(created).toLowerCase(), (await fs.realpath(documents)).toLowerCase())
  assert.match(path.basename(created), /^My Project-[0-9a-f]{8}$/u)
  assert.notEqual(created, origin)
  assert.deepEqual(registry2[0].sessionIds, [sid])
  assert.equal((await fs.readFile(path.join(created, 'original.txt'), 'utf8')).replace(/\r\n/gu, '\n'), 'origin file\n')
  const restoredFile = path.join(root2, projectKey(created), sid, 'session.v4.jsonl')
  assert.equal((await fs.readFile(restoredFile, 'utf8')).includes(JSON.stringify(created)), true)

  // Adding a local file and a new turn after auto-provisioning must map back to
  // the original project, not create a second Documents-named cloud project.
  await fs.writeFile(path.join(created, 'reply.txt'), 'reply from Documents workspace\n')
  await fs.writeFile(restoredFile, (await fs.readFile(restoredFile, 'utf8')) + `${JSON.stringify({ type: 'event', body: 'reply turn' })}\n`)
  const pushed2 = await e2.push()
  assert.equal(pushed2.ok, true, pushed2.error)
  const tree = gitText(['--git-dir', remote, 'ls-tree', '-r', '--name-only', 'main']).split(/\r?\n/u).filter(Boolean)
  const deliverableRoots = new Set(tree.filter(n => n.startsWith('deliverables/')).map(n => n.split('/')[1]))
  assert.deepEqual([...deliverableRoots], [projectKey(origin)])
  const sessionRoots = new Set(tree.filter(n => n.startsWith('sessions/')).map(n => n.split('/')[1]))
  assert.deepEqual([...sessionRoots], [projectKey(origin)], 'projected local session directories must not be uploaded as a second workspace')
  const manifest = JSON.parse(gitText(['--git-dir', remote, 'show', `main:deliverables/${projectKey(origin)}/.workspace.json`]))
  assert.equal(manifest.path, origin)
  assert.match(gitText(['--git-dir', remote, 'show', `main:deliverables/${projectKey(origin)}/files/reply.txt`]), /reply from Documents workspace/u)
  const remoteLog = gitText(['--git-dir', remote, 'show', `main:sessions/${projectKey(origin)}/${sid}/session.v4.jsonl`])
  assert.match(remoteLog, /reply turn/u)
  assert.doesNotMatch(remoteLog, /Documents[\x22]/u, 'projected cwd must be canonicalized back to the origin header')

  // Device-local reverse mappings live under .git, outside version control.
  const persisted = (await readDefaultWorkspaceMaps(repo2)).map(({ from, to }) => ({ from, to }))
  assert.deepEqual(persisted, [{ from: origin, to: await fs.realpath(created) }])
  assert.equal(gitText(['-C', repo2, 'status', '--porcelain']).trim(), '')
})

test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }).catch(() => {}) })
