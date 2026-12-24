<div align="center">
  <img src="website/assets/mark.svg?v=black" width="72" alt="Companio logo" />

  <h1>Companio</h1>
  <p><strong>An AI companion for your Windows desktop.</strong></p>
  <p>Voice, chat and supported desktop actions in a customizable floating overlay.</p>
  <p><a href="https://companio7.vercel.app">Website</a> &nbsp;·&nbsp; <a href="#download">Download</a> &nbsp;·&nbsp; <a href="docs/user-guide.md">User guide</a> &nbsp;·&nbsp; <a href="https://github.com/Syed-Nazeer-07/companio/releases">Release notes</a></p>
  <p><sub>Windows 11 (ARM64 / x64) · Electron · React · TypeScript · MIT</sub></p>
  <a href="https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml"><img alt="Main branch CI" src="https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
</div>

---

## Download

**Windows preview v1.1.0-rc.40** — released December 20, 2026.

| Your device | Installer |
| --- | --- |
| Snapdragon / Windows on ARM | [Download ARM64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.40/Companio-Setup-1.1.0-rc.40-arm64.exe) |
| Intel / AMD Windows PC | [Download x64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.40/Companio-Setup-1.1.0-rc.40-x64.exe) |

> [!IMPORTANT]
> Preview installers are unsigned. Verify SHA-256 digests in the [RC.40 release notes](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.40), keep Windows security protections enabled, and consult the [installation guide](docs/user-guide.md) if you encounter warnings.

After installation, press **Ctrl + Shift + Space** to summon the companion. Speak or type a request.

**[Code signing policy](docs/CODE_SIGNING_POLICY.md):** current releases are unsigned.

## What Companio does

Companio provides a lightweight desktop interface for interacting with Windows without opening a separate web dashboard. Its built-in command engine handles supported tasks offline. Optional local or cloud models extend conversational interaction and flexible command interpretation, while the action registry restricts what the application can execute.

| Capability | Current implementation |
| --- | --- |
| Desktop overlay | Movable animated companion, click-through when collapsed, tray access and history suggestions |
| Voice and text | Push-to-talk, bundled offline English Whisper recognition, editable transcripts, OneCore voices and interruption |
| Windows actions | App and folder launches, audio/brightness controls, screenshots, timers and notes |
| Web actions | Browser searches, fixed productivity website launches and bounded managed Edge automation |
| Control Center | Twelve popular app shortcuts and searchable tools with explicit inputs, review routing and honest verification feedback |
| Personalization | Minimal or optional animated character mode, light/dark appearance, performance modes and history backup/restore |
| App updates | Manual architecture-aware release discovery and SHA-256 details, with an explicit GitHub release-page handoff |
| Action safeguards | Validated allowlisted tools, multi-step review, prompt-injection defenses and outcome reporting |

### Choose an intelligence mode

| Mode | What it offers |
| --- | --- |
| Built-in engine | Supported commands offline without downloads or API keys |
| Managed local AI | Checksum-verified `llama.cpp` runtime and on-device model; Qwen 2.5 1.5B is the default |
| External local AI | Connect an existing Ollama or LM Studio loopback server |
| Cloud AI | Optional OpenAI, Gemini, Anthropic, Groq, OpenRouter or custom OpenAI-compatible endpoint; keys encrypted using Windows DPAPI |

Local model downloads require disk space and sufficient memory. Cloud requests depend on the configured provider. Neither mode bypasses action permissions.

### Example requests

- Open Calculator.
- Open Google Drive.
- Open Google Calendar.
- Search YouTube for Python DSA.
- Set the volume to 60%.
- Take a screenshot.
- Open Notepad and set volume to 45% (review required).

## Interface

<p align="center">
  <img src="website/assets/screens/overlay-live-ai.png" width="255" alt="Historical Companio desktop overlay with local AI" />
  <img src="website/assets/screens/ai-hub.png" width="390" alt="Historical Companio AI settings" />
</p>

<sub>Actual Windows 11 ARM64 captures from RC.28; the current preview has since evolved.</sub>

## Release verification

The [RC.40 verification report](docs/RC40_VALIDATION.md) documents 390 automated tests, native x64/ARM64 installer and smoke checks, offline Whisper verification using synthetic audio, real managed-model inference on ARM64 CI, and native dashboard captures and accessibility checks. These results are specific to the release candidate, not a guarantee of microphone accuracy or laptop performance.

Physical microphone, battery and unlocked-desktop interaction checks remain required before stable release.

## Build from source

Requirements: Windows 11, Git, Node.js 22 and npm.

```powershell
git clone https://github.com/Syed-Nazeer-07/companio.git
cd companio
npm ci
npm run build
npm start
```

`npm run dev` opens a browser-only interface preview without native Windows actions. Run `npm run test:unit`, `npm run test:desktop-smoke`, and `npm run test:e2e` for regression verification.

## Architecture

```text
Voice / text → React companion overlay (click-through when collapsed)
                    ↓
      Hybrid router + GBNF safety & intent validation
                    ↓
               Electron IPC
                    ↓
  Windows tools · Browser · Managed llama.cpp · DPAPI Cloud AI
                    ↓
         Verified outcome & local history
```

Built with Electron, React 19, TypeScript, Vite, Tailwind CSS, Framer Motion and Playwright Core. Windows installers use Electron Builder and NSIS; the standalone marketing website is plain HTML, CSS and JavaScript.

## Documentation

| Guide | Contents |
| --- | --- |
| [User guide](docs/user-guide.md) | Setup modes, voice, managed local AI, installation and troubleshooting |
| [Development](docs/development.md) | Architecture, scripts, project structure and release verification |
| [Contributing](CONTRIBUTING.md) | Development workflow, tests and reporting |
| [Security](SECURITY.md) | Security reporting, privacy and supported releases |
| [Website](website/README.md) | Static site development and deployment |

## Before a stable release

- Trusted code signing certificate setup for publisher verification before any automatic installer support.
- Expanded physical microphone accuracy benchmarks and live unlocked-desktop pointer pass-through test automation.
- Physical battery, thermal and display validation.

## License

[MIT](LICENSE) · Maintained by [Syed Nazeer S](https://github.com/Syed-Nazeer-07).

Bundled voice components carry their own [third-party notices](build/bundled-voice/NOTICE.md).
