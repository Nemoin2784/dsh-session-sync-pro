// @ts-nocheck -- temporary filesystem fixtures are intentionally dynamic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  mirrorDeliverables, restoreDeliverables, deliverablesKey,
  isUnsafeWorkspace, canonicalWorkspacePath, emptyDeliverablesMirrorStats,
} from '../lib/deliverables.mjs'
import { projectKey } from '../lib/cwdmap.mjs'

const ROOT = path.join(os.tmpdir(), `dsh-deliverables-unit-${process.pid}`)
const A = path.join(ROOT, 'a', 'ProjectA')
const B = path.join(ROOT, 'b', 'ProjectB')
const dshA = path.join(ROOT, 'dshA')
const repoA = path.join(ROOT, 'repoA')
const dshB = path.join(ROOT, 'dshB')
const repoB = path.join(ROOT, 'repoB')
const exists = p => existsSync(p)

test.before(async () => {
  await fs.rm(ROOT, { recursive: true, force: true })
  await fs.mkdir(path.join(A, 'notes'), { recursive: true })
  await fs.mkdir(path.join(A, 'node_modules', 'pkg'), { recursive: true })
  await fs.mkdir(path.join(A, '.git'), { recursive: true })
  await fs.mkdir(path.join(B, 'notes'), { recursive: true })
  await fs.mkdir(path.join(dshA, 'sessions'), { recursive: true })
  await fs.mkdir(path.join(dshB, 'sessions'), { recursive: true })
  await fs.writeFile(path.join(A, 'notes', 'plan.txt'), 'remote plan v1\n')
  await fs.writeFile(path.join(A, 'data.bin'), Buffer.from([0, 1, 2, 255]))
  await fs.writeFile(path.join(A, '.env.example'), 'EXAMPLE=1\n')
  await fs.writeFile(path.join(A, '.env'), 'SECRET=do-not-upload\n')
  await fs.writeFile(path.join(A, 'id_rsa'), 'PRIVATE KEY do-not-upload\n')
  await fs.writeFile(path.join(A, 'node_modules', 'pkg', 'index.js'), 'dependency')
  await fs.writeFile(path.join(A, '.git', 'config'), 'git metadata')
  await fs.writeFile(path.join(B, '.env'), 'LOCAL_SECRET=keep\n')
})
test.after(async () => { await fs.rm(ROOT, { recursive: true, force: true }) })

test('mirror is opt-in safe: selected workspace only, skips credentials/dependencies, propagates real deletion', async () => {
  const registry = [{ id: 'a', path: A, title: 'Alpha', sessionIds: [] }]
  const deps = {
    repoDir: repoA, sessionRoot: path.join(dshA, 'sessions'), dshRoot: dshA,
    deviceId: '11111111-aaaa-bbbb-cccc-000000000001', cwdMap: [],
    workspaceScope: { mode: 'selected', paths: [A], getRegistry: () => ({ list: () => registry }) },
    getRegistry: () => ({ list: () => registry }),
  }
  // Disabled path is represented by an empty result and must never delete anything.
  assert.deepEqual(emptyDeliverablesMirrorStats().deleted, [])
  let stats = await mirrorDeliverables(deps)
  const key = deliverablesKey(A, [])
  assert.equal(key, projectKey(A))
  assert.equal(stats.workspaces, 1)
  assert.equal(stats.mirrored, 3)
  assert.equal(stats.skippedSensitive, 2)
  const mirrorRoot = path.join(repoA, 'deliverables', key, 'files')
  assert.equal(await fs.readFile(path.join(mirrorRoot, 'notes', 'plan.txt'), 'utf8'), 'remote plan v1\n')
  assert.equal(await fs.readFile(path.join(mirrorRoot, '.env.example'), 'utf8'), 'EXAMPLE=1\n')
  assert.equal(await fs.readFile(path.join(mirrorRoot, 'data.bin')).then(b => b.equals(Buffer.from([0, 1, 2, 255]))), true)
  assert.equal(exists(path.join(mirrorRoot, '.env')), false)
  assert.equal(exists(path.join(mirrorRoot, 'id_rsa')), false)
  assert.equal(exists(path.join(mirrorRoot, 'node_modules')), false)
  assert.equal(exists(path.join(mirrorRoot, '.git')), false)
  const manifest = JSON.parse(await fs.readFile(path.join(repoA, 'deliverables', key, '.workspace.json'), 'utf8'))
  // The deliverable manifest records the origin path so another device can
  // recreate a workspace that only exists in the cloud.
  assert.deepEqual(manifest, { version: 1, name: 'ProjectA', path: path.normalize(A) })

  // An unchanged second mirror is byte-idempotent and writes nothing.
  stats = await mirrorDeliverables(deps)
  assert.equal(stats.mirrored, 0)
  assert.equal(stats.unchanged, 3)

  // Local edit propagates; a local removal propagates as a repository removal.
  await fs.writeFile(path.join(A, 'notes', 'plan.txt'), 'remote plan v2\n')
  await fs.rm(path.join(A, 'data.bin'))
  await fs.writeFile(path.join(A, 'fresh.txt'), 'fresh from A\n')
  stats = await mirrorDeliverables(deps)
  assert.equal(stats.mirrored, 2)
  assert.ok(stats.deleted.includes(`${key}/files/data.bin`))
  assert.equal(await fs.readFile(path.join(mirrorRoot, 'notes', 'plan.txt'), 'utf8'), 'remote plan v2\n')
  assert.equal(exists(path.join(mirrorRoot, 'data.bin')), false)

  assert.equal(isUnsafeWorkspace(A, deps), false)
  assert.equal(isUnsafeWorkspace(path.join(dshA, 'project'), deps), true)
  assert.equal(isUnsafeWorkspace(path.dirname(repoA), deps), true)
  assert.equal(isUnsafeWorkspace(path.parse(path.resolve(A)).root, deps), true)
})

test('restore maps cwd, keeps local differences as one stable fork, never overwrites or deletes local data', async () => {
  const cwdMap = [{ from: A, to: B }]
  assert.equal(canonicalWorkspacePath(B, cwdMap), A)
  assert.equal(deliverablesKey(B, cwdMap), deliverablesKey(A, []))
  await fs.mkdir(repoB, { recursive: true })
  await fs.cp(path.join(repoA, 'deliverables'), path.join(repoB, 'deliverables'), { recursive: true })
  const registry = [{ id: 'b', path: B, title: 'Alpha', sessionIds: [] }]
  const deps = {
    repoDir: repoB, sessionRoot: path.join(dshB, 'sessions'), dshRoot: dshB,
    deviceId: '22222222-aaaa-bbbb-cccc-000000000002', cwdMap,
    workspaceScope: { mode: 'selected', paths: [B], getRegistry: () => ({ list: () => registry }) },
    getRegistry: () => ({ list: () => registry }),
  }
  await fs.writeFile(path.join(B, 'notes', 'plan.txt'), 'local plan stays\n')
  await fs.writeFile(path.join(B, 'notes', 'mine.txt'), 'only local\n')
  let stats = await restoreDeliverables(deps)
  assert.equal(stats.deliverablesWorkspaces, 1)
  assert.equal(stats.deliverablesRestored, 2) // plain.txt (formerly deleted locally) + .env.example
  assert.equal(stats.deliverablesForks, 1)
  assert.equal(stats.deliverablesDiverged, 1)
  assert.equal(await fs.readFile(path.join(B, 'notes', 'plan.txt'), 'utf8'), 'local plan stays\n')
  assert.equal(await fs.readFile(path.join(B, 'notes', 'mine.txt'), 'utf8'), 'only local\n')
  assert.equal(await fs.readFile(path.join(B, '.env'), 'utf8'), 'LOCAL_SECRET=keep\n')
  assert.equal(await fs.readFile(path.join(B, 'fresh.txt'), 'utf8'), 'fresh from A\n')
  assert.equal(await fs.readFile(path.join(B, '.env.example'), 'utf8'), 'EXAMPLE=1\n')
  const forkNames = (await fs.readdir(path.join(B, 'notes'))).filter(name => name.includes('.remote-fork-'))
  assert.equal(forkNames.length, 1)
  assert.match(forkNames[0], /^plan\.txt\.remote-fork-\d{14}-22222222$/u)
  assert.equal(await fs.readFile(path.join(B, 'notes', forkNames[0]), 'utf8'), 'remote plan v2\n')

  // A second pull of the identical remote version does not mint another fork.
  stats = await restoreDeliverables(deps)
  assert.equal(stats.deliverablesForks, 0)
  assert.equal(stats.deliverablesRestored, 0)
  assert.equal((await fs.readdir(path.join(B, 'notes'))).filter(name => name.includes('.remote-fork-')).length, 1)

  // A changed remote version becomes one additional fork, preserving both iterations.
  await fs.writeFile(path.join(repoB, 'deliverables', deliverablesKey(A, []), 'files', 'notes', 'plan.txt'), 'remote plan v3\n')
  stats = await restoreDeliverables(deps)
  assert.equal(stats.deliverablesForks, 1)
  const allForks = (await fs.readdir(path.join(B, 'notes'))).filter(name => name.includes('.remote-fork-'))
  assert.equal(allForks.length, 2)
  assert.equal(await fs.readFile(path.join(B, 'notes', 'plan.txt'), 'utf8'), 'local plan stays\n')

  // Removing a file from the mirror never removes it from B during restore.
  await fs.rm(path.join(repoB, 'deliverables', deliverablesKey(A, []), 'files', 'fresh.txt'))
  await restoreDeliverables(deps)
  assert.equal(await fs.readFile(path.join(B, 'fresh.txt'), 'utf8'), 'fresh from A\n')

  // Push honours workspaceScope.mode=selected, but pull is deliberately wider:
  // restore still restores every registered workspace, while directories that
  // are not registered anywhere stay untouched.
  const unmanaged = path.join(ROOT, 'b', 'Unmanaged')
  await fs.mkdir(unmanaged, { recursive: true })
  await fs.writeFile(path.join(repoB, 'deliverables', deliverablesKey(A, []), 'files', 'notes', 'from-cloud.txt'), 'cloud\n')
  const selective = await restoreDeliverables({ ...deps, workspaceScope: { mode: 'selected', paths: [unmanaged], getRegistry: () => ({ list: () => registry }) } })
  assert.equal(selective.deliverablesWorkspaces, 1)
  assert.equal(selective.deliverablesRestored, 1)
  assert.equal(await fs.readFile(path.join(B, 'notes', 'from-cloud.txt'), 'utf8'), 'cloud\n')
  assert.equal(exists(path.join(unmanaged, 'from-cloud.txt')), false)
  assert.equal(exists(path.join(unmanaged, 'fresh.txt')), false)
})
