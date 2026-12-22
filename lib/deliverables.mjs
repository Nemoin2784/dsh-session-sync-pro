// lib/deliverables.mjs — opt-in whole-workspace file sync ("deliverables").
//
// This layer is deliberately separate from the opaque session mirror: selected
// workspace files are copied by content into deliverables/<project-key>/files/,
// and pull restores them without ever overwriting a different local file. Remote
// conflicts are written next to the local file using the existing fork naming.
//
// Safety rules:
// - never follow symlinks, never sync VCS/dependency/cache trees or credentials;
// - never mirror a workspace overlapping the sync repo, session store, DSH home,
//   the user's home directory or a filesystem root;
// - never delete remote data for unselected/missing/unreadable workspaces or
//   delete local project files on pull.

import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DELIVERABLES_DIR, FORK_NAME_RE } from './constants.mjs'
import { normalizeCwdMap, projectKey } from './cwdmap.mjs'
import { forkFileName } from './paths.mjs'
import { normalizeWorkspacePath } from './workspace-scope.mjs'

export const DELIVERABLES_MANIFEST = '.workspace.json'
const DELIVERABLES_MANIFEST_VERSION = 1

const EXCLUDED_DIRS = new Set([
  '.git', '.hg', '.svn', '.dsh', 'node_modules', '.venv', 'venv', '__pycache__',
  '.ssh', '.aws', '.gnupg', '.azure', '.kube', '.terraform',
])
const EXCLUDED_FILES = new Set([
  '.envrc', '.npmrc', '.netrc', '.pypirc', '.git-credentials', '.htpasswd',
  '.dockercfg', 'credentials.json', 'secrets.json', '.DS_Store', 'Thumbs.db', 'desktop.ini',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
])
const EXCLUDED_FILE_RE = /(?:\.(?:pem|key|p12|pfx|jks|keystore|kdbx)|^service-account.*\.json)$/iu
const ENV_TEMPLATE_RE = /\.(?:example|sample|template|dist)$/iu

function emptyMirrorStats() {
  return {
    workspaces: 0, mirrored: 0, unchanged: 0, deleted: [], skippedSymlinks: 0,
    skippedSensitive: 0, skippedUnsafe: 0, workspaceSkipped: 0, workspaceMissing: 0, warnings: [],
  }
}

function emptyRestoreStats() {
  return {
    deliverablesWorkspaces: 0, deliverablesRestored: 0, deliverablesDiverged: 0,
    deliverablesForks: 0, deliverablesUnchanged: 0, deliverablesWorkspaceSkipped: 0,
    deliverablesUnsafe: 0, warnings: [],
  }
}

function normalizePathKey(value) {
  const normalized = normalizeWorkspacePath(value) ?? value
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function samePath(left, right) {
  return normalizePathKey(left) === normalizePathKey(right)
}

function isInsideOrEqual(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel))
}

function looksWindows(value) {
  return /^[A-Za-z]:/u.test(value) || value.startsWith('\\\\')
}

function splitSegments(value) {
  return value.replace(/[\\/]+/gu, '/').split('/').filter(segment => segment.length > 0)
}

/**
 * Whether a workspace root overlaps this plugin's private state or an obviously
 * dangerous directory. A workspace that contains the sync repo would recursively
 * mirror its own git objects; a workspace inside $DSH_HOME would expose profiles,
 * credentials and runtime state.
 * @param {string} workspacePath
 * @param {{repoDir: string, sessionRoot: string, dshRoot?: string}} deps
 */
export function isUnsafeWorkspace(workspacePath, deps) {
  const normalized = normalizeWorkspacePath(workspacePath)
  if (normalized === undefined) return true
  const resolved = path.resolve(normalized)
  if (resolved === path.parse(resolved).root) return true
  if (samePath(resolved, os.homedir())) return true
  const protectedRoots = [deps.repoDir, deps.sessionRoot, deps.dshRoot]
    .filter(value => typeof value === 'string' && value.length > 0)
  for (const protectedRoot of protectedRoots) {
    if (isInsideOrEqual(protectedRoot, resolved) || isInsideOrEqual(resolved, protectedRoot)) return true
  }
  return false
}

/**
 * Translate a local selected workspace path back to the origin device's path
 * using cwdMap in reverse (longest local prefix first). The result is only used
 * to derive a stable repository key, never as a filesystem path.
 * @param {string} workspacePath
 * @param {ReadonlyArray<object>|undefined} cwdMap
 */
export function canonicalWorkspacePath(workspacePath, cwdMap) {
  const normalized = normalizeWorkspacePath(workspacePath)
  if (normalized === undefined) return undefined
  /** @type {ReadonlyArray<{from: string, to: string, segments?: ReadonlyArray<string>}>} */
  let maps = []
  try {
    const raw = Array.isArray(cwdMap) ? cwdMap : []
    maps = raw.length > 0 && raw[0]?.segments !== undefined ? raw : normalizeCwdMap(raw)
  } catch {
    return normalized
  }
  const local = splitSegments(normalized)
  let best
  let bestRemainder = []
  for (const entry of maps) {
    const target = splitSegments(entry.to)
    if (target.length === 0 || local.length < target.length) continue
    const insensitive = looksWindows(entry.to)
    let matches = true
    for (let index = 0; index < target.length; index += 1) {
      const left = insensitive ? local[index].toLowerCase() : local[index]
      const right = insensitive ? target[index].toLowerCase() : target[index]
      if (left !== right) { matches = false; break }
    }
    if (!matches) continue
    if (best === undefined || target.length > splitSegments(best.to).length) {
      best = entry
      bestRemainder = local.slice(target.length)
    }
  }
  if (best === undefined) return normalized
  const separator = best.from.includes('\\') && !best.from.includes('/') ? '\\' : '/'
  return bestRemainder.length === 0 ? best.from : `${best.from}${separator}${bestRemainder.join(separator)}`
}

/** Workspace repository key derived from the canonical (origin-style) path. */
export function deliverablesKey(workspacePath, cwdMap) {
  const canonical = canonicalWorkspacePath(workspacePath, cwdMap)
  return canonical === undefined ? undefined : projectKey(canonical)
}

function registryList(deps) {
  let getRegistry = deps.getRegistry
  if (typeof getRegistry !== 'function') getRegistry = deps.workspaceScope?.getRegistry
  if (typeof getRegistry !== 'function') return []
  try {
    const registry = getRegistry()
    const list = registry?.list?.()
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/**
 * Active local workspaces eligible as mirror/restore targets.
 * With `all: true` the selected-workspace scope is ignored: pull restores every
 * cloud workspace into every local workspace it maps to, while push keeps
 * honouring the user's selection.
 */
function candidateWorkspaces(deps, { all = false } = {}) {
  const registry = registryList(deps)
  const byKey = new Map()
  const scope = deps.workspaceScope
  const selectedOnly = !all && scope?.mode === 'selected'
  if (selectedOnly) {
    for (const item of scope.paths ?? []) {
      const normalized = normalizeWorkspacePath(item)
      if (normalized === undefined) continue
      byKey.set(normalizePathKey(normalized), { path: normalized, title: undefined, name: splitSegments(normalized).at(-1) ?? normalized })
    }
    for (const item of registry) {
      if (item === null || typeof item !== 'object' || typeof item.path !== 'string') continue
      const normalized = normalizeWorkspacePath(item.path)
      if (normalized === undefined) continue
      const key = normalizePathKey(normalized)
      if (!byKey.has(key)) continue
      const target = byKey.get(key)
      target.path = normalized
      target.title = typeof item.title === 'string' ? item.title : undefined
    }
  } else {
    for (const item of registry) {
      if (item === null || typeof item !== 'object' || typeof item.path !== 'string') continue
      const normalized = normalizeWorkspacePath(item.path)
      if (normalized === undefined || byKey.has(normalizePathKey(normalized))) continue
      byKey.set(normalizePathKey(normalized), {
        path: normalized,
        title: typeof item.title === 'string' ? item.title : undefined,
        name: splitSegments(normalized).at(-1) ?? normalized,
      })
    }
  }
  return [...byKey.values()].sort((left, right) => left.path.localeCompare(right.path))
}

function isSensitiveFile(name) {
  const lower = name.toLowerCase()
  if (EXCLUDED_FILES.has(name) || EXCLUDED_FILES.has(lower)) return true
  if (EXCLUDED_FILE_RE.test(name)) return true
  if ((lower === '.env' || lower.startsWith('.env.')) && !ENV_TEMPLATE_RE.test(name)) return true
  return false
}

async function pathExists(target) {
  try {
    const stat = await fs.lstat(target)
    return { exists: true, stat }
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, stat: undefined }
    throw error
  }
}

/**
 * Enumerate regular files without following symlinks. With source=true this
 * applies the upload exclusions (fork files and credentials); repository-side
 * trees are enumerated verbatim so encrypted fork artifacts can be restored.
 */
async function walkFiles(root, { source = false } = {}) {
  const files = []
  const counters = { symlinks: 0, sensitive: 0 }
  let complete = true
  async function walk(dir, prefix) {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      complete = false
      return
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`
      const absolute = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) { counters.symlinks += 1; continue }
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue
        await walk(absolute, rel)
        continue
      }
      if (!entry.isFile()) continue
      if (source && FORK_NAME_RE.test(entry.name)) continue
      if (source && isSensitiveFile(entry.name)) { counters.sensitive += 1; continue }
      files.push({ abs: absolute, rel })
    }
  }
  await walk(root, '')
  return { files, counters, complete }
}

function assertSafeRel(rel) {
  if (typeof rel !== 'string' || rel.length === 0 || rel.includes('\0')) throw new Error('unsafe deliverables path')
  if (rel.startsWith('/') || /^[A-Za-z]:/u.test(rel)) throw new Error('unsafe deliverables path')
  for (const part of rel.split('/')) {
    if (part === '' || part === '.' || part === '..' || part.includes('\\')) throw new Error('unsafe deliverables path')
  }
}

async function readManifestInfo(dir) {
  try {
    const raw = await fs.readFile(path.join(dir, DELIVERABLES_MANIFEST), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed?.version === DELIVERABLES_MANIFEST_VERSION && typeof parsed.name === 'string' && parsed.name.length > 0) {
      return {
        name: parsed.name,
        path: typeof parsed.path === 'string' && parsed.path.length > 0 ? parsed.path : undefined,
      }
    }
  } catch {
    // Missing/corrupt metadata falls back to the unique directory basename.
  }
  return { name: undefined, path: undefined }
}

/**
 * Read a deliverables mirror's manifest.
 * @param {string} dir - mirror directory (`repo/deliverables/<project-key>`).
 * @returns {Promise<{name?: string, path?: string}>} recorded name and origin path (if any).
 */
export async function readDeliverablesManifest(dir) {
  return readManifestInfo(dir)
}

/**
 * Copy selected workspaces into repo/deliverables and remove stale mirrored
 * files only inside the currently selected, safely readable projects.
 * @param {object} deps
 */
export async function mirrorDeliverables(deps) {
  const stats = emptyMirrorStats()
  const candidates = candidateWorkspaces(deps).filter((candidate) => {
    if (!isUnsafeWorkspace(candidate.path, deps)) return true
    stats.workspaceSkipped += 1
    stats.warnings.push(`workspace ${candidate.name} was skipped for file sync because it overlaps protected DSH state, the sync repo or a filesystem root`)
    return false
  })
  if (candidates.length === 0) return stats
  const root = path.join(deps.repoDir, DELIVERABLES_DIR)
  await fs.mkdir(root, { recursive: true })
  for (const candidate of candidates) {
    const canonical = canonicalWorkspacePath(candidate.path, deps.cwdMap) ?? candidate.path
    const key = projectKey(canonical)
    const name = splitSegments(canonical).at(-1) ?? candidate.name
    let rootStat
    try {
      rootStat = await fs.lstat(candidate.path)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        stats.workspaceMissing += 1
        stats.warnings.push(`workspace ${name} no longer exists locally; its mirrored files were kept`)
        continue
      }
      stats.warnings.push(`workspace ${name} could not be inspected; its mirrored files were kept`)
      continue
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      stats.workspaceSkipped += 1
      stats.warnings.push(`workspace ${name} is not a regular directory and was skipped for file sync`)
      continue
    }
    const walked = await walkFiles(candidate.path, { source: true })
    stats.skippedSymlinks += walked.counters.symlinks
    stats.skippedSensitive += walked.counters.sensitive
    if (!walked.complete) {
      stats.warnings.push(`workspace ${name} contained an unreadable directory; its previous mirror was left unchanged`)
      continue
    }
    const dest = path.join(root, key)
    const filesRoot = path.join(dest, 'files')
    await fs.mkdir(filesRoot, { recursive: true })
    const expected = new Set()
    for (const file of walked.files) {
      assertSafeRel(file.rel)
      expected.add(file.rel)
      const target = path.join(filesRoot, ...file.rel.split('/'))
      const bytes = await fs.readFile(file.abs)
      let same = false
      try {
        const old = await fs.readFile(target)
        same = old.equals(bytes)
      } catch {
        same = false
      }
      if (same) {
        stats.unchanged += 1
      } else {
        await fs.mkdir(path.dirname(target), { recursive: true })
        const temp = `${target}.tmp-${process.pid}-${Date.now()}`
        await fs.writeFile(temp, bytes)
        await fs.rename(temp, target)
        stats.mirrored += 1
      }
    }
    const manifest = `${JSON.stringify({ version: DELIVERABLES_MANIFEST_VERSION, name, path: canonical }, null, 2)}\n`
    const manifestPath = path.join(dest, DELIVERABLES_MANIFEST)
    try {
      if (await fs.readFile(manifestPath, 'utf8') !== manifest) await fs.writeFile(manifestPath, manifest)
    } catch {
      await fs.writeFile(manifestPath, manifest)
    }
    // Cleanup is confined to this selected workspace's mirror and never removes
    // fork files (they carry the remote alternative and are history evidence).
    for (const oldFile of (await walkFiles(filesRoot)).files) {
      if (expected.has(oldFile.rel) || FORK_NAME_RE.test(path.posix.basename(oldFile.rel))) continue
      await fs.unlink(oldFile.abs)
      stats.deleted.push(`${key}/files/${oldFile.rel}`)
    }
    stats.workspaces += 1
  }
  if (stats.skippedSensitive > 0) {
    stats.warnings.push(`${stats.skippedSensitive} credential-like file(s) were skipped and not uploaded by file sync`)
  }
  if (stats.skippedSymlinks > 0) {
    stats.warnings.push(`${stats.skippedSymlinks} symbolic link(s) were skipped by file sync`)
  }
  return stats
}

async function writeNewFile(target, bytes) {
  try {
    await fs.writeFile(target, bytes, { flag: 'wx' })
    return true
  } catch (error) {
    if (error?.code === 'EEXIST') return false
    throw error
  }
}

async function chooseForkPath(dir, basename, stamp, deviceShort) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const suffix = attempt === 0 ? '' : `.${attempt}`
    const candidate = path.join(dir, `${forkFileName(basename, stamp, deviceShort)}${suffix}`)
    const exists = await pathExists(candidate)
    if (!exists.exists) return candidate
  }
  throw new Error('cannot allocate a unique fork filename for conflicting deliverable')
}

/** Avoid minting a brand-new timestamped copy on every pull for the same conflict. */
async function hasExistingRemoteCopy(dir, basename, bytes) {
  let entries
  try { entries = await fs.readdir(dir) } catch { return false }
  const prefix = `${basename}.remote-fork-`
  for (const name of entries) {
    if (!name.startsWith(prefix)) continue
    try {
      const candidate = path.join(dir, name)
      const stat = await fs.lstat(candidate)
      if (!stat.isFile() || stat.isSymbolicLink()) continue
      if ((await fs.readFile(candidate)).equals(bytes)) return true
    } catch {
      // A concurrently removed or unreadable copy is not a reusable match.
    }
  }
  return false
}

/**
 * Restore mirrored workspace files into active local workspaces without
 * overwriting different local bytes. Conflicts become fork files beside them.
 * Pull never deletes local project files.
 * @param {object} deps
 */
export async function restoreDeliverables(deps) {
  const stats = emptyRestoreStats()
  const root = path.join(deps.repoDir, DELIVERABLES_DIR)
  let rootStat
  try { rootStat = await fs.lstat(root) } catch (error) {
    if (error?.code === 'ENOENT') return stats
    throw error
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return stats
  const candidates = candidateWorkspaces(deps, { all: true }).filter((candidate) => {
    if (!isUnsafeWorkspace(candidate.path, deps)) return true
    stats.deliverablesUnsafe += 1
    stats.warnings.push(`workspace ${candidate.name} was not restored by file sync because it overlaps protected DSH state, the sync repo or a filesystem root`)
    return false
  })
  if (candidates.length === 0) return stats
  const byKey = new Map()
  const byName = new Map()
  for (const candidate of candidates) {
    const canonical = canonicalWorkspacePath(candidate.path, deps.cwdMap) ?? candidate.path
    candidate.key = projectKey(canonical)
    candidate.manifestName = splitSegments(canonical).at(-1) ?? candidate.name
    byKey.set(candidate.key, candidate)
    for (const label of [candidate.manifestName, candidate.name, candidate.title]) {
      if (typeof label !== 'string' || label.length === 0) continue
      const lower = label.toLowerCase()
      const list = byName.get(lower) ?? []
      if (!list.includes(candidate)) list.push(candidate)
      byName.set(lower, list)
    }
  }
  let entries
  try { entries = await fs.readdir(root, { withFileTypes: true }) } catch { return stats }
  const stamp = new Date().toISOString().replace(/[-:T]/gu, '').slice(0, 14)
  const deviceShort = String(deps.deviceId ?? 'unknown').replaceAll('-', '').slice(0, 8).toLowerCase() || 'unknown'
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const mirrorDir = path.join(root, entry.name)
    let target = byKey.get(entry.name)
    if (target === undefined) {
      const actualName = (await readManifestInfo(mirrorDir)).name ?? splitSegments(entry.name).at(-1) ?? entry.name
      const matches = byName.get(actualName.toLowerCase()) ?? []
      if (matches.length === 1) target = matches[0]
    }
    if (target === undefined) { stats.deliverablesWorkspaceSkipped += 1; continue }
    const filesRoot = path.join(mirrorDir, 'files')
    let fsStat
    try { fsStat = await fs.lstat(filesRoot) } catch { continue }
    if (!fsStat.isDirectory() || fsStat.isSymbolicLink()) continue
    let rootExists = false
    try {
      const stat = await fs.lstat(target.path)
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        stats.deliverablesWorkspaceSkipped += 1
        stats.warnings.push(`workspace ${target.name} is not a regular directory; remote files were left in the mirror`)
        continue
      }
      rootExists = true
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      await fs.mkdir(target.path, { recursive: true })
    }
    if (!rootExists) await fs.mkdir(target.path, { recursive: true })
    const realRoot = await fs.realpath(target.path)
    const walked = await walkFiles(filesRoot)
    let workspaceRestored = false
    for (const file of walked.files) {
      try {
        assertSafeRel(file.rel)
        const bytes = await fs.readFile(file.abs)
        const dest = path.join(target.path, ...file.rel.split('/'))
        if (!isInsideOrEqual(target.path, dest)) { stats.warnings.push(`unsafe relative path in mirrored workspace ${target.name} was skipped`); continue }
        await fs.mkdir(path.dirname(dest), { recursive: true })
        const realParent = await fs.realpath(path.dirname(dest))
        if (!isInsideOrEqual(realRoot, realParent)) {
          stats.warnings.push(`a symlinked parent directory in workspace ${target.name} prevented restoring a mirrored file`)
          continue
        }
        let existing
        try { existing = await fs.lstat(dest) } catch (error) { if (error?.code !== 'ENOENT') throw error }
        if (existing === undefined) {
          if (await writeNewFile(dest, bytes)) stats.deliverablesRestored += 1
          workspaceRestored = true
          continue
        }
        if (existing.isFile() && !existing.isSymbolicLink()) {
          const local = await fs.readFile(dest)
          if (local.equals(bytes)) { stats.deliverablesUnchanged += 1; continue }
        }
        // Local file differs, is a directory, or is a link: never overwrite it.
        if (await hasExistingRemoteCopy(path.dirname(dest), path.basename(dest), bytes)) {
          stats.deliverablesUnchanged += 1
          continue
        }
        const forkPath = await chooseForkPath(path.dirname(dest), path.basename(dest), stamp, deviceShort)
        if (await writeNewFile(forkPath, bytes)) {
          stats.deliverablesForks += 1
          stats.deliverablesDiverged += 1
          workspaceRestored = true
        }
      } catch (error) {
        stats.warnings.push(`one mirrored file in workspace ${target.name} could not be restored (${error?.code ?? 'error'})`)
      }
    }
    if (workspaceRestored || walked.files.length > 0) stats.deliverablesWorkspaces += 1
    if (!walked.complete) stats.warnings.push(`a mirrored directory for workspace ${target.name} was unreadable; remaining files were skipped`)
  }
  return stats
}

export function emptyDeliverablesMirrorStats() { return emptyMirrorStats() }
export function emptyDeliverablesRestoreStats() { return emptyRestoreStats() }
