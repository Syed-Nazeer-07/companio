# Companio

Windows 11 desktop assistant (ARM64 and x64): Electron, React 19, TypeScript, Vite, Tailwind, PowerShell and Windows APIs, bundled `whisper.cpp`, managed local `llama.cpp`.

## Commands

Node 22 (same as CI). Run from the repository root.

```powershell
npm ci
npm run build                 # tsc and Vite
npm run test:unit
npm run dist:arm64            # or dist:x64; output in release/
```

One test file: `node --test test/<file>.cjs`.

Development needs two terminals: `npm run dev` in one, and in the other:

```powershell
$env:NODE_ENV = "development"
npm start
```

`test:desktop-smoke` and `test:e2e` run against a packaged app. `test:tools` drives the real desktop and **can change Windows state**: ask before running it.

## Layout

| Path | Contents |
| --- | --- |
| `electron/main.cjs`, `preload.cjs` | Lifecycle, windows, IPC bridge |
| `electron/automation/` | Windows, browser, speech and AI handlers |
| `src/components/` | Overlay, dashboard, onboarding, characters |
| `src/services/` | Planning, safety, speech, state |
| `test/` | Automated and interactive checks |
| `browser-extension/` | Browser extension |
| `website/` | Static product site |
| `scripts/`, `build/` | Packaging and installer |

More: `docs/development.md`.

## Rules

- Native actions live in Electron; the renderer reaches them only through `preload.cjs`.
- Keep the desktop safety checks and the user's saved preferences.
- A new test file must be added to the `test:unit` list in `package.json`, or it never runs.
- Add a regression test for each bug fix and each new action.
- Do not commit installers, model weights, credentials, user history or private logs.

## Releases

- **A commit on `main` starting with `release:` publishes a public pre-release.** Only use that prefix when asked. The version must look like `X.Y.Z-rc.N`.
- Change README or website download links only after the release files exist.
- Keep old releases and tags.
- Builds are unsigned.

## Done means

`npm run test:unit` and `npm run build` pass. For desktop changes, try the packaged app on Windows and state the architecture and display scaling. Check ARM64 and x64 separately. Green CI does not prove voice, browser control or startup works on a real PC; say what was not checked.
