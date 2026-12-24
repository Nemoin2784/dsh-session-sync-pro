// lib/tombstones.mjs — explicit, synced workspace forget tombstones.
//
// A tombstone is a small deterministic JSON file under repoDir/tombstones/.
// Only a SHA-256 of a workspace directory key or session id is stored, so the
// public metadata is safe for plaintext and encrypted backends alike. Separate
// files per hash make concurrent additions merge cleanly. Tombstones remove
// mirror copies and host-side session *copies* (quarantined under .git); they
// never delete ordinary workspace deliverables.

import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { MIRROR_DIR, DELIVERABLES_DIR } from './constants.mjs'
import { normalizeCwdMap, projectKey } from './cwdmap.mjs'
import { canonicalWorkspacePath } from './deliverables.mjs'
import { normalizeWorkspacePath } from './workspace-scope.mjs'

export const TOMBSTONE_DIR = 'tombstones'
export const TOMBSTONE_VERSION = 1
const HASH_FILE_RE = /^(workspace|session)-([0-9a-f]{64})\.json$/u
const SESSION_DIR_RE = /^session-/u

/** SHA-256 hex digest of a UTF-8 identifier. */
export function tombstoneHash(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex')
}

/**
 * Workspace keys are paths, so Windows treats case variants as the same
 * project. Session ids remain exact-case identifiers.
 */
export function workspaceTombstoneHash(value) {
  const identity = String(value)
  return tombstoneHash(process.platform === 'win32' ? identity.toLowerCase() : identity)
}

/**
 * Match the normalized identity and, on Windows, markers written before
 * workspace hashes were folded to lowercase. Both name the same workspace.
 */
export function isWorkspaceTombstoned(tombstones, value) {
  const hashes = tombstones?.workspaceHashes
  if (!hashes || typeof value !== 'string' || value.length === 0) return false
  return hashes.has(workspaceTombstoneHash(value))
    || (process.platform === 'win32' && hashes.has(tombstoneHash(value)))
}

function aliasLookupKey(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

/**
 * Map this device's project directory keys (including mapped roots and nested
 * registered workspaces) back to the canonical origin keys stored on the
 * mirror. Without this, forgetting key A would not quarantine an unsynced
 * project under mapped key B, and a later push could upload it again.
 * @param {{cwdMap?: ReadonlyArray<object>, getRegistry?: () => object|undefined}} [input]
 * @returns {Map<string, string>} lookup key → canonical project directory key.
 */
export function buildWorkspaceKeyAliases(input = {}) {
  const aliases = new Map()
  const add = (local, canonical) => {
    if (typeof local !== 'string' || local.length === 0 || typeof canonical !== 'string' || canonical.length === 0) return
    const lookup = aliasLookupKey(local)
    if (!aliases.has(lookup)) aliases.set(lookup, canonical)
  }
  const raw = Array.isArray(input.cwdMap) ? input.cwdMap : []
  let maps
  try {
    maps = raw.length > 0 && raw[0]?.segments !== undefined ? raw : normalizeCwdMap(raw)
  } catch {
    return aliases
  }
  for (const entry of maps) {
    try { add(projectKey(entry.to), projectKey(entry.from)) } catch { /* incomplete mapping */ }
  }
  let workspaces = []
  try {
    if (typeof input.getRegistry === 'function') {
      const listed = input.getRegistry()?.list?.()
      if (Array.isArray(listed)) workspaces = listed
    }
  } catch {
    // Registry unavailable: the mapping roots above still cover top-level workspaces.
  }
  for (const workspace of workspaces) {
    if (workspace === null || typeof workspace !== 'object' || typeof workspace.path !== 'string') continue
    const local = normalizeWorkspacePath(workspace.path)
    if (local === undefined) continue
    try {
      const canonical = canonicalWorkspacePath(local, maps) ?? local
      add(projectKey(local), projectKey(canonical))
    } catch { /* unencodable path is not a workspace key */ }
  }
  return aliases
}

/** Resolve a local project directory key to its canonical tombstone identity. */
export function canonicalWorkspaceKey(key, aliases) {
  if (typeof key !== 'string' || key.length === 0) return key
  return aliases instanceof Map ? aliases.get(aliasLookupKey(key)) ?? key : key
}

/** Stable filesystem-safe UTC stamp for quarantine folders. */
export function quarantineStamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/gu, '-')
}

function emptyTombstones() {
  return { workspaceHashes: new Set(), sessionHashes: new Set(), files: [] }
}

/**
 * Read and validate all committed tombstone markers. Missing directory is an
 * empty set; malformed markers throw (fail closed instead of resurrecting).
 * @param {string} repoDir
 * @returns {Promise<{workspaceHashes: Set<string>, sessionHashes: Set<string>, files: string[]}>}
 */
export async function readTombstones(repoDir) {
  const dir = path.join(repoDir, TOMBSTONE_DIR)
  let names
  try {
    names = await fs.readdir(dir)
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyTombstones()
    throw error
  }
  const result = emptyTombstones()
  for (const name of names.sort()) {
    const match = HASH_FILE_RE.exec(name)
    if (match === null) continue
    const [, kind, hash] = match
    const parsed = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'))
    if (parsed?.version !== TOMBSTONE_VERSION || parsed?.kind !== kind || parsed?.hash !== hash) {
      throw new Error(`invalid sync tombstone marker: ${name}`)
    }
    result[kind === 'workspace' ? 'workspaceHashes' : 'sessionHashes'].add(hash)
    result.files.push(`${TOMBSTONE_DIR}/${name}`)
  }
  return result
}

/**
 * Persist deterministic markers for the supplied workspace keys/session ids.
 * @param {string} repoDir
 * @param {{workspaceKeys?: Iterable<string>, sessionIds?: Iterable<string>}} input
 * @returns {Promise<{written: number, files: string[]}>}
 */
export async function writeTombstones(repoDir, input = {}) {
  const dir = path.join(repoDir, TOMBSTONE_DIR)
  await fs.mkdir(dir, { recursive: true })
  const items = []
  for (const key of new Set(input.workspaceKeys ?? [])) {
    if (typeof key === 'string' && key.length > 0) items.push(['workspace', workspaceTombstoneHash(key)])
  }
  for (const id of new Set(input.sessionIds ?? [])) {
    if (typeof id === 'string' && id.length > 0) items.push(['session', tombstoneHash(id)])
  }
  let written = 0
  const files = []
  for (const [kind, hash] of items) {
    const rel = `${TOMBSTONE_DIR}/${kind}-${hash}.json`
    const absolute = path.join(repoDir, rel)
    const wanted = `${JSON.stringify({ version: TOMBSTONE_VERSION, kind, hash }, null, 2)}\n`
    let current
    try {
      current = await fs.readFile(absolute, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (current !== wanted) {
      await fs.writeFile(absolute, wanted, 'utf8')
      written += 1
    }
    files.push(rel)
  }
  return { written, files }
}

/** Whether a canonical mirror-relative path (workspaceKey/sessionId/file) is forgotten. */
export function isTombstonedRel(rel, tombstones, workspaceKeyAliases) {
  const parts = rel.split('/')
  if (parts.length < 2) return false
  const canonicalKey = canonicalWorkspaceKey(parts[0], workspaceKeyAliases)
  return isWorkspaceTombstoned(tombstones, parts[0])
    || (canonicalKey !== parts[0] && isWorkspaceTombstoned(tombstones, canonicalKey))
    || tombstones.sessionHashes.has(tombstoneHash(parts[1]))
}

/** Count regular files and symlinks below a path without following links. */
async function countFiles(target) {
  const stat = await fs.lstat(target).catch(() => undefined)
  if (stat === undefined) return 0
  if (!stat.isDirectory()) return 1
  let total = 0
  for (const entry of await fs.readdir(target)) total += await countFiles(path.join(target, entry))
  return total
}

/**
 * Remove mirror session/deliverable copies covered by tombstones. Only mirror
 * directories are touched; real workspace deliverables on disk stay intact.
 * @param {string} repoDir
 * @param {{workspaceHashes: Set<string>, sessionHashes: Set<string>}} tombstones
 * @param {Map<string, string>} [workspaceKeyAliases] - local → canonical project keys.
 * @returns {Promise<{removedFiles: number, removedPaths: string[]}>}
 */
export async function removeTombstonedMirrorFiles(repoDir, tombstones, workspaceKeyAliases) {
  let removedFiles = 0
  const removedPaths = []
  const removeEntry = async (absolute, rel) => {
    removedFiles += await countFiles(absolute)
    await fs.rm(absolute, { recursive: true, force: true })
    removedPaths.push(rel)
  }
  for (const top of [MIRROR_DIR, DELIVERABLES_DIR]) {
    const root = path.join(repoDir, top)
    let entries
    try {
      entries = await fs.readdir(root, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const workspaceEntry of entries) {
      const workspacePath = path.join(root, workspaceEntry.name)
      if (!workspaceEntry.isDirectory()) continue
      const canonicalKey = canonicalWorkspaceKey(workspaceEntry.name, workspaceKeyAliases)
      const wholeWorkspace = isWorkspaceTombstoned(tombstones, workspaceEntry.name)
        || (canonicalKey !== workspaceEntry.name && isWorkspaceTombstoned(tombstones, canonicalKey))
      if (wholeWorkspace) {
        await removeEntry(workspacePath, `${top}/${workspaceEntry.name}`)
        continue
      }
      if (top !== MIRROR_DIR) continue
      for (const sessionEntry of await fs.readdir(workspacePath, { withFileTypes: true })) {
        if (!sessionEntry.isDirectory()) continue
        if (tombstones.sessionHashes.has(tombstoneHash(sessionEntry.name))) {
          await removeEntry(path.join(workspacePath, sessionEntry.name), `${top}/${workspaceEntry.name}/${sessionEntry.name}`)
        }
      }
    }
  }
  return { removedFiles, removedPaths }
}

/**
 * Move host-visible session copies covered by tombstones into a local
 * quarantine below repoDir/.git. Live sessions are kept untouched. Ordinary
 * workspace files (deliverables) are never removed here.
 * @param {object} input
 * @param {string} input.repoDir
 * @param {string} input.sessionRoot
 * @param {(sessionId: string) => boolean} [input.isSessionLive]
 * @param {{workspaceHashes: Set<string>, sessionHashes: Set<string>}} input.tombstones
 * @param {Map<string, string>} [input.workspaceKeyAliases] - local → canonical keys.
 * @param {Date} [input.now]
 * @returns {Promise<{quarantined: string[], keptLive: string[], quarantineDir?: string}>}
 */
export async function quarantineLocalTombstonedSessions(input) {
  const { repoDir, sessionRoot, tombstones } = input
  const quarantined = []
  const keptLive = []
  let quarantineDir
  let entries
  try {
    entries = await fs.readdir(sessionRoot, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { quarantined, keptLive }
    throw error
  }
  for (const workspaceEntry of entries) {
    if (!workspaceEntry.isDirectory() || workspaceEntry.isSymbolicLink()) continue
    const canonicalKey = canonicalWorkspaceKey(workspaceEntry.name, input.workspaceKeyAliases)
    const wholeWorkspace = isWorkspaceTombstoned(tombstones, workspaceEntry.name)
      || (canonicalKey !== workspaceEntry.name && isWorkspaceTombstoned(tombstones, canonicalKey))
    const workspacePath = path.join(sessionRoot, workspaceEntry.name)
    let children
    try {
      children = await fs.readdir(workspacePath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (!child.isDirectory() || child.isSymbolicLink()) continue
      const sessionHit = tombstones.sessionHashes.has(tombstoneHash(child.name))
      if (!wholeWorkspace && !sessionHit) continue
      const id = `${workspaceEntry.name}/${child.name}`
      if (typeof input.isSessionLive === 'function') {
        let live = false
        try {
          live = input.isSessionLive(child.name) === true
        } catch {
          live = true // Unable to prove idle: preserve the host-held session.
        }
        if (live) {
          keptLive.push(id)
          continue
        }
      }
      if (quarantineDir === undefined) {
        quarantineDir = path.join(repoDir, '.git', 'dsh-session-sync-quarantine', `${quarantineStamp(input.now)}-${randomUUID().slice(0, 8)}`)
        await fs.mkdir(quarantineDir, { recursive: true })
      }
      const source = path.join(workspacePath, child.name)
      const destination = path.join(quarantineDir, workspaceEntry.name, child.name)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      try {
        await fs.rename(source, destination)
      } catch (error) {
        if (error?.code !== 'EXDEV') throw error
        await fs.cp(source, destination, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
        await fs.rm(source, { recursive: true, force: true })
      }
      quarantined.push(id)
    }
    if (wholeWorkspace) {
      await fs.rmdir(workspacePath).catch(() => {}) // Non-empty (live/foreign entries) stays.
    }
  }
  return quarantineDir === undefined ? { quarantined, keptLive } : { quarantined, keptLive, quarantineDir }
}

/**
 * Build a dry-run/apply plan for forgetting one or more workspace directories
 * by exact key or unambiguous substring (case-insensitive).
 * @param {{repoDir: string, sessionRoot: string, target: string, workspaceKeyAliases?: Map<string, string>}} input
 */
export async function planWorkspaceForget(input) {
  const raw = typeof input.target === 'string' ? input.target.trim() : ''
  const needle = raw.replace(/^--|--$/gu, '').toLowerCase()
  if (needle.length === 0 || /[\\/]/u.test(needle)) {
    throw new Error('forget target must be a workspace directory key or a workspace folder name (not a filesystem path)')
  }
  // One logical workspace may have several raw directory keys on this device:
  // the origin key from the mirror and a mapped/registered local key. Group
  // those aliases before matching so (a) forgetting a mapped project sweeps
  // both copies and (b) a short target cannot accidentally select two
  // different workspaces.
  const groupsByCanonical = new Map()
  for (const root of [path.join(input.repoDir, MIRROR_DIR), path.join(input.repoDir, DELIVERABLES_DIR), input.sessionRoot]) {
    let entries
    try {
      entries = await fs.readdir(root, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const canonical = canonicalWorkspaceKey(entry.name, input.workspaceKeyAliases)
      let group = groupsByCanonical.get(canonical)
      if (group === undefined) {
        group = { canonical, rawKeys: new Set() }
        groupsByCanonical.set(canonical, group)
      }
      group.rawKeys.add(entry.name)
    }
  }
  const normalizeKey = value => value.trim().replace(/^--|--$/gu, '').toLowerCase()
  const candidates = [...groupsByCanonical.values()].map(group => ({
    ...group,
    labels: [...new Set([...group.rawKeys, group.canonical].map(normalizeKey))],
  }))
  // Exact matches win over substrings, mirroring planSessionForget. If the
  // target remains ambiguous, refuse rather than sweeping several projects.
  const exact = candidates.filter(candidate => candidate.labels.includes(needle))
  const matchedGroups = exact.length > 0
    ? exact
    : candidates.filter(candidate => candidate.labels.some(label => label.includes(needle)))
  if (matchedGroups.length > 1) {
    const names = matchedGroups.map(group => [...group.rawKeys].sort()[0]).sort().join(', ')
    throw new Error(`workspace target "${raw}" is ambiguous; matches: ${names}; pass a full workspace directory key`)
  }
  if (matchedGroups.length === 0) {
    return { target: raw, matchedWorkspaceKeys: [], tombstoneWorkspaceKeys: [], matchedSessionIds: [], mirrorPaths: [], localSessionDirs: [] }
  }
  const matchedWorkspaceKeys = [...new Set(matchedGroups.flatMap(group => [...group.rawKeys]))].sort()
  const tombstoneKeys = [...new Set(matchedGroups.map(group => group.canonical))].sort()
  const sessionIds = new Set()
  for (const root of [path.join(input.repoDir, MIRROR_DIR), input.sessionRoot]) {
    for (const key of matchedWorkspaceKeys) {
      let children
      try {
        children = await fs.readdir(path.join(root, key), { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        if (child.isDirectory() && SESSION_DIR_RE.test(child.name)) sessionIds.add(child.name)
      }
    }
  }
  const matchedSessionIds = [...sessionIds].sort()
  if (matchedWorkspaceKeys.length === 0) {
    return { target: raw, matchedWorkspaceKeys, tombstoneWorkspaceKeys: [], matchedSessionIds, mirrorPaths: [], localSessionDirs: [] }
  }
  const mirrorPaths = []
  for (const top of [MIRROR_DIR, DELIVERABLES_DIR]) {
    for (const key of matchedWorkspaceKeys) {
      const absolute = path.join(input.repoDir, top, key)
      if (await fs.stat(absolute).then(() => true).catch(() => false)) mirrorPaths.push(`${top}/${key}`)
    }
  }
  const localSessionDirs = []
  for (const key of matchedWorkspaceKeys) {
    const absolute = path.join(input.sessionRoot, key)
    let children
    try {
      children = await fs.readdir(absolute, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (child.isDirectory() && !child.isSymbolicLink() && SESSION_DIR_RE.test(child.name)) localSessionDirs.push(`${key}/${child.name}`)
    }
  }
  return { target: raw, matchedWorkspaceKeys, tombstoneWorkspaceKeys: tombstoneKeys, matchedSessionIds, mirrorPaths, localSessionDirs }
}

/**
 * Resolve exactly one session by full id or unambiguous substring. The scan is
 * intentionally limited to session directories: regular workspace files are
 * never candidates for deletion.
 * @param {{repoDir: string, sessionRoot: string, target: string}} input
 */
export async function planSessionForget(input) {
  const raw = typeof input.target === 'string' ? input.target.trim() : ''
  if (raw.length === 0 || /[\\/]/u.test(raw)) {
    throw new Error('session target must be a session id or an unambiguous part of one (not a filesystem path)')
  }
  const needle = raw.toLowerCase()
  const candidates = new Map()
  const add = (id, key, source) => {
    const entry = candidates.get(id) ?? { id, workspaceKeys: new Set(), mirror: [], local: [] }
    entry.workspaceKeys.add(key)
    entry[source].push(`${key}/${id}`)
    candidates.set(id, entry)
  }
  for (const root of [path.join(input.repoDir, MIRROR_DIR), input.sessionRoot]) {
    const source = root === input.sessionRoot ? 'local' : 'mirror'
    let workspaces
    try {
      workspaces = await fs.readdir(root, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const workspaceEntry of workspaces) {
      if (!workspaceEntry.isDirectory() || workspaceEntry.isSymbolicLink()) continue
      let children
      try {
        children = await fs.readdir(path.join(root, workspaceEntry.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        if (!child.isDirectory() || child.isSymbolicLink()) continue
        const id = child.name
        if (!SESSION_DIR_RE.test(id)) continue
        const lower = id.toLowerCase()
        if (lower !== needle && !lower.includes(needle)) continue
        add(id, workspaceEntry.name, source)
      }
    }
  }
  const exact = [...candidates.values()].filter(entry => entry.id.toLowerCase() === needle)
  const matches = exact.length > 0 ? exact : [...candidates.values()]
  if (matches.length > 1) {
    const shown = matches.slice(0, 5).map(entry => entry.id).join(', ')
    throw new Error(`session target ${JSON.stringify(raw)} is ambiguous (${matches.length} matches: ${shown}${matches.length > 5 ? ', …' : ''}); pass a full session id`)
  }
  if (matches.length === 0) {
    return { target: raw, matchedWorkspaceKeys: [], matchedSessionIds: [], mirrorPaths: [], localSessionDirs: [] }
  }
  const hit = matches[0]
  return {
    target: hit.id,
    matchedWorkspaceKeys: [...hit.workspaceKeys].sort(),
    matchedSessionIds: [hit.id],
    mirrorPaths: hit.mirror.map(rel => `${MIRROR_DIR}/${rel}`).sort(),
    localSessionDirs: hit.local.sort(),
  }
}

/**
 * Read-only inventory of session copies known to the mirror and this device.
 * Returns identifiers and locations only — never message titles or bodies.
 * @param {{repoDir: string, sessionRoot: string}} input
 */
export async function listManagedSessions(input) {
  const records = new Map()
  for (const root of [path.join(input.repoDir, MIRROR_DIR), input.sessionRoot]) {
    const source = root === input.sessionRoot ? 'local' : 'mirror'
    let workspaces
    try {
      workspaces = await fs.readdir(root, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      throw error
    }
    for (const workspace of workspaces) {
      if (!workspace.isDirectory() || workspace.isSymbolicLink()) continue
      let children
      try {
        children = await fs.readdir(path.join(root, workspace.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        if (!child.isDirectory() || child.isSymbolicLink() || !SESSION_DIR_RE.test(child.name)) continue
        const entry = records.get(child.name) ?? { id: child.name, workspaceKeys: new Set(), sources: new Set() }
        entry.workspaceKeys.add(workspace.name)
        entry.sources.add(source)
        records.set(child.name, entry)
      }
    }
  }
  return [...records.values()]
    .map(entry => ({
      id: entry.id,
      workspaceKeys: [...entry.workspaceKeys].sort(),
      inMirror: entry.sources.has('mirror'),
      local: entry.sources.has('local'),
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
}
