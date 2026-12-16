# RC.36 recovery review

This branch independently reconstructs the priority fixes against public RC.35. The separate Codex bundle was unavailable; these are not its original commits.

- Keep chat open during requests; explicit dismissal remains available.
- Add open-chat command and manual finish/cancel for offline Whisper and native Windows dictation (graceful async finalization via stdin signal).
- Separate optional vision installation from conversational model activation and reconcile the worker with the requested runtime config.
- Limit irrelevant greeting history and make conversational prompt explicit.
- Remove decorative sparkles, restore brand mark, and cache-bust character asset references.

No new installer or release is published. Native Windows packaging, physical microphone verification, model benchmarks and the full test suite remain outstanding until executed. Phase 14 and website files are untouched.

Follow-up: review version and visible build label, native speech finish IPC, separate playback stop, manual transcript review, actual tested model label, and focus-visible styling. Native behavior still requires real Windows validation.
