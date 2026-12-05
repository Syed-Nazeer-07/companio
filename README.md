<div align="center">
  <img src="website/assets/mark.svg" width="84" alt="Companio logo" />

# Companio

**A personal desktop companion for Windows.**

Animated characters, voice and text interaction, and permission-aware desktop automation.

[![CI](https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Windows](https://img.shields.io/badge/Windows%2011-x64%20%7C%20ARM64-0078D4)
![Status](https://img.shields.io/badge/status-preview-orange)

[Website](https://companio7.vercel.app) · [Download](#download) · [Documentation](#documentation) · [Report an issue](https://github.com/Syed-Nazeer-07/companio/issues/new/choose)

</div>

## Overview

Companio brings a customizable, animated assistant to the Windows desktop. Summon a character with a keyboard shortcut, speak or type a request, and let it handle supported everyday tasks without opening another dashboard.

> **Active preview:** published installers are unsigned. The current release is not a production-certified application. Experimental features and future work are identified separately below.

## Features

| Capability | Current implementation |
| --- | --- |
| Desktop companion | Movable, click-through transparent overlay; 10 character states, genuine history suggestions, tray access |
| Voice and text | Push-to-talk, bundled offline English Whisper recognition, distinct OneCore voice profiles, TTS interruption & echo guard |
| Windows automation | Supported app and folder launches, volume/brightness/battery controls, screenshots, timers, notes |
| Web actions | Default-browser searches, bare arithmetic evaluation, and bounded managed Edge automation |
| Hybrid AI intelligence | Built-in offline command engine, managed on-device `llama.cpp` runtime (`Qwen 2.5 1.5B` default), optional Ollama/LM Studio, and 6 DPAPI-protected Cloud AI providers |
| Safety | Allowlisted action registry, parameter validation, prompt-injection defense, multi-step approval dialog, verified outcome reporting |
| Personalization | Redesigned Character Studio, Light Studio & Dark Obsidian themes, battery-aware performance modes, history backup/restore |

### Meet the companions

<div align="center">

<img src="public/characters/sparky.svg" width="68" alt="Sparky" /> <img src="public/characters/pixel.svg" width="68" alt="Pixel" /> <img src="public/characters/mochi.svg" width="68" alt="Mochi" /> <img src="public/characters/cloudie.svg" width="68" alt="Cloudie" /> <img src="public/characters/kiko.svg" width="68" alt="Kiko" /> <img src="public/characters/boba.svg" width="68" alt="Boba" />

Sparky · Pixel · Mochi · Cloudie · Kiko · Boba

</div>

Character designs reflect the redesigned vector artwork rendered live in Companio's overlay and Control Center.

### Real desktop captures (RC.28 · Windows 11 ARM64)

<p align="center">
  <img src="website/assets/screens/overlay-live-ai.png" width="240" alt="Floating overlay running managed local Qwen 2.5 1.5B" />
  <img src="website/assets/screens/ai-hub.png" width="320" alt="Companio AI Intelligence Hub" />
  <img src="website/assets/screens/character-studio.png" width="320" alt="Companio Character Studio" />
</p>

## Download

**Current Windows preview: v1.1.0-rc.28**

| Device | Installer |
| --- | --- |
| Snapdragon / Windows on ARM | [ARM64 installer](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.28/Companio-Setup-1.1.0-rc.28-arm64.exe) (`205.58 MiB`) |
| Intel / AMD Windows PC | [x64 installer](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.28/Companio-Setup-1.1.0-rc.28-x64.exe) (`211.70 MiB`) |

Verify the SHA-256 checksum in the [release notes](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.28). Windows may warn about the unsigned publisher. Keep system security protections enabled. See [installation and troubleshooting](docs/user-guide.md) or [all releases](https://github.com/Syed-Nazeer-07/companio/releases).

After installing, press **Ctrl + Shift + Space** to summon Companio. Select a character and use the command bar or microphone.

### Example requests

- Open Calculator.
- Search YouTube for Python DSA.
- Set the volume to 60%.
- Take a screenshot.
- Open Notepad and set volume to 45% (review required).

Basic supported commands work offline with no API key or download. In RC.28, you can also enable **managed on-device local AI** (`Qwen 2.5 1.5B` / `Qwen 3 0.6B` / `Llama 3.2 1B` via loopback `llama.cpp` with SHA-256 verification and automatic health checks) or connect **optional cloud AI** (`OpenAI`, `Gemini`, `Anthropic`, `Groq`, `OpenRouter`, or a custom OpenAI-compatible endpoint) directly from setup or Control Center.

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

## Remaining roadmap

- Trusted code signing certificate setup for publisher verification.
- Expanded physical microphone accuracy benchmarks and live unlocked-desktop pointer pass-through test automation.
- Additional optional local models and automated in-app self-updater support.

## License

[MIT](LICENSE) · Maintained by [Syed Nazeer S](https://github.com/Syed-Nazeer-07).

Bundled voice components carry their own [third-party notices](build/bundled-voice/NOTICE.md).
