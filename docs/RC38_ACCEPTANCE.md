# RC.38 release hardening and acceptance

RC.38 is a candidate, not a stable signed build. It keeps existing RC.37 download links while new candidates are tested.

- Native offline acceptance exercises the actual pinned bundled Whisper engine/model on x64 and ARM64 using a synthetic English WAV, without opening the microphone.
- Native ARM64 CI installs the recommended Qwen2.5-1.5B model through the normal checksum-verified model manager, requires a working real CPU worker, tests a factual/math answer, streaming, cancellation and subsequent recovery, and records observed latency rather than claiming fixed speeds. These limited prompts are smoke tests, not a comprehensive model benchmark.
- Interrupted or malformed streams fail and do not constitute completed answers.
- Catalog descriptions show estimated model RAM, not fixed performance or unverified schema-accuracy scores.
- Production dependency audit must be clean. The 11 moderate build-toolchain findings currently have no supported upstream upgrade (electron-builder 26.18.0); forced major-version overrides and downgrades were deliberately avoided.
- The formerly tag-triggered secondary publisher is now manual artifact generation only; only the CI-gated RC-only publisher can automatically release previews. Stable signing, physical-device acceptance, and an explicit stable publication decision remain separate.

## Required physical acceptance

A synthetic WAV test cannot verify real microphone quality, accents or noise. Native VM timing is not Surface Laptop battery/thermal performance. Before declaring a stable release, follow the physical-device acceptance list in [RC.37 reliability review](RC37_RELIABILITY.md), obtain a legitimate signing method, verify signatures and exact signed installers on both CPU architectures, and document the test results.
