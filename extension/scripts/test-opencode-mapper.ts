/**
 * Lightweight unit checks for OpenCode → hook payload mapping.
 * Run: npm run test:mapper
 */
import assert from 'node:assert/strict'
import {
  normalizeOpenCodeToolName,
  normalizeOpenCodeToolArgs,
  createSessionLineage,
  registerSession,
  resolveRootSessionId,
  buildToolBeforePayload,
  buildSessionStartPayload,
} from '../src/opencode-mapper'

assert.equal(normalizeOpenCodeToolName('read'), 'Read')
assert.equal(normalizeOpenCodeToolName('bash'), 'Bash')
assert.equal(normalizeOpenCodeToolName('WebFetch'), 'WebFetch')

const args = normalizeOpenCodeToolArgs({
  filePath: '/tmp/a.ts',
  oldString: 'a',
  newString: 'b',
})
assert.equal(args.file_path, '/tmp/a.ts')
assert.equal(args.old_string, 'a')
assert.equal(args.new_string, 'b')

const lineage = createSessionLineage()
registerSession(lineage, 'root-1', undefined, 'Main')
registerSession(lineage, 'child-1', 'root-1', 'explorer')
assert.equal(resolveRootSessionId(lineage, 'child-1'), 'root-1')

const start = buildSessionStartPayload('child-1', '/proj', 'root-1', 'explorer')
assert.equal(start.hook_event_name, 'SubagentStart')
assert.equal(start.agent_id, 'child-1')

const before = buildToolBeforePayload(
  lineage,
  '/proj',
  { tool: 'read', sessionID: 'child-1', callID: 'call-1' },
  { filePath: '/proj/a.ts' },
)
assert.equal(before.hook_event_name, 'PreToolUse')
assert.equal(before.session_id, 'root-1')
assert.equal(before.agent_id, 'child-1')
assert.equal(before.tool_name, 'Read')
assert.equal(before.tool_input?.file_path, '/proj/a.ts')

console.log('opencode-mapper tests passed')
