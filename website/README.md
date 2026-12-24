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

- Direct ARM64 and x64 download buttons target the `v1.1.0-rc.40` Windows installers (`Companio-Setup-1.1.0-rc.40-arm64.exe` and `Companio-Setup-1.1.0-rc.40-x64.exe`) alongside published SHA-256 checksums on GitHub Releases.
- `assets/screens/` contains real, unretouched Windows 11 ARM64 captures of the floating companion overlay, dedicated `--installer-setup` Setup Bootstrapper, AI Intelligence Hub, and Character Studio.
- `assets/companions/` contains the redesigned industrial Obsidian, Titanium, and Pearl companion SVG silhouettes.

## Design

The visual language comes from the waveform in the logo: cobalt colour fields, rounded bars and a peach accent. The hero waveform is HTML and CSS, not an image. It moves during the simulated volume command and settles at 40% when the command completes. Command outcomes are small HTML/CSS illustrations. Character artwork and app screenshots are intentionally left off the landing page; the original captures remain available as repository assets. `assets/social.png` (1200 x 630) is the link preview image. Type is locally bundled Manrope (SIL OFL; notices under `assets/fonts`).
