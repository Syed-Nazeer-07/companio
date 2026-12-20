# Companio RC.40 — release discovery and interface accessibility

## Candidate scope

- Control Center Settings offers a manual check of the official public GitHub release feed. The native checker uses a fixed HTTPS endpoint, no authentication, no background checks, a bounded timeout and response size, and a short successful-result cache. It compares supported numeric release versions, ignores drafts, does not offer prereleases to stable installations, and requires a matching uploaded architecture-specific installer with its published SHA-256 digest.
- The renderer cannot supply an update URL or command. An available update offers release details and a user-initiated handoff to the official release page. No installer is downloaded or executed automatically, and an acknowledged Windows browser handoff does not prove navigation or installation. Preview installers remain unsigned.
- Dashboard result classification now distinguishes native handoff-only outcomes from verified completed operations, correcting a misleading verified badge.
- Improved light and dark secondary-text and status-color contrast; added a programmatically associated activation-shortcut label.
- Native ARM64 regression includes rendered layout bounds, keyboard focus, theme switching, screenshot evidence with a synthetic test profile, and real update-check UI (including explicit network-failure handling). Captures are stored as a workflow artifact, not a public release installer.

## Validation

- Local production build and all 390 unit tests passed, including release metadata/timeout/security cases and theme contrast checks.
- Actual public GitHub release-feed sample: RC.38 ARM64 is offered RC.39 with its matching installer digest; RC.39 reports no newer release. This verifies the parser against the public feed, not a background installer or certificate.
- [Candidate Windows CI run](https://github.com/Syed-Nazeer-07/companio/actions/runs/50586838399) passed all four verification jobs, including the exact x64 and ARM64 installer tests. Native ARM64 E2E startup reached readiness in 735 ms. Bundled Whisper transcribed the synthetic sample “Please open the calculator” in 1,591 ms; the real local model reached 126 ms to first visible token and measured 36 generation tokens/s on this runner. On x64 the same speech fixture completed in 1,165 ms. Silent candidate installs completed in 24 seconds (ARM64, 205.7 MiB installer) and 12.6 seconds (x64, 211.8 MiB installer). These are single-run CI measurements, not physical-laptop benchmarks.
- The native E2E confirmed the dashboard layout and theme, Run action keyboard focus, release check returning `current` (RC.39 was the newest published preview at that point), and all other workflow steps. Six captures in the [native dashboard evidence artifact (14-day retention)](https://github.com/Syed-Nazeer-07/companio/actions/runs/50586838399/artifacts/17349464088) were inspected individually: Home and Automation at 960 × 720 (light) and 1440 × 900 (dark), and Settings before/after the release check. The narrow layout scrolls vertically and retains accessible action controls; no visible unintended horizontal overflow was observed in these captures.
- Production dependency audit: zero reported advisories. Full npm audit: 11 moderate development/packaging-toolchain advisories; the available electron-builder version is already current, and the offered forced downgrade is not adopted. These are not treated as resolved.
- Real laptop microphone, idle and mixed-use battery and thermal behavior, physical monitor/DPI and unlocked-desktop interaction, and trusted publisher code signing remain separate physical or owner-controlled acceptance requirements.

## Final release verification

- [Main release workflow](https://github.com/Syed-Nazeer-07/companio/actions/runs/50587604860), source commit `7502b92674f588efd35c1389e9b43fb3e32d38f9`: Windows build and tests, both installers, both offline speech fixtures, native ARM64 inference, smoke, desktop E2E, and exact installer checks all passed.
- Final native ARM64 measurements: startup readiness 697 ms, synthetic speech transcription 1,592 ms, first visible model token 130 ms, generation 35.2 tokens/s for the tested prompt; silent installation 32.5 seconds. Final x64: synthetic speech 1,184 ms, silent installation 14.7 seconds. These are CI runner samples, not benchmarks of a Surface Laptop.
- Final release [native dashboard evidence artifact (14-day retention)](https://github.com/Syed-Nazeer-07/companio/actions/runs/50587604860/artifacts/17350268411) was uploaded successfully; E2E again returned `current` before publication.
- All five final workflow jobs passed, including publication. The [public RC.40 prerelease](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.40) has exactly the two expected uploaded installer executables. Both direct URLs returned HTTP 200 with binary content; the GitHub API digests matched the published release-note digests. The RC.40 update parser, exercised against the new live release feed, returned `available` for RC.39 and `current` for RC.40 on both supported architectures.

| Windows installer | Bytes | SHA-256 |
| --- | ---: | --- |
| ARM64 | 215,667,851 | `28c1d732407a9e46d0d68e267d2ce4174f838f8a1551f37dc2a9997fd0a89872` |
| x64 | 222,076,814 | `19076dacb9ce754641d778a624e1cd005f5f4607b40cdbe663bf317be47edff4` |
