# Companio user guide

[Back to README](../README.md)

## Getting started

### Install a Windows preview

Download [Companio ARM64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.40/Companio-Setup-1.1.0-rc.40-arm64.exe) for Snapdragon/Windows on ARM or [Companio x64](https://github.com/Syed-Nazeer-07/companio/releases/download/v1.1.0-rc.40/Companio-Setup-1.1.0-rc.40-x64.exe) for Intel/AMD Windows. Both are direct GitHub Release installer files. For integrity, check the SHA-256 values on the [RC.40 release page](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.40). These are **unsigned preview builds** and Windows may show a publisher-reputation warning.

Choose the setup executable for your processor:

- **x64:** standard Windows Intel/AMD systems.
- **ARM64:** supported Windows-on-ARM systems, including Snapdragon-based laptops.

Preview installers are **unsigned**, and Windows SmartScreen may show an unrecognized-app warning. Do not disable Windows security protections to install Companio. Source builds are also available below.

> [!NOTE]
> The browser-only Vite preview displays the interface but **cannot perform native Windows actions**. Use the Electron desktop app when testing automation.

## Check for updates

Open **Control Center → Settings → App updates → Check for updates**. The native app queries the official public GitHub releases only when requested, selects the appropriate preview or stable channel and Windows architecture, and shows available installer details and SHA-256 digest. Checks may fail if offline or GitHub is unavailable; retry when connected. Selecting the official release page only opens the browser. Companio never downloads or runs an update installer automatically. Verify the digest and keep Windows security protections enabled because these previews are unsigned.

## Assistant and actions

On the current development branch, the Control Center opens to **Assistant**. Type a request, pick an example or reuse a recent command, then select **Continue in overlay**. Your text is only a draft until you send it in the floating panel. Use **Actions** to find the shortcuts previously grouped on Home, including YouTube, ChatGPT, Gmail, GitHub, WhatsApp, Google Drive, Google Docs, Google Calendar, Outlook, OneDrive, Spotify and Calculator. The published RC.40 installers still use the earlier Home and Automation & Tools layout until the next release. The five productivity websites also support exact voice/text launch commands, such as **Open Google Calendar**. These commands only request the browser to open a fixed destination; they do not sign in, read, send or modify account data.

Open **Actions** (Automation & Tools in RC.40), search or filter the catalog, select a tool, and supply the requested parameters before selecting **Run action**. No sample input is executed by default. `Verified` means the supported result was confirmed; `Unverified` means the action was dispatched without confirmation of completion. Sensitive operations (including screenshot and clipboard access) and chat utilities use the companion's review flow instead of direct catalog execution.

## Floating assistant appearance

The current development build starts with a compact launcher rather than a character. Click it or press your configured shortcut to open the command panel. Use the move handle to drag it or use arrow keys while the handle is focused. The empty transparent surface remains click-through, while the panel and review dialog accept interaction. Escape hides the assistant (or cancels a pending review). **Settings → Appearance** switches to an animated character, restores the saved character selection, or changes between light, dark and Windows-matched themes. Both appearance modes use the same request, voice, review and action engine.

## Installer and first-run setup (development branch)

The installer saves a pending setup manifest without downloading any LLM weights. Reopening Companio after stopping setup returns to the guide; previously downloaded partial weights are retained. Choose a local model, a cloud connection, or basic offline commands. Local setup requires a SHA-256 check and a successful inference test for the selected model. Temporary network interruptions retry automatically from the verified HTTP byte range; pause waits for the previous file writer to settle before resume. If the local model cannot be installed, use basic commands and return to Settings → Intelligence later.

The Appearance step includes an optional microphone check. It only transcribes a test phrase, never runs it as a command. Select a microphone in Settings → Voice; if a specific microphone is disconnected, reconnect it or choose the default. Hindi/Tamil require the multilingual Whisper model rather than silently using English dictation. Setup never requests microphone access without pressing Test microphone.

## Voice and local AI

**v1.1.0-rc.40 Windows preview:** The Windows ARM64 and x64 installer builds bundle an English offline Whisper speech engine and quantized model (`ggml-base.en-q5_1.bin`), plus optional one-click managed local LLM setup (`Qwen 2.5 1.5B` default) and 6 optional DPAPI-encrypted cloud providers. Official archive and model SHA-256 hashes are checked before packaging and after download. On first launch, choose Built-in Engine, Managed Local AI, or Cloud AI; **no Ollama, LM Studio, API key, or manual speech-model download** is required for supported desktop commands. For source-only `npm start` runs without packaged assets, Automatic voice falls back to installed Windows dictation. Existing installations using the old default Windows recognizer migrate to Automatic unless the user explicitly selected a newer preference.

- **Push to talk:** activate Companio, tap the microphone, and speak. New packaged builds use offline Whisper by default when its bundled engine is present. Audio is processed locally; it is not recorded in the background. Use **Done** to finish dictation and review the transcript, **Cancel** to discard the recording, or **Mute reply** to interrupt spoken playback (Stop in RC.40).
- **Low-risk hands-free commands:** supported, exact one-step commands such as **Open YouTube** and **Open Calculator** can be sent directly after recognition. Screenshot requests remain reviewable because they capture the desktop. Unknown websites, searches, multi-step actions, and sensitive operations still show an editable transcript and may require approval.
- **Accurate feedback:** screenshot success requires a verified saved PNG, while opening a website only verifies that Windows received the browser request.
- **Voice settings:** Control Center → Settings → Voice (Voice Settings in RC.40) includes a microphone test, recognition-language setting, a Windows dictation override, optional manual Whisper file selection, and individually tuned character voices.
- **Advanced AI remains optional:** the Built-in Engine handles supported commands without third-party servers. Use Managed Local AI for the integrated download or connect an existing Ollama/LM Studio loopback server.

**Earlier rc.22 installers** used the prior Windows dictation default and optional Whisper download. The rc.26 release introduced the bundled offline recognizer and one-screen first launch. rc.27 adds safer voice recognition handling and screenshot capture fallback. Microphone permission from Windows and on-device performance testing remain applicable. No continuous always-on wake-word recording is enabled.

### Intelligence modes (Built-in, Managed Local AI, or Cloud AI)

In Companio's Setup Wizard, NSIS installer AI page, and **Control Center → Settings → Intelligence (AI in RC.40)**, you can choose:

1. **Built-in Instant Engine (No download required):** Handles supported desktop commands, timers, notes, arithmetic, and web searches immediately offline.
2. **Managed On-Device Local AI (Recommended for chat & flexible commands):** Companio detects your architecture (ARM64 or x64), RAM, and free disk space, then downloads a SHA-256-verified `llama.cpp` runtime and quantized model (default `Qwen 2.5 1.5B`, ~1.05 GB; upgrades include `Qwen 2.5 3B`, `Qwen 3 0.6B`, and `Llama 3.2 1B`) with pause/resume recovery. No manual Ollama or LM Studio setup is required.
3. **Optional Cloud AI:** Connect OpenAI, Google Gemini, Anthropic Claude, Groq, OpenRouter, or a custom OpenAI-compatible endpoint using your own API key (stored encrypted on Windows with DPAPI `safeStorage`).
4. **Advanced external local servers:** Existing **Ollama** (`http://127.0.0.1:11434/v1`) or **LM Studio** (`http://127.0.0.1:1234/v1`) loopback servers remain supported under advanced settings.

Structured model outputs are validated against an allowlisted action registry (up to three bounded actions), strip thinking tags automatically, preserve multi-step review dialogs, and stop on timeout or failure.

## Privacy, security, and limitations

Companio can interact with apps, web pages, audio settings, and local information. **Use it on a computer you own or are authorized to control.**

- **API keys are OS-encrypted; history is local JSON.** Cloud credentials are stored via Windows DPAPI (`safeStorage`) and never logged. Conversation/activity history is stored locally in JSON under Electron's user-data directory; keep exported backups private.
- **Supported commands & click-through safety.** Electron IPC validates tools and inputs, enforces prompt-injection guards, requires approval for sensitive or multi-step actions, and enables `WS_EX_TRANSPARENT` hit-testing when the floating command bar is collapsed.
- **Verification has limits.** Launching a process, pressing a media key, or handing off a URL is not always proof that the requested visual result occurred.
- **Voice and browser integrations are environment-dependent.** Microphone accuracy, controlled Edge sessions, and third-party website interfaces vary by system.
- **Hardware & CPU performance.** Managed ARM64 inference speed depends on the model, hardware, context length and power mode. The RC.40 candidate native CI runner measured 36 generation tokens/s and 126 ms to the first visible token for a short test prompt; this is not a guarantee on a physical laptop. Battery Saver limits resource use.
- **Unsigned preview status.** Preview installers are not commercially code-signed yet; verify published SHA-256 digests and keep Windows Security enabled.

For voice or desktop problems, include your Windows version, processor architecture, the exact action attempted, and any visible error when [opening an issue](https://github.com/Syed-Nazeer-07/companio/issues). Avoid publishing personal history exports or logs containing private information.

## Installation and troubleshooting

Check the installed build identifier in Control Center and verify the matching published release assets and SHA-256 checksums before comparing with older versions.

- **Installer text sharpness & AI selection:** The NSIS setup wizard declares native DPI awareness (`ManifestDPIAware true`) and lets you choose *Install Local AI Now*, *Download AI Later*, or *Cloud AI* without bundling multi-gigabyte model weights inside the setup executable. Keep Windows protections enabled if SmartScreen prompts for an unsigned publisher.
- **Windows says “protected your PC”:** the publicly distributed Windows preview is unsigned. SmartScreen reflects publisher reputation; verify the SHA-256 digest on the official GitHub Release before running. Never disable Microsoft Defender.
- **Voice recognition is inaccurate or hears nothing:** in **Control Center → Settings → Voice (Voice Settings in RC.40)**, use the microphone test and check Windows microphone permissions. Packaged builds include offline Whisper (`whisper-cli.exe` + `ggml-base.en-q5_1.bin`); source-only runs fall back to Windows dictation.
- **Local AI timeout or slow reply on battery:** Companio automatically recycles a timed-out loopback `llama-server` slot and falls back cleanly without blocking the overlay. Switch between **Balanced**, **Battery Saver**, and **Performance** modes in AI Settings as needed.
- **Screenshots:** say or type **Take a screenshot** and check **Pictures/Companio_Captures**. The app reports the saved file path only after verifying a PNG was created. In browser-only previews, native Windows screenshots are unavailable.
- **“Website not verified” messages:** opening a site in the Windows default browser confirms only the handoff to the OS, not that the external page finished loading or was independently security-scanned. Confirm in your browser; this is not a security verdict on that website.


## Cross-app desktop workflows (Phase 4)

Companio can plan up to five explicit supported operations in order without an AI model. Every compound plan is reviewed before execution; unresolved or invalid steps reject the entire plan. A failure during execution stops subsequent actions but does not undo earlier actions.

Try these commands:

- `List installed apps` — reads supported Start menu names from Windows; the reply may show only the first 35.
- `Open app "Word"` — resolves one exact installed app name, previews it for approval and requests a Windows launch. It does not claim the app window was observed.
- `List open windows` — reviews and reads main window titles; these can contain private document names. `Switch to window "Untitled - Notepad"` requests foreground focus on that exact unique title and verifies the result. Windows may deny focus or expose only a main window per process.
- `Copy to clipboard: "Review chapter 4"` — previews and replaces clipboard text, verifies readback, and leaves pasting to you.
- `Create text file "study-plan.txt" with "Review chapter 4" then open text file "study-plan.txt"` — creates a new UTF-8 file under the Windows Documents/Companio folder, verifies its contents, then hands off to your default text editor. Existing files are never overwritten.
- `Open Google Docs then copy to clipboard: "Meeting at 10 AM"` — requests a browser launch, then copies the text locally for you to paste. No form submission or cloud sending.
- `What did you just do?` — reports the most recent saved task receipt, including verified, handed-off, failed and stopped steps.

Use double quotes around literal text in compound commands (JSON-style escapes such as `\n` are supported). The model cannot invent arbitrary paths, window handles, shell commands, or clipboard/file contents for these native actions. Write/app/focus operations require explicit review; blind keyboard clicking, arbitrary paste, arbitrary file paths and unrestricted editing or sending are not supported. Phase 5 adds supported accessibility and browser control actions below. The app's current desktop screen and cloud access remain governed by separate settings.


## Context-aware computer interaction (Phase 5)

Enable **Screen awareness** in Settings. Use chat to review the plan, then review the exact window/control or page/element in the native confirmation dialog. The AI never gets a general-purpose keyboard, PowerShell or DOM scripting tool.

**Windows apps**

1. Open an app and use `List open windows` to obtain its exact title.
2. Say or type `Inspect window "Calculator"` (substitute the actual title).
3. Choose a listed control: `Click control 2` or `Type into control 1: "Review lecture notes"`.
4. Inspect again after an action, or use a unique exact label: `Click "Equals" in window "Calculator"`.

UI Automation uses Invoke, Toggle, SelectionItem, ExpandCollapse and writable Value patterns. It does not simulate global keystrokes or coordinate clicks. Typing replaces a field's value and checks readback. A click is only reported as verified when a UI change is observed; that does not by itself prove an entire business task succeeded.

**Controlled browser**

1. `Open controlled browser https://www.wikipedia.org`
2. `Inspect browser`
3. `Type into browser control "Search Wikipedia": "Computer science"` (use the actual observed label or number).
4. Inspect again, then `Click browser control 2` (use the newly observed number).

Companio uses a separate Microsoft Edge profile, not the user's default browser session. Browser actions support visible links, buttons, checkboxes, radio buttons and writable text/search fields. Custom widgets, iframe controls, canvas elements, password pages, protected actions and some apps are not supported. The actual control list depends on the live UI.

**Multi-step workflows**

Combine up to five exact commands using `then`. For example: `Open controlled browser https://www.wikipedia.org then inspect browser`. Use the actual labels from inspection to build a later workflow. Numbered controls expire after two minutes and after each action; don't reuse stale numbers. If a target changes, consent is denied, a field is protected, or an effect cannot be verified, Companio stops the workflow. Earlier actions are not automatically undone. Never enter secrets through Companio; chat and task receipts are stored locally.

This is a supervised accessibility/DOM interaction foundation, not a universal autonomous agent. Apps must expose supported patterns and browser pages must be in the controlled profile. Generic arbitrary operation, unseen controls, credential entry, system administration and unsupported UI are intentionally excluded.

## Supervised natural-language computer tasks (Phase 6)

Enable Screen awareness and install/activate Managed Local AI in Settings. Open the target windows first; for web tasks use **Open controlled browser https://example.com** (substitute the actual site). The local AI receives only bounded, sanitized control labels/roles/state, not field contents, screenshots or browser cookies. It never sends the observation to a cloud provider.

Try:
- `Computer task in browser: Enter "computer science" in the Search field, then activate Search.` (use the page's actual visible controls).
- `Computer task in window "Calculator": Calculate 3 plus 4.` (use the exact open window title; some apps do not expose the necessary controls).
- `Computer task across window "Your notes window", browser: Enter "lecture notes" into the notes field, then search for "computer science" in the browser.`

Review the goal and approved targets. Companio observes the current target, asks the local model for one next action, validates it against the fresh numbered controls, asks you to approve that exact action, then verifies its outcome. It can switch between up to three explicitly scoped targets. A bounded fresh replan is allowed for an invalid proposal or a stale pre-action target; it will not retry an action whose effect is unknown. Maximum six verified actions, ten proposals and four minutes. Stop cancels future steps; an in-flight OS operation may already have taken effect. The task is reported complete only after you confirm the actual result.

Text must be literal content supplied in your goal. The planner cannot invent commands, selectors, browser destinations or credentials, run shell scripts, send messages, publish, download or make sensitive transactions. No global coordinate clicking or screenshot-driven action is introduced. It cannot interact with unsupported controls, and a changed native window identity or browser origin ends the approved scope. This is supervised local model planning, not a universal autonomous agent. Smaller local models may stop or require a simpler request. Use the exact Phase 5 commands when needed.
