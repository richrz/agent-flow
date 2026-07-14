# OpenCode First-Class Support — Design

## Goal

Make OpenCode a first-class Agent Flow runtime alongside Claude Code: live visualization of sessions, tool calls, subagents, and permissions — using OpenCode’s official extension points, not fragile file scraping.

## Context

Agent Flow today is Claude Code–centric:

1. **Claude Code hooks** → command hook (`~/.claude/agent-flow/hook.js`) → HTTP POST → `HookServer` → `AgentEvent`
2. **Session watcher** → tails `~/.claude/projects/.../*.jsonl` as a complementary source

OpenCode is a different runtime (TUI + local HTTP server + plugin system). It does **not** use Claude Code hooks or Claude JSONL transcripts. Session history lives in SQLite (`~/.local/share/opencode/opencode.db`) / legacy JSON under `storage/` — useful for archaeology, poor for low-latency live viz.

## Approaches considered

### A. SQLite / storage watcher only

Poll or watch OpenCode’s DB/JSON store and synthesize events.

- **Pros:** No OpenCode config; works retrospectively  
- **Cons:** Schema drift, dual storage formats, lag, incomplete live tool timing, not official  
- **Verdict:** Reject as primary path (acceptable later as offline replay only)

### B. Extension connects to OpenCode server SSE (`event.subscribe`)

VS Code extension discovers `opencode` server and consumes `/event`.

- **Pros:** Official server API; no plugin file  
- **Cons:** Port discovery is unreliable (TUI picks random ports); requires a live server; duplicates logic OpenCode already exposes to plugins; harder multi-instance routing  
- **Verdict:** Reject as primary; optional future enhancement

### C. Official OpenCode plugin → shared HookServer (recommended)

Ship an OpenCode plugin that uses documented hooks (`tool.execute.before/after`, `event`, `permission.ask`, `chat.message`), discovers live Agent Flow instances the same way Claude’s hook script does, and POSTs normalized payloads to the existing hook server.

- **Pros:** Mirrors the proven Claude Code architecture; uses OpenCode’s supported API; zero-latency; multi-window discovery; uninstallable; first-class UX via “Configure OpenCode Plugin”  
- **Cons:** Requires one-time plugin install (same class of setup as Claude hooks)  
- **Verdict:** **Adopt**

## Architecture

```
OpenCode runtime
  └─ plugin: agent-flow.js  (official Plugin hooks)
        │  discovery: ~/.agent-flow/*.json  (+ legacy ~/.claude/agent-flow/)
        ▼
   HTTP POST 127.0.0.1:<port>
        ▼
   HookServer (extension)
        │  normalize → AgentEvent
        ▼
   Visualizer webview
```

Parallel to Claude Code:

| Concern | Claude Code | OpenCode |
|--------|-------------|----------|
| Live events | Command hooks | Official plugin hooks |
| Discovery | `~/.claude/agent-flow/` | Shared `~/.agent-flow/` (dual-write during migration) |
| Ingest | `HookServer` | Same `HookServer` + OpenCode-aware mapping |
| Fallback | JSONL session watcher | None in v1 (plugin is the source of truth) |

## Design decisions

### 1. Plugin is the primary live path

Do not scrape SQLite for live viz. The plugin is OpenCode’s supported observer API and gives accurate before/after tool timing.

### 2. Normalize at the plugin boundary into Agent Flow’s hook protocol

The plugin emits Claude-compatible hook payloads (`hook_event_name`, `session_id`, `tool_name`, …) plus `source: "opencode"` so:

- `HookServer` stays the single ingest surface
- Claude path stays intact
- OpenCode tool names/args are mapped once (e.g. `read`/`filePath` → `Read`/`file_path`) before POST

### 3. Shared discovery directory

Introduce vendor-neutral discovery at `~/.agent-flow/`:

- Extension writes `{workspace-hash}-{pid}.json` with `{ port, pid, workspace }`
- Dual-write to `~/.claude/agent-flow/` so existing Claude hook scripts keep working
- OpenCode plugin prefers `~/.agent-flow/`, falls back to `~/.claude/agent-flow/`
- Claude `hook.js` updated to prefer `~/.agent-flow/` with the same fallback

### 4. Subagents via child sessions

OpenCode spawns subagents as child sessions (`parentID`). Mapping:

- Root `session.created` → `SessionStart`
- Child `session.created` (has `parentID`) → `SubagentStart` (`agent_id` = child session id)
- Tool events on a child session → same root `session_id`, `agent_id` = child id (matches Claude’s model)
- Child `session.idle` / `session.deleted` → `SubagentStop` / cleanup
- Root `session.idle` → `Stop`; root `session.deleted` → `SessionEnd`

### 5. Extension UX parity

- Command: **Agent Flow: Configure OpenCode Plugin**
- Auto-prompt on first open if neither Claude hooks nor OpenCode plugin are configured (prefer detecting which runtimes exist)
- Connect picker includes OpenCode alongside Claude hooks / JSONL / mock
- README documents OpenCode as a supported runtime

### 6. Tool summarizer hardening

Extend `tool-summarizer` to accept OpenCode-native names/fields as a safety net even if a payload slips through unmapped (`filePath`, `oldString`, lowercase tool ids).

## Out of scope (v1)

- SQLite/JSON session replay watcher
- Publishing the plugin to npm (local install via extension is enough; npm can follow)
- Changing the webview visualization model
- Removing Claude Code support

## Testing

- Unit tests for OpenCode → hook payload mapping (tool rename, arg rename, child-session → agent_id)
- Unit tests for discovery path preference / dual-write
- Manual: run OpenCode with plugin installed, open Agent Flow, verify tool nodes and subagent branches

## Success criteria

1. Opening Agent Flow and running OpenCode streams live tool/session events without JSONL or DB hacks  
2. Subagent (Task) child sessions appear as branches  
3. Claude Code path remains unchanged  
4. Uninstall removes OpenCode plugin + discovery artifacts  
