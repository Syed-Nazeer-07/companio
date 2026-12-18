# Development and architecture

[Back to README](../README.md)

## How it works

```text
                User
             Voice / text
                  |
                  v
    Companion overlay (React · WS_EX_TRANSPARENT hit-test)
                  |
                  v
    Hybrid router + GBNF action registry & safety validation
                  |
                  v
          Electron IPC bridge
                  |
   +--------------+--------------+--------------+
   |              |              |              |
   v              v              v              v
Windows       Browser     Managed Local AI    Cloud AI
 tools       handoff/Edge  (llama-server)    (DPAPI)
   |              |              |              |
   +--------------+--------------+--------------+
                  |
                  v
       Verified outcome + local history
```

**Native execution lives in Electron.** Standard links and searches are handed to the Windows default browser. Interactive managed-browser tasks use a **separate Microsoft Edge profile**, not arbitrary tabs in the user's daily browser.

### Tech stack

| Layer | Technologies |
| --- | --- |
| Desktop shell | Electron, Node.js, Windows APIs, PowerShell |
| Interface | React 19, TypeScript, Vite |
| Styling and motion | Tailwind CSS, Light Studio & Dark Obsidian CSS tokens, SVG state animations (`10` character states) |
| Browser automation | Default OS browser handoff, Playwright Core, isolated Microsoft Edge profile |
| Speech | Bundled `whisper-cli.exe` (`whisper.cpp` b5454 + `ggml-base.en-q5_1.bin`), Windows OneCore voices |
| AI runtime & security | Managed loopback `llama.cpp` server (`Bearer` token), 6 DPAPI-protected Cloud AI providers, optional Ollama/LM Studio |
| Data | Electron user-data JSON history & settings, `safeStorage` secrets, curated long-term memories |
| Packaging | Electron Builder, DPI-aware NSIS (`build/installer.nsh`), GitHub Actions (`x64` & native `windows-11-arm`) |

## Development

Start the UI preview:

```powershell
npm run dev
```

For an Electron development session, run `npm run dev` in one PowerShell terminal and the following in another:

```powershell
$env:NODE_ENV = "development"
npm start
```

Useful scripts:

| Command | Purpose |
| --- | --- |
| `npm run build` | TypeScript validation and production UI build |
| `npm run test:unit` | Unit, security, visual, website and 118-case intelligence regression suite |
| `npm run test:desktop-smoke` | Packaged Electron startup/IPC smoke tests (Windows) |
| `npm run test:e2e` | Packaged desktop end-to-end suite (onboarding, settings, voice, overlay, teardown) |
| `npm run test:tools` | Interactive native automation tests; **can affect Windows state** |
| `npm run dist:x64` | Package an x64 Windows NSIS installer |
| `npm run dist:arm64` | Package an ARM64 Windows NSIS installer |
| `npm run dist:portable` | Build an optional portable package |

Windows installer output is written under `release/`. The GitHub Actions [CI workflow](../.github/workflows/ci.yml) runs the automated build/security checks; the [manual artifact workflow](../.github/workflows/release.yml) prepares architecture-specific installers without publishing them. Passing CI does not guarantee that voice recognition, browser automation, or startup has been verified on every physical device.

### Project structure

```text
companio/
├── website/                 # Static product website, logo, favicon and illustrations
├── electron/
│   ├── main.cjs            # Desktop lifecycle, tray, windows, IPC
│   ├── preload.cjs         # Restricted renderer-to-native bridge
│   └── automation/         # Windows, browser, speech, and AI handlers
├── src/
│   ├── components/
│   │   ├── characters/     # Companion designs and animations
│   │   ├── dashboard/      # Control Center pages
│   │   ├── onboarding/     # First-run experience
│   │   └── overlay/        # Floating companion
│   └── services/           # Planning, safety, speech, state
├── test/                   # Automated and interactive checks
├── .github/workflows/      # CI and Windows release pipelines
└── package.json
```

### Pre-release verification

Before publishing updated installers, CI runs unit tests, a TypeScript build, packaged UI smoke checks, native ARM64 smoke checks, and bounded silent-install tests with setup timing on Windows runners, real bundled Whisper transcription on x64 and ARM64, and real recommended-model CPU inference on ARM64. Real-world microphone accuracy, Defender scanning overhead, and laptop thermals still require real-device validation. Production code signing remains outstanding; a green CI run is not evidence that every Windows machine is supported.

## Release process

Keep application changes and release publication separate. A release commit on main (message beginning with `release:`) triggers the single verified preview publisher in CI; only package versions matching `X.Y.Z-rc.N` can be published there. The manual artifact workflow can build and checksum installers without publishing them. Stable publication needs a separately approved, signed and physically validated distribution process. Before updating the website or README download links, confirm the release assets actually exist. Do not delete releases referenced by current links. Preserve historical tags and a known-good rollback build.
