// @ts-nocheck -- isolated mock harness; filesystem configuration is intentionally dynamic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { mirrorSessionRoot, restoreSessionRoot, pruneRestoredSessions, SOURCE_SNAPSHOT_FILE } from '../lib/mirror.mjs'
import { WorkspaceScope } from '../lib/workspace-scope.mjs'
import { projectKey } from '../lib/cwdmap.mjs'

const TMP = path.resolve('.tmp/test-workspace-gui')
const rootA = path.join(TMP, 'wsA')
const rootB = path.join(TMP, 'wsB')
const rootC = path.join(TMP, 'wsC')
const sessionRoot = path.join(TMP, 'sessions')
const repoDir = path.join(TMP, 'repo')

function logText(sid, cwd, body = 'event') {
  return `${JSON.stringify({ type: 'session', version: 4, id: sid, cwd })}\n${JSON.stringify({ type: body })}\n`
}
async function putLocal(wsRoot, sid, cwd, body = 'event') {
  const rel = `${projectKey(cwd)}/${sid}/session.v4.jsonl`
  const target = path.join(sessionRoot, ...rel.split('/'))
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, logText(sid, cwd, body))
  return rel
}
async function putMirror(sid, cwd, body = 'remote') {
  const rel = `${projectKey(cwd)}/${sid}/session.v4.jsonl`
  const target = path.join(repoDir, 'sessions', ...rel.split('/'))
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, logText(sid, cwd, body))
  return rel
}
function scope(mode, paths, registry = []) {
  return new WorkspaceScope({ mode, paths, sessionRoot, repoDir, getRegistry: () => ({ list: () => registry }) })
}
const mirror = (s) => mirrorSessionRoot({ sessionRoot, repoDir, mirrorDir: 'sessions', workspaceScope: s })
const exists = async p => { try { await fs.stat(p); return true } catch { return false } }

test.before(async () => {
  await fs.rm(TMP, { recursive: true, force: true })
  await fs.mkdir(rootA, { recursive: true }); await fs.mkdir(rootB, { recursive: true }); await fs.mkdir(rootC, { recursive: true })
  await fs.mkdir(path.join(repoDir, '.git'), { recursive: true })
})
test.after(async () => { await fs.rm(TMP, { recursive: true, force: true }) })

test('mirror: selection, preserve unselected, reselect, real deletion and explicit unknown', async () => {
  const relA = await putLocal(rootA, 'session-a', rootA, 'a1')
  const relB = await putLocal(rootB, 'session-b', rootB, 'b1')
  const registry = [{ path: rootA, sessionIds: ['session-a'] }, { path: rootB, sessionIds: ['session-b'] }]

  let r = await mirror(scope('selected', [rootA], registry))
  assert.equal(r.mirrored, 1)
  assert.equal(r.deleted.length, 0)
  assert.equal(r.workspaceFiltered, 1)
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relA.split('/'))), true)
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relB.split('/'))), false)
  let snap = JSON.parse(await fs.readFile(path.join(repoDir, SOURCE_SNAPSHOT_FILE), 'utf8'))
  assert.deepEqual(snap.sourcePaths, [relA]); assert.equal(snap.version, 2); assert.equal(snap.sources[relA], rootA)

  // Switch selection to B: A stays in the mirror, B is uploaded, neither is deleted.
  r = await mirror(scope('selected', [rootB], registry))
  assert.equal(r.mirrored, 1); assert.equal(r.deleted.length, 0)
  assert.ok(r.workspaceScopePreserved >= 1)
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relA.split('/'))), true)
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relB.split('/'))), true)
  snap = JSON.parse(await fs.readFile(path.join(repoDir, SOURCE_SNAPSHOT_FILE), 'utf8'))
  assert.deepEqual(snap.sourcePaths, [relB]); assert.equal(snap.sources[relB], rootB)

  // Re-select A and modify it. B is untouched. A's new bytes are mirrored.
  await fs.writeFile(path.join(sessionRoot, ...relA.split('/')), logText('session-a', rootA, 'a2'))
  r = await mirror(scope('selected', [rootA], registry))
  assert.equal(r.mirrored, 1); assert.equal(r.deleted.length, 0)
  assert.match(await fs.readFile(path.join(repoDir, 'sessions', ...relA.split('/')), 'utf8'), /a2/)
  assert.match(await fs.readFile(path.join(repoDir, 'sessions', ...relB.split('/')), 'utf8'), /b1/)

  // Delete selected A locally, deselect B locally: A deletion propagates, B preserved.
  await fs.rm(path.join(sessionRoot, ...relA.split('/')))
  await fs.rm(path.join(sessionRoot, ...relB.split('/')))
  await putLocal(rootB, 'session-b', rootB, 'b2') // modified while unselected
  r = await mirror(scope('selected', [rootA], registry))
  assert.deepEqual(r.deleted, [relA])
  assert.ok(r.remotePreserved.includes(relB))
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relA.split('/'))), false)
  assert.match(await fs.readFile(path.join(repoDir, 'sessions', ...relB.split('/')), 'utf8'), /b1/) // stale remote copy kept unchanged

  // Unknown header/workspace fails closed with its own counter.
  const relU = `${projectKey(rootC)}/session-unknown/session.v4.jsonl`
  const unknownFile = path.join(sessionRoot, ...relU.split('/'))
  await fs.mkdir(path.dirname(unknownFile), { recursive: true })
  await fs.writeFile(unknownFile, `${JSON.stringify({ type: 'session', version: 4, id: 'session-unknown' })}\n`)
  r = await mirror(scope('selected', [rootA], []))
  assert.equal(r.workspaceUnknown, 1)
  assert.equal(await exists(path.join(repoDir, 'sessions', ...relU.split('/'))), false)
})

test('mirror: all mode keeps legacy behavior and v2 downgrade still has sourcePaths', async () => {
  const rel = await putLocal(rootA, 'session-all', rootA, 'all')
  const r = await mirror(scope('all', []))
  assert.equal(r.mirrored >= 1, true)
  let snap = JSON.parse(await fs.readFile(path.join(repoDir, SOURCE_SNAPSHOT_FILE), 'utf8'))
  assert.ok(snap.sourcePaths.includes(rel)); assert.equal(snap.sources[rel], null)
  // Legacy v1 snapshot, then enable filter: absent old files are preserved, not deleted.
  await fs.writeFile(path.join(repoDir, SOURCE_SNAPSHOT_FILE), JSON.stringify({ version: 1, sourcePaths: snap.sourcePaths }))
  await fs.rm(path.join(sessionRoot, ...rel.split('/')))
  const r2 = await mirror(scope('selected', [rootB]))
  assert.equal(r2.deleted.length, 0)
})

test('restore: only selected workspaces are imported; unselected existing copies kept; prune respects scope', async () => {
  const mirrorRoot = path.join(repoDir, 'sessions')
  // clear mirror and restore state
  await fs.rm(mirrorRoot, { recursive: true, force: true })
  const relA = await putMirror('session-ra', rootA, 'ra')
  const relB = await putMirror('session-rb', rootB, 'rb')
  const scopeA = () => scope('selected', [rootA])
  let r = await restoreSessionRoot({ mirrorRoot, sessionRoot, repoDir, cwdMap: [], workspaceScope: scopeA(), isSessionLive: () => false })
  assert.equal(r.restored, 1)
  assert.equal(r.workspaceSkipped, 1) // B skipped
  const localA = path.join(sessionRoot, ...relA.split('/'))
  const localB = path.join(sessionRoot, ...relB.split('/'))
  assert.equal(await exists(localA), true); assert.equal(await exists(localB), false)

  // Existing local unselected copy: import all to create it, then switch to A.
  r = await restoreSessionRoot({ mirrorRoot, sessionRoot, repoDir, cwdMap: [], workspaceScope: scope('all', []), isSessionLive: () => false })
  assert.equal(await exists(localB), true)
  // Delete B in mirror => remote deletion. With B unselected prune must retain it.
  await fs.rm(path.join(mirrorRoot, ...relB.split('/')))
  r = await restoreSessionRoot({ mirrorRoot, sessionRoot, repoDir, cwdMap: [], workspaceScope: scopeA(), isSessionLive: () => false })
  assert.equal(r.workspaceSkipped, 0) // no longer in the mirror; existing local copy kept
  assert.equal(await exists(localB), true)
  const p = await pruneRestoredSessions({ repoDir, mirrorRoot, sessionRoot, workspaceScope: scopeA(), isSessionLive: () => false })
  assert.equal(p.keptWorkspace.includes(relB), true)
  assert.equal(p.pruned.includes(relB), false)
  assert.equal(await exists(localB), true)

  // Re-select B: pending prune now applies to the untouched restored copy.
  const p2 = await pruneRestoredSessions({ repoDir, mirrorRoot, sessionRoot, workspaceScope: scope('selected', [rootB]), isSessionLive: () => false })
  assert.equal(p2.pruned.includes(relB), true)
  assert.equal(await exists(localB), false)

  // Selected A remote deletion is pruned normally.
  await fs.rm(path.join(mirrorRoot, ...relA.split('/')))
  const p3 = await pruneRestoredSessions({ repoDir, mirrorRoot, sessionRoot, workspaceScope: scopeA(), isSessionLive: () => false })
  assert.equal(p3.pruned.includes(relA), true)
  assert.equal(await exists(localA), false)
})

test('scope: exact matching not prefix and unknown fails closed', async () => {
  const nested = path.join(rootA, 'nested')
  await fs.mkdir(nested, { recursive: true })
  const s = scope('selected', [rootA])
  assert.equal(s.isOwnerSelected(rootA), true)
  assert.equal(s.isOwnerSelected(nested), false)
  assert.equal(s.isOwnerSelected(rootA.toUpperCase()), process.platform === 'win32')
  assert.equal(s.isOwnerSelected(null), false)
  assert.equal(await s.allowMirrorRestore('no-such/file'), false)
})
