#!/usr/bin/env node
/**
 * vscode:uninstall script — runs when the extension is uninstalled.
 * Removes Agent Flow hooks from ALL known Claude Code settings files,
 * removes the OpenCode plugin, then deletes discovery directories.
 *
 * Sources for workspace discovery (checked in order, deduplicated):
 * 1. workspaces.json manifest — persists across crashes/restarts
 * 2. Discovery files ({hash}-{pid}.json) — fallback for older versions
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOOK_COMMAND_MARKER = 'agent-flow/hook.js';
const HOOK_URL_PREFIX = 'http://127.0.0.1:';
const SHARED_DISCOVERY_DIR = path.join(os.homedir(), '.agent-flow');
const LEGACY_DISCOVERY_DIR = path.join(os.homedir(), '.claude', 'agent-flow');
const DISCOVERY_DIRS = [SHARED_DISCOVERY_DIR, LEGACY_DISCOVERY_DIR];
const OPENCODE_PLUGIN_PATH = path.join(os.homedir(), '.config', 'opencode', 'plugins', 'agent-flow.js');

// ─── Remove hooks from a settings file ─────────────────────────────────────

function removeHooksFromFile(settingsPath) {
  try {
    if (!fs.existsSync(settingsPath)) { return; }
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
    const hooks = settings.hooks;
    if (!hooks || typeof hooks !== 'object') { return; }

    let changed = false;
    for (const [event, entries] of Object.entries(hooks)) {
      if (!Array.isArray(entries)) { continue; }
      const filtered = entries.filter(entry => {
        return !entry.hooks?.some(h =>
          h.command?.includes(HOOK_COMMAND_MARKER) ||
          h.url?.startsWith(HOOK_URL_PREFIX),
        );
      });
      if (filtered.length !== entries.length) {
        changed = true;
        if (filtered.length === 0) {
          delete hooks[event];
        } else {
          hooks[event] = filtered;
        }
      }
    }

    if (!changed) { return; }

    if (Object.keys(hooks).length === 0) { delete settings.hooks; }

    if (Object.keys(settings).length === 0) {
      fs.unlinkSync(settingsPath);
    } else {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
    }
  } catch { /* best effort */ }
}

// ─── Collect all known workspace paths ──────────────────────────────────────

function collectWorkspaces() {
  const workspaces = new Set();

  for (const dir of DISCOVERY_DIRS) {
    const manifestPath = path.join(dir, 'workspaces.json');
    try {
      if (fs.existsSync(manifestPath)) {
        const data = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        if (Array.isArray(data)) {
          for (const w of data) { workspaces.add(w); }
        }
      }
    } catch { /* skip */ }

    try {
      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'workspaces.json');
        for (const file of files) {
          try {
            const d = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
            if (d.workspace) { workspaces.add(d.workspace); }
          } catch { /* skip */ }
        }
      }
    } catch { /* skip */ }
  }

  return workspaces;
}

// ─── Main ───────────────────────────────────────────────────────────────────

// 1. Global settings
removeHooksFromFile(path.join(os.homedir(), '.claude', 'settings.json'));

// 2. All known project-level settings
for (const workspace of collectWorkspaces()) {
  removeHooksFromFile(path.join(workspace, '.claude', 'settings.local.json'));
}

// 3. Remove OpenCode plugin
try { fs.unlinkSync(OPENCODE_PLUGIN_PATH); } catch { /* best effort */ }

// 4. Delete discovery directories (manifest, discovery files, hook scripts)
for (const dir of DISCOVERY_DIRS) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
}
