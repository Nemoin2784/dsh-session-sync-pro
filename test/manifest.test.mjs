import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')

/**
 * Row `name:` keys sit at the six-space indent directly under each `- id:`
 * list item of the bundle patch (config keys under `config:` nest deeper).
 * @param {string} patchText - the bundle patch text.
 * @returns {string[]} the row names in file order.
 */
function rowNames(patchText) {
  const names = []
  for (const line of patchText.split('\n')) {
    const match = /^ {6}name:\s*(?:'([^']+)'|"([^"]+)"|(\S+))\s*$/.exec(line)
    if (match) names.push(match[1] ?? match[2] ?? match[3] ?? '')
  }
  return names
}

test('every external patch row name is declared in dependencies or peerDependencies', () => {
  const declared = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ])
  for (const name of rowNames(patch)) {
    const own = name === pkg.name || name.startsWith(`${pkg.name}/`)
    assert.ok(own || declared.has(name), `patch row "${name}" must be declared`)
  }
})

test('the patch inserts only the plugin row: the storage stack comes from dsh-base', () => {
  const names = rowNames(patch)
  assert.deepEqual(names, ['dsh-session-sync'])
  for (const storage of [
    '@deepseek-ai/dsh-storage',
    '@deepseek-ai/dsh-storage-json',
    '@deepseek-ai/dsh-storage-domain',
  ]) {
    assert.ok(!names.includes(storage), `patch must not insert ${storage} (dsh-base composes it; a same-id insert fails the boot)`)
  }
})

test('every shipped locale identifies the fork and is exported from the package', () => {
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('locale/*.json'))
  assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json')
  const localeDir = join(root, 'locale')
  const files = readdirSync(localeDir).filter((name) => name.endsWith('.json')).sort()
  assert.deepEqual(files, ['en.json', 'zh.json'])
  for (const file of files) {
    const metadata = JSON.parse(readFileSync(join(localeDir, file), 'utf8'))
    assert.equal(metadata.meta?.title, 'dsh-session-sync-pro', `${file}: plugin list title`)
    assert.ok(
      typeof metadata.meta?.description === 'string' && metadata.meta.description.trim().length > 0,
      `${file}: plugin list description must not be empty`,
    )
  }
})
