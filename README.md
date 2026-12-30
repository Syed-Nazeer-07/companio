<div align="center">
  <img src="website/assets/mark.svg?v=black" width="72" alt="Companio logo" />

  <h1>Companio</h1>
  <p><strong>Talk or type, and your Windows PC does it.</strong></p>
  <p>A desktop assistant that opens apps, arranges windows and searches the web. Speech and everyday commands run on your own PC.</p>
  <p><a href="https://companio7.vercel.app">Website</a> &nbsp;·&nbsp; <a href="#download">Download</a> &nbsp;·&nbsp; <a href="docs/user-guide.md">User guide</a> &nbsp;·&nbsp; <a href="https://github.com/Syed-Nazeer-07/companio/releases">Releases</a></p>
  <p><sub>Windows 11 (ARM64 and x64) · MIT</sub></p>
  <a href="https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml"><img alt="Main branch CI" src="https://github.com/Syed-Nazeer-07/companio/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
</div>

[Try the command demo in your browser](https://companio7.vercel.app/#demo) to see the interface before installing. The website illustrates commands. Windows actions run in the desktop app.

## What you can ask

Press **Ctrl + Shift + Space**, then speak or type.

| You say | Companio does |
| --- | --- |
| `open camera and calculator` | Opens installed apps, several in one request |
| `set brightness to 30 and volume to 40` | Changes Windows settings |
| `open VS Code on the right and a python course on youtube on the left` | Opens both and places the windows |
| `play lofi music on youtube` | Opens the first matching video or playlist |
| select text, then `explain this` or `translate to Hindi` | Answers about the selection (turn on Screen Awareness in Settings first) |
| `play Believer on Spotify` | Searches Spotify and presses Play on the match; sign in to Spotify to hear it |
| `message Mom on WhatsApp saying I’ll be late` | Writes the message; you pick the chat and press Send |
| `email priya@example.com saying the files are ready` | Opens a filled-in draft; nothing is sent |
| `summarise this PDF` or `summarise the resume pdf` | Summarises the open or named document |
| `open what I downloaded yesterday` | Opens the newest download; apps and scripts are only highlighted |
| `search for laptops in chrome` | Searches in the browser you name |
| `open notepad and type meeting at 5` | Types the words, without pressing Enter |
| `create a study workspace with VS Code on the right and Claude on the left` | Saves that layout under a name |
| `launch my study workspace` | Opens a saved set of apps and pages |
| `what is 18% of 2400?` | Answers directly |

## Download

**Windows preview v1.1.0-rc.42**, released December 30, 2026.

| Your PC | Installer |
| --- | --- |
| Snapdragon / Windows on ARM | [Download ARM64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.42/Companio-Setup-1.1.0-rc.42-arm64.exe) |
| Intel / AMD | [Download x64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.42/Companio-Setup-1.1.0-rc.42-x64.exe) |

> [!IMPORTANT]
> Preview installers are not code signed, so Windows and your browser may warn you. Check the SHA-256 value on the [release page](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.42), keep Windows security turned on, and see the [user guide](docs/user-guide.md). See also the [code signing policy](docs/CODE_SIGNING_POLICY.md).

<details>
<summary><strong>Check your download with PowerShell</strong></summary>

Open PowerShell in the folder containing the installer. Run the line for your processor and compare the hash with the SHA-256 digest for that exact file on the [release page](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.42).

```powershell
# Snapdragon / Windows on ARM
Get-FileHash -Algorithm SHA256 -LiteralPath '.\Companio-Setup-1.1.0-rc.42-arm64.exe'

# Intel / AMD
Get-FileHash -Algorithm SHA256 -LiteralPath '.\Companio-Setup-1.1.0-rc.42-x64.exe'
```

If the values differ, stop and discard the file. A match checks the file against the published release. It does not verify the publisher’s identity. You can also [build from source](#build-from-source).

</details>

## Workspaces

Save the apps and pages you use together, give each a side of the screen, and open them all with one sentence.

<p align="center">
  <img src="docs/images/workspaces.png" width="760" alt="Editing a Study workspace with a YouTube video, VS Code, Claude and ChatGPT" />
</p>

## Pixel pets

Optional company on your desktop. Prefer it quiet? Minimal mode shows only the command bar.

<p align="center">
  <img src="docs/images/pets.png" width="460" alt="Miso the pixel cat, Jelly the blob, Bolt the robot and Pip the penguin" />
</p>

## How it thinks

| Mode | What it is for |
| --- | --- |
| Built-in commands | The requests above, with no model, account or key |
| Local AI (optional) | Chat and looser wording, using a model downloaded to your PC (Qwen 2.5 1.5B by default) |
| Your own local server | Ollama or LM Studio on this PC |
| Cloud AI (optional, experimental) | Harder multi-step tasks with your own OpenAI, Gemini, Anthropic, Groq, OpenRouter or compatible key. It asks you to approve the plan first. Provider charges may apply, and it has not yet been tested against a live provider |

Speech recognition runs offline with Whisper. A "Hey Companio" wake phrase is available and off by default. An optional [browser extension](docs/BROWSER_EXTENSION.md) lets Companio work with one Chrome or Edge tab that you share.

## Privacy and safety

- Speech, built-in commands and local AI run on your PC. Chats and memory are stored there.
- Web searches go to the search engine or site you asked for. Finding the first video reads YouTube's search results.
- Cloud AI sends your request, and the names of on-screen controls it needs, to the provider you chose.
- Ordinary requests run straight away. Emptying the Recycle Bin, clearing data and closing tabs ask first.
- Companio does not type into terminals, never presses Enter after typing, and cannot control administrator prompts.

## Limits

Companio is a preview. It follows the requests it knows; it is not a general agent that can operate any app. Voice accuracy depends on your microphone and room, and the small local models make mistakes. Only English speech is included; other languages need the optional multilingual speech model.

## Build from source

You need Windows 11, Git, Node.js 22 and npm.

```powershell
git clone https://github.com/Syed-Nazeer-07/companio.git
cd companio
npm ci
npm run build
npm start
```

A source build without the packaged speech files uses Windows dictation for voice. `npm run dev` previews the interface in a browser without Windows actions, and `npm run test:unit` runs the tests.

Built with Electron, React, TypeScript, Vite and Tailwind CSS. Local AI uses llama.cpp and speech uses whisper.cpp.

## More

| Guide | Contents |
| --- | --- |
| [User guide](docs/user-guide.md) | Setup, voice, local AI and troubleshooting |
| [Development](docs/development.md) | Architecture, scripts and release checks |
| [Contributing](CONTRIBUTING.md) | How to help |
| [Security](SECURITY.md) | Reporting problems and privacy |

## License

[MIT](LICENSE). Maintained by [Syed Nazeer S](https://github.com/Syed-Nazeer-07). Bundled voice components carry their own [third-party notices](build/bundled-voice/NOTICE.md).
