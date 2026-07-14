/**
 * Discovery-file-based service discovery for hook/plugin forwarding.
 *
 * Each VS Code instance writes discovery files containing its hook server
 * port and PID. Claude Code's hook script and the OpenCode plugin read these
 * at invocation time to find live instances — no port numbers in settings.
 *
 * Preferred discovery dir:  ~/.agent-flow/
 * Legacy discovery dir:     ~/.claude/agent-flow/  (Claude hook compatibility)
 * Discovery file: {workspace-hash}-{pid}.json
 * Claude hook script: ~/.claude/agent-flow/hook.js  (and mirrored under ~/.agent-flow/)
 */

import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import * as crypto from 'crypto'
import { HOOK_TIMEOUT_S, HOOK_SAFETY_MARGIN_MS, HOOK_FORWARD_TIMEOUT_MS, WORKSPACE_HASH_LENGTH } from './constants'
import { createLogger } from './logger'

const log = createLogger('Discovery')

/** Vendor-neutral discovery home (OpenCode + future runtimes). */
export const SHARED_DISCOVERY_DIR = path.join(os.homedir(), '.agent-flow')
/** Legacy Claude-scoped discovery home (kept for existing installs). */
export const LEGACY_DISCOVERY_DIR = path.join(os.homedir(), '.claude', 'agent-flow')

/** Preferred first — both Claude hook.js and OpenCode plugin search in this order. */
export const SHARED_DISCOVERY_DIRS = [SHARED_DISCOVERY_DIR, LEGACY_DISCOVERY_DIR]

const HOOK_SCRIPT_NAME = 'hook.js'
const WORKSPACES_MANIFEST_NAME = 'workspaces.json'

/** Identifier substring used to detect our command hooks in settings.json */
export const HOOK_COMMAND_MARKER = 'agent-flow/hook.js'

export function getHookCommand(): string {
  // Prefer shared path; Claude Code just needs a stable node command.
  return `node "${path.join(SHARED_DISCOVERY_DIR, HOOK_SCRIPT_NAME)}"`
}

export function hashWorkspace(workspace: string): string {
  return crypto.createHash('sha256').update(path.resolve(workspace)).digest('hex').slice(0, WORKSPACE_HASH_LENGTH)
}

// ─── Discovery Files ──────────────────────────────────────────────────────────

export function writeDiscoveryFile(port: number, workspace: string): void {
  const payload = JSON.stringify({
    port,
    pid: process.pid,
    workspace: path.resolve(workspace),
  }, null, 2) + '\n'
  const hash = hashWorkspace(workspace)

  for (const dir of SHARED_DISCOVERY_DIRS) {
    ensureDir(dir)
    const filePath = path.join(dir, `${hash}-${process.pid}.json`)
    fs.writeFileSync(filePath, payload)
    log.info(`Wrote ${filePath}`)
  }
}

export function removeDiscoveryFile(workspace: string): void {
  const hash = hashWorkspace(workspace)
  for (const dir of SHARED_DISCOVERY_DIRS) {
    const filePath = path.join(dir, `${hash}-${process.pid}.json`)
    try {
      fs.unlinkSync(filePath)
      log.info(`Removed ${filePath}`)
    } catch { /* expected if file was already removed */ }
  }
}

// ─── Workspace Manifest ──────────────────────────────────────────────────────
// Tracks every workspace where hooks have been written to settings.local.json.
// Survives crashes and discovery-file cleanup — the uninstall script reads this
// to find all project-level settings files that need cleaning.

export function addWorkspaceToManifest(workspace: string): void {
  const resolved = path.resolve(workspace)
  for (const dir of SHARED_DISCOVERY_DIRS) {
    ensureDir(dir)
    const manifestPath = path.join(dir, WORKSPACES_MANIFEST_NAME)
    const workspaces = readManifest(manifestPath)
    if (workspaces.includes(resolved)) { continue }
    workspaces.push(resolved)
    fs.writeFileSync(manifestPath, JSON.stringify(workspaces, null, 2) + '\n')
  }
}

function readManifest(manifestPath: string): string[] {
  try {
    if (!fs.existsSync(manifestPath)) { return [] }
    const data = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    return Array.isArray(data) ? data : []
  } catch (err) {
    log.debug('Failed to read workspaces manifest:', err)
    return []
  }
}

// ─── Hook Script ──────────────────────────────────────────────────────────────

export function ensureHookScript(): void {
  const script = getHookScriptContent()
  for (const dir of SHARED_DISCOVERY_DIRS) {
    ensureDir(dir)
    const hookPath = path.join(dir, HOOK_SCRIPT_NAME)
    try {
      if (fs.existsSync(hookPath) && fs.readFileSync(hookPath, 'utf8') === script) {
        continue
      }
    } catch { /* rewrite */ }
    const tmpPath = hookPath + `.${process.pid}.tmp`
    fs.writeFileSync(tmpPath, script, { mode: 0o755 })
    fs.renameSync(tmpPath, hookPath)
    log.info(`Installed hook script → ${hookPath}`)
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function getHookScriptContent(): string {
  return `#!/usr/bin/env node
// Agent Flow hook forwarder v3 — installed by the Agent Flow VS Code extension.
// Claude Code invokes this as a command hook. It reads discovery directories to
// find live extension instances, checks their PIDs, and forwards the event via
// HTTP POST. Dead instances are cleaned up automatically.
//
// Discovery (preferred first):
//   ~/.agent-flow/{workspace-hash}-{pid}.json
//   ~/.claude/agent-flow/{workspace-hash}-{pid}.json
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const os = require('os');

// Hard safety deadline — guarantees exit well before Claude Code's
// ${HOOK_TIMEOUT_S}s kill timeout (500ms margin). Prevents ANY hanging scenario
// (stdin stall, HTTP hang, unexpected blocking) from blocking Claude Code.
setTimeout(() => process.exit(0), ${HOOK_TIMEOUT_S * 1000 - HOOK_SAFETY_MARGIN_MS});

const DIRS = [
  path.join(os.homedir(), '.agent-flow'),
  path.join(os.homedir(), '.claude', 'agent-flow'),
];

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', () => {
  let cwd;
  try { cwd = JSON.parse(input).cwd; } catch { process.exit(0); }
  if (!cwd) process.exit(0);

  const hash = crypto.createHash('sha256').update(path.resolve(cwd)).digest('hex').slice(0, ${WORKSPACE_HASH_LENGTH});

  const files = [];
  const seen = new Set();
  for (const DIR of DIRS) {
    try {
      for (const f of fs.readdirSync(DIR)) {
        if (f.startsWith(hash + '-') && f.endsWith('.json') && !seen.has(f)) {
          seen.add(f);
          files.push(path.join(DIR, f));
        }
      }
    } catch {}
  }
  if (!files.length) process.exit(0);

  let pending = 0;
  for (const file of files) {
    let d;
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }

    // Check PID is alive
    try { process.kill(d.pid, 0); } catch {
      try { fs.unlinkSync(file); } catch {}
      continue;
    }

    pending++;
    let settled = false;
    const finish = () => { if (settled) return; settled = true; done(); };
    const req = http.request({
      hostname: '127.0.0.1', port: d.port, method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      timeout: ${HOOK_FORWARD_TIMEOUT_MS},
    }, res => { res.resume(); res.on('end', finish); });
    req.on('error', finish);
    req.on('timeout', () => { req.destroy(); });
    req.write(input);
    req.end();
  }

  if (!pending) process.exit(0);
  function done() { if (--pending <= 0) process.exit(0); }
});
`
}
