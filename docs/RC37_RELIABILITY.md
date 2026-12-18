# RC.37 reliability review

RC.37 was published as an unsigned Windows preview after the candidate and main-branch Windows release gates passed. [Release notes and installers](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.37).

## Changes
- Keep original technical questions and code intact. Restrict shorthand normalization to whole-query social greetings and command routing; distinguish educational requests from desktop actions.
- Apply shared conversation guidance, bounded context and larger explanation budgets. Surface a Basic fallback when the managed model cannot respond usefully instead of accepting a generic greeting or error as successful conversation.
- Exclude failed, cancelled, blocked and unhelpful turns from conversational context.
- Serialize managed-runtime requests and cancellation, including requests queued while the model is starting. Bound health polling and avoid changing the runtime config during an active chat.
- Prevent outdated voice callbacks from changing the current interaction; suppress future speech chunks after Stop, and prevent continuous listening from rearming between parts of an unfinished response or after manual Done.
- Derive the visible dashboard build identifier from the actual package version, with a packaged E2E assertion.
- Address one moderate tooling advisory with a scoped semver override. The remaining 11 moderate advisories are in the packaging toolchain; do not force incompatible dependency downgrades.

## Verification
The clean Linux dependency installation (Electron binary download skipped), 375 automated tests, TypeScript/Vite production build and high-severity dependency audit passed. Both the [candidate run](https://github.com/Syed-Nazeer-07/companio/actions/runs/50342222875) and [main release run](https://github.com/Syed-Nazeer-07/companio/actions/runs/50343588469) passed Windows x64 packaging and smoke testing, native Windows ARM64 smoke and end-to-end testing, and actual installer validation. The main release publication succeeded. Both direct asset URLs returned HTTP 200, and GitHub’s asset digests match the SHA-256 values in the release notes.

## Physical-device acceptance (still required)
On a Snapdragon Windows 11 laptop:
- Install the exact new ARM64 preview after CI publishes it. Verify the visible version and matching installer checksum.
- Verify cold start, warm activation and immediate chat opening; record the observed timings.
- Test the active downloaded conversational model with “Hi”, “Explain binary search”, “Explain why u = v + 1 in Python”, and “What did I just ask?”. Check meaningful answers and optional history behavior.
- Test voice via real microphone: Done should finalize to an editable transcript, Cancel should discard it, Stop should not resume playing later sentences, and interrupting an answer should not overwrite the new interaction.
- Exercise a basic reversible desktop command and confirm an ambiguous or sensitive action still requires review.
- Observe CPU, memory and battery/thermal behavior during 30 minutes of idle and mixed use, with sleep and wake.
- Treat model availability, answer quality, microphone quality and actual battery performance as unverified until tested on real hardware. The preview remains unsigned pending a legitimate signing identity/process.
