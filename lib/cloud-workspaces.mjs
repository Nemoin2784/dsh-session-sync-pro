// lib/cloud-workspaces.mjs — pull-side workspace provisioning.
//
// Push stays scoped to the locally selected workspace(s) (workspaceScope). Pull is
// intentionally wider: every cloud session is restored and every workspace that
// only exists in the cloud becomes a local workspace again, so restored sessions
// show up in the host's workspace list immediately instead of floating as
// ungrouped sessions (or not being restored at all).
//
// Rules:
// - sessions are grouped by their projected local cwd (cwdMap is honoured); an
//   existing workspace at that path gets the restored session attached;
// - a missing directory is created and registered through workspaceRegistry.create
//   (never when the registry exposes no create/attach surface — old/mock hosts);
// - deliverable mirrors (syncDeliverables) create their workspace from the
//   manifest's origin path, or — for legacy manifests without a path — from a
//   cloud session whose project directory has the same key, or a best-effort
//   decode of the project key;
// - never touch unsafe targets (home, drive root, DSH state, repo);
// - every failure is a warning, never a failed pull.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DELIVERABLES_DIR } from './constants.mjs'
import { normalizeCwdMap, projectCwd, projectKey } from './cwdmap.mjs'
import { isCompressedName, readSessionHeader, SESSION_LOG_NAME_RE } from './sessionlog.mjs'
import { canonicalWorkspacePath, isUnsafeWorkspace, readDeliverablesManifest } from './deliverables.mjs'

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
    existing: 0,
    warnings: [],
  }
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
 * @param {{repoDir: string, sessionRoot: string, cwdMap?: ReadonlyArray<object>, platform?: NodeJS.Platform, getRegistry?: () => object|undefined, dshRoot?: string, syncDeliverables?: boolean, archived?: ReadonlySet<string>, logger?: object}} deps
 * @returns {Promise<ReturnType<typeof emptyStats>>} provisioning statistics.
 */
export async function ensureRemoteWorkspaces(deps) {
  const stats = emptyStats()
  if (typeof deps.getRegistry !== 'function') { stats.supported = false; return stats }
  let registry
  try { registry = deps.getRegistry() } catch { registry = undefined }
  if (registry === null || registry === undefined || typeof registry.list !== 'function' || typeof registry.create !== 'function') {
    stats.supported = false
    return stats
  }
  let rawWorkspaces = []
  try { rawWorkspaces = registry.list() } catch (error) {
    stats.warnings.push(`workspace registry could not be listed (${error?.code ?? 'error'}); cloud workspaces were not recreated`)
    return stats
  }
  if (!Array.isArray(rawWorkspaces)) rawWorkspaces = []

  const rawMaps = Array.isArray(deps.cwdMap) ? deps.cwdMap : []
  let maps = []
  try {
    maps = rawMaps.length > 0 && rawMaps[0]?.segments !== undefined ? rawMaps : normalizeCwdMap(rawMaps)
  } catch {
    maps = []
  }
  const platform = deps.platform ?? process.platform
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
    if (accounted.has(sessionId)) { stats.existing += 1; continue }
    if (archived.has(sessionId)) { stats.skippedArchived += 1; continue }
    if (originCwd === undefined) { stats.skippedUnmapped += 1; continue }
    const projected = projectCwd(originCwd, { map: maps, sessionRoot: deps.sessionRoot, platform })
    if (projected.readOnly || projected.unmapped || typeof projected.cwd !== 'string' || projected.cwd.length === 0) {
      stats.skippedUnmapped += 1
      continue
    }
    const localPath = path.resolve(projected.cwd)
    try {
      await fs.mkdir(localPath, { recursive: true })
    } catch (error) {
      stats.warnings.push(`workspace directory for a cloud session could not be created (${error?.code ?? 'error'})`)
      continue
    }
    let realPath
    try { realPath = await fs.realpath(localPath) } catch { realPath = localPath }
    const key = pathKey(realPath)
    const existing = existingByPath.get(key)
    if (existing !== undefined) {
      direct.push({ workspace: existing, sessionId })
      continue
    }
    const group = pending.get(key) ?? { path: realPath, sessionIds: [] }
    group.sessionIds.push(sessionId)
    pending.set(key, group)
  }

  for (const { workspace, sessionId } of direct) await attach(workspace, sessionId)

  for (const group of pending.values()) {
    let workspace
    try {
      workspace = await registry.create(group.path)
    } catch (error) {
      stats.warnings.push(`workspace ${path.basename(group.path)} could not be recreated from cloud sessions (${error?.code ?? 'error'})`)
      continue
    }
    stats.workspacesCreated += 1
    stats.workspacesCreatedFromSessions += 1
    registerWorkspace(workspace)
    for (const sessionId of group.sessionIds) await attach(workspace, sessionId)
  }

  // --- 2. Cloud deliverables (syncDeliverables only) → workspaces ---------
  if (deps.syncDeliverables === true) {
    const deliverablesRoot = path.join(deps.repoDir, DELIVERABLES_DIR)
    let entries = []
    try { entries = await fs.readdir(deliverablesRoot, { withFileTypes: true }) } catch { entries = [] }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      if (existingByDeliverableKey.has(entry.name)) continue
      const mirrorDir = path.join(deliverablesRoot, entry.name)
      const manifest = await readDeliverablesManifest(mirrorDir)
      const name = manifest?.name
      if (typeof name === 'string' && name.length > 0 && (existingByName.get(name.toLowerCase())?.length ?? 0) > 0) {
        // A same-named local workspace already exists: restoreDeliverables maps
        // the mirror onto it by name; never mint a duplicate.
        continue
      }
      let origin = typeof manifest?.path === 'string' && manifest.path.length > 0 ? manifest.path : originCwdByProjectDir.get(entry.name)
      if (origin === undefined) origin = decodeProjectKey(entry.name)
      if (origin === undefined) {
        stats.skippedUnmapped += 1
        continue
      }
      const projected = projectCwd(origin, { map: maps, sessionRoot: deps.sessionRoot, platform })
      if (projected.readOnly || projected.unmapped || typeof projected.cwd !== 'string' || projected.cwd.length === 0) {
        stats.skippedUnmapped += 1
        continue
      }
      const localPath = path.resolve(projected.cwd)
      if (isUnsafeWorkspace(localPath, deps)) {
        stats.skippedUnsafe += 1
        stats.warnings.push(`a cloud workspace was not recreated because its local path overlaps protected DSH state, the sync repo or a filesystem root`)
        continue
      }
      let realPath
      try {
        await fs.mkdir(localPath, { recursive: true })
        realPath = await fs.realpath(localPath)
      } catch (error) {
        stats.warnings.push(`workspace directory ${path.basename(localPath)} could not be created (${error?.code ?? 'error'})`)
        continue
      }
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
        stats.warnings.push(`workspace ${path.basename(realPath)} could not be recreated from cloud workspace files (${error?.code ?? 'error'})`)
        continue
      }
      registerWorkspace(workspace)
      stats.workspacesCreated += 1
      stats.workspacesCreatedFromDeliverables += 1
    }
  }
  return stats
}
