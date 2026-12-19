# Companio RC.39 — dashboard actions and productivity shortcuts

This document records the RC.39 candidate scope. It does **not** certify a published RC.39 installer.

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
