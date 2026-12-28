# Companio marketing website

The public-facing website is **standalone** from the Electron desktop app. Its static HTML, CSS, JavaScript, SVG hardware companion silhouettes, and captured screenshot assets live inside this folder. Interactive controls demonstrate workflows cleanly without executing native Windows actions, collecting user telemetry, or invoking AI APIs.

## Live site

**[https://companio7.vercel.app](https://companio7.vercel.app)**

The live site is deployed on Vercel from the `website/` directory on `main`.

## Preview locally

```powershell
cd website
python -m http.server 4173
```

Visit `http://localhost:4173`. No build step is required.

## Release links & captures

- Direct ARM64 and x64 download buttons target the `v1.1.0-rc.41` Windows installers (`Companio-Setup-1.1.0-rc.41-arm64.exe` and `Companio-Setup-1.1.0-rc.41-x64.exe`) alongside published SHA-256 checksums on GitHub Releases.
- `assets/screens/` contains real, unretouched Windows 11 ARM64 captures of the floating companion overlay, dedicated `--installer-setup` Setup Bootstrapper, AI Intelligence Hub, and Character Studio.
- `assets/companions/` contains the redesigned industrial Obsidian, Titanium, and Pearl companion SVG silhouettes.

## Design

The landing page uses locally bundled Manrope (SIL OFL, notices under `assets/fonts`) and a blue waveform on white or graphite. The canvas draws layered Bézier curves when its size changes. CSS animates the wave and command bar during the simulated volume command, then the bars settle at 40%. Reduced motion skips playback. No microphone or Windows APIs are used.

The command examples use HTML and CSS illustrations. Character artwork and app screenshots stay in the repository as reference assets. The 1200 × 630 link preview in `assets/social.png` is a compact capture of the hero.

Run `node --test test/test-website.cjs` from the repository root to check the examples, navigation, assets and download links.
