// lib/cloud-workspaces.mjs — pull-side workspace provisioning.
// Pull is wider than push: selected upload scope never narrows session restore.
// Only this device's explicit exclusion list can hold a cloud workspace back.
// Missing directories are guarded before creation and every failure is a warning.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DELIVERABLES_DIR } from './constants.mjs'
import { normalizeCwdMap, projectCwd, projectKey, workspaceDocumentsRoot } from './cwdmap.mjs'
import { mergeWorkspaceMaps, readDefaultWorkspaceMaps, writeDefaultWorkspaceMaps } from './default-maps.mjs'
import { isCompressedName, readSessionHeader, SESSION_LOG_NAME_RE } from './sessionlog.mjs'
import { canonicalWorkspacePath, isUnsafeWorkspace, readDeliverablesManifest } from './deliverables.mjs'
import { buildWorkspaceKeyAliases, canonicalWorkspaceKey, isWorkspaceTombstoned, tombstoneHash } from './tombstones.mjs'

const HEADER_PEEK_BYTES = 256 * 1024

function emptyStats() {
  return {
    supported: true,
    workspacesCreated: 0,
    workspacesCreatedFromSessions: 0,
    workspacesCreatedFromDeliverables: 0,
    sessionsAttached: 0,
    skippedArchived: 0,
    skippedUnmapped: 0,
    skippedUnsafe: 0,
    skippedExcluded: 0,
    existing: 0,
    warnings: [],
  }
}

function warnOnce(stats, message) {
  if (!stats.warnings.includes(message)) stats.warnings.push(message)
}

function withinRoot(root, target) {
  const relative = path.relative(root, target)
  if (relative.length === 0 || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false
  return process.platform !== 'win32' || target.toLowerCase().startsWith(`${root.toLowerCase()}${path.sep}`)
}

/**
 * Resolve a possibly not-yet-created path through its deepest existing
 * ancestor. Windows 8.3/TEMP aliases and symlinked roots otherwise produce a
 * short/lexical path that cannot be compared with realpath() results later.
 * @param {string} lexical - already path.resolve()d absolute path
 * @returns {Promise<string>}
 */
async function resolveThroughExistingAncestor(lexical) {
  let ancestor = lexical
  for (;;) {
    try {
      const real = await fs.realpath(ancestor)
      return path.resolve(real, path.relative(ancestor, lexical))
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error
      const parent = path.dirname(ancestor)
      if (parent === ancestor) throw error
      ancestor = parent
    }
  }
}

/**
 * Cloud metadata is untrusted input. Auto-provisioning defaults to a strict
 * child of the local Documents directory (or explicitly injected roots), never
 * an arbitrary remote-named location. Configured cwdMap destinations remain
 * explicit roots; unmapped/missing paths fall back to Documents.
 */
async function autoCreateRoots(deps) {
  // Mapping origins is an explicit user setting for this device. A mapped
  // destination (for example another drive) is therefore an allowed creation
  // root just like an explicitly injected root; remote metadata never chooses
  // the mapping itself. normalizeCwdMap validates native absolute targets.
  let mappedTargets = []
  try {
    const rawMaps = Array.isArray(deps.cwdMap) ? deps.cwdMap : []
    // index.mjs normalizes Config before constructing the engine. Calling
    // normalizeCwdMap again on those entries rejects the derived `segments`
    // field and silently dropped every mapped target from the root allowlist.
    const normalizedMaps = rawMaps.length > 0 && rawMaps[0]?.segments !== undefined
      ? rawMaps
      : normalizeCwdMap(rawMaps)
    mappedTargets = normalizedMaps.map(entry => entry.to)
  } catch {
    // Invalid mappings are rejected at config load; fail closed here.
  }
  const roots = []
  const exactTargets = []
  const trustedRoots = []
  const defaultRoots = []
  for (const value of [...(Array.isArray(deps.autoCreateRoots) ? deps.autoCreateRoots : []), ...mappedTargets]) {
    if (typeof value !== 'string' || value.trim().length === 0) continue
    const resolved = path.resolve(value)
    // A mapping to `/` (or a drive/UNC share root) would authorize creation
    // beneath that entire filesystem. Never accept such a broad root.
    if (path.parse(resolved).root === resolved) continue
    const candidates = [resolved]
    try {
      const real = await resolveThroughExistingAncestor(resolved)
      if (!candidates.includes(real)) candidates.push(real)
    } catch { /* non-existent test root */ }
    for (const candidate of candidates) {
      if (!roots.includes(candidate)) roots.push(candidate)
      if (!trustedRoots.includes(candidate)) trustedRoots.push(candidate)
    }
    // Mapped destinations are kept separately: a mapped project root may be
    // the workspace directory itself, while injected roots only authorize
    // directories strictly beneath them.
    if (mappedTargets.includes(value)) {
      for (const candidate of candidates) if (!exactTargets.includes(candidate)) exactTargets.push(candidate)
    }
  }
  // Default new workspaces to the user's Documents directory. Unlike explicit
  // roots, this implicit root never permits hidden/credential directories.
  const documents = workspaceDocumentsRoot(deps)
  if (typeof documents === 'string' && documents.trim().length > 0) {
    const resolved = path.resolve(documents)
    if (path.parse(resolved).root !== resolved) {
      defaultRoots.push(resolved)
      if (!roots.includes(resolved)) roots.push(resolved)
      try {
        const real = await resolveThroughExistingAncestor(resolved)
        if (real !== resolved && !defaultRoots.includes(real)) defaultRoots.push(real)
        if (!roots.includes(real)) roots.push(real)
      } catch { /* an unresolvable Documents path grants nothing */ }
    }
  }
  return { roots, exactTargets, trustedRoots, defaultRoots, defaultRoot: documents }
}

function isWithinAnyRoot(roots, target) {
  return roots.some(root => withinRoot(root, path.resolve(target)))
}

// Cloud metadata is untrusted input. The implicit Documents root still refuses
// hidden config/application-state children. Explicit roots are checked first.
const SENSITIVE_DEFAULT_DIRECTORIES = new Set([
  'appdata', 'application data', 'local settings', 'library', 'cookies',
  'nethood', 'recent', 'sendto', 'templates', 'start menu', 'system volume information',
])

function isSensitiveHomeTarget(policy, target) {
  for (const root of policy.defaultRoots ?? []) {
    if (!withinRoot(root, target)) continue
    const first = path.relative(root, target).split(path.sep)[0] ?? ''
    if (first.startsWith('.') || SENSITIVE_DEFAULT_DIRECTORIES.has(first.toLowerCase())) return true
  }
  return false
}

function isAllowedCreationPath(policy, target) {
  // cwdMap destinations are user-authorized project paths. Unlike $HOME or a
  // generic root, the mapped destination itself may be the missing workspace.
  if (isWithinAnyRoot(policy.trustedRoots ?? [], target)) return true
  if ((policy.exactTargets ?? []).some(root => pathKey(root) === pathKey(target))) return true
  return isWithinAnyRoot(policy.defaultRoots ?? [], target) && !isSensitiveHomeTarget(policy, target)
}

async function prepareWorkspaceDir(localPath, deps, policy, scope) {
  const lexical = path.resolve(localPath)
  if (isUnsafeWorkspace(lexical, deps)) return { unsafe: true }
  if (!isAllowedCreationPath(policy, lexical)) return { unsafe: true }
  if (scope?.isOwnerExcluded(lexical)) return { unsafe: true }
  // Resolve the deepest existing ancestor BEFORE mkdir so a symlink cannot
  // redirect directory creation into a protected target.
  let ancestor = lexical
  for (;;) {
    try {
      await fs.lstat(ancestor)
      break
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      const parent = path.dirname(ancestor)
      if (parent === ancestor) break
      ancestor = parent
    }
  }
  try {
    const realAncestor = await fs.realpath(ancestor)
    const projected = path.resolve(realAncestor, path.relative(ancestor, lexical))
    if (isUnsafeWorkspace(projected, deps)) return { unsafe: true }
    // Check the resolved destination BEFORE mkdir. A symlinked ancestor inside
    // an allowed root must not redirect directory creation outside that root.
    if (!isAllowedCreationPath(policy, projected)) return { unsafe: true }
    if (scope?.isOwnerExcluded(projected)) return { unsafe: true }
  } catch {
    return { unsafe: true }
  }
  await fs.mkdir(lexical, { recursive: true })
  const realPath = await fs.realpath(lexical)
  if (isUnsafeWorkspace(realPath, deps)) return { unsafe: true }
  if (!isAllowedCreationPath(policy, realPath)) return { unsafe: true }
  if (scope?.isOwnerExcluded(realPath)) return { unsafe: true }
  return { unsafe: false, realPath }
}

/**
 * Guarded directory preparation for restore paths that are not provisioning
 * candidates. A projected cwd from a cloud header may only create directories
 * under the same authorized roots as workspace provisioning.
 */
export async function ensureWorkspaceDirectory(localPath, deps) {
  if (typeof deps.getRegistry !== 'function') return { unsafe: true }
  let registry
  try { registry = deps.getRegistry() } catch { registry = undefined }
  if (registry === null || registry === undefined || typeof registry.create !== 'function') return { unsafe: true }
  const policy = await autoCreateRoots(deps)
  return prepareWorkspaceDir(localPath, deps, policy, deps.sessionPullScope)
}

/** Normalize a local path to a comparable key (case-insensitive on Windows). */
function pathKey(value) {
  const trimmed = String(value).replace(/[\\/]+$/u, '')
  const resolved = path.resolve(trimmed)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function addToMapList(map, key, value) {
  const list = map.get(key) ?? []
  if (!list.includes(value)) list.push(value)
  map.set(key, list)
}

/**
 * Best-effort inverse of projectKey for legacy deliverables manifests that did
 * not record their origin path. Separators collapse to '-', so literal hyphens
 * are inherently ambiguous; this is only used to find a workspace title/path
 * when nothing more reliable is available.
 * @param {string} key - project directory name (`--…--`).
 * @returns {string|undefined} Windows drive path guess, or undefined.
 */
export function decodeProjectKey(key) {
  if (typeof key !== 'string' || !key.startsWith('--') || !key.endsWith('--')) return undefined
  const inner = key.slice(2, -2)
  if (inner.length === 0 || inner === 'root') return undefined
  let decoded = ''
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]
    if (ch === '~' && /^[0-9A-Fa-f]{4}$/u.test(inner.slice(index + 1, index + 5))) {
      decoded += String.fromCharCode(parseInt(inner.slice(index + 1, index + 5), 16))
      index += 4
    } else {
      decoded += ch
    }
  }
  if (decoded.startsWith('-')) {
    // UNC path: the leading '\\' collapsed into the separator run.
    const rest = decoded.slice(1).split('-').filter(part => part.length > 0)
    return rest.length > 0 ? `\\\\${rest.join('\\')}` : undefined
  }
  const parts = decoded.split('-').filter(part => part.length > 0)
  if (parts.length >= 2 && /^[A-Za-z]$/u.test(parts[0])) return `${parts[0]}:/${parts.slice(1).join('/')}`
  return undefined
}

/** Read the first session header from a mirror log without loading huge logs. */
async function readHeaderFromFile(file) {
  const compressed = isCompressedName(file)
  const handle = await fs.open(file, 'r')
  try {
    const size = (await handle.stat()).size
    const first = Buffer.alloc(Math.min(size, HEADER_PEEK_BYTES))
    await handle.read(first, 0, first.length, 0)
    let parsed = readSessionHeader(first, compressed)
    if (parsed === undefined && first.length < size) {
      const whole = await fs.readFile(file)
      parsed = readSessionHeader(whole, compressed)
    }
    return parsed?.header
  } finally {
    await handle.close()
  }
}

async function listMirrorLogs(mirrorRoot) {
  const out = []
  let projects
  try { projects = await fs.readdir(mirrorRoot, { withFileTypes: true }) } catch { return out }
  for (const project of projects) {
    if (!project.isDirectory() || project.isSymbolicLink()) continue
    const projectDir = path.join(mirrorRoot, project.name)
    let sessions
    try { sessions = await fs.readdir(projectDir, { withFileTypes: true }) } catch { continue }
    for (const session of sessions) {
      if (!session.isDirectory() || session.isSymbolicLink()) continue
      const sessionDir = path.join(projectDir, session.name)
      let names
      try { names = await fs.readdir(sessionDir) } catch { continue }
      const log = names.find(name => SESSION_LOG_NAME_RE.test(name))
      if (log === undefined) continue
      out.push({ projectDir: project.name, sessionDir: session.name, file: path.join(sessionDir, log) })
    }
  }
  return out
}

/**
 * Ensure every cloud session / cloud workspace has a local workspace on pull.
 * Idempotent: existing workspaces and already attached sessions are left alone.
 * @param {{repoDir: string, sessionRoot: string, cwdMap?: ReadonlyArray<object>, platform?: NodeJS.Platform, getRegistry?: () => object|undefined, autoCreateRoots?: string[], workspaceDefaultRoot?: string, dshRoot?: string, syncDeliverables?: boolean, archived?: ReadonlySet<string>, tombstones?: object, sessionPullScope?: import('./workspace-scope.mjs').WorkspaceScope, deliverablesPullScope?: import('./workspace-scope.mjs').WorkspaceScope, logger?: object}} deps
 * @returns {Promise<ReturnType<typeof emptyStats>>} provisioning statistics.
 */
export async function ensureRemoteWorkspaces(deps) {
  const stats = emptyStats()
  if (typeof deps.getRegistry !== 'function') { stats.supported = false; return stats }
  let registry
  try { registry = deps.getRegistry() } catch { registry = undefined }
  if (registry === null || registry === undefined || typeof registry.list !== 'function') {
    stats.supported = false
    return stats
  }
  const canCreate = typeof registry.create === 'function'
  if (!canCreate) warnOnce(stats, 'workspace registry has no create() surface; missing cloud workspaces were not recreated')
  let rawWorkspaces = []
  try { rawWorkspaces = registry.list() } catch (error) {
    stats.warnings.push(`workspace registry could not be listed (${error?.code ?? 'error'}); cloud workspaces were not recreated`)
    return stats
  }
  if (!Array.isArray(rawWorkspaces)) rawWorkspaces = []

  const rawMaps = Array.isArray(deps.cwdMap) ? [...deps.cwdMap] : []
  /** @type {any[]} */
  let maps = []
  try {
    maps = rawMaps.length > 0 && rawMaps[0]?.segments !== undefined ? rawMaps : [...normalizeCwdMap(rawMaps)]
  } catch {
    maps = []
  }
  const automaticMaps = await readDefaultWorkspaceMaps(deps.repoDir)
  maps = [...mergeWorkspaceMaps(maps, automaticMaps)]
  const platform = deps.platform ?? process.platform
  const createRoots = canCreate ? await autoCreateRoots(deps) : { roots: [], exactTargets: [] }
  const discoveredDefaults = []
  const projectionOptions = {
    sessionRoot: deps.sessionRoot,
    platform,
    defaultRoot: createRoots.defaultRoot,
    preserveRoots: createRoots.trustedRoots ?? [],
  }
  const archived = deps.archived instanceof Set ? deps.archived : new Set()
  const existingByPath = new Map()
  const existingByDeliverableKey = new Map()
  const existingByName = new Map()
  const accounted = new Set()

  const registerWorkspace = (workspace) => {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.path !== 'string') return
    let key = pathKey(workspace.path)
    existingByPath.set(key, workspace)
    for (const label of [workspace.title, path.basename(workspace.path)]) {
      if (typeof label === 'string' && label.length > 0) addToMapList(existingByName, label.toLowerCase(), workspace)
    }
    try {
      const canonical = canonicalWorkspacePath(workspace.path, maps) ?? workspace.path
      existingByDeliverableKey.set(projectKey(canonical), workspace)
    } catch {
      // A path that cannot form a project key is simply not indexed by key.
    }
    try {
      for (const id of workspace.sessionIds ?? []) accounted.add(id)
    } catch {
      // sessionIds is a host getter; an unreadable list means no known attachments.
    }
  }
  for (const workspace of rawWorkspaces) {
    registerWorkspace(workspace)
    // The host may report a path in an 8.3 short form while fs.realpath (used
    // for the directories we create) returns the long form; index both.
    try {
      const real = await fs.realpath(workspace.path)
      if (real !== workspace.path) existingByPath.set(pathKey(real), workspace)
    } catch {
      // A registered workspace whose directory is missing stays indexed by its raw path only.
    }
  }

  const attach = async (workspace, sessionId) => {
    if (accounted.has(sessionId)) return
    if (typeof workspace.attachSession !== 'function') return
    try {
      await workspace.attachSession(sessionId)
      accounted.add(sessionId)
      stats.sessionsAttached += 1
    } catch (error) {
      stats.warnings.push(`session ${sessionId} was restored but could not be attached to workspace ${workspace.title ?? path.basename(workspace.path)} (${error?.code ?? 'error'})`)
    }
  }

  // --- 1. Cloud sessions → workspaces -------------------------------------
  const mirrorRoot = path.join(deps.repoDir, 'sessions')
  const logs = await listMirrorLogs(mirrorRoot)
  /** project dir key → origin cwd seen in a cloud session header (for legacy manifests). */
  const originCwdByProjectDir = new Map()
  /** canonical local workspace key → { path, sessionIds } pending creation. */
  const pending = new Map()
  /** existing workspaces to attach to, preserving discovery order. */
  const direct = []

  for (const log of logs) {
    let header
    try {
      header = await readHeaderFromFile(log.file)
    } catch (error) {
      stats.warnings.push(`one cloud session header could not be read (${error?.code ?? 'error'})`)
      continue
    }
    if (header === undefined) continue
    const originCwd = typeof header.cwd === 'string' && header.cwd.length > 0 ? header.cwd : undefined
    if (originCwd !== undefined && !originCwdByProjectDir.has(log.projectDir)) originCwdByProjectDir.set(log.projectDir, originCwd)
    const sessionId = header.id
    if (typeof sessionId !== 'string' || sessionId.length === 0) { stats.skippedUnmapped += 1; continue }
    if (deps.tombstones?.sessionHashes?.has(tombstoneHash(sessionId)) === true) continue
    if (isWorkspaceTombstoned(deps.tombstones, log.projectDir)) continue
    if (accounted.has(sessionId)) { stats.existing += 1; continue }
    if (archived.has(sessionId)) { stats.skippedArchived += 1; continue }
    if (originCwd === undefined) { stats.skippedUnmapped += 1; continue }
    const projected = projectCwd(originCwd, { map: maps, ...projectionOptions })
    if (projected.readOnly || projected.unmapped || typeof projected.cwd !== 'string' || projected.cwd.length === 0) {
      stats.skippedUnmapped += 1
      continue
    }
    const localPath = path.resolve(projected.cwd)
    if (isUnsafeWorkspace(localPath, deps)) {
      stats.skippedUnsafe += 1
      warnOnce(stats, 'a cloud workspace was not recreated because its local path is unsafe')
      continue
    }
    if (deps.sessionPullScope?.allowsOwner?.(localPath) === false) {
      stats.skippedExcluded += 1
      continue
    }
    // Do not mint a directory just to discover that create() is unavailable.
    const byPath = existingByPath.get(pathKey(localPath))
    if (byPath !== undefined) {
      if (projected.defaulted === true) discoveredDefaults.push({ from: originCwd, to: byPath.path })
      direct.push({ workspace: byPath, sessionId })
      continue
    }
    if (!canCreate) { stats.skippedUnmapped += 1; continue }
    if (!isAllowedCreationPath(createRoots, localPath)) {
      stats.skippedUnsafe += 1
      warnOnce(stats, 'a cloud workspace was not recreated because its path is outside the authorized local roots; map it explicitly to an allowed local path')
      continue
    }
    let prepared
    try {
      prepared = await prepareWorkspaceDir(localPath, deps, createRoots, deps.sessionPullScope)
    } catch (error) {
      warnOnce(stats, `workspace directory for a cloud session could not be created (${error?.code ?? 'error'})`)
      continue
    }
    if (prepared.unsafe) {
      stats.skippedUnsafe += 1
      warnOnce(stats, 'a cloud workspace was not recreated because its local path is unsafe')
      continue
    }
    const realPath = prepared.realPath
    if (!isAllowedCreationPath(createRoots, realPath)) {
      stats.skippedUnsafe += 1
      warnOnce(stats, 'a cloud workspace was not recreated because its resolved path is outside the authorized local roots')
      continue
    }
    if (deps.sessionPullScope?.allowsOwner?.(realPath) === false) {
      stats.skippedExcluded += 1
      continue
    }
    const key = pathKey(realPath)
    const existing = existingByPath.get(key)
    if (existing !== undefined) {
      if (projected.defaulted === true) discoveredDefaults.push({ from: originCwd, to: existing.path })
      direct.push({ workspace: existing, sessionId })
      continue
    }
    const group = pending.get(key) ?? { path: realPath, sessionIds: [], originCwd, defaulted: false }
    if (projected.defaulted === true) group.defaulted = true
    group.sessionIds.push(sessionId)
    pending.set(key, group)
  }

  for (const { workspace, sessionId } of direct) await attach(workspace, sessionId)

  for (const group of pending.values()) {
    let workspace
    try {
      workspace = await registry.create(group.path)
    } catch (error) {
      warnOnce(stats, `workspace ${path.basename(group.path)} could not be recreated from cloud sessions (${error?.code ?? 'error'})`)
      continue
    }
    if (workspace === null || typeof workspace !== 'object') {
      warnOnce(stats, `workspace ${path.basename(group.path)} could not be recreated from cloud sessions (registry returned no workspace)`)
      continue
    }
    stats.workspacesCreated += 1
    stats.workspacesCreatedFromSessions += 1
    registerWorkspace(workspace)
    if (group.defaulted && typeof workspace.path === 'string') {
      discoveredDefaults.push({ from: group.originCwd, to: workspace.path })
    }
    for (const sessionId of group.sessionIds) await attach(workspace, sessionId)
  }

  // --- 2. Cloud deliverables (syncDeliverables only) → workspaces ---------
  if (deps.syncDeliverables === true) {
    const fileScope = deps.deliverablesPullScope
    const deliverablesRoot = path.join(deps.repoDir, DELIVERABLES_DIR)
    const workspaceKeyAliases = buildWorkspaceKeyAliases({ cwdMap: maps, getRegistry: () => registry })
    let entries = []
    try { entries = await fs.readdir(deliverablesRoot, { withFileTypes: true }) } catch { entries = [] }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const canonicalKey = canonicalWorkspaceKey(entry.name, workspaceKeyAliases)
      if (isWorkspaceTombstoned(deps.tombstones, entry.name)
        || (canonicalKey !== entry.name && isWorkspaceTombstoned(deps.tombstones, canonicalKey))) continue
      if (existingByDeliverableKey.has(entry.name)) continue
      const mirrorDir = path.join(deliverablesRoot, entry.name)
      const manifest = await readDeliverablesManifest(mirrorDir)
      const name = manifest?.name
      const origin = typeof manifest?.path === 'string' && manifest.path.length > 0 ? manifest.path : originCwdByProjectDir.get(entry.name)
      if (origin === undefined) {
        // Legacy mirrors without a recorded origin can only be restored by
        // their manifest name; do not mint a second workspace for those.
        if (typeof name === 'string' && name.length > 0 && (existingByName.get(name.toLowerCase())?.length ?? 0) > 0) continue
        stats.skippedUnmapped += 1
        continue
      }
      const projected = projectCwd(origin, { map: maps, ...projectionOptions })
      if (projected.readOnly || projected.unmapped || typeof projected.cwd !== 'string' || projected.cwd.length === 0) {
        stats.skippedUnmapped += 1
        continue
      }
      const localPath = path.resolve(projected.cwd)
      if (isUnsafeWorkspace(localPath, deps)) {
        stats.skippedUnsafe += 1
        warnOnce(stats, 'a cloud workspace was not recreated because its local path is unsafe')
        continue
      }
      if (deps.sessionPullScope?.allowsOwner?.(localPath) === false) {
        stats.skippedExcluded += 1
        continue
      }
      if (fileScope !== undefined && fileScope.allowsOwner(localPath) !== true) {
        stats.skippedUnmapped += 1
        continue
      }
      const byPath = existingByPath.get(pathKey(localPath))
      if (byPath !== undefined) {
        if (projected.defaulted === true) discoveredDefaults.push({ from: origin, to: byPath.path })
        continue
      }
      if (!canCreate) continue
      if (!isAllowedCreationPath(createRoots, localPath)) {
        stats.skippedUnsafe += 1
        warnOnce(stats, 'a cloud workspace was not recreated because its path is outside the authorized local roots; map it explicitly to an allowed local path')
        continue
      }
      let prepared
      try {
        prepared = await prepareWorkspaceDir(localPath, deps, createRoots, deps.sessionPullScope)
      } catch (error) {
        warnOnce(stats, `workspace directory ${path.basename(localPath)} could not be created (${error?.code ?? 'error'})`)
        continue
      }
      if (prepared.unsafe) {
        stats.skippedUnsafe += 1
        warnOnce(stats, 'a cloud workspace was not recreated because its local path is unsafe')
        continue
      }
      const realPath = prepared.realPath
      if (!isAllowedCreationPath(createRoots, realPath)) {
        stats.skippedUnsafe += 1
        warnOnce(stats, 'a cloud workspace was not recreated because its resolved path is outside the authorized local roots')
        continue
      }
      if (deps.sessionPullScope?.allowsOwner?.(realPath) === false) {
        stats.skippedExcluded += 1
        continue
      }
      if (fileScope !== undefined && fileScope.allowsOwner(realPath) !== true) continue
      const key = pathKey(realPath)
      const already = existingByPath.get(key)
      if (already !== undefined) {
        registerWorkspace(already)
        continue
      }
      let workspace
      try {
        workspace = await registry.create(realPath)
      } catch (error) {
        warnOnce(stats, `workspace ${path.basename(realPath)} could not be recreated from cloud workspace files (${error?.code ?? 'error'})`)
        continue
      }
      if (workspace === null || typeof workspace !== 'object') {
        warnOnce(stats, `workspace ${path.basename(realPath)} could not be recreated from cloud workspace files (registry returned no workspace)`)
        continue
      }
      registerWorkspace(workspace)
      if (projected.defaulted === true && typeof workspace.path === 'string') {
        discoveredDefaults.push({ from: origin, to: workspace.path })
      }
      stats.workspacesCreated += 1
      stats.workspacesCreatedFromDeliverables += 1
    }
  }
  if (discoveredDefaults.length > 0) {
    await writeDefaultWorkspaceMaps(deps.repoDir, [...automaticMaps, ...discoveredDefaults])
  }
  return stats
}
