// DSH validates tool results against the declared output schema with
// additionalProperties:false. Every engine field must stay declared so a new
// counter cannot make a successful sync look like a failed tool call.
const assert = require('node:assert/strict')
const test = require('node:test')

function assertDeclared(schema, value, at) {
  if (schema && schema.type === 'object' && schema.properties) {
    assert.equal(schema.additionalProperties, false, `${at} must stay strict`)
    for (const [key, field] of Object.entries(value)) {
      const child = schema.properties[key]
      assert.ok(child, `${at}.${key} is returned but not declared`)
      assertDeclared(child, field, `${at}.${key}`)
    }
  } else if (schema && schema.type === 'array' && Array.isArray(value) && value.length > 0) {
    assertDeclared(schema.items, value[0], `${at}[]`)
  }
}

test('sync tool output schemas declare every deliverable field from plain and encrypted backends', async () => {
  const { makeSyncStatusTool, makeSyncPullTool, makeSyncPushTool } = await import('../index.mjs')
  const mirrorFields = {
    syncDeliverables: true, deliverablesWorkspaces: 1, deliverablesMirrored: 2,
    deliverablesDeleted: 0, deliverablesUnchanged: 3, deliverablesSkippedSymlinks: 0,
    deliverablesSkippedSensitive: 1, deliverablesWorkspaceSkipped: 0, deliverablesWorkspaceMissing: 0,
  }
  const restoreFields = {
    syncDeliverables: true, deliverablesWorkspaces: 1, deliverablesRestored: 2,
    deliverablesDiverged: 1, deliverablesForks: 1, deliverablesUnchanged: 0,
    deliverablesWorkspaceSkipped: 0, deliverablesUnsafe: 0, deliverablesMergedForks: 1,
    deliverablesMergedAdopted: 1, deliverablesMergedAppended: 1, deliverablesMergedDiverged: 1,
  }
  const status = makeSyncStatusTool({ status: async () => ({ ok: true }) }, async () => ({}))
  assertDeclared(status.output.schema, { ok: true, branch: 'main', warnings: [], ...mirrorFields }, 'sync_status')
  const push = makeSyncPushTool({})
  assertDeclared(push.output.schema, { ok: true, warnings: [], forkPruned: 0, ...mirrorFields }, 'sync_push')
  const pull = makeSyncPullTool({})
  assertDeclared(pull.output.schema, {
    ok: true, pulled: true, warnings: [], forks: ['session.remote-fork-1234.jsonl'],
    deliverableForks: ['notes.remote-fork-1234.md'],
    titlesRepaired: { created: 0, filled: 1, skipped: 0, failures: [] },
    groupsRepaired: { supported: true, created: 0, attached: 0, skipped: 0, failures: [] },
    ...restoreFields,
  }, 'sync_pull')
})
