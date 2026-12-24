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

The page opens with an illustrated Windows desktop: the day or night artwork is the wallpaper, and the Companio panel plays a simulated volume command. The command examples show each outcome as a small HTML/CSS illustration. Character artwork and app screenshots are intentionally left off the landing page; the original captures remain available as repository assets. Type is locally bundled Manrope (SIL OFL; notices under `assets/fonts`).
