import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { ensureHookScript } from './discovery'
import {
  ensureOpenCodePlugin,
  isOpenCodePluginInstalled,
  OPENCODE_PLUGIN_PATH,
} from './opencode-plugin'
import { createLogger } from './logger'

const log = createLogger('OpenCodeConfig')

/** True if OpenCode CLI/config appears present on this machine. */
export function isOpenCodeLikelyInstalled(): boolean {
  const home = os.homedir()
  const candidates = [
    path.join(home, '.config', 'opencode'),
    path.join(home, '.local', 'share', 'opencode'),
  ]
  if (candidates.some(p => fs.existsSync(p))) return true

  // Binary on PATH (best-effort)
  const pathEnv = process.env.PATH || ''
  for (const dir of pathEnv.split(path.delimiter)) {
    try {
      if (fs.existsSync(path.join(dir, 'opencode'))) return true
    } catch { /* skip */ }
  }
  return false
}

export async function configureOpenCodePlugin(): Promise<void> {
  ensureHookScript()
  ensureOpenCodePlugin()

  log.info(`OpenCode plugin ready at ${OPENCODE_PLUGIN_PATH}`)
  vscode.window.showInformationMessage(
    'OpenCode plugin configured. Restart OpenCode (or start a new session) to stream events to Agent Flow.',
  )
}

export async function promptOpenCodeSetupIfNeeded(): Promise<void> {
  if (isOpenCodePluginInstalled()) return
  if (!isOpenCodeLikelyInstalled()) return

  const choice = await vscode.window.showInformationMessage(
    'OpenCode detected. Configure the Agent Flow plugin for live visualization?',
    'Configure',
    'Not now',
  )
  if (choice === 'Configure') {
    await configureOpenCodePlugin()
  }
}
