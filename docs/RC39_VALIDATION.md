# Companio RC.39 — dashboard actions and productivity shortcuts

This document records the RC.39 candidate verification and the evidence required for an unsigned preview release.

## Changes

- Home now includes twelve direct app/website shortcuts. Five new fixed browser destinations (Google Drive, Google Docs, Google Calendar, Outlook and OneDrive) also have exact offline launch prompts and validated model-action definitions. These only open the named website and do not read, write, or authenticate to any account.
- Automation & Tools has a searchable catalog and a selected-tool panel with explicit input fields. Required fields are not populated with arbitrary examples. Native IPC still validates inputs and permissions.
- Verified outcomes, successful but unverified handoffs, and failures are distinguished. A shared dashboard execution guard prevents simultaneous Home/Automation button actions.
- Screenshot, clipboard, tab closing, Calculator closing, lock, Recycle Bin and utility actions use the existing companion chat/review flow rather than direct catalog execution. Home replaces the direct Clipboard and Screenshot buttons with Downloads and System info; those actions remain available from chat.
- Home observes real managed AI progress phases, refreshes local AI status after terminal progress, and avoids updating the hidden tab during downloads.

## Validation gates

- Local TypeScript production build and the complete 382-test suite.
- New dashboard tests cover explicit input parsing, missing/range/enum validation, honest outcomes, cross-tab execution guard, privacy-sensitive routing, named destination parity and exact offline prompts.
- Packaged Windows end-to-end test checks Home shortcuts, empty input defaults, invalid volume input, chat-only screenshot routing and native read-only system specifications.
- RC.39 must pass the repository's Windows x64 and native ARM64 workflows before publication. Real Surface Laptop 7 microphone, battery, responsiveness and long-duration reliability are still pending physical-device testing. Release installers remain unsigned.


## Candidate evidence

[PR #15](https://github.com/Syed-Nazeer-07/companio/pull/15), final [candidate run 50513166662](https://github.com/Syed-Nazeer-07/companio/actions/runs/50513166662):

- All four substantive Windows jobs passed (Windows x64 verification, ARM64 and x64 installer builds, and native ARM64 smoke/end-to-end/exact-installer validation). The end-to-end report includes `dashboard_tools_verified`.
- 382 unit tests passed on Windows; production dependencies had zero audit findings. The 11 moderate build-toolchain findings remain unchanged from RC.38; no high or critical findings were reported. The first candidate check exposed a Windows CRLF line-ending assertion, which was fixed and retested before merge.
- Native ARM64 CI recognized the synthetic English command “Please open the calculator” in 1,999 ms. Actual Qwen2.5-1.5B CPU running via llama.cpp passed the limited factual/math, streaming, cancellation and recovery tests: 173 ms first visible token, 33 generation tokens/s. Packaged desktop end-to-end startup: 873 ms on that runner. These are individual test observations, not performance guarantees on a Surface Laptop 7.
- Compared with an identical local Vite production build of the prior main tree, gzip main, Home and Automation JavaScript increased by approximately 0.25 KB, 1.05 KB and 0.72 KB respectively. Hidden Home progress updates no longer trigger rendering; runtime speed or battery improvements have not been measured on a real laptop.

The local headless visual inspection could not run because Chromium was not installed in the development workspace. The native ARM64 Playwright test executed the actual interaction flow; subjective visual review and physical-device validation remain separate.

## Published RC.39 preview

December 19, 2026 — [release run 50514050688](https://github.com/Syed-Nazeer-07/companio/actions/runs/50514050688) passed all five jobs, including the separate publication gate. The native ARM64 run again reported `dashboard_tools_verified`, startup 873 ms, synthetic Whisper transcription 1,969 ms, first visible token 125 ms and generation 29.8 tokens/s; cancellation and recovery passed. The measurements are limited CI observations.

[GitHub release](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.39) contains exactly two unsigned installer assets (ARM64 215,664,421 bytes, x64 222,073,244 bytes). Both direct download URLs returned HTTP 200 with an executable download content type. GitHub's asset digests exactly match the SHA-256 values in the release notes.

- ARM64: `f74c81abedf8fb051bfab4d10bcec966c510a650ee1505fbea22d9fd3c95af3a`
- x64: `e1b7e438d53b10b08f53e64fd89bf5b518938fa612f17eccc7097fdfa8e27619`

The preview is not a stable-release certification. Use the physical-device acceptance list in [RC.37 reliability review](RC37_RELIABILITY.md) for real microphone, unplugged performance and unlocked desktop testing; signing and the build-toolchain advisories remain outside the preview's passed gates.
