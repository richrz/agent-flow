# Agent Flow

Real-time visualization of Claude Code agent orchestration. See `README.md` for the product overview and `CONTRIBUTING.md` for contribution guidelines.

## Cursor Cloud specific instructions

This is a monorepo with two packages:

- `web/` — the visualizer UI. A Next.js dev app plus a Vite "webview" build. Uses **pnpm** (`pnpm-lock.yaml`).
- `extension/` — the VS Code extension host. Bundled with esbuild. Uses **npm** for its own scripts (its `package-lock.json` is gitignored). The extension's webview UI is produced by building `web/` with Vite.

### Non-obvious notes

- **Standalone dev without VS Code:** run `pnpm dev` in `web/` (Next.js at `http://localhost:3000`). When loaded in a plain browser (not inside a VS Code webview), the app auto-plays a **mock simulation** (`useMockData` defaults to `true`), so the full canvas visualization works with no Claude Code session or extension host needed. This is the primary way to develop/verify the UI in the cloud.
- **The extension cannot be run as a real VS Code extension headlessly here.** Verify UI changes via the `web/` dev server; verify the extension host only builds/typechecks.
- **Webview build target:** `pnpm run build:webview` in `web/` (or `npm run build:webview` in `extension/`) outputs to `extension/dist/webview/` via `vite.config.webview.ts`. The extension `build:all` script builds the webview first, then the esbuild bundle.
- **Lint:** `web/` has no `lint` script — typecheck with `npx tsc --noEmit`. `extension/` lint is `npm run lint` (which is `tsc --noEmit`).
- **`sharp` build script is intentionally skipped** during `pnpm install` in `web/`; Next.js image optimization is disabled (`next.config.mjs` sets `images.unoptimized: true`), so it is not required.

### Common commands

| Task | web/ (pnpm) | extension/ (npm) |
|------|-------------|------------------|
| Install | `pnpm install` | `npm install` |
| Dev / run | `pnpm dev` (localhost:3000) | n/a (VS Code host) |
| Lint / typecheck | `npx tsc --noEmit` | `npm run lint` |
| Build | `pnpm build` / `pnpm run build:webview` | `npm run build:all` |
