# OpenCode First-Class Support — Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Add first-class OpenCode support via an official OpenCode plugin that forwards events to Agent Flow’s existing HookServer.

**Architecture:** Shared discovery (`~/.agent-flow/` + legacy dual-write) → OpenCode plugin POSTs Claude-compatible hook payloads → HookServer emits AgentEvents. Extension installs/configures the plugin like Claude hooks.

**Tech Stack:** VS Code extension (TypeScript), OpenCode Plugin API (plain JS module), Node HTTP

---

### Task 1: Shared discovery home

**Files:**
- Modify: `extension/src/discovery.ts`
- Modify: `extension/src/constants.ts` (if needed)
- Modify: `extension/scripts/uninstall.js`

- [ ] Dual-write discovery files to `~/.agent-flow/` and `~/.claude/agent-flow/`
- [ ] Update generated Claude `hook.js` to prefer `~/.agent-flow/`, fall back to legacy
- [ ] Uninstall cleans both dirs + OpenCode plugin file

### Task 2: OpenCode → hook payload mapper + plugin script

**Files:**
- Create: `extension/src/opencode-mapper.ts` (shared mapping logic used when generating plugin + tests)
- Modify: `extension/src/discovery.ts` (or new `opencode-plugin.ts`) to embed/install plugin script

- [ ] Map tool names/args OpenCode → Claude-style
- [ ] Map session/tool/permission events → hook_event_name payloads
- [ ] Child sessions → SubagentStart/Stop with agent_id
- [ ] Generate `~/.config/opencode/plugins/agent-flow.js`

### Task 3: Configure OpenCode from extension

**Files:**
- Create: `extension/src/opencode-config.ts`
- Modify: `extension/src/extension.ts`
- Modify: `extension/package.json`

- [ ] `configureOpenCodePlugin()` installs plugin + ensures discovery
- [ ] Commands + connect picker entry
- [ ] Auto-setup prompt awareness

### Task 4: Summarizer + HookServer hardening

**Files:**
- Modify: `extension/src/tool-summarizer.ts`
- Modify: `extension/src/constants.ts`
- Modify: `extension/src/hook-server.ts` (accept `source`, ignore unknowns safely)

### Task 5: Docs + version

**Files:**
- Modify: `README.md`
- Modify: `extension/CHANGELOG.md`
- Modify: `extension/package.json` version bump

### Task 6: Verify

- [ ] `npm run lint` in extension
- [ ] Commit, push, open PR
