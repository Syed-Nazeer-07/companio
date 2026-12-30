# Companio Windows Code Signing & SmartScreen Guide

Windows displays **Microsoft Defender SmartScreen ("Windows protected your PC")** for newly released or unsigned NSIS installers downloaded over the internet. Companio **never** disables, bypasses, or weakens Windows SmartScreen or Defender protections.

Instead, Companio relies strictly on legitimate free/open-source distribution channels and verifiable cryptographic file integrity.

## 1. Legitimate Free Distribution & Signing Options Investigated

### A. SignPath Foundation (chosen route)
Free Authenticode signing for open-source projects. The certificate is in SignPath Foundation's name, so Windows shows **SignPath Foundation** as the publisher. Policy: [Code signing policy](CODE_SIGNING_POLICY.md). Terms: [signpath.org/terms](https://signpath.org/terms).

**Status (30 December 2026):** not applied. The application asks for proof of reputation (media, download numbers, community use). The repository currently has 1 star, no forks and 111 release downloads, so rejection is likely until the project is better known.

**Signed build:** `.github/workflows/release.yml` signs `Companio.exe`, builds the installer around it, then signs the installer. The signing steps are skipped until the settings below exist. The uninstaller stays unsigned. The preview publishing job in `ci.yml` still ships unsigned installers until it is switched to the signed ones.

#### Setup, after acceptance
1. Turn on two-factor sign-in for GitHub and SignPath.
2. Install the SignPath GitHub App for this repository and add the GitHub trusted build system in SignPath.
3. Create the project `companio` with the signing policy `release-signing`.
4. Add the two artifact configurations below, with the slugs `app` and `installer`.
5. In GitHub, add the repository variable `SIGNPATH_ORGANIZATION_ID` and the secret `SIGNPATH_API_TOKEN`.
6. Run **Build Windows installer artifacts**, then approve four requests (app and installer, x64 and ARM64), each within an hour.

```xml
<!-- app -->
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters><parameter name="version" required="true" /></parameters>
  <zip-file>
    <pe-file path="Companio.exe" product-name="Companio" product-version="${version}">
      <authenticode-sign />
    </pe-file>
  </zip-file>
</artifact-configuration>
```

```xml
<!-- installer -->
<artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
  <parameters><parameter name="version" required="true" /></parameters>
  <zip-file>
    <pe-file path="Companio-Setup-*.exe" product-name="Companio" product-version="${version}">
      <authenticode-sign />
    </pe-file>
  </zip-file>
</artifact-configuration>
```

Windows gives the app a numeric version (such as `1.1.0.0`) and the installer the release version, so each request checks its own.

#### Application draft ([signpath.org/apply](https://signpath.org/apply))
| Field | Answer |
|---|---|
| Project name | Companio Desktop Assistant |
| Repository URL | https://github.com/Syed-Nazeer-07/companio |
| Homepage URL | https://companio7.vercel.app |
| Download URL | https://companio7.vercel.app/#download |
| Privacy policy URL | https://github.com/Syed-Nazeer-07/companio/blob/main/docs/CODE_SIGNING_POLICY.md#privacy-policy |
| Tagline | A free Windows 11 assistant that runs commands by text or voice, with optional on-device AI. |
| Description | Companio is an MIT-licensed Windows desktop assistant for x64 and ARM64. It opens apps, changes common settings, searches the web and answers questions, asking before riskier actions. Speech recognition and the optional language model run on the user's PC. |
| Reputation | 111 downloads across GitHub releases, 1 star (30 December 2026): https://github.com/Syed-Nazeer-07/companio/releases. Add any posts or discussions about it. |
| Build system | GitHub Actions |

Name, email and the two consent boxes are yours to fill in, and you submit the form.

### B. Microsoft Store (Store-Managed MSIX Signing)
- **What it provides**: Apps packaged as MSIX and published through the **Microsoft Store (Partner Center)** are cryptographically signed by Microsoft with a trusted Microsoft Store signature upon certification, eliminating SmartScreen warnings for Store installs without purchasing an EV/OV code-signing certificate.
- **Individual Developer Fee / Requirements**:
  - Microsoft ended the one-time $19 registration fee for **individual developers** in supported regions under the updated Microsoft Store individual developer onboarding program (company/organization accounts still require verification).
  - Packaging Companio for the Store requires producing a clean `.msix` / `appx` target in `electron-builder`, declaring restricted capabilities accurately (e.g., loopback local AI runtime, optional Screen Awareness/WinRT OCR, microphone access), and passing Store Certification review.
- **Status for Companio**: Planned for stable `1.1.0` graduation after preview RC validation concludes; NSIS installers remain the GitHub Releases preview channel.

### C. Self-Signed Certificates (Excluded)
- Purchasing paid EV/OV certificates or bundling custom self-signed root CAs into installers is intentionally avoided — self-signed root installation lowers OS trust hygiene and triggers harsher security alerts.

## 2. Current Preview Mitigation (SHA-256 Checksums + Reproducible CI)
For preview releases (e.g., `v1.1.0-rc.40`) built on GitHub Actions from public source:
- The two Windows executables are published as `Companio-Setup-<version>-arm64.exe` and `Companio-Setup-<version>-x64.exe`; their SHA-256 checksums are included in the GitHub release notes.
- Downloaded managed runtimes (`llama.cpp`, `whisper.cpp`) and GGUF models use pinned HTTPS release URLs and strict **SHA-256 verification before activation** inside `%APPDATA%\companio\`.
- Users verifying an unsigned preview build can inspect the SHA-256 digest via PowerShell (`Get-FileHash`) against the matching architecture’s checksum in the release notes before installing.
