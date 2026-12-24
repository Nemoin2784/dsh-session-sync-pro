// @ts-nocheck -- isolated mock harness; request JSON and responses are intentionally dynamic.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import { attachWorkbench, WORKBENCH_ROUTE, WORKBENCH_VERSION } from '../lib/workbench.mjs'
import { WorkspaceScope } from '../lib/workspace-scope.mjs'

const ROOT = path.resolve('.tmp/fake-ws-api')
const A = path.join(ROOT, 'A'), B = path.join(ROOT, 'B')
const workspaces = [
  { id: 'id-a', path: A, title: '项目 A', sessionIds: ['s1', 's2'] },
  { id: 'id-b', path: B, title: '', sessionIds: ['s3'] },
]
const resolved = {
  enabled: true, backend: 'git', remote: 'https://alice:secret-pass@example.com/repo.git', branch: 'main',
  gitBin: 'git', repoDir: path.join(ROOT, 'repo'), sessionRoot: path.join(ROOT, 'sessions'),
  autoPullOnStart: true, autoPushOnTurnEnd: true, importMode: 'all', workspaceSyncMode: 'all', workspacePaths: [],
  repairAfterPull: true, workbenchSetupComplete: false,
}
function makeHarness(engineOverrides = {}, probeRemoteImpl) {
  let route
  let dispose
  const saved = []
  const editorEntry = { options: { id: 'session-sync', name: 'dsh-session-sync' } }
  const ctx = {
    workspaceRegistry: { list: () => workspaces },
    configEditor: {
      entries: () => [editorEntry],
      edit: async (entry, change) => { assert.equal(entry, editorEntry); saved.push(change(resolved)) },
    },
    logger: { info() {} },
    inject(names, cb) {
      assert.deepEqual(names, ['webServer', 'configEditor', 'workspaceRegistry'])
      cb({
        effect(fn) { dispose = fn() },
        webServer: { register(spec) { route = spec; return () => {} } },
        configEditor: ctx.configEditor,
        workspaceRegistry: ctx.workspaceRegistry,
      })
    },
  }
  const scope = new WorkspaceScope({ mode: resolved.workspaceSyncMode, paths: resolved.workspacePaths, sessionRoot: resolved.sessionRoot, repoDir: resolved.repoDir, getRegistry: () => ctx.workspaceRegistry })
  const defaults = {
    status: async () => ({ ok: true, branch: 'main', remote: resolved.remote, ahead: 1, behind: 2, dirty: ['sessions/a', 'sessions/b'], forks: [], lastCommits: ['x'], mergeInProgress: false, workspaceFiltered: 3, workspaceUnknown: 1, workspaceScopePreserved: 2, archivedFlagged: 0, warnings: ['x'] }),
    push: async () => ({ ok: true, pushed: true, head: '1234567890abcdef', mirrored: 1, deleted: 0, workspaceFiltered: 2, warnings: [] }),
    pull: async () => ({ ok: true, pulled: true, merged: true, head: 'abcdef123456', adopted: 1, appended: 0, diverged: 0, forks: [], restored: 1, workspaceSkipped: 1, warnings: [] }),
  }
  const engine = { ...defaults, ...engineOverrides }
  let meta = { deviceId: 'abcdef12-aaaa-bbbb-cccc-ddddeeeeffff', lastPushAt: 123, lastError: 'oops' }
  attachWorkbench(ctx, {
    engine, resolved, workspaceScope: scope,
    getMeta: async () => meta,
    probeRemote: probeRemoteImpl ?? (async (remote, branch) => ({ ok: true, latencyMs: 12, branchExists: branch === 'main' })),
  })
  assert.equal(route.kind, 'exact'); assert.equal(route.path, WORKBENCH_ROUTE); assert.equal(route.auth, 'required')
  const handler = (request, response) => route.handler(request, response, { principal: { kind: 'owner' } })
  return { handler, rawHandler: route.handler, saved, dispose: () => dispose() }
}

test('workbench HTTP API fails closed when no authenticated owner peer is present', async (t) => {
  const harness = makeHarness()
  const server = http.createServer(harness.rawHandler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { harness.dispose(); server.close(resolve) }))
  const response = await fetch(`http://127.0.0.1:${server.address().port}${WORKBENCH_ROUTE}`)
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.match(body.error, /已登录/)
})

test('workbench HTTP API: status, validation, masked remote, probe+complete, jobs and summaries', async (t) => {
  let finishPush
  let pushCalls = 0
  const harness = makeHarness({
    push: async () => {
      pushCalls += 1
      if (pushCalls === 1) await new Promise(resolve => { finishPush = resolve })
      return { ok: false, error: 'remote said api_key=abcdefghijklmnopqrstuvwxyz012345', warnings: ['warn'], mirrored: 0 }
    },
  })
  const server = http.createServer(harness.handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { harness.dispose(); server.close(resolve) }))
  const base = `http://127.0.0.1:${server.address().port}${WORKBENCH_ROUTE}`
  const get = async () => { const r = await fetch(base); assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store'); return r.json() }
  const post = async (body, type = 'application/json') => {
    const r = await fetch(base, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) })
    return { status: r.status, body: await r.json() }
  }

  let state = await get()
  assert.equal(state.ok, true); assert.equal(state.workbenchVersion, WORKBENCH_VERSION); assert.equal(state.setupComplete, false)
  assert.equal(state.config.remoteConfigured, true); assert.equal(state.config.remoteCredentialHidden, true)
  assert.equal(JSON.stringify(state).includes('secret-pass'), false)
  assert.equal(state.config.backend, 'git'); assert.equal(state.config.repairAfterPull, true)
  assert.equal(state.workspaces.length, 2); assert.equal(state.workspaces[0].selected, true); assert.equal(state.workspaces[1].title, B)
  assert.equal(state.meta.deviceShort, 'abcdef12'); assert.equal(state.meta.lastPullAt, undefined)

  // transport and patch validation
  assert.equal((await post({ action: 'save', patch: {} }, 'text/plain')).status, 415)
  assert.equal((await post({ action: 'nope' })).status, 400)
  assert.equal((await post({ action: 'save', patch: { evil: true } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { workspaceSyncMode: 'selected', workspacePaths: [] } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { workspacePaths: [path.join(ROOT, 'not-registered')] } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { workspaceSyncMode: 'weird' } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { branch: 'bad branch' } })).status, 400)
  // Excluding every candidate is not a valid saved upload/download range.
  assert.equal((await post({ action: 'save', patch: { workspaceSyncMode: 'all', workspaceExcludedPaths: [A, B] } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { workspaceSyncMode: 'selected', workspacePaths: [A], workspaceExcludedPaths: [A] } })).status, 400)
  assert.equal((await post({ action: 'save', patch: { deliverablesPullMode: 'selected', deliverablesPullPaths: [A], workspaceExcludedPaths: [A] } })).status, 400)
  // Case-variant spelling is an alias only on case-insensitive Windows; on POSIX it is a different, unregistered path.
  const caseVariantInput = process.platform === 'win32' ? [A, A.toUpperCase(), B] : [A, B]
  assert.equal((await post({ action: 'save', patch: { workspacePaths: caseVariantInput } })).status, 200)
  assert.equal(harness.saved.length, 1)
  assert.deepEqual(harness.saved[0].workspacePaths, [A, B])

  // masked remote echo is not persisted as the actual value
  const before = harness.saved.length
  const maskedEcho = await post({ action: 'save', patch: { remote: state.config.remote } })
  assert.equal(maskedEcho.status, 200); assert.equal(harness.saved.length, before)

  // probe token is required, branch-bound and one-time on complete
  assert.equal((await post({ action: 'complete', patch: {} })).status, 400)
  const probed = await post({ action: 'probe', branch: 'main' })
  assert.equal(probed.status, 200); assert.equal(probed.body.ok, true); assert.match(probed.body.probeToken, /^[0-9a-f-]{36}$/)
  assert.equal((await post({ action: 'complete', patch: {}, probeToken: 'wrong' })).status, 400)
  assert.equal((await post({ action: 'complete', patch: { branch: 'other' }, probeToken: probed.body.probeToken })).status, 400)
  const done = await post({ action: 'complete', patch: { workspaceSyncMode: 'selected', workspacePaths: [A] }, probeToken: probed.body.probeToken })
  assert.equal(done.status, 200); assert.equal(done.body.completed, true)
  assert.equal(harness.saved.at(-1).workbenchSetupComplete, true)
  assert.equal(harness.saved.at(-1).workspaceSyncMode, 'selected')
  assert.deepEqual(harness.saved.at(-1).workspacePaths, [A])
  assert.equal((await post({ action: 'complete', patch: {}, probeToken: probed.body.probeToken })).status, 400)

  // failed probe exposes redacted message and no token; reconnect error via fetch rejection
  const failHarness = makeHarness({}, async () => { throw new Error('network api_key=abcdefghijklmnopqrstuvwxyz012345') })
  // attachWorkbench route is private here; probe handling itself is also covered through a tiny server below
  const failServer = http.createServer((req, res) => failHarness.handler(req, res))
  await new Promise(resolve => failServer.listen(0, '127.0.0.1', resolve))
  try {
    const fr = await fetch(`http://127.0.0.1:${failServer.address().port}${WORKBENCH_ROUTE}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'probe' }) })
    assert.equal(fr.status, 500)
    const fb = await fr.json(); assert.equal(fb.ok, false); assert.equal(fb.probeToken, undefined)
    assert.equal(fb.error.includes('abcdefghijklmnopqrstuvwxyz012345'), false)
  } finally { await new Promise(resolve => failServer.close(resolve)); failHarness.dispose() }

  // async job: accepted once, overlapping start rejected as already running, save blocked, summary is whitelisted/redacted
  const started = await post({ action: 'start', op: 'push' })
  assert.equal(started.status, 200); assert.equal(started.body.accepted, true); assert.equal(started.body.job.state, 'running')
  const overlap = await post({ action: 'start', op: 'pull' })
  assert.equal(overlap.body.accepted, false); assert.equal(overlap.body.job.op, 'push')
  assert.equal((await post({ action: 'save', patch: { branch: 'dev' } })).status, 409)
  finishPush()
  let final
  for (let i = 0; i < 80; i++) {
    await new Promise(resolve => setTimeout(resolve, 25))
    state = await get()
    if (state.job?.state !== 'running') { final = state.job; break }
  }
  assert.ok(final); assert.equal(final.state, 'failed'); assert.equal(final.phase, '操作失败，请查看错误信息')
  assert.equal(final.result.ok, false); assert.equal(final.result.mirrored, 0)
  assert.equal(final.error.includes('abcdefghijklmnopqrstuvwxyz012345'), false)
  assert.equal(JSON.stringify(final).includes('abcdefghijklmnopqrstuvwxyz012345'), false)
  assert.equal(final.durationMs >= 0, true)

  // status op returns counters including workspace filter diagnostics
  const st = await post({ action: 'start', op: 'status' })
  assert.equal(st.body.accepted, true)
  let statusJob
  for (let i = 0; i < 80; i++) {
    await new Promise(resolve => setTimeout(resolve, 15))
    state = await get()
    if (state.job?.state !== 'running') { statusJob = state.job; break }
  }
  assert.equal(statusJob.state, 'done'); assert.equal(statusJob.result.dirtyCount, 2); assert.equal(statusJob.result.workspaceFiltered, 3)
  assert.equal(JSON.stringify(statusJob.result).includes('secret-pass'), false)
  assert.equal(JSON.stringify(statusJob.result).includes(resolved.remote), false)
  assert.match(statusJob.result.remote, /^https:\/\//)
  assert.equal((await post({ action: 'start', op: 'delete-everything' })).status, 400)
})
