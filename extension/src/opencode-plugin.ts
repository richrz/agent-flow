/**
 * Installs and maintains the OpenCode Agent Flow plugin.
 *
 * OpenCode auto-loads JS/TS modules from:
 *   ~/.config/opencode/plugins/
 *
 * The plugin uses official hooks (tool.execute.*, event, permission.ask, chat.message)
 * and forwards Claude-compatible hook payloads to live Agent Flow instances via
 * the shared discovery directory.
 */

import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import {
  HOOK_FORWARD_TIMEOUT_MS, HOOK_SAFETY_MARGIN_MS, HOOK_TIMEOUT_S, WORKSPACE_HASH_LENGTH,
} from './constants'
import { SHARED_DISCOVERY_DIRS } from './discovery'
import { createLogger } from './logger'

const log = createLogger('OpenCodePlugin')

export const OPENCODE_PLUGIN_DIR = path.join(os.homedir(), '.config', 'opencode', 'plugins')
export const OPENCODE_PLUGIN_PATH = path.join(OPENCODE_PLUGIN_DIR, 'agent-flow.js')
export const OPENCODE_PLUGIN_MARKER = 'agent-flow.js'

export function isOpenCodePluginInstalled(): boolean {
  try {
    if (!fs.existsSync(OPENCODE_PLUGIN_PATH)) return false
    const content = fs.readFileSync(OPENCODE_PLUGIN_PATH, 'utf8')
    return content.includes('Agent Flow OpenCode plugin')
  } catch {
    return false
  }
}

export function ensureOpenCodePlugin(): void {
  if (!fs.existsSync(OPENCODE_PLUGIN_DIR)) {
    fs.mkdirSync(OPENCODE_PLUGIN_DIR, { recursive: true })
  }
  const script = getOpenCodePluginContent()
  try {
    if (fs.existsSync(OPENCODE_PLUGIN_PATH) && fs.readFileSync(OPENCODE_PLUGIN_PATH, 'utf8') === script) {
      return
    }
  } catch { /* rewrite */ }

  const tmpPath = OPENCODE_PLUGIN_PATH + `.${process.pid}.tmp`
  fs.writeFileSync(tmpPath, script, { mode: 0o644 })
  fs.renameSync(tmpPath, OPENCODE_PLUGIN_PATH)
  log.info(`Installed OpenCode plugin → ${OPENCODE_PLUGIN_PATH}`)
}

export function removeOpenCodePlugin(): void {
  try {
    if (fs.existsSync(OPENCODE_PLUGIN_PATH)) {
      fs.unlinkSync(OPENCODE_PLUGIN_PATH)
      log.info(`Removed ${OPENCODE_PLUGIN_PATH}`)
    }
  } catch { /* best effort */ }
}

function getOpenCodePluginContent(): string {
  // Keep order aligned with SHARED_DISCOVERY_DIRS (preferred first).
  // Paths are expressed relative to the user's home at runtime — do not bake host absolutes.
  const discoveryDirsExpr = `[${SHARED_DISCOVERY_DIRS.map(dir => {
    if (dir.endsWith(`${path.sep}.agent-flow`) || dir.endsWith('/.agent-flow')) {
      return `path.join(os.homedir(), '.agent-flow')`
    }
    return `path.join(os.homedir(), '.claude', 'agent-flow')`
  }).join(', ')}]`

  return `// Agent Flow OpenCode plugin — installed by the Agent Flow VS Code extension.
// Uses official OpenCode plugin hooks to stream session/tool events to Agent Flow.
// Discovery: ~/.agent-flow/ (preferred) then ~/.claude/agent-flow/
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import http from 'http'
import os from 'os'

const WORKSPACE_HASH_LENGTH = ${WORKSPACE_HASH_LENGTH}
const FORWARD_TIMEOUT_MS = ${HOOK_FORWARD_TIMEOUT_MS}
const SAFETY_MS = ${HOOK_TIMEOUT_S * 1000 - HOOK_SAFETY_MARGIN_MS}
const DISCOVERY_DIRS = ${discoveryDirsExpr}

const TOOL_NAME_MAP = {
  read: 'Read', edit: 'Edit', write: 'Write', bash: 'Bash',
  grep: 'Grep', glob: 'Glob', webfetch: 'WebFetch', websearch: 'WebSearch',
  task: 'Task', todowrite: 'TodoWrite', todo: 'TodoWrite',
  skill: 'Skill', question: 'AskUserQuestion',
}

const ARG_KEY_MAP = {
  filePath: 'file_path', oldString: 'old_string', newString: 'new_string',
  replaceAll: 'replace_all', include: 'glob',
}

function normalizeToolName(tool) {
  if (!tool) return 'unknown'
  const mapped = TOOL_NAME_MAP[String(tool).toLowerCase()]
  if (mapped) return mapped
  if (/^[A-Z]/.test(tool)) return tool
  return tool.charAt(0).toUpperCase() + tool.slice(1)
}

function normalizeArgs(args) {
  if (!args || typeof args !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(args)) out[ARG_KEY_MAP[k] || k] = v
  return out
}

function hashWorkspace(workspace) {
  return crypto.createHash('sha256').update(path.resolve(workspace)).digest('hex').slice(0, WORKSPACE_HASH_LENGTH)
}

function listDiscoveryFiles(hash) {
  const files = []
  for (const dir of DISCOVERY_DIRS) {
    try {
      if (!fs.existsSync(dir)) continue
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(hash + '-') && f.endsWith('.json')) {
          files.push(path.join(dir, f))
        }
      }
    } catch {}
  }
  return files
}

function forward(payload) {
  // Fire-and-forget with hard deadline — never block OpenCode.
  return new Promise((resolve) => {
    const done = () => resolve(undefined)
    const timer = setTimeout(done, SAFETY_MS)
    try {
      const cwd = payload.cwd
      if (!cwd) { clearTimeout(timer); return done() }
      const hash = hashWorkspace(cwd)
      const files = listDiscoveryFiles(hash)
      if (!files.length) { clearTimeout(timer); return done() }

      let pending = 0
      let finished = false
      const finishOne = () => {
        if (finished) return
        if (--pending <= 0) {
          finished = true
          clearTimeout(timer)
          done()
        }
      }

      for (const file of files) {
        let d
        try { d = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { continue }
        try { process.kill(d.pid, 0) } catch {
          try { fs.unlinkSync(file) } catch {}
          continue
        }
        pending++
        let settled = false
        const finish = () => { if (settled) return; settled = true; finishOne() }
        const req = http.request({
          hostname: '127.0.0.1', port: d.port, method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          timeout: FORWARD_TIMEOUT_MS,
        }, res => { res.resume(); res.on('end', finish) })
        req.on('error', finish)
        req.on('timeout', () => { req.destroy() })
        req.write(JSON.stringify(payload))
        req.end()
      }
      if (!pending) { clearTimeout(timer); done() }
    } catch {
      clearTimeout(timer)
      done()
    }
  })
}

const parents = new Map()
const types = new Map()

function rootOf(sessionId) {
  let cur = sessionId
  const seen = new Set()
  while (parents.has(cur) && !seen.has(cur)) {
    seen.add(cur)
    cur = parents.get(cur)
  }
  return cur
}

function registerSession(info) {
  if (!info || !info.id) return
  if (info.parentID) parents.set(info.id, info.parentID)
  if (info.title) types.set(info.id, info.title)
}

export async function AgentFlowPlugin({ directory }) {
  const cwd = directory || process.cwd()

  return {
    event: async ({ event }) => {
      try {
        if (!event || !event.type) return
        if (event.type === 'session.created') {
          const info = event.properties && event.properties.info
          if (!info) return
          registerSession(info)
          if (info.parentID) {
            await forward({
              source: 'opencode',
              session_id: rootOf(info.parentID),
              cwd: info.directory || cwd,
              hook_event_name: 'SubagentStart',
              agent_id: info.id,
              agent_type: info.title || 'subagent',
            })
          } else {
            await forward({
              source: 'opencode',
              session_id: info.id,
              cwd: info.directory || cwd,
              hook_event_name: 'SessionStart',
            })
          }
          return
        }

        if (event.type === 'session.idle') {
          const sessionID = event.properties && event.properties.sessionID
          if (!sessionID) return
          const root = rootOf(sessionID)
          if (root !== sessionID) {
            await forward({
              source: 'opencode',
              session_id: root,
              cwd,
              hook_event_name: 'SubagentStop',
              agent_id: sessionID,
              agent_type: types.get(sessionID) || 'subagent',
            })
          } else {
            await forward({
              source: 'opencode',
              session_id: sessionID,
              cwd,
              hook_event_name: 'Stop',
            })
          }
          return
        }

        if (event.type === 'session.deleted') {
          const info = event.properties && event.properties.info
          if (!info) return
          const root = rootOf(info.id)
          if (root === info.id) {
            await forward({
              source: 'opencode',
              session_id: info.id,
              cwd: info.directory || cwd,
              hook_event_name: 'SessionEnd',
            })
          } else {
            await forward({
              source: 'opencode',
              session_id: root,
              cwd: info.directory || cwd,
              hook_event_name: 'SubagentStop',
              agent_id: info.id,
              agent_type: types.get(info.id) || info.title || 'subagent',
            })
          }
          parents.delete(info.id)
          types.delete(info.id)
        }
      } catch {}
    },

    'tool.execute.before': async (input, output) => {
      try {
        const sessionID = input.sessionID
        const root = rootOf(sessionID)
        const isChild = root !== sessionID
        await forward({
          source: 'opencode',
          session_id: root,
          cwd,
          hook_event_name: 'PreToolUse',
          tool_name: normalizeToolName(input.tool),
          tool_input: normalizeArgs(output && output.args),
          tool_use_id: input.callID,
          ...(isChild ? { agent_id: sessionID, agent_type: types.get(sessionID) } : {}),
        })
      } catch {}
    },

    'tool.execute.after': async (input, output) => {
      try {
        const sessionID = input.sessionID
        const root = rootOf(sessionID)
        const isChild = root !== sessionID
        const text = output && typeof output.output === 'string' ? output.output : ''
        const failed = /\\b(error|failed|exception)\\b/i.test(text.slice(0, 200))
        await forward({
          source: 'opencode',
          session_id: root,
          cwd,
          hook_event_name: failed ? 'PostToolUseFailure' : 'PostToolUse',
          tool_name: normalizeToolName(input.tool),
          tool_use_id: input.callID,
          tool_response: text,
          ...(isChild ? { agent_id: sessionID, agent_type: types.get(sessionID) } : {}),
        })
      } catch {}
    },

    'permission.ask': async (input) => {
      try {
        const sessionID = input.sessionID
        const root = rootOf(sessionID)
        await forward({
          source: 'opencode',
          session_id: root,
          cwd,
          hook_event_name: 'Notification',
          notification_type: 'permission_prompt',
          message: input.title || input.type || 'Permission needed',
          title: input.title || 'Permission needed',
          agent_id: root !== sessionID ? sessionID : undefined,
        })
      } catch {}
    },

    'chat.message': async (input, output) => {
      try {
        const sessionID = input.sessionID
        const root = rootOf(sessionID)
        let text = ''
        if (output && Array.isArray(output.parts)) {
          text = output.parts
            .filter(p => p && p.type === 'text' && typeof p.text === 'string')
            .map(p => p.text)
            .join('\\n')
        }
        if (!text) return
        await forward({
          source: 'opencode',
          session_id: root,
          cwd,
          hook_event_name: 'UserPromptSubmit',
          prompt: text,
          agent_id: root !== sessionID ? sessionID : undefined,
        })
      } catch {}
    },
  }
}

export default AgentFlowPlugin
`
}
