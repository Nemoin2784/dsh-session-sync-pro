// @ts-nocheck -- host services are injected dynamically and this local control plane
// intentionally validates its request shapes at runtime rather than through JSDoc.
// lib/workbench.mjs — DSH 设置页的同源接口（配置引导 + 工作区范围 + 同步控制台）。
// 这是现有同步引擎的一层本地控制面：不改变 sync_* 工具、/sync、自动同步或仓库格式，
// 只通过 ConfigEditor 持久化配置，并把引擎结果整理成可轮询的界面状态。

import { randomUUID } from 'node:crypto'
import { isNativeAbsolutePath, projectKey } from './cwdmap.mjs'
import { redactText, sanitizeRemote } from './sanitize.mjs'
import { normalizeWorkspacePath } from './workspace-scope.mjs'
import { buildWorkspaceKeyAliases, canonicalWorkspaceKey, isWorkspaceTombstoned, listManagedSessions, readTombstones, tombstoneHash } from './tombstones.mjs'

export const WORKBENCH_ROUTE = '/session-sync-workbench/api'
export const WORKBENCH_VERSION = '1.2.0'
const MAX_BODY = 64 * 1024

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

const OPS = {
  status: {
    phases: [{ after: 0, label: '读取本地镜像与远端引用状态…' }],
    done: '状态已更新',
  },
  pull: {
    phases: [
      { after: 0, label: '连接远端并获取更新…' },
      { after: 1200, label: '合并更新，冲突时保留双方…' },
      { after: 3000, label: '恢复所选工作区并清理已验证的删除…' },
    ],
    done: '拉取完成',
  },
  push: {
    phases: [
      { after: 0, label: '扫描所选工作区并写入本地镜像…' },
      { after: 900, label: '生成快照提交…' },
      { after: 1800, label: '推送到远端…' },
    ],
    done: '推送完成',
  },
  forgetWorkspace: {
    phases: [
      { after: 0, label: '核对要停用同步的工作区…' },
      { after: 800, label: '提交并推送同步墓碑…' },
    ],
    done: '工作区已从同步中移除',
  },
  forgetSession: {
    phases: [
      { after: 0, label: '定位要彻底删除的单个会话…' },
      { after: 800, label: '清理镜像、转移本地副本并推送墓碑…' },
    ],
    done: '会话已从所有设备同步范围删除',
  },
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textField(value, name, { max, allowEmpty = false, control = true } = {}) {
  if (typeof value !== 'string') throw new RequestError(`${name} 必须是字符串`)
  const trimmed = value.trim()
  if (!allowEmpty && trimmed.length === 0) throw new RequestError(`${name} 不能为空`)
  if (trimmed.length > (max ?? 4096)) throw new RequestError(`${name} 过长`)
  if (control && [...trimmed].some(ch => { const code = ch.charCodeAt(0); return code < 0x20 || code === 0x7f })) throw new RequestError(`${name} 包含不支持的控制字符`)
  return trimmed
}

function validBranch(value) {
  return value.length > 0 && value.length <= 200 && /^[A-Za-z0-9._/-]+$/u.test(value)
}

function pathKey(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function sortedUniquePaths(paths) {
  const result = []
  const seen = new Set()
  for (const raw of paths) {
    const normalized = normalizeWorkspacePath(raw)
    if (normalized === undefined || !isNativeAbsolutePath(normalized)) {
      throw new RequestError(`工作区路径无效：${String(raw).slice(0, 120)}`)
    }
    const key = pathKey(normalized)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(normalized)
  }
  return result
}

/** 将请求体收敛为 ConfigEditor 可写入的显式白名单补丁。 */
function buildPatch(input, { resolved, workspaces }) {
  if (!isPlainObject(input)) throw new RequestError('patch 必须是对象')
  const allowed = new Set([
    'remote', 'branch', 'gitBin', 'repoDir', 'autoPullOnStart', 'autoPushOnTurnEnd',
    'importMode', 'workspaceSyncMode', 'workspacePaths', 'workbenchSetupComplete',
    'syncDeliverables', 'workspaceExcludedPaths', 'deliverablesPullMode', 'deliverablesPullPaths',
  ])
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new RequestError(`不支持的配置字段：${key}`)
  }
  const patch = {}
  if (Object.hasOwn(input, 'remote')) {
    const remote = textField(input.remote, '远端仓库地址', { allowEmpty: true })
    const masked = sanitizeRemote(resolved.remote)
    // 带凭据的 remote 在状态接口里只展示打码值；回传打码值代表未修改，不能覆盖真实地址。
    const unchangedMasked = remote === masked && masked !== resolved.remote
    if (!unchangedMasked) patch.remote = remote
  }
  if (Object.hasOwn(input, 'branch')) {
    const branch = textField(input.branch, '分支名', { max: 200 })
    if (!validBranch(branch)) throw new RequestError('分支名只能包含字母、数字、点、下划线、斜杠和短横线')
    patch.branch = branch
  }
  if (Object.hasOwn(input, 'gitBin')) patch.gitBin = textField(input.gitBin, 'Git 可执行文件', { max: 1024 })
  if (Object.hasOwn(input, 'repoDir')) {
    const dir = textField(input.repoDir, '同步仓库目录', { max: 2048 })
    if (!isNativeAbsolutePath(dir)) throw new RequestError('同步仓库目录必须是本机绝对路径')
    patch.repoDir = normalizeWorkspacePath(dir)
  }
  for (const key of ['autoPullOnStart', 'autoPushOnTurnEnd', 'workbenchSetupComplete', 'syncDeliverables']) {
    if (!Object.hasOwn(input, key)) continue
    if (typeof input[key] !== 'boolean') throw new RequestError(`${key} 必须是布尔值`)
    patch[key] = input[key]
  }
  if (Object.hasOwn(input, 'importMode')) {
    if (input.importMode !== 'all' && input.importMode !== 'non-archived') {
      throw new RequestError('导入模式只能是 all 或 non-archived')
    }
    patch.importMode = input.importMode
  }
  if (Object.hasOwn(input, 'workspaceSyncMode') || Object.hasOwn(input, 'workspacePaths')) {
    const mode = Object.hasOwn(input, 'workspaceSyncMode') ? input.workspaceSyncMode : resolved.workspaceSyncMode
    if (mode !== 'all' && mode !== 'selected') throw new RequestError('工作区同步范围只能是全部或仅所选')
    if (Object.hasOwn(input, 'workspacePaths') && !Array.isArray(input.workspacePaths)) {
      throw new RequestError('workspacePaths 必须是数组')
    }
    if (Array.isArray(input.workspacePaths) && input.workspacePaths.length > 2000) {
      throw new RequestError('选择的工作区过多')
    }
    const requested = Object.hasOwn(input, 'workspacePaths') ? input.workspacePaths : resolved.workspacePaths
    const paths = sortedUniquePaths(requested)
    // 只接受宿主当前注册的工作区，或此前已经保存的历史路径（便于删除工作区后仍可取消其它选项）。
    const known = new Set(resolved.workspacePaths.map(item => pathKey(normalizeWorkspacePath(item))))
    for (const workspace of workspaces) {
      const normalized = normalizeWorkspacePath(workspace.path)
      if (normalized !== undefined) known.add(pathKey(normalized))
    }
    for (const item of paths) {
      if (!known.has(pathKey(item))) throw new RequestError(`工作区不存在或未被 DSH 注册：${item}`)
    }
    if (mode === 'selected' && paths.length === 0) throw new RequestError('请至少选择一个要同步的工作区')
    patch.workspaceSyncMode = mode
    patch.workspacePaths = paths
  }
  const knownPaths = () => {
    const known = new Set(resolved.workspacePaths.map(item => pathKey(normalizeWorkspacePath(item))))
    for (const value of [...(resolved.workspaceExcludedPaths ?? []), ...(resolved.deliverablesPullPaths ?? [])]) {
      const normalized = normalizeWorkspacePath(value)
      if (normalized !== undefined) known.add(pathKey(normalized))
    }
    for (const workspace of workspaces) {
      const normalized = normalizeWorkspacePath(workspace.path)
      if (normalized !== undefined) known.add(pathKey(normalized))
    }
    return known
  }
  const validateWorkspaceList = (value, label) => {
    if (!Array.isArray(value)) throw new RequestError(`${label} 必须是数组`)
    if (value.length > 2000) throw new RequestError('选择的工作区过多')
    const paths = sortedUniquePaths(value)
    const known = knownPaths()
    for (const item of paths) {
      if (!known.has(pathKey(item))) throw new RequestError(`工作区不存在或未被 DSH 注册：${item}`)
    }
    return paths
  }
  if (Object.hasOwn(input, 'workspaceExcludedPaths')) {
    patch.workspaceExcludedPaths = validateWorkspaceList(input.workspaceExcludedPaths, 'workspaceExcludedPaths')
  }
  if (Object.hasOwn(input, 'deliverablesPullMode')) {
    if (!['inherit', 'all', 'selected'].includes(input.deliverablesPullMode)) {
      throw new RequestError('文件下拉范围只能是 inherit、all 或 selected')
    }
    // "inherit" is a legacy alias for the old follow-upload behaviour. Downloads
    // are now independent: it means all allowed workspaces, never upload scope.
    patch.deliverablesPullMode = input.deliverablesPullMode === 'selected' ? 'selected' : 'all'
  }
  if (Object.hasOwn(input, 'deliverablesPullPaths')) {
    patch.deliverablesPullPaths = validateWorkspaceList(input.deliverablesPullPaths, 'deliverablesPullPaths')
  }
  const fileMode = patch.deliverablesPullMode ?? resolved.deliverablesPullMode ?? 'all'
  const filePaths = patch.deliverablesPullPaths ?? resolved.deliverablesPullPaths ?? []
  if (fileMode === 'selected' && filePaths.length === 0) throw new RequestError('请至少选择一个要下拉文件的工作区')
  // A saved range must leave something to transfer. The two ranges are
  // independent, so validate each against the exclusions that survive this
  // patch; checking only array.length would accept "selected but all excluded".
  const finalExcluded = new Set((patch.workspaceExcludedPaths ?? resolved.workspaceExcludedPaths ?? [])
    .map(normalizeWorkspacePath).filter(value => value !== undefined).map(pathKey))
  const isExcluded = (value) => {
    const normalized = normalizeWorkspacePath(value)
    return normalized !== undefined && finalExcluded.has(pathKey(normalized))
  }
  const uploadMode = patch.workspaceSyncMode ?? resolved.workspaceSyncMode ?? 'all'
  const uploadPaths = patch.workspacePaths ?? resolved.workspacePaths ?? []
  if (uploadMode === 'all') {
    const registered = workspaces.filter(workspace => workspace.forgotten !== true)
    if (registered.length > 0 && registered.every(workspace => isExcluded(workspace.path))) {
      throw new RequestError('同步范围排除了全部工作区，请至少保留一个允许上传的工作区')
    }
  } else if (uploadPaths.length > 0 && uploadPaths.every(isExcluded)) {
    throw new RequestError('所选上传工作区已全部被排除，请至少保留一个允许上传的工作区')
  }
  if (fileMode === 'selected' && filePaths.length > 0 && filePaths.every(isExcluded)) {
    throw new RequestError('所选文件下拉工作区已全部被排除，请至少保留一个')
  }
  return patch
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let settled = false
    let size = 0
    const chunks = []
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    request.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY) {
        fail(new RequestError('请求体过大', 413))
        request.resume()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim()
        const value = raw.length === 0 ? {} : JSON.parse(raw)
        if (!isPlainObject(value)) throw new Error('not an object')
        resolve(value)
      } catch {
        reject(new RequestError('请求体不是有效的 JSON 对象'))
      }
    })
    request.on('error', error => fail(error))
    request.on('aborted', () => fail(new RequestError('请求已中断')))
  })
}

function sendJson(response, status, payload) {
  if (response.writableEnded || response.destroyed) return
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Length', body.length)
  response.end(body)
}

function count(value) {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function warningList(result) {
  return Array.isArray(result?.warnings)
    ? result.warnings.slice(0, 30).map(item => redactText(String(item)).slice(0, 500))
    : []
}

function summarize(op, raw) {
  if (!isPlainObject(raw)) return { ok: false }
  const warnings = warningList(raw)
  if (op === 'status') {
    return {
      ok: raw.ok === true,
      branch: typeof raw.branch === 'string' ? raw.branch : undefined,
      remote: typeof raw.remote === 'string' ? sanitizeRemote(raw.remote) : undefined,
      ahead: count(raw.ahead),
      behind: count(raw.behind),
      dirtyCount: Array.isArray(raw.dirty) ? raw.dirty.length : 0,
      forksCount: Array.isArray(raw.forks) ? raw.forks.length : 0,
      lastCommitsCount: Array.isArray(raw.lastCommits) ? raw.lastCommits.length : 0,
      mergeInProgress: raw.mergeInProgress === true,
      workspaceFiltered: count(raw.workspaceFiltered),
      workspaceUnknown: count(raw.workspaceUnknown),
      workspaceScopePreserved: count(raw.workspaceScopePreserved),
      syncDeliverables: raw.syncDeliverables === true,
      deliverablesWorkspaces: count(raw.deliverablesWorkspaces),
      deliverablesMirrored: count(raw.deliverablesMirrored),
      deliverablesDeleted: count(raw.deliverablesDeleted),
      deliverablesSkippedSymlinks: count(raw.deliverablesSkippedSymlinks),
      deliverablesSkippedSensitive: count(raw.deliverablesSkippedSensitive),
      deliverablesWorkspaceSkipped: count(raw.deliverablesWorkspaceSkipped),
      deliverablesWorkspaceMissing: count(raw.deliverablesWorkspaceMissing),
      archiveFlagged: count(raw.archivedFlagged),
      warnings,
    }
  }
  if (op === 'push') {
    return {
      ok: raw.ok === true,
      pushed: raw.pushed === true,
      head: typeof raw.head === 'string' ? raw.head.slice(0, 12) : undefined,
      mirrored: count(raw.mirrored),
      deleted: count(raw.deleted),
      forkPruned: count(raw.forkPruned),
      resurrectSkipped: count(raw.resurrectSkipped),
      skippedSymlinks: count(raw.skippedSymlinks),
      workspaceFiltered: count(raw.workspaceFiltered),
      workspaceUnknown: count(raw.workspaceUnknown),
      workspaceScopePreserved: count(raw.workspaceScopePreserved),
      syncDeliverables: raw.syncDeliverables === true,
      deliverablesWorkspaces: count(raw.deliverablesWorkspaces),
      deliverablesMirrored: count(raw.deliverablesMirrored),
      deliverablesDeleted: count(raw.deliverablesDeleted),
      deliverablesUnchanged: count(raw.deliverablesUnchanged),
      deliverablesSkippedSymlinks: count(raw.deliverablesSkippedSymlinks),
      deliverablesSkippedSensitive: count(raw.deliverablesSkippedSensitive),
      deliverablesWorkspaceSkipped: count(raw.deliverablesWorkspaceSkipped),
      deliverablesWorkspaceMissing: count(raw.deliverablesWorkspaceMissing),
      warnings,
    }
  }
  if (op === 'forgetWorkspace' || op === 'forgetSession') {
    return {
      ok: raw.ok === true,
      kind: raw.kind === 'session' || op === 'forgetSession' ? 'session' : 'workspace',
      apply: raw.apply === true,
      target: typeof raw.target === 'string' ? raw.target.slice(0, 300) : undefined,
      matchedWorkspacesCount: Array.isArray(raw.matchedWorkspaceKeys) ? raw.matchedWorkspaceKeys.length : 0,
      matchedSessionIds: Array.isArray(raw.matchedSessionIds) ? raw.matchedSessionIds.slice(0, 20).map(value => String(value).slice(0, 200)) : [],
      mirrorPathsCount: Array.isArray(raw.mirrorPaths) ? raw.mirrorPaths.length : 0,
      pushed: raw.pushed === true,
      tombstoneFiles: count(raw.tombstoneFiles),
      mirrorFilesRemoved: count(raw.mirrorFilesRemoved),
      quarantinedCount: Array.isArray(raw.quarantined) ? raw.quarantined.length : 0,
      keptLive: Array.isArray(raw.keptLive) ? raw.keptLive.slice(0, 50).map(value => String(value).slice(0, 300)) : [],
      head: typeof raw.head === 'string' ? raw.head.slice(0, 12) : undefined,
      warnings,
      error: typeof raw.error === 'string' ? redactText(raw.error).slice(0, 800) : undefined,
    }
  }
  return {
    ok: raw.ok === true,
    pulled: raw.pulled === true,
    merged: raw.merged === true,
    head: typeof raw.head === 'string' ? raw.head.slice(0, 12) : undefined,
    adopted: count(raw.adopted),
    appended: count(raw.appended),
    diverged: count(raw.diverged),
    forksCount: Array.isArray(raw.forks) ? raw.forks.length : 0,
    restored: count(raw.restored),
    archivedSkipped: count(raw.archivedSkipped),
    liveSkipped: count(raw.liveSkipped),
    workspaceSkipped: count(raw.workspaceSkipped),
    workspaceUnknown: count(raw.workspaceUnknown),
    workspacePruneSkipped: count(raw.workspacePruneSkipped),
    workspacesCreated: count(raw.workspacesCreated),
    workspacesCreatedFromSessions: count(raw.workspacesCreatedFromSessions),
    workspacesCreatedFromDeliverables: count(raw.workspacesCreatedFromDeliverables),
    sessionsAttached: count(raw.sessionsAttached),
    syncDeliverables: raw.syncDeliverables === true,
    deliverablesWorkspaces: count(raw.deliverablesWorkspaces),
    deliverablesRestored: count(raw.deliverablesRestored),
    deliverablesDiverged: count(raw.deliverablesDiverged),
    deliverablesForks: count(raw.deliverablesForks),
    deliverablesUnchanged: count(raw.deliverablesUnchanged),
    deliverablesWorkspaceSkipped: count(raw.deliverablesWorkspaceSkipped),
    deliverablesUnsafe: count(raw.deliverablesUnsafe),
    deliverablesMergedAdopted: count(raw.deliverablesMergedAdopted),
    deliverablesMergedAppended: count(raw.deliverablesMergedAppended),
    deliverablesMergedDiverged: count(raw.deliverablesMergedDiverged),
    deliverablesMergedForks: count(raw.deliverablesMergedForks),
    warnings,
  }
}

/**
 * 挂载设置页路由。由 index.mjs 的 apply 在引擎建立后调用。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{engine: any, resolved: any, workspaceScope: any, sessionPullScope?: any, deliverablesPullScope?: any, sessionRoot: string, repoDir: string, cwdMap?: ReadonlyArray<object>, getMeta: () => Promise<any>, probeRemote: (remote: string, branch: string) => Promise<any>}} options
 */
export function attachWorkbench(ctx, options) {
  const { engine, resolved, workspaceScope, sessionPullScope, getMeta, probeRemote } = options
  let job = null
  let timer = null
  let disposed = false
  let verified = null
  // Filled by the conditional-inject callback below. Cordis service getters are
  // scoped to the context that declared the dependency; reading them from the
  // plugin's own ctx (without that inject declaration) throws
  // `cannot get property ... without inject`.
  let hostServices

  const publicJob = () => {
    if (job === null) return null
    return { ...job, result: job.result === undefined ? undefined : { ...job.result } }
  }

  const state = async () => {
    let meta = {}
    try {
      meta = (await getMeta()) ?? {}
    } catch {
      // 同步元数据暂不可用时仍返回配置与工作区，界面可以显示“尚无记录”。
    }
    if (hostServices === undefined) throw new RequestError('同步服务正在初始化，请稍后重试', 503)
    let managedSessions = []
    let tombstones = { workspaceHashes: new Set(), sessionHashes: new Set() }
    try {
      tombstones = await readTombstones(resolved.repoDir)
      managedSessions = (await listManagedSessions({ repoDir: resolved.repoDir, sessionRoot: resolved.sessionRoot }))
        .map(entry => ({ ...entry, tombstoned: tombstones.sessionHashes.has(tombstoneHash(entry.id)) }))
    } catch {
      // The inventory is auxiliary; sync controls still work if it cannot be read.
    }
    const registered = hostServices.workspaces.list()
    const workspaceKeyAliases = buildWorkspaceKeyAliases({
      cwdMap: options.cwdMap ?? resolved.cwdMap,
      getRegistry: () => ({ list: () => hostServices.workspaces.list() }),
    })
    const workspaces = registered.map((workspace) => {
      const normalized = normalizeWorkspacePath(workspace.path)
      const selected = resolved.workspaceSyncMode === 'all'
        ? true
        : workspaceScope.isWorkspacePathSelected(workspace.path)
      const excluded = [...(resolved.workspaceExcludedPaths ?? [])].some(value => pathKey(value) === pathKey(normalized ?? workspace.path))
      const key = projectKey(normalized ?? workspace.path)
      const tombstoneKey = canonicalWorkspaceKey(key, workspaceKeyAliases)
        const forgotten = isWorkspaceTombstoned(tombstones, key)
          || isWorkspaceTombstoned(tombstones, tombstoneKey)
      return {
        id: String(workspace.id),
        path: workspace.path,
        title: typeof workspace.title === 'string' && workspace.title.trim().length > 0 ? workspace.title : (normalized ?? workspace.path),
        sessionCount: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.length : 0,
        sessionIds: Array.isArray(workspace.sessionIds) ? workspace.sessionIds.map(value => String(value)).slice(0, 5000) : [],
        key,
        selected,
        excluded,
        forgotten,
        pullAllowed: !forgotten
          && (sessionPullScope !== undefined ? sessionPullScope.allowsOwner(workspace.path) : !excluded),
      }
    })
    const masked = sanitizeRemote(resolved.remote)
    const config = {
      enabled: resolved.enabled !== false,
      backend: resolved.backend,
      remote: resolved.remote.trim().length > 0 ? masked : '',
      remoteConfigured: resolved.remote.trim().length > 0,
      remoteCredentialHidden: masked !== resolved.remote,
      branch: resolved.branch,
      gitBin: resolved.gitBin,
      repoDir: resolved.repoDir,
      sessionRoot: resolved.sessionRoot,
      autoPullOnStart: resolved.autoPullOnStart === true,
      autoPushOnTurnEnd: resolved.autoPushOnTurnEnd === true,
      importMode: resolved.importMode,
      workspaceSyncMode: resolved.workspaceSyncMode,
      workspacePaths: [...resolved.workspacePaths],
      workspaceExcludedPaths: [...(resolved.workspaceExcludedPaths ?? [])],
      deliverablesPullMode: resolved.deliverablesPullMode === 'selected' ? 'selected' : 'all',
      deliverablesPullPaths: resolved.deliverablesPullMode === 'selected' ? [...(resolved.deliverablesPullPaths ?? [])] : [],
      repairAfterPull: resolved.repairAfterPull === true,
      syncDeliverables: resolved.syncDeliverables === true,
    }
    return {
      ok: true,
      workbenchVersion: WORKBENCH_VERSION,
      fetchedAt: Date.now(),
      setupComplete: resolved.workbenchSetupComplete === true,
      config,
      workspaces,
      managedSessions,
      scope: {
        mode: resolved.workspaceSyncMode,
        selectedCount: resolved.workspacePaths.length,
        total: workspaces.length,
        excludedCount: workspaces.filter(item => item.excluded).length,
        deliverablesPullMode: resolved.deliverablesPullMode === 'selected' ? 'selected' : 'all',
        deliverablesPullSelectedCount: resolved.deliverablesPullMode === 'selected' ? (resolved.deliverablesPullPaths ?? []).length : 0,
      },
      meta: {
        deviceShort: typeof meta.deviceId === 'string' ? meta.deviceId.replaceAll('-', '').slice(0, 8) : '',
        lastPullAt: meta.lastPullAt,
        lastPushAt: meta.lastPushAt,
        lastError: typeof meta.lastError === 'string' ? meta.lastError : undefined,
      },
      job: publicJob(),
    }
  }

  const savePatch = async (patch) => {
    if (Object.keys(patch).length === 0) return
    if (job?.state === 'running') throw new RequestError('同步任务正在运行，请等待完成或刷新后再修改配置', 409)
    if (hostServices === undefined) throw new RequestError('同步服务正在初始化，请稍后重试', 503)
    const editor = hostServices.editor
    const entry = editor.entries().find(item => item.options.id === 'session-sync' && item.options.name === 'dsh-session-sync')
    if (entry === undefined) throw new RequestError('找不到 session-sync 配置行，无法保存', 503)
    try {
      await editor.edit(entry, current => ({ ...current, ...patch }))
    } catch (error) {
      throw new RequestError(`保存配置失败：${redactText(messageOf(error)).slice(0, 800)}`, 400)
    }
  }

  const startJob = (op, args = {}) => {
    if (!Object.hasOwn(OPS, op)) throw new RequestError('不支持的同步操作')
    if (job?.state === 'running') return { ok: true, accepted: false, job: publicJob() }
    const startedAt = Date.now()
    const entry = {
      id: randomUUID(),
      op,
      state: 'running',
      phase: OPS[op].phases[0].label,
      startedAt,
      updatedAt: startedAt,
      elapsedMs: 0,
      ...(typeof args.target === 'string' ? { target: args.target.slice(0, 512), apply: args.apply === true } : {}),
    }
    job = entry
    timer = setInterval(() => {
      if (disposed || job !== entry || entry.state !== 'running') return
      const now = Date.now()
      entry.elapsedMs = now - startedAt
      entry.updatedAt = now
      let phase = OPS[op].phases[0].label
      for (const step of OPS[op].phases) if (entry.elapsedMs >= step.after) phase = step.label
      entry.phase = phase
    }, 500)
    timer.unref?.()
    void (async () => {
      let raw
      try {
        raw = await engine[op](args)
      } catch (error) {
        raw = { ok: false, error: redactText(messageOf(error)).slice(0, 800) }
      }
      if (job !== entry) return
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
      const finishedAt = Date.now()
      const ok = raw?.ok === true
      entry.state = ok ? 'done' : 'failed'
      entry.phase = ok ? OPS[op].done : '操作失败，请查看错误信息'
      entry.updatedAt = finishedAt
      entry.elapsedMs = finishedAt - startedAt
      entry.durationMs = finishedAt - startedAt
      entry.finishedAt = finishedAt
      entry.result = summarize(op, raw)
      if (!ok) entry.error = redactText(String(raw?.error ?? '同步操作失败')).slice(0, 1000)
    })()
    return { ok: true, accepted: true, job: publicJob() }
  }

  // DSH 0.3+ checks route.auth and passes the admitted PeerScope as the third
  // argument. Keep a fail-closed connection.admit fallback for hosts that
  // reach the handler without that peer (or ignore an unknown route field).
  const handle = async (request, response, peer) => {
    let rejection = null
    if (!peer || peer.principal?.kind !== 'owner') {
      const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
      if (typeof connection?.admit === 'function') {
        rejection = connection.admit(request)?.rejection ?? null
      }
      if (!peer && !rejection) rejection = 503
    }
    if (rejection) {
      sendJson(response, rejection, { ok: false, error: '该接口仅接受已登录的 DSH 桌面界面会话' })
      return
    }
    try {
      if (request.method === 'GET' || request.method === 'HEAD') {
        const payload = await state()
        sendJson(response, 200, payload)
        return
      }
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'GET, POST')
        throw new RequestError('只支持 GET 与 POST', 405)
      }
      const contentType = String(request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (contentType !== 'application/json') throw new RequestError('请求必须使用 application/json', 415)
      const body = await readJsonBody(request)
      let result
      switch (body.action) {
        case 'save': {
          const patch = buildPatch(body.patch, { resolved, workspaces: hostServices.workspaces.list() })
          await savePatch(patch)
          result = { ok: true, saved: true, changed: Object.keys(patch) }
          break
        }
        case 'complete': {
          const patch = buildPatch(body.patch ?? {}, { resolved, workspaces: hostServices.workspaces.list() })
          const candidate = { ...resolved, ...patch }
          if (typeof candidate.remote !== 'string' || candidate.remote.trim().length === 0) {
            throw new RequestError('请先填写远端仓库地址，再完成配置')
          }
          if (!validBranch(candidate.branch)) throw new RequestError('请先填写合法的分支名')
          if (typeof candidate.gitBin !== 'string' || candidate.gitBin.trim().length === 0) {
            throw new RequestError('请先填写 Git 可执行文件')
          }
          if (!isNativeAbsolutePath(candidate.repoDir)) throw new RequestError('同步仓库目录必须是本机绝对路径')
          if (candidate.workspaceSyncMode === 'selected' && (!Array.isArray(candidate.workspacePaths) || candidate.workspacePaths.length === 0)) {
            throw new RequestError('请至少选择一个要同步的工作区')
          }
          if (candidate.deliverablesPullMode === 'selected' && (!Array.isArray(candidate.deliverablesPullPaths) || candidate.deliverablesPullPaths.length === 0)) {
            throw new RequestError('请至少选择一个要下拉文件的工作区')
          }
          if (typeof body.probeToken !== 'string' || verified === null
            || verified.token !== body.probeToken
            || verified.remote !== candidate.remote
            || verified.branch !== candidate.branch) {
            throw new RequestError('请先对当前远端地址和分支成功执行一次连接检测，再完成配置')
          }
          patch.workbenchSetupComplete = true
          await savePatch(patch)
          verified = null
          result = { ok: true, saved: true, completed: true, changed: Object.keys(patch) }
          break
        }
        case 'probe': {
          const masked = sanitizeRemote(resolved.remote)
          let remote = resolved.remote
          if (Object.hasOwn(body, 'remote')) {
            const candidate = textField(body.remote, '远端仓库地址', { max: 4096 })
            if (!(candidate === masked && masked !== resolved.remote)) remote = candidate
          }
          let branch = resolved.branch
          if (Object.hasOwn(body, 'branch')) {
            branch = textField(body.branch, '分支名', { max: 200 })
            if (!validBranch(branch)) throw new RequestError('分支名格式不合法')
          }
          if (remote.trim().length === 0) throw new RequestError('请先填写远端仓库地址')
          const started = Date.now()
          const probed = await probeRemote(remote, branch)
          const ok = probed?.ok === true
          if (ok) verified = { token: randomUUID(), remote, branch }
          result = {
            ok,
            probeToken: ok ? verified.token : undefined,
            latencyMs: count(probed?.latencyMs ?? (Date.now() - started)),
            branchExists: probed?.branchExists === true,
            error: ok ? undefined : redactText(String(probed?.error ?? '无法访问远端仓库')).slice(0, 700),
            message: ok
              ? (probed?.branchExists === true ? `仓库可访问，分支 ${branch} 已存在` : `仓库可访问，远端尚无分支 ${branch}（首次推送时创建）`)
              : '无法访问远端仓库或分支',
          }
          break
        }
        case 'start': {
          if (body.op === 'forgetWorkspace' || body.op === 'forgetSession') {
            const target = textField(body.target, '目标', { max: 512 })
            if (/[\\/]/u.test(target)) throw new RequestError('目标必须是工作区名称或会话 ID，不能是文件系统路径')
            result = startJob(body.op, { target, apply: body.apply === true })
          } else {
            result = startJob(body.op)
          }
          break
        }
        default:
          throw new RequestError('未知操作')
      }
      sendJson(response, 200, result)
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 500
      const message = error instanceof RequestError ? error.message : redactText(messageOf(error))
      sendJson(response, status, { ok: false, error: message.slice(0, 1200) })
    }
  }

  ctx.inject(['webServer', 'configEditor', 'workspaceRegistry'], (sub) => {
    // Use the injected child context's services in every request closure.
    hostServices = { editor: sub.configEditor, workspaces: sub.workspaceRegistry }
    sub.effect(() => {
      const unregister = sub.webServer.register({ kind: 'exact', path: WORKBENCH_ROUTE, auth: 'required', handler: handle })
      ctx.logger?.info?.(`session-sync workbench mounted at ${WORKBENCH_ROUTE}`)
      return () => {
        disposed = true
        hostServices = undefined
        if (timer !== null) {
          clearInterval(timer)
          timer = null
        }
        unregister()
      }
    }, 'session-sync-workbench.route')
  })
}
