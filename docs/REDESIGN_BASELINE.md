# Companio redesign • 24 December 2026

## Phase 0 — Baseline

[Source before the redesign](https://github.com/Syed-Nazeer-07/companio/tree/de964b7476a07f085160c0a755ed10281666b6f5) · [Windows evidence](RC40_VALIDATION.md) · [Published preview](https://github.com/Syed-Nazeer-07/companio/releases/tag/v1.1.0-rc.40)

The starting point is Electron 45, React 19, TypeScript and Vite, with a separate static site in `website/`. The current unsigned NSIS installers are 215,667,851 bytes on ARM64 and 222,076,814 bytes on x64. Preserve the two download URLs and checksum references until a new release is published. A site update does not rebuild published installers.

The prior RC.40 report recorded 390 tests, synthetic speech at 1,592 ms on ARM64 and 1,184 ms on x64, ARM64 startup at 697 ms and 35.2 tokens/s on one prompt. Those are CI samples. There are no equivalent Surface microphone, thermal or battery measurements in this baseline.

Before the change, the two focused suites passed 14 tests under Node 24. The deployed page used a large text poster instead of an action example. The download heading still said preview 31 while the links pointed to RC.40. The original page referenced both Manrope and Inter (1,041,276 font bytes combined).

## Phase 1 — Brand and web

- Use the four tilted voice bars on a cobalt disc (#244df3). Keep its proportions and use the same mark in the web and desktop shells. The Windows generator uses the same geometry for the tray, taskbar and next installer build.
- Use Manrope, deep navy type, a single cobalt action color and paired day/night alpine illustrations. The illustrations are generated artwork for the site, not application captures. Keep the desktop workflow legible over either scene.
- Lead with a concrete action. Keep the browser demonstration simulated, explicitly labeled and free of device access. Show real product footage only after the new UI has been tested on Windows.
- Keep the site static, with local fonts and assets. The page now requests one 164,700-byte font and one theme-specific WebP on initial load. Verify actual transferred bytes separately on a cold browser load.
- Preserve fragment links, keyboard navigation, mobile navigation, reduced motion, theme switching, example selection, user guide, unsigned warning and download options.

## Verification checklist

Run `node --test test/test-website.cjs test/test-branding.cjs` and `node --check website/script.js`. Recheck the page at 320, 390, 768, 1280 and 1440 CSS pixels, including zoom, keyboard focus, both themes and reduced motion. Confirm the mobile menu dismisses on Escape, the preview can be stopped/replayed, examples switch in both directions and neither installer is selected automatically. Check both installer links against release notes.

For Windows, run the full CI suite before release. Check icon clarity at 100%, 150% and 200% DPI and verify upgrade behavior from RC.40. For a visual regression, revert the web/brand change via a normal revert commit. Leave the release tag and existing binaries intact.

## Next desktop work

| Surface | Preserve | Next test |
| --- | --- | --- |
| Overlay and Control Center | Ctrl+Shift+Space, click-through, tray, character preferences | Compare minimal and character modes. Check foreground focus after dismissing. |
| Installer and model manager | Upgrade state, resume, checksums and inference check | Verify selecting a second model never inherits a first model's healthy status. |
| Voice | Local English Whisper, microphone choice, editable transcripts | Measure command accuracy and end-of-speech latency on real Indian English speech in quiet and noisy conditions. |
| Planner | Tool validation, review, cancellation, screen consent | Check generic YouTube searches for unintended creator selection. Make local-model fallback visible. |
| Laptop performance | Separate native ARM64 and x64 builds | Capture idle RAM, CPU, battery drain, cold/warm latency and playback outcomes before changing the runtime. |
