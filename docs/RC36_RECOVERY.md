# RC.36 recovery review

This branch independently reconstructs the priority fixes against public RC.35. The separate Codex bundle was unavailable; these are not its original commits.

- Keep chat open during requests; explicit dismissal remains available.
- Add open-chat command and manual finish/cancel for offline Whisper; Windows native dictation still completes automatically.
- Separate optional vision installation from conversational model activation and reconcile the worker with the requested runtime config.
- Limit irrelevant greeting history and make conversational prompt explicit.
- Remove decorative sparkles, restore brand mark, and cache-bust character asset references.

No new installer or release is published. Native Windows packaging, physical microphone verification, model benchmarks and the full test suite remain outstanding until executed. Phase 14 and website files are untouched.
