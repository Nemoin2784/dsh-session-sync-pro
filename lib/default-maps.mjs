// Device-local origin → Documents projection records. Kept under .git next to
// the restore projection state so they are never pushed or committed.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { normalizeCwdMap } from './cwdmap.mjs'

export const DEFAULT_WORKSPACE_MAPS_FILE = path.join('.git', 'dsh-session-sync-default-workspaces.json')
const VERSION = 1
const MAX_BYTES = 1024 * 1024

/** Read only valid, native absolute origin→local entries; fail closed. */
export async function readDefaultWorkspaceMaps(repoDir) {
  if (typeof repoDir !== 'string' || repoDir.length === 0) return []
  try {
    const target = path.join(repoDir, DEFAULT_WORKSPACE_MAPS_FILE)
    const stat = await fs.stat(target)
    if (!stat.isFile() || stat.size > MAX_BYTES) return []
    const parsed = JSON.parse(await fs.readFile(target, 'utf8'))
    if (parsed?.version !== VERSION || !Array.isArray(parsed.entries)) return []
    const clean = parsed.entries
      .filter(entry => entry !== null && typeof entry === 'object' && typeof entry.from === 'string' && typeof entry.to === 'string')
      .map(entry => ({ from: entry.from, to: entry.to }))
    return [...normalizeCwdMap(clean)]
  } catch {
    return []
  }
}

/** Merge automatic maps as authoritative for origins they already own. */
export function mergeWorkspaceMaps(explicit, automatic) {
  const normalizeEach = (input) => {
    const result = []
    for (const entry of Array.isArray(input) ? input : []) {
      if (entry === null || typeof entry !== 'object' || typeof entry.from !== 'string' || typeof entry.to !== 'string') continue
      try {
        const [clean] = normalizeCwdMap([{ from: entry.from, to: entry.to }])
        if (clean !== undefined) result.push(clean)
      } catch { /* one bad local/configured entry must not change any other mapping */ }
    }
    return result
  }
  const base = normalizeEach(explicit)
  const auto = normalizeEach(automatic)
  if (auto.length === 0) return base
  const keyOf = entry => entry.windows ? entry.from.toLowerCase() : entry.from
  const automaticByOrigin = new Map(auto.map(entry => [keyOf(entry), entry]))
  const overridden = new Set(automaticByOrigin.keys())
  try {
    return normalizeCwdMap([
      ...base.filter(entry => !overridden.has(keyOf(entry))).map(({ from, to }) => ({ from, to })),
      ...[...automaticByOrigin.values()].map(({ from, to }) => ({ from, to })),
    ])
  } catch {
    return base
  }
}

/** Persist deduplicated automatic mappings in a git worktree's private state. */
export async function writeDefaultWorkspaceMaps(repoDir, mappings) {
  if (typeof repoDir !== 'string' || repoDir.length === 0) return
  try {
    const existing = await readDefaultWorkspaceMaps(repoDir)
    const combined = mergeWorkspaceMaps(existing, mappings)
    const target = path.join(repoDir, DEFAULT_WORKSPACE_MAPS_FILE)
    const gitStat = await fs.stat(path.dirname(target))
    if (!gitStat.isDirectory()) return
    const temporary = `${target}.${process.pid}.tmp`
    const entries = combined.map(({ from, to }) => ({ from, to }))
    await fs.writeFile(temporary, `${JSON.stringify({ version: VERSION, entries })}\n`, { mode: 0o600 })
    await fs.rename(temporary, target)
  } catch {
    // A read-only mirror can still use the deterministic projection; only the
    // cross-device reverse mapping is unavailable and pushes stay conservative.
  }
}
