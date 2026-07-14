/**
 * Maps OpenCode tool/session events into Claude-compatible hook payloads
 * so HookServer can ingest both runtimes through one protocol.
 */

export const OPENCODE_TOOL_NAME_MAP: Record<string, string> = {
  read: 'Read',
  edit: 'Edit',
  write: 'Write',
  bash: 'Bash',
  grep: 'Grep',
  glob: 'Glob',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  task: 'Task',
  todowrite: 'TodoWrite',
  todo: 'TodoWrite',
  skill: 'Skill',
  question: 'AskUserQuestion',
}

const ARG_KEY_MAP: Record<string, string> = {
  filePath: 'file_path',
  oldString: 'old_string',
  newString: 'new_string',
  replaceAll: 'replace_all',
  include: 'glob',
}

/** Normalize an OpenCode tool id to Claude-style PascalCase when known. */
export function normalizeOpenCodeToolName(tool: string): string {
  if (!tool) return 'unknown'
  const mapped = OPENCODE_TOOL_NAME_MAP[tool.toLowerCase()]
  if (mapped) return mapped
  // Already PascalCase / Claude-style
  if (/^[A-Z]/.test(tool)) return tool
  return tool.charAt(0).toUpperCase() + tool.slice(1)
}

/** Rename OpenCode camelCase tool args to Claude snake_case where needed. */
export function normalizeOpenCodeToolArgs(args: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    out[ARG_KEY_MAP[key] ?? key] = value
  }
  // Prefer file_path; keep path as fallback if only path exists
  if (!out.file_path && typeof out.path === 'string' && !('pattern' in out)) {
    // leave path — extractFilePath already checks path
  }
  return out
}

export interface OpenCodeHookPayload {
  source: 'opencode'
  session_id: string
  cwd?: string
  hook_event_name: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_use_id?: string
  tool_response?: string
  agent_id?: string
  agent_type?: string
  notification_type?: string
  message?: string
  title?: string
  prompt?: string
}

export interface SessionLineage {
  /** childSessionId → parentSessionId (root or intermediate) */
  parents: Map<string, string>
  /** childSessionId → agent type / title */
  types: Map<string, string>
}

export function createSessionLineage(): SessionLineage {
  return { parents: new Map(), types: new Map() }
}

/** Resolve root session id by walking parent links. */
export function resolveRootSessionId(lineage: SessionLineage, sessionId: string): string {
  let current = sessionId
  const seen = new Set<string>()
  while (lineage.parents.has(current) && !seen.has(current)) {
    seen.add(current)
    current = lineage.parents.get(current)!
  }
  return current
}

export function registerSession(
  lineage: SessionLineage,
  sessionId: string,
  parentID: string | undefined,
  titleOrType?: string,
): void {
  if (parentID) {
    lineage.parents.set(sessionId, parentID)
  }
  if (titleOrType) {
    lineage.types.set(sessionId, titleOrType)
  }
}

export function buildSessionStartPayload(
  sessionId: string,
  cwd: string,
  parentID?: string,
  agentType?: string,
): OpenCodeHookPayload {
  if (parentID) {
    return {
      source: 'opencode',
      session_id: parentID, // will be rewritten to root by caller if needed
      cwd,
      hook_event_name: 'SubagentStart',
      agent_id: sessionId,
      agent_type: agentType || 'subagent',
    }
  }
  return {
    source: 'opencode',
    session_id: sessionId,
    cwd,
    hook_event_name: 'SessionStart',
  }
}

export function buildToolBeforePayload(
  lineage: SessionLineage,
  cwd: string,
  input: { tool: string; sessionID: string; callID: string },
  args: Record<string, unknown>,
): OpenCodeHookPayload {
  const root = resolveRootSessionId(lineage, input.sessionID)
  const isChild = root !== input.sessionID
  return {
    source: 'opencode',
    session_id: root,
    cwd,
    hook_event_name: 'PreToolUse',
    tool_name: normalizeOpenCodeToolName(input.tool),
    tool_input: normalizeOpenCodeToolArgs(args),
    tool_use_id: input.callID,
    ...(isChild ? { agent_id: input.sessionID, agent_type: lineage.types.get(input.sessionID) } : {}),
  }
}

export function buildToolAfterPayload(
  lineage: SessionLineage,
  cwd: string,
  input: { tool: string; sessionID: string; callID: string },
  output: { output?: string; title?: string },
  failed = false,
): OpenCodeHookPayload {
  const root = resolveRootSessionId(lineage, input.sessionID)
  const isChild = root !== input.sessionID
  return {
    source: 'opencode',
    session_id: root,
    cwd,
    hook_event_name: failed ? 'PostToolUseFailure' : 'PostToolUse',
    tool_name: normalizeOpenCodeToolName(input.tool),
    tool_use_id: input.callID,
    tool_response: typeof output.output === 'string' ? output.output : String(output.output ?? output.title ?? ''),
    ...(isChild ? { agent_id: input.sessionID, agent_type: lineage.types.get(input.sessionID) } : {}),
  }
}
