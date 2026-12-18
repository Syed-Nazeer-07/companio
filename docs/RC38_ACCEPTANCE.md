# RC.38 release hardening and acceptance

RC.38 was published as an unsigned preview on December 18, 2026 after native Windows candidate and release gates passed. [Release notes and installers](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.38).

- Native offline acceptance exercises the actual pinned bundled Whisper engine/model on x64 and ARM64 using a synthetic English WAV, without opening the microphone.
- Native ARM64 CI installs the recommended Qwen2.5-1.5B model through the normal checksum-verified model manager, requires a working real CPU worker, tests a factual/math answer, streaming, cancellation and subsequent recovery, and records observed latency rather than claiming fixed speeds. These limited prompts are smoke tests, not a comprehensive model benchmark.
- Interrupted or malformed streams fail and do not constitute completed answers.
- Catalog descriptions show estimated model RAM, not fixed performance or unverified schema-accuracy scores.
- Production dependency audit must be clean. The 11 moderate build-toolchain findings currently have no supported upstream upgrade (electron-builder 26.18.0); forced major-version overrides and downgrades were deliberately avoided.
- The formerly tag-triggered secondary publisher is now manual artifact generation only; only the CI-gated RC-only publisher can automatically release previews. Stable signing, physical-device acceptance, and an explicit stable publication decision remain separate.

## Verified results

- 377 automated tests passed; production TypeScript/Vite build passed. Production dependencies: 0 audit findings; all-dependency high/critical: 0, with 11 moderate packaging-toolchain findings remaining.
- Candidate [CI run 50348750840](https://github.com/Syed-Nazeer-07/companio/actions/runs/50348750840) and [release run 50350221106](https://github.com/Syed-Nazeer-07/companio/actions/runs/50350221106) passed the new real-engine acceptance gates, x64 smoke and installation checks, native ARM64 smoke and end-to-end tests, and exact ARM64 installer validation.
- Synthetic English transcription recognized “Please open the calculator” on both architectures. Candidate ARM64 duration: 1,596 ms; release ARM64 duration: 1,606 ms. Real recommended Qwen2.5-1.5B native CPU inference passed factual, math, streaming, cancellation and recovery tests. Candidate first visible token: 167 ms and 34.8 tokens/s; release first visible token: 167 ms and 33.9 tokens/s. These are observations for the test prompts on CI runners, not laptop performance guarantees.
- GitHub published exactly two unsigned executable installers. SHA-256 digests are in the release notes.

## Required physical acceptance

A synthetic WAV test cannot verify real microphone quality, accents or noise. Native VM timing is not Surface Laptop battery/thermal performance. Before declaring a stable release, follow the physical-device acceptance list in [RC.37 reliability review](RC37_RELIABILITY.md), obtain a legitimate signing method, verify signatures and exact signed installers on both CPU architectures, and document the test results.
