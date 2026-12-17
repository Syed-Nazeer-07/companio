# RC.36 recovery review

This branch independently reconstructs the priority fixes against public RC.35. The separate Codex bundle was unavailable; these are not its original commits.

- Keep chat open during requests; explicit dismissal remains available.
- Add open-chat command and manual finish/cancel for offline Whisper and native Windows dictation (graceful async finalization via stdin signal).
- Separate optional vision installation from conversational model activation and reconcile the worker with the requested runtime config.
- Limit irrelevant greeting history and make conversational prompt explicit.
- Remove decorative sparkles, restore brand mark, and cache-bust character asset references.

No new installer or release is published. Native Windows packaging, physical microphone verification, model benchmarks and the full test suite remain outstanding until executed. Phase 14 and website files are untouched.

Follow-up: review version and visible build label, native speech finish IPC, separate playback stop, manual transcript review, actual tested model label, and focus-visible styling. Native behavior still requires real Windows validation.

## Validation update — December 17, 2026

- Hardened manual voice finalization: the renderer now awaits the native IPC acknowledgement, prevents repeated Done clicks, preserves editable transcripts, and ignores acknowledgements from cancelled/obsolete sessions. The Whisper transcription phase is handled separately from recording.
- Corrected legacy vision selections, model-card active flags, recommended-default restoration, and deletion fallback so optional vision cannot become the default conversational model.
- Raised Vite's minimum version to 6.4.6 and regenerated only its lockfile entries, addressing the critical development-server advisory reported by `npm audit`.
- Clean dependency install (Electron binary download skipped on Linux), `npm run test:unit` (368 passed, zero failures), `npm run build` (TypeScript and Vite production bundle), and `npm audit --audit-level=high` (passed; 12 moderate tooling advisories remain) completed locally. Four regression tests were added.
- Windows x64 and native ARM64 packaging/smoke tests, physical microphone dictation, and a real local model conversation still require Windows validation. No installer or release has been published.
