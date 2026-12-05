# Companio marketing website

The public-facing website is **standalone** from the Electron desktop app. Its HTML, CSS, JavaScript, and captured screenshot assets live inside this folder. Interactive controls on the page demonstrate product workflows cleanly without executing native Windows actions, collecting user data, or connecting an AI model.

## Live site

**[https://companio7.vercel.app](https://companio7.vercel.app)**

The live site is deployed on Vercel from the `website/` directory of the `main` branch.

## Preview locally

From the repository root:

```powershell
cd website
python -m http.server 4173
```

Then visit `http://localhost:4173`. The website is static HTML, CSS, and JavaScript with no build step required.

## Release links & assets

The ARM64 and x64 download buttons link **directly** to the published `v1.1.0-rc.28` executable installers on GitHub Releases (`Companio-Setup-1.1.0-rc.28-arm64.exe` and `Companio-Setup-1.1.0-rc.28-x64.exe`), alongside SHA-256 checksums on the release page. Before updating download URLs for any future version, verify both release assets return HTTP 200.

## Visual identity

Built on the **Presence Studio** warm-paper (`#f1efe8`) and deep-forest (`#17291e`) editorial aesthetic, pairing typographic clarity with an interactive command/voice demonstration, real unretouched RC.28 Windows 11 application captures (`assets/screens/`), an interactive six-companion voice identity selector, architecture guidance, and accessible FAQ controls. Respects `prefers-reduced-motion`.
