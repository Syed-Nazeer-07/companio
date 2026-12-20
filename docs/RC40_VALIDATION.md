# Companio RC.40 — release discovery and interface accessibility

## Candidate scope

- Control Center Settings offers a manual check of the official public GitHub release feed. The native checker uses a fixed HTTPS endpoint, no authentication, no background checks, a bounded timeout and response size, and a short successful-result cache. It compares supported numeric release versions, ignores drafts, does not offer prereleases to stable installations, and requires a matching uploaded architecture-specific installer with its published SHA-256 digest.
- The renderer cannot supply an update URL or command. An available update offers release details and a user-initiated handoff to the official release page. No installer is downloaded or executed automatically, and an acknowledged Windows browser handoff does not prove navigation or installation. Preview installers remain unsigned.
- Dashboard result classification now distinguishes native handoff-only outcomes from verified completed operations, correcting a misleading verified badge.
- Improved light and dark secondary-text and status-color contrast; added a programmatically associated activation-shortcut label.
- Native ARM64 regression includes rendered layout bounds, keyboard focus, theme switching, screenshot evidence with a synthetic test profile, and real update-check UI (including explicit network-failure handling). Captures are stored as a workflow artifact, not a public release installer.

## Validation

- Local build and unit tests, including release metadata/timeout/security cases and theme contrast checks.
- Actual public GitHub release-feed sample: RC.38 ARM64 is offered RC.39 with its matching installer digest; RC.39 reports no newer release. This verifies the parser against the public feed, not a background installer or certificate.
- Published update availability and screenshot evidence require final Windows candidate and release CI. Real laptop microphone, idle and mixed-use battery and thermal behavior, real monitor/DPI and visual evaluation, and trusted code signing still require separate physical or owner-controlled acceptance.
