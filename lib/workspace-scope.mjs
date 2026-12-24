// lib/workspace-scope.mjs — 按工作区选择上传与导入范围（本机策略，增量兼容旧仓库）。
//
// 选择的是「哪些工作区参与本机同步」，不是删除工具：
// - 上传：未选工作区的本地会话不进入镜像；镜像里已有的远端副本不删、不改。
// - 拉取：未选工作区的远端文件不写回本机；本机既有副本和投影记录保留。
// - 远端删除清理：未选工作区不清；归属读不懂时也保守保留。
// 工作区与会话的归属：优先使用宿主 workspaceRegistry；拿不到时读取会话 header.cwd。
// 远端镜像里的 header 是来源设备的 cwd，先按 cwdMap 投影成本机路径再比较。

import { promises as fs, realpathSync } from 'node:fs'
import path from 'node:path'
import { projectCwd, isNativeAbsolutePath } from './cwdmap.mjs'
import { SESSION_LOG_NAME_RE, readSessionHeader } from './sessionlog.mjs'

/** 是否为可读的本机会话日志名。 @param {string} name */
function isLogName(name) {
  return SESSION_LOG_NAME_RE.test(name)
}

/**
 * 只做语法规范化（保留大小写用于展示/记录），不访问磁盘。
 * @param {unknown} value
 * @returns {string|undefined}
 */
export function normalizeWorkspacePath(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  let normalized = path.normalize(trimmed)
  // path.normalize 会保留末尾分隔符（根目录除外）；去掉它，根目录保持原样。
  const root = path.parse(normalized).root
  while (normalized.length > root.length && /[\\/]$/u.test(normalized)) normalized = normalized.slice(0, -1)
  return normalized
}

/** 比较键：Windows 大小写不敏感，其余平台保留大小写。 @param {string} p */
function pathKey(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

/** Resolve the deepest existing ancestor so symlink/junction aliases compare as their real target. */
function resolvedScopePath(p) {
  const normalized = normalizeWorkspacePath(p)
  if (normalized === undefined) return undefined
  const absolute = path.resolve(normalized)
  let ancestor = absolute
  for (;;) {
    try {
      const real = realpathSync.native(ancestor)
      return path.resolve(real, path.relative(ancestor, absolute))
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return absolute
      const parent = path.dirname(ancestor)
      if (parent === ancestor) return absolute
      ancestor = parent
    }
  }
}

function pathKeys(p) {
  const normalized = normalizeWorkspacePath(p)
  if (normalized === undefined) return []
  return [...new Set([pathKey(normalized), pathKey(resolvedScopePath(normalized))])]
}

/** @param {string} rel */
export function scopeSessionIdOfRel(rel) {
  const parts = rel.split('/')
  if (parts.length < 2) return undefined
  const id = parts[parts.length - 2]
  return id.length > 0 && id !== '.' && id !== '..' ? id : undefined
}

/**
 * 规范化本机同步策略。路径只允许本机绝对路径；UI 的候选来自宿主工作区列表。
 * @param {{mode?: unknown, paths?: unknown}} policy
 * @param {string} [label]
 */
export function normalizeWorkspacePolicy(policy, label = 'workspace') {
  const mode = policy.mode === undefined ? 'all' : policy.mode
  if (mode !== 'all' && mode !== 'selected') throw new Error(`${label} mode must be all|selected`)
  if (policy.paths !== undefined && !Array.isArray(policy.paths)) throw new Error(`${label} paths must be an array`)
  const raw = Array.isArray(policy.paths) ? policy.paths : []
  const seen = new Set()
  const paths = []
  for (const item of raw) {
    if (typeof item !== 'string' || item.trim().length === 0) throw new Error(`${label} contains an empty/non-string path`)
    const normalized = normalizeWorkspacePath(item)
    if (normalized === undefined || !isNativeAbsolutePath(normalized)) throw new Error(`${label} path must be absolute on this device: ${JSON.stringify(item)}`)
    const key = pathKey(normalized)
    if (seen.has(key)) continue
    seen.add(key)
    paths.push(normalized)
  }
  return Object.freeze({ mode, paths: Object.freeze(paths) })
}

/** 会话 header 的 cwd → 本机归属路径；不可判定返回 undefined。 */
function localCwdOf(header, cwdMap, sessionRoot) {
  if (header === undefined || typeof header.cwd !== 'string') return undefined
  const projected = projectCwd(header.cwd, { map: cwdMap ?? [], sessionRoot })
  if (projected.cwd === undefined || projected.readOnly === true || projected.unmapped === true) return undefined
  return normalizeWorkspacePath(projected.cwd)
}

export class WorkspaceScope {
  /**
   * @param {object} deps
   * @param {'all'|'selected'} [deps.mode]
   * @param {string[]} [deps.paths]
   * @param {string[]} [deps.excludePaths] - 仅本机停用的工作区；优先于选择范围，所有方向均不处理。
   * @param {string} deps.sessionRoot
   * @param {string} deps.repoDir
   * @param {ReadonlyArray<object>} [deps.cwdMap]
   * @param {() => {list(): Array<{path: string, title?: string, sessionIds?: string[]}>}|undefined} [deps.getRegistry]
   */
  constructor(deps) {
    const normalized = normalizeWorkspacePolicy({ mode: deps.mode ?? 'all', paths: deps.paths ?? [] }, 'workspace selection')
    const excluded = normalizeWorkspacePolicy({ mode: 'all', paths: deps.excludePaths ?? [] }, 'workspace exclusion')
    this.mode = normalized.mode
    this.paths = normalized.paths
    this.excludedPaths = excluded.paths
    this.excludedKeys = new Set(this.excludedPaths.flatMap(pathKeys))
    this.enabled = this.mode === 'selected'
    this.selectedKeys = new Set(this.paths.flatMap(pathKeys))
    this.sessionRoot = deps.sessionRoot
    this.repoDir = deps.repoDir
    this.cwdMap = deps.cwdMap ?? []
    this.getRegistry = deps.getRegistry
    this.localCache = new Map()
    this.mirrorCache = new Map()
  }

  /** 某个会话的归属工作区是否被准确选中（父目录被选中不代表嵌套的另一工作区被选中）。 */
  isOwnerSelected(owner) {
    if (typeof owner !== 'string' || owner.length === 0) return false
    const normalized = normalizeWorkspacePath(owner)
    if (normalized === undefined) return false
    if (this.isOwnerExcluded(owner)) return false
    if (!this.enabled) return true
    return pathKeys(normalized).some(key => this.selectedKeys.has(key))
  }

  /** 上传归属判定：all 模式允许无法归组的会话（保持旧版全量语义），selected 模式仍严格要求命中。 */
  allowsOwner(owner) {
    if (this.mode === 'all') {
      if (typeof owner !== 'string' || owner.length === 0) return true
      return this.isOwnerSelected(owner)
    }
    return this.isOwnerSelected(owner)
  }

  isOwnerExcluded(owner) {
    return pathKeys(owner).some(key => this.excludedKeys.has(key))
  }

  /** 某本机工作区路径是否被选中（供 UI / 诊断）。 */
  isWorkspacePathSelected(workspacePath) {
    const normalized = normalizeWorkspacePath(workspacePath)
    return normalized !== undefined && pathKeys(normalized).some(key => this.selectedKeys.has(key))
  }

  /** 同步策略禁用或没有实际限制时，不读取归属以保持原版零额外开销。 */
  get active() { return this.enabled || this.excludedKeys.size > 0 }

  /** 从宿主工作区注册表找会话归属；服务缺失/未归组返回 undefined。 */
  async _registryOwner(sessionId) {
    if (typeof this.getRegistry !== 'function') return undefined
    let registry
    try { registry = this.getRegistry() } catch { return undefined }
    if (registry === undefined || registry === null || typeof registry.list !== 'function') return undefined
    let list
    try { list = registry.list() } catch { return undefined }
    if (!Array.isArray(list)) return undefined
    for (const workspace of list) {
      if (workspace !== null && typeof workspace === 'object' && Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId)) {
        return normalizeWorkspacePath(workspace.path)
      }
    }
    return undefined
  }

  /** 读取日志文件的 header.cwd 并投影为本机归属。只读首帧所需内容。 */
  async _ownerFromFile(file) {
    try {
      const buffer = await fs.readFile(file)
      const parsed = readSessionHeader(buffer, file.toLowerCase().endsWith('.zstd'))
      return localCwdOf(parsed?.header, this.cwdMap, this.sessionRoot)
    } catch {
      return undefined
    }
  }

  /**
   * 会话目录中除当前文件外的日志（附件、投影等姐妹文件的归属回退）。
   * @param {string} file - 会话目录中的某个文件
   */
  async _ownerFromSiblingLog(file) {
    const dir = path.dirname(file)
    let names
    try { names = await fs.readdir(dir) } catch { return undefined }
    for (const name of names.sort()) {
      if (!isLogName(name)) continue
      const candidate = path.join(dir, name)
      if (candidate === file) continue
      const owner = await this._ownerFromFile(candidate)
      if (owner !== undefined) return owner
    }
    return undefined
  }

  /**
   * 本地待上传文件的归属（规范化本机 cwd / 工作区根路径）；失败返回 null。
   * 注册表按会话 id 给出语义归属；未归组会话退回 header.cwd。
   * @param {string} rel - sessionRoot 下的 POSIX 相对路径
   */
  async classifyLocal(rel) {
    if (!this.active) return null
    const sid = scopeSessionIdOfRel(rel)
    if (sid === undefined) return null
    if (this.localCache.has(sid)) return this.localCache.get(sid)
    const registryOwner = await this._registryOwner(sid)
    if (registryOwner !== undefined) {
      this.localCache.set(sid, registryOwner)
      return registryOwner
    }
    const absolute = path.join(this.sessionRoot, ...rel.split('/'))
    let owner = isLogName(path.posix.basename(rel)) ? await this._ownerFromFile(absolute) : undefined
    if (owner === undefined) owner = await this._ownerFromSiblingLog(absolute)
    if (owner !== undefined) this.localCache.set(sid, owner)
    return owner ?? null
  }

  /**
   * 镜像文件的归属：header 保持来源设备 cwd，经 cwdMap 投影后比较。
   * @param {string} rel - repoDir/sessions 下的规范相对路径
   */
  async classifyMirror(rel) {
    if (!this.active) return null
    if (this.mirrorCache.has(rel)) return this.mirrorCache.get(rel)
    const sid = scopeSessionIdOfRel(rel)
    if (sid === undefined) return null
    const absolute = path.join(this.repoDir, 'sessions', ...rel.split('/'))
    let owner = isLogName(path.posix.basename(rel)) ? await this._ownerFromFile(absolute) : undefined
    if (owner === undefined) owner = await this._ownerFromSiblingLog(absolute)
    if (owner !== undefined) {
      this.mirrorCache.set(rel, owner)
      this.localCache.set(sid, owner)
    }
    return owner ?? null
  }

  /** 恢复筛选：该镜像文件是否属于本机所选工作区。 */
  async allowMirrorRestore(rel) {
    if (!this.active) return true
    const owner = await this.classifyMirror(rel)
    if (this.isOwnerExcluded(owner)) return false
    return this.mode === 'all' ? true : this.isOwnerSelected(owner)
  }

  /**
   * 远端删除清理守卫。镜像文件此时可能已被合并删除，所以先看镜像，再看本机
   * 旧副本（其 header 已投影为本机 cwd），最后才使用注册表归属。
   * @param {string} canonicalRel - 来源 canonical rel
   * @param {string} [localRel] - 投影后的本机 rel（默认 canonicalRel）
   */
  async allowPrune(canonicalRel, localRel = canonicalRel) {
    if (!this.active) return true
    let owner = await this.classifyMirror(canonicalRel)
    if (owner === null) {
      const local = path.join(this.sessionRoot, ...localRel.split('/'))
      owner = await this._ownerFromFile(local)
      if (owner === undefined) owner = await this._ownerFromSiblingLog(local)
    }
    if (owner === null || owner === undefined) {
      const sid = scopeSessionIdOfRel(canonicalRel)
      owner = sid === undefined ? undefined : await this._registryOwner(sid)
    }
    if (this.isOwnerExcluded(owner)) return false
    return this.mode === 'all' ? true : this.isOwnerSelected(owner)
  }

  /** UI/诊断：某会话是否会被上传。 */
  async isLocalSessionSelected(rel) {
    if (!this.active) return true
    return this.allowsOwner(await this.classifyLocal(rel))
  }
}

/** 可读性标记：把镜像筛选统计附加到状态/推送的告警列表（不改变安全条件）。 */
export function workspaceWarnings(stats) {
  const warnings = []
  if (Number(stats?.workspaceFiltered) > 0) warnings.push(`${stats.workspaceFiltered} local session file(s) outside the selected workspaces were not uploaded`)
  if (Number(stats?.workspaceScopePreserved) > 0) warnings.push(`${stats.workspaceScopePreserved} mirrored file(s) from unselected workspaces were kept untouched`)
  if (Number(stats?.workspaceSkipped) > 0) warnings.push(`${stats.workspaceSkipped} remote file(s) outside the selected workspaces were not imported`)
  if (Number(stats?.workspacePruneSkipped) > 0) warnings.push(`${stats.workspacePruneSkipped} remote deletion(s) outside the selected workspaces were kept locally`)
  if (Number(stats?.workspaceUnknown) > 0) warnings.push(`${stats.workspaceUnknown} session file(s) had no identifiable workspace and were skipped because workspace filtering is enabled`)
  return warnings
}
